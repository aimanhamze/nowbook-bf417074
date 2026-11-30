-- provider_customers(provider) — ADDITIVE keys for the customers list.
--
-- ORDER: VERIFY §0 (keep the output of 0c and 0d) → this file → §A
--        → §B (DEV only), on DEV and then on PROD.
-- APPLY BEFORE THE APP THAT READS THE NEW KEYS. Applying it early is safe:
-- the app that is live today reads only the five old keys and ignores the
-- rest. (The new app also tolerates the old function — it shows every
-- customer with "no visits yet" — so a late apply degrades, it does not break.)
-- Safe to re-run: CREATE OR REPLACE, REVOKE/GRANT are idempotent.
-- Rollback: VERIFY §E.
--
-- WHAT STAYS EXACTLY AS IT IS. One element per customer, the same customers,
-- and the five existing keys with the same meaning, computed by the same
-- expressions as 20261117000001:
--   key            account (user_id, else linked_user_id) → 'u:<uuid>'
--                  else the phone's last 9 digits (≥ 9)   → 'p:<digits>'
--                  else the booking itself                → 'w:<booking id>'
--   name / phone   as before
--   booking_count  every booking, EVERY status
--   last_visit     the latest booking_date, future and cancelled included
-- CustomerPicker and SellPackageSheet rank on these, and app versions still
-- cached on phones read them. VERIFY 0c/0d → A2 proves they are unchanged,
-- provider by provider.
--
-- WHAT IS ADDED (seven keys; nothing is removed or renamed):
--   visits           bookings that are CONFIRMED and already in the past
--                    (ruling 2026-11-30: a past confirmed booking is a visit;
--                    there is no no-show mark)
--   first_visit      date of the earliest visit, or null
--   last_past_visit  date of the latest visit, or null  — the "last visit"
--                    the list shows. last_visit above is NOT that: it counts
--                    future and cancelled bookings.
--   next_booking     date of the nearest confirmed/pending booking that is
--                    still ahead, or null
--   cancelled        bookings with status 'cancelled' (a count; by whom is
--                    not recorded)
--   booked_value     sum of total_price over visits — the value that was
--                    BOOKED, not money collected
--   fold_into        only on a walk-in ('p:') element: the 'u:' key of the
--                    registered customer it is the same person as, or null.
--                    See THE FOLD.
--
-- "IN THE PAST" is decided on the Israeli clock, to the minute:
--   booking_date < today, or booking_date = today and the time has come.
-- booking_time is text, 'HH:MM' or 'HH:MM:SS'; its first five characters
-- compare correctly as text against to_char(now, 'HH24:MI').
-- A booking later today is therefore "next", not yet a visit.
--
-- THE FOLD (ruling 2026-11-30). The walk-in → account link is made by
-- link_walkin_to_account, which compares the FULL digit string: a walk-in
-- typed 0501234567 is not linked to an account stored as +972501234567, and
-- the same person appears twice — once as 'u:' and once as 'p:'.
-- fold_into names the account when the walk-in's 9 digits equal the last 9
-- digits of a phone belonging to EXACTLY ONE registered customer of THIS
-- branch (the profile phone of an app booking, or the phone typed on a linked
-- walk-in). Two accounts sharing that phone → ambiguous → null, as the
-- trigger does.
-- The function only REPORTS the match; it does not merge the rows, because
-- merging would change booking_count / last_visit of existing elements and
-- the number of elements. The app merges (lib/customerList foldCustomers).
-- An older app ignores fold_into and shows what it shows today.
-- Statistics' unique-customer count does not fold (ticket).
--
-- WHO SEES WHAT — unchanged. SECURITY INVOKER: bookings and profiles are read
-- under the CALLER's row-level security. profiles: own row, admin, or
-- is_my_customer(user_id) (20261117000009). The function asks profiles only
-- for the user_ids of this branch's own bookings — exactly the booking
-- relationship that policy grants — so the fold reads no phone the caller
-- could not already read. The owner of the branch gets the branch's
-- customers; another owner gets []; a customer gets at most the one element
-- built from their own bookings (as before); anon cannot execute.
--
-- DELIBERATELY NOT TOUCHED: every table, column, index, policy and trigger,
-- and every other function. No data is written.

BEGIN;

CREATE OR REPLACE FUNCTION public.provider_customers(p_provider_id uuid)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  WITH clock AS (
    SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date               AS today,
           to_char(now() AT TIME ZONE 'Asia/Jerusalem', 'HH24:MI')   AS hhmm
  ),
  b AS (
    SELECT id, user_id, linked_user_id, customer_name, customer_phone, booking_date,
           booking_time, status, total_price
    FROM public.bookings
    WHERE provider_id = p_provider_id
  ),
  -- Registered customers' profiles, looked up by id (an index lookup per
  -- customer) rather than joined, so row-level security on profiles is only
  -- evaluated for this provider's customers.
  prof AS (
    SELECT DISTINCT ON (pr.user_id) pr.user_id, pr.display_name, pr.phone
    FROM public.profiles pr
    WHERE pr.user_id = ANY (ARRAY(SELECT DISTINCT user_id FROM b WHERE user_id IS NOT NULL))
  ),
  keyed AS (
    SELECT
      b.id,
      CASE
        WHEN COALESCE(b.user_id, b.linked_user_id) IS NOT NULL
          THEN 'u:' || COALESCE(b.user_id, b.linked_user_id)::text
        WHEN length(regexp_replace(COALESCE(b.customer_phone, ''), '[^0-9]', '', 'g')) >= 9
          THEN 'p:' || right(regexp_replace(b.customer_phone, '[^0-9]', '', 'g'), 9)
        ELSE 'w:' || b.id::text
      END                                          AS key,
      COALESCE(prof.display_name, b.customer_name) AS name,
      COALESCE(prof.phone, b.customer_phone)       AS phone,
      b.booking_date,
      b.status,
      b.total_price,
      (b.booking_date < clock.today
       OR (b.booking_date = clock.today AND left(b.booking_time, 5) <= clock.hhmm)) AS is_past
    FROM b
    CROSS JOIN clock
    LEFT JOIN prof ON prof.user_id = b.user_id
  ),
  grouped AS (
    SELECT
      key,
      COALESCE(
        (array_agg(name ORDER BY id) FILTER (WHERE name <> ''))[1],
        (array_agg(name ORDER BY id))[1]
      )                 AS name,
      COALESCE(
        (array_agg(phone ORDER BY id) FILTER (WHERE phone <> ''))[1],
        (array_agg(phone ORDER BY id))[1]
      )                 AS phone,
      count(*)::int     AS booking_count,
      max(booking_date) AS last_visit,
      -- ── added ──
      (count(*) FILTER (WHERE status = 'confirmed' AND is_past))::int          AS visits,
      min(booking_date) FILTER (WHERE status = 'confirmed' AND is_past)        AS first_visit,
      max(booking_date) FILTER (WHERE status = 'confirmed' AND is_past)        AS last_past_visit,
      min(booking_date) FILTER (WHERE status IN ('confirmed', 'pending') AND NOT is_past) AS next_booking,
      (count(*) FILTER (WHERE status = 'cancelled'))::int                      AS cancelled,
      COALESCE(sum(total_price) FILTER (WHERE status = 'confirmed' AND is_past), 0)::int AS booked_value
    FROM keyed
    GROUP BY key
  ),
  -- Every phone (last 9 digits) seen on a registered customer of this branch.
  account_phones AS (
    SELECT DISTINCT key, right(regexp_replace(phone, '[^0-9]', '', 'g'), 9) AS phone9
    FROM keyed
    WHERE key LIKE 'u:%'
      AND length(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g')) >= 9
  ),
  -- A phone that belongs to exactly one of them.
  fold AS (
    SELECT phone9, min(key) AS into_key
    FROM account_phones
    GROUP BY phone9
    HAVING count(*) = 1
  )
  SELECT COALESCE(
           jsonb_agg(to_jsonb(g) || jsonb_build_object('fold_into', f.into_key)),
           '[]'::jsonb)
  FROM grouped g
  LEFT JOIN fold f ON g.key LIKE 'p:%' AND f.phone9 = substr(g.key, 3);
$fn$;

COMMENT ON FUNCTION public.provider_customers(uuid) IS
  'The provider''s customers grouped from their bookings. Unchanged keys: key, name, phone, booking_count (every status), last_visit (latest booking_date, future included). Added 2026-11-30: visits, first_visit, last_past_visit, next_booking, cancelled, booked_value, fold_into (the registered customer a walk-in is the same person as, by last-9-digit phone, when exactly one matches). SECURITY INVOKER — reads bookings/profiles under the caller''s RLS. Keep in step with lib/customerKey and lib/customerList.';

-- PUBLIC, anon and authenticated BY NAME (a named default grant survives a
-- revoke from PUBLIC), then only the role that calls it: the signed-in app.
REVOKE ALL ON FUNCTION public.provider_customers(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provider_customers(uuid) TO authenticated;

COMMIT;
