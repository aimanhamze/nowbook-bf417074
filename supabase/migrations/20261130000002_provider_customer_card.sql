-- provider_customer_card(provider, key, history offset) — one customer's card.
--
-- ORDER: 20261130000001 applied first (same identity and fold rules).
--        VERIFY §0 → this file → §A → §B (DEV only), on DEV and then on PROD.
-- APPLY BEFORE THE APP THAT CALLS IT: the card page has no fallback; without
-- the function, tapping a customer shows the page's "could not load" state.
-- Applying it early is safe — nothing calls it until that app ships.
-- Safe to re-run: CREATE OR REPLACE, REVOKE/GRANT are idempotent.
-- Rollback: VERIFY §E.
--
-- WHAT IT RETURNS — one jsonb object, or NULL when the caller does not own
-- the branch or the key has no booking there:
--   key, name, phone       as provider_customers() gives them for this key
--   treatment_notes_enabled the branch's setting
--   stats    booking_count (every status), visits, cancelled, first_visit,
--            last_past_visit, booked_value, priced_visits
--   next     the nearest confirmed/pending booking still ahead, or null
--   services up to 5 services / classes by number of VISITS that included
--            them (a count, never money — see lib/providerStats decision #5)
--   history  50 bookings from p_history_offset, newest first, every status,
--            each with its notes
--   history_total  how many bookings there are in all
--   packages, reviews  only for an account ('u:' key); [] otherwise
--
-- SAME PERSON AS THE LIST. Identity is the key of provider_customers()
-- (lib/customerKey), and the same FOLD: for a 'u:' key the card also covers
-- the bookings of every walk-in ('p:') whose 9 digits belong to exactly one
-- registered customer of this branch — this one. So booking_count, visits,
-- cancelled, first/last visit and booked_value equal the row the provider
-- tapped (VERIFY §B T3 compares the two functions directly).
--
-- VISIT, "in the past", the Israeli clock: exactly as 20261130000001.
--
-- MONEY. bookings.total_price is NUMERIC on the live databases (the repo's
-- first migration says integer). booked_value is returned as it sums —
-- numeric, never rounded here — with priced_visits = visits whose
-- total_price > 0, so the app computes the average over priced visits only
-- (ruling 2026-11-30) and rounds for display. It is the value BOOKED, not
-- money collected.
--
-- NOTES. history carries customer_notes (written by the customer), guest_notes
-- (the provider's note on a walk-in) and treatment_notes. treatment_notes is
-- returned ONLY while the branch has treatment_notes_enabled (ruling) — NULL
-- otherwise, decided here, not in the app.
--
-- WHO MAY CALL IT, AND WHAT THEY GET
--   SECURITY INVOKER — every table is read under the CALLER's row-level
--   security; no access is added. On top of that the function answers only
--   the OWNER of the branch:
--       provider_profiles.id = p_provider_id AND user_id = auth.uid()
--   Without that test a CUSTOMER could call it for their own key — they can
--   read their own bookings under RLS — and receive the provider's private
--   notes and their own "booked value". With it they get NULL, as does
--   another owner, an admin who is not the owner, and anyone for a key with
--   no bookings. anon cannot execute it at all.
--   profiles: read under "own row, admin, or is_my_customer" (20261117000009),
--   and only for user_ids that have a booking at this branch — the booking
--   relationship that policy grants to its owner.
--   provider_services / provider_class_schedule / customer_packages /
--   package_templates / reviews: the owner's existing policies.
--
-- COST. One pass over the branch's bookings (the provider_id index), as
-- provider_customers() does, then the customer's own rows. A few
-- milliseconds at PROD's size (the largest branch has ~1,300 bookings).
--
-- DELIBERATELY NOT TOUCHED: every table, column, index, policy and trigger,
-- and every other function. No data is written.

BEGIN;

CREATE OR REPLACE FUNCTION public.provider_customer_card(
  p_provider_id    uuid,
  p_key            text,
  p_history_offset integer DEFAULT 0
)
RETURNS jsonb
LANGUAGE sql
STABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  WITH branch AS (
    -- The caller must OWN the branch. No row here → every CTE below is empty
    -- and the function returns NULL.
    SELECT pp.id, COALESCE(pp.treatment_notes_enabled, false) AS notes_on
    FROM public.provider_profiles pp
    WHERE pp.id = p_provider_id
      AND pp.user_id = (SELECT auth.uid())
  ),
  clock AS (
    SELECT (now() AT TIME ZONE 'Asia/Jerusalem')::date             AS today,
           to_char(now() AT TIME ZONE 'Asia/Jerusalem', 'HH24:MI') AS hhmm
  ),
  b AS (
    SELECT bk.id, bk.user_id, bk.linked_user_id, bk.customer_name, bk.customer_phone,
           bk.booking_date, bk.booking_time, bk.status, bk.total_price,
           bk.service_ids::text[] AS service_ids, bk.class_schedule_id,
           bk.treatment_notes, bk.customer_notes, bk.guest_notes
    FROM public.bookings bk
    JOIN branch ON branch.id = bk.provider_id
  ),
  prof AS (
    SELECT DISTINCT ON (pr.user_id) pr.user_id, pr.display_name, pr.phone
    FROM public.profiles pr
    WHERE pr.user_id = ANY (ARRAY(SELECT DISTINCT user_id FROM b WHERE user_id IS NOT NULL))
  ),
  -- Identity: the same expressions as provider_customers().
  keyed AS (
    SELECT
      b.*,
      CASE
        WHEN COALESCE(b.user_id, b.linked_user_id) IS NOT NULL
          THEN 'u:' || COALESCE(b.user_id, b.linked_user_id)::text
        WHEN length(regexp_replace(COALESCE(b.customer_phone, ''), '[^0-9]', '', 'g')) >= 9
          THEN 'p:' || right(regexp_replace(b.customer_phone, '[^0-9]', '', 'g'), 9)
        ELSE 'w:' || b.id::text
      END                                          AS key,
      COALESCE(prof.display_name, b.customer_name) AS name,
      COALESCE(prof.phone, b.customer_phone)       AS phone,
      (b.booking_date < clock.today
       OR (b.booking_date = clock.today AND left(b.booking_time, 5) <= clock.hhmm)) AS is_past
    FROM b
    CROSS JOIN clock
    LEFT JOIN prof ON prof.user_id = b.user_id
  ),
  -- The fold: the same rule as provider_customers().
  account_phones AS (
    SELECT DISTINCT key, right(regexp_replace(phone, '[^0-9]', '', 'g'), 9) AS phone9
    FROM keyed
    WHERE key LIKE 'u:%'
      AND length(regexp_replace(COALESCE(phone, ''), '[^0-9]', '', 'g')) >= 9
  ),
  fold AS (
    SELECT phone9, min(key) AS into_key
    FROM account_phones
    GROUP BY phone9
    HAVING count(*) = 1
  ),
  -- This customer's bookings: their own key, plus the walk-ins folded into it.
  mine AS (
    SELECT k.*, (k.status = 'confirmed' AND k.is_past) AS is_visit
    FROM keyed k
    WHERE k.key = p_key
       OR (p_key LIKE 'u:%'
           AND k.key LIKE 'p:%'
           AND EXISTS (SELECT 1 FROM fold f
                       WHERE f.phone9 = substr(k.key, 3) AND f.into_key = p_key))
  ),
  -- Name and phone: from the customer's OWN key (the account's, not a folded
  -- walk-in's spelling), chosen as provider_customers() chooses them.
  ident AS (
    SELECT
      COALESCE((array_agg(name ORDER BY id) FILTER (WHERE name <> ''))[1],
               (array_agg(name ORDER BY id))[1])   AS name,
      COALESCE((array_agg(phone ORDER BY id) FILTER (WHERE phone <> ''))[1],
               (array_agg(phone ORDER BY id))[1])  AS phone
    FROM mine
    WHERE key = p_key
  ),
  stats AS (
    SELECT
      count(*)::int                                                  AS booking_count,
      (count(*) FILTER (WHERE is_visit))::int                        AS visits,
      (count(*) FILTER (WHERE status = 'cancelled'))::int            AS cancelled,
      min(booking_date) FILTER (WHERE is_visit)                      AS first_visit,
      max(booking_date) FILTER (WHERE is_visit)                      AS last_past_visit,
      COALESCE(sum(total_price) FILTER (WHERE is_visit), 0)          AS booked_value,
      (count(*) FILTER (WHERE is_visit AND total_price > 0))::int    AS priced_visits
    FROM mine
  ),
  svc AS (
    SELECT s.id::text AS id, s.name
    FROM public.provider_services s
    JOIN branch ON branch.id = s.provider_id
  ),
  cls AS (
    SELECT c.id, c.class_name
    FROM public.provider_class_schedule c
    WHERE c.id = ANY (ARRAY(SELECT DISTINCT class_schedule_id FROM mine WHERE class_schedule_id IS NOT NULL))
  ),
  -- One row per booking, ready to show.
  shown AS (
    SELECT
      m.id, m.booking_date, m.booking_time, m.status, m.is_past, m.total_price,
      COALESCE((SELECT jsonb_agg(svc.name ORDER BY u.ord)
                FROM unnest(m.service_ids) WITH ORDINALITY AS u(sid, ord)
                JOIN svc ON svc.id = u.sid), '[]'::jsonb)            AS service_names,
      cls.class_name,
      CASE WHEN (SELECT notes_on FROM branch) THEN NULLIF(btrim(m.treatment_notes), '') END AS treatment_notes,
      NULLIF(btrim(m.customer_notes), '')                            AS customer_notes,
      NULLIF(btrim(m.guest_notes), '')                               AS guest_notes
    FROM mine m
    LEFT JOIN cls ON cls.id = m.class_schedule_id
  ),
  nxt AS (
    SELECT to_jsonb(s) AS j
    FROM shown s
    WHERE s.status IN ('confirmed', 'pending') AND NOT s.is_past
    ORDER BY s.booking_date, s.booking_time, s.id
    LIMIT 1
  ),
  hist AS (
    SELECT s.*
    FROM shown s
    ORDER BY s.booking_date DESC, s.booking_time DESC, s.id
    OFFSET GREATEST(COALESCE(p_history_offset, 0), 0)
    LIMIT 50
  ),
  -- What this customer comes for: services and classes, by visits.
  fav AS (
    SELECT x.name, count(*)::int AS visits
    FROM (
      SELECT svc.name
      FROM mine m
      CROSS JOIN LATERAL unnest(m.service_ids) AS u(sid)
      JOIN svc ON svc.id = u.sid
      WHERE m.is_visit
      UNION ALL
      SELECT cls.class_name
      FROM mine m
      JOIN cls ON cls.id = m.class_schedule_id
      WHERE m.is_visit
    ) x
    GROUP BY x.name
    ORDER BY count(*) DESC, x.name
    LIMIT 5
  ),
  pkg AS (
    SELECT cp.id, cp.status, cp.entries_remaining, cp.total_entries,
           cp.purchased_at, cp.expires_at, pt.name AS template_name
    FROM public.customer_packages cp
    JOIN branch ON branch.id = cp.provider_id
    LEFT JOIN public.package_templates pt ON pt.id = cp.template_id
    WHERE p_key LIKE 'u:%'
      AND cp.customer_id::text = substr(p_key, 3)
  ),
  rev AS (
    SELECT r.id, r.rating, NULLIF(btrim(r.comment), '') AS comment, r.created_at
    FROM public.reviews r
    JOIN branch ON branch.id = r.provider_id
    WHERE p_key LIKE 'u:%'
      AND r.user_id::text = substr(p_key, 3)
  )
  SELECT CASE
    WHEN (SELECT booking_count FROM stats) > 0 THEN
      jsonb_build_object(
        'key',                     p_key,
        'name',                    (SELECT name FROM ident),
        'phone',                   (SELECT phone FROM ident),
        'treatment_notes_enabled', (SELECT notes_on FROM branch),
        'stats',                   (SELECT to_jsonb(stats) FROM stats),
        'next',                    (SELECT j FROM nxt),
        'services',                COALESCE((SELECT jsonb_agg(to_jsonb(fav) ORDER BY fav.visits DESC, fav.name) FROM fav), '[]'::jsonb),
        'history',                 COALESCE((SELECT jsonb_agg(to_jsonb(hist) ORDER BY hist.booking_date DESC, hist.booking_time DESC, hist.id) FROM hist), '[]'::jsonb),
        'history_total',           (SELECT booking_count FROM stats),
        'packages',                COALESCE((SELECT jsonb_agg(to_jsonb(pkg) ORDER BY pkg.purchased_at DESC NULLS LAST) FROM pkg), '[]'::jsonb),
        'reviews',                 COALESCE((SELECT jsonb_agg(to_jsonb(rev) ORDER BY rev.created_at DESC) FROM rev), '[]'::jsonb)
      )
  END;
$fn$;

COMMENT ON FUNCTION public.provider_customer_card(uuid, text, integer) IS
  'One customer''s card for the OWNER of the branch: identity, visit stats, next booking, favourite services, 50 bookings of history from an offset (with notes; treatment_notes only while the branch enables them), packages and reviews. Same key and fold as provider_customers(). SECURITY INVOKER plus an ownership test (provider_profiles.user_id = auth.uid()): anyone else — a customer asking for their own key included — gets NULL.';

-- PUBLIC, anon and authenticated BY NAME (a named default grant survives a
-- revoke from PUBLIC), then only the role that calls it: the signed-in app.
REVOKE ALL ON FUNCTION public.provider_customer_card(uuid, text, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.provider_customer_card(uuid, text, integer) TO authenticated;

COMMIT;
