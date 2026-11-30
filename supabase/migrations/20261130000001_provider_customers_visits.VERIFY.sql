-- VERIFY for 20261130000001_provider_customers_visits.sql
-- DEV first, then PROD.
--
-- HOW TO RUN. The SQL editor shows only the LAST statement's result, so run
-- ONE block at a time. Every block is a single statement; none ends on
-- ROLLBACK.
--   §0   catalog + parity SELECTs — read-only, DEV and PROD, BEFORE applying.
--        KEEP the output of 0c and 0d.
--   §A   read-only, DEV and PROD, AFTER applying.
--   §B   ONE DO block, DEV ONLY. Builds its own fixtures; the final exception
--        rolls everything back. Ends in an ERROR on purpose:
--        "PASS: …" or "FAIL Tn: …".
--   §E   rollback.
--
-- ORDER: §0 → apply 20261130000001 → §A → §B (DEV).
-- Run 0c/0d and A2 close together: they fingerprint live data, so a booking
-- created or changed in between changes that ONE provider's row (0d/A2b show
-- which) without anything being wrong.


-- ── §0 BEFORE applying — the LIVE database, not the repo ──────────────────

-- 0a. The function exists as 20261117000001 left it. Expect ONE row:
--       args p_provider_id uuid   result jsonb   secdef false
--       volatility s   anon_exec false   auth_exec true   public_exec false
--     Note service_exec: A1 must show the same value (this migration does
--     not touch service_role).
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS args,
       pg_get_function_result(p.oid)             AS result,
       p.prosecdef                               AS secdef,
       p.provolatile                             AS volatility,
       p.proconfig                               AS config,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
       has_function_privilege('service_role', p.oid, 'EXECUTE')  AS service_exec,
       EXISTS (SELECT 1
               FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
               WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_exec
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'provider_customers';

-- 0b. The three columns the new keys read, with their types. Expect THREE
--     rows, every one found = true:
--       bookings.booking_time  text
--       bookings.status        text
--       bookings.total_price   integer
--     booking_time NOT text (e.g. "time without time zone"): do NOT apply —
--     tell me; left(booking_time, 5) would not compile.
--     total_price numeric instead of integer: tell me too (the sum is cast
--     to int).
SELECT w.col, (c.column_name IS NOT NULL) AS found, c.data_type
FROM (VALUES ('booking_time'), ('status'), ('total_price')) AS w(col)
LEFT JOIN information_schema.columns c
       ON c.table_schema = 'public' AND c.table_name = 'bookings' AND c.column_name = w.col
ORDER BY w.col;

-- 0c. PARITY, one line. The five EXISTING keys of every customer of every
--     provider, fingerprinted. KEEP THIS ROW: A2a must return the same one.
SELECT count(DISTINCT s.provider_id) AS providers,
       count(*)                      AS customers,
       sum(s.booking_count)          AS bookings_counted,
       md5(string_agg(s.provider_id::text || '|' || s.line, E'\n'
                      ORDER BY s.provider_id, s.line)) AS fingerprint
FROM (
  SELECT pp.id AS provider_id,
         (e->>'booking_count')::int AS booking_count,
         concat_ws('|', e->>'key', COALESCE(e->>'name', '∅'), COALESCE(e->>'phone', '∅'),
                   e->>'booking_count', COALESCE(e->>'last_visit', '∅')) AS line
  FROM public.provider_profiles pp
  CROSS JOIN LATERAL jsonb_array_elements(public.provider_customers(pp.id)) e
) s;

-- 0d. PARITY, provider by provider (only needed if 0c and A2a differ: it
--     shows WHICH provider changed). KEEP THIS OUTPUT too.
SELECT s.provider_id,
       count(*)             AS customers,
       sum(s.booking_count) AS bookings_counted,
       md5(string_agg(s.line, E'\n' ORDER BY s.line)) AS fingerprint
FROM (
  SELECT pp.id AS provider_id,
         (e->>'booking_count')::int AS booking_count,
         concat_ws('|', e->>'key', COALESCE(e->>'name', '∅'), COALESCE(e->>'phone', '∅'),
                   e->>'booking_count', COALESCE(e->>'last_visit', '∅')) AS line
  FROM public.provider_profiles pp
  CROSS JOIN LATERAL jsonb_array_elements(public.provider_customers(pp.id)) e
) s
GROUP BY s.provider_id
ORDER BY customers DESC, s.provider_id;


-- ── §A AFTER applying ─────────────────────────────────────────────────────

-- A1. The function. Expect ONE row, identical to 0a in every column:
--       secdef false (still SECURITY INVOKER)   volatility s
--       config {"search_path=public, pg_temp"}
--       anon_exec false   auth_exec true   public_exec false
--       service_exec = the value 0a showed
SELECT p.proname,
       pg_get_function_identity_arguments(p.oid) AS args,
       pg_get_function_result(p.oid)             AS result,
       p.prosecdef                               AS secdef,
       p.provolatile                             AS volatility,
       p.proconfig                               AS config,
       has_function_privilege('anon', p.oid, 'EXECUTE')          AS anon_exec,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS auth_exec,
       has_function_privilege('service_role', p.oid, 'EXECUTE')  AS service_exec,
       EXISTS (SELECT 1
               FROM aclexplode(COALESCE(p.proacl, acldefault('f', p.proowner))) a
               WHERE a.grantee = 0 AND a.privilege_type = 'EXECUTE') AS public_exec
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'provider_customers';

-- A2a. PARITY, one line — the SAME statement as 0c. Expect the SAME row:
--      providers, customers, bookings_counted and fingerprint all equal.
--      Equal = no customer appeared or disappeared, and no existing key
--      changed its value, for any provider.
SELECT count(DISTINCT s.provider_id) AS providers,
       count(*)                      AS customers,
       sum(s.booking_count)          AS bookings_counted,
       md5(string_agg(s.provider_id::text || '|' || s.line, E'\n'
                      ORDER BY s.provider_id, s.line)) AS fingerprint
FROM (
  SELECT pp.id AS provider_id,
         (e->>'booking_count')::int AS booking_count,
         concat_ws('|', e->>'key', COALESCE(e->>'name', '∅'), COALESCE(e->>'phone', '∅'),
                   e->>'booking_count', COALESCE(e->>'last_visit', '∅')) AS line
  FROM public.provider_profiles pp
  CROSS JOIN LATERAL jsonb_array_elements(public.provider_customers(pp.id)) e
) s;

-- A2b. PARITY, provider by provider — the SAME statement as 0d. Only needed
--      if A2a differs from 0c: every row must equal its 0d row, except a
--      provider who received or changed a booking in between.
SELECT s.provider_id,
       count(*)             AS customers,
       sum(s.booking_count) AS bookings_counted,
       md5(string_agg(s.line, E'\n' ORDER BY s.line)) AS fingerprint
FROM (
  SELECT pp.id AS provider_id,
         (e->>'booking_count')::int AS booking_count,
         concat_ws('|', e->>'key', COALESCE(e->>'name', '∅'), COALESCE(e->>'phone', '∅'),
                   e->>'booking_count', COALESCE(e->>'last_visit', '∅')) AS line
  FROM public.provider_profiles pp
  CROSS JOIN LATERAL jsonb_array_elements(public.provider_customers(pp.id)) e
) s
GROUP BY s.provider_id
ORDER BY customers DESC, s.provider_id;

-- A3. The new keys, on real data. Expect ONE row:
--       customers > 0, and EVERY other column = 0.
--     missing_keys        an element without one of the seven new keys
--     visits_gt_bookings  visits or cancelled larger than booking_count
--     visit_dates_wrong   visits and first/last_past_visit disagree (one is
--                         set without the other, or first is after last)
--     past_in_future      a "past" visit dated after today (Israel)
--     next_in_past        next_booking dated before today (Israel)
--     negative_value      booked_value below 0
--     fold_on_non_walkin  fold_into set on an element that is not 'p:'
--     fold_to_missing     fold_into names a key that is not a 'u:' element
--                         of the same provider
SELECT count(*) AS customers,
       count(*) FILTER (WHERE NOT (s.e ?& ARRAY['visits', 'first_visit', 'last_past_visit',
                                                 'next_booking', 'cancelled', 'booked_value',
                                                 'fold_into']))                          AS missing_keys,
       count(*) FILTER (WHERE (s.e->>'visits')::int + (s.e->>'cancelled')::int
                              > (s.e->>'booking_count')::int)                           AS visits_gt_bookings,
       count(*) FILTER (WHERE ((s.e->>'visits')::int > 0) <> (s.e->>'last_past_visit' IS NOT NULL)
                           OR ((s.e->>'visits')::int > 0) <> (s.e->>'first_visit' IS NOT NULL)
                           OR (s.e->>'first_visit') > (s.e->>'last_past_visit'))        AS visit_dates_wrong,
       count(*) FILTER (WHERE (s.e->>'last_past_visit')::date
                              > (now() AT TIME ZONE 'Asia/Jerusalem')::date)            AS past_in_future,
       count(*) FILTER (WHERE (s.e->>'next_booking')::date
                              < (now() AT TIME ZONE 'Asia/Jerusalem')::date)            AS next_in_past,
       count(*) FILTER (WHERE (s.e->>'booked_value')::int < 0)                          AS negative_value,
       count(*) FILTER (WHERE s.e->>'fold_into' IS NOT NULL
                          AND s.e->>'key' NOT LIKE 'p:%')                               AS fold_on_non_walkin,
       count(*) FILTER (WHERE s.e->>'fold_into' IS NOT NULL
                          AND NOT (s.e->>'fold_into' LIKE 'u:%'
                                   AND s.keys ? (s.e->>'fold_into')))                   AS fold_to_missing
FROM (
  SELECT e,
         (SELECT jsonb_object_agg(k->>'key', true) FROM jsonb_array_elements(c.list) k) AS keys
  FROM public.provider_profiles pp
  CROSS JOIN LATERAL (SELECT public.provider_customers(pp.id) AS list) c
  CROSS JOIN LATERAL jsonb_array_elements(c.list) e
) s;

-- A4. For information: what the fold will do, per provider (top 15 by size).
--     customers       elements returned (= what an OLD app version lists)
--     folded          walk-in elements the new app merges into an account
--     listed          customers the NEW list shows (customers − folded)
--     with_visits / with_next / cancelled_any — how many carry each new fact
--     No expected values; a provider with customers > 0 and with_visits = 0
--     is worth a look (it would mean no booking of theirs is both confirmed
--     and in the past).
SELECT pp.business_name,
       count(*)                                                    AS customers,
       count(*) FILTER (WHERE e->>'fold_into' IS NOT NULL)         AS folded,
       count(*) FILTER (WHERE e->>'fold_into' IS NULL)             AS listed,
       count(*) FILTER (WHERE (e->>'visits')::int > 0)             AS with_visits,
       count(*) FILTER (WHERE e->>'next_booking' IS NOT NULL)      AS with_next,
       count(*) FILTER (WHERE (e->>'cancelled')::int > 0)          AS cancelled_any
FROM public.provider_profiles pp
CROSS JOIN LATERAL jsonb_array_elements(public.provider_customers(pp.id)) e
GROUP BY pp.id, pp.business_name
ORDER BY customers DESC
LIMIT 15;


-- ── §B BEHAVIOUR WITH FIXTURES — DEV ONLY ─────────────────────────────────
--     ONE DO block. It builds its own world and the final exception rolls
--     ALL of it back:
--       owner 1 with one branch, owner 2 with one branch;
--       account A (profile phone +972 50 111 0001) with app bookings;
--       accounts B and C sharing the phone 050-111-0002;
--       walk-ins typed 050-111-0001 (A's phone, other format), 050-111-0002
--       (the shared phone), 050-111-0003 (nobody's).
--     Triggers and foreign keys are switched off for the fixtures
--     (session_replication_role = replica, local to this block) — that is
--     also what keeps the walk-ins UNLINKED, which is the case under test.
--     Row-level security stays ON.
--       ERROR: PASS: …      -> all tests passed
--       ERROR: FAIL Tn: …   -> that test failed
--     T1  the owner gets 6 elements: A, B, C and the three walk-ins
--     T2  A's existing keys: booking_count 6 (every status), last_visit =
--         the FUTURE booking's date — unchanged meaning
--     T3  A's new keys: visits 3 (two past days + today 00:00), first_visit,
--         last_past_visit = today, next_booking = the future date,
--         cancelled 1, booked_value 150 (the cancelled 999 and the future
--         booking are not counted; a past PENDING booking is not a visit)
--     T4  the walk-in with A's phone in another format: fold_into = A's key
--     T5  the walk-in with the phone two accounts share: fold_into null
--     T6  the walk-in with nobody's phone: fold_into null, visits 1
--     T7  no account element carries fold_into
--     T8  owner 2, asking for owner 1's branch, gets []
--     T9  customer A, asking for the branch, gets exactly their own element
--         and nothing of the walk-ins (as before this migration)
--     T10 anon cannot execute the function
DO $b$
DECLARE
  v_owner1 uuid := gen_random_uuid();   v_owner2 uuid := gen_random_uuid();
  v_br1    uuid := gen_random_uuid();   v_br2    uuid := gen_random_uuid();
  v_a      uuid := gen_random_uuid();   v_b      uuid := gen_random_uuid();
  v_c      uuid := gen_random_uuid();
  v_today  date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_list   jsonb;
  v_e      jsonb;
  v_n      bigint;
  v_denied boolean := false;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public' AND p.proname = 'provider_customers'
                   AND p.prosrc LIKE '%fold_into%') THEN
    RAISE EXCEPTION 'FAIL T0: provider_customers has no fold_into — apply 20261130000001 first';
  END IF;

  -- Fixtures only: no triggers, no FK checks. RLS is unaffected.
  BEGIN
    SET LOCAL session_replication_role = replica;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE EXCEPTION 'FAIL T0: this role may not set session_replication_role — tell me, the fixtures need another way in';
  END;

  INSERT INTO public.profiles (user_id, display_name, phone) VALUES
    (v_a, 'CC verify A', '+972 50 111 0001'),
    (v_b, 'CC verify B', '050-111-0002'),
    (v_c, 'CC verify C', '0501110002'),
    (v_owner1, 'CC owner 1', NULL),
    (v_owner2, 'CC owner 2', NULL);

  INSERT INTO public.provider_profiles (id, user_id, business_name) VALUES
    (v_br1, v_owner1, 'CC verify branch 1'),
    (v_br2, v_owner2, 'CC verify branch 2');

  -- Account A: 6 bookings.
  INSERT INTO public.bookings (provider_id, user_id, booking_date, booking_time, service_ids, total_price, status) VALUES
    (v_br1, v_a, v_today - 40, '09:00',    '{}', 100, 'confirmed'),   -- visit
    (v_br1, v_a, v_today - 10, '09:00:00', '{}', 0,   'confirmed'),   -- visit, unpriced
    (v_br1, v_a, v_today,      '00:00',    '{}', 50,  'confirmed'),   -- visit (today, time has come)
    (v_br1, v_a, v_today - 5,  '09:00',    '{}', 999, 'cancelled'),   -- cancelled
    (v_br1, v_a, v_today - 3,  '09:00',    '{}', 70,  'pending'),     -- past pending: nothing
    (v_br1, v_a, v_today + 7,  '09:00',    '{}', 80,  'confirmed');   -- next
  -- Accounts B and C share a phone.
  INSERT INTO public.bookings (provider_id, user_id, booking_date, booking_time, service_ids, total_price, status) VALUES
    (v_br1, v_b, v_today - 20, '10:00', '{}', 10, 'confirmed'),
    (v_br1, v_c, v_today - 20, '11:00', '{}', 10, 'confirmed');
  -- Walk-ins (user_id NULL; unlinked because triggers are off).
  INSERT INTO public.bookings (provider_id, user_id, booking_date, booking_time, service_ids, total_price, status,
                               customer_name, customer_phone) VALUES
    (v_br1, NULL, v_today - 2,  '12:00', '{}', 30, 'confirmed', 'CC walk-in A', '050-111-0001'),
    (v_br1, NULL, v_today - 2,  '13:00', '{}', 30, 'confirmed', 'CC walk-in BC', '050 111 0002'),
    (v_br1, NULL, v_today - 2,  '14:00', '{}', 30, 'confirmed', 'CC walk-in X', '0501110003');

  -- ── as owner 1 ───────────────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner1, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_owner1::text, true);
  SET LOCAL ROLE authenticated;
  SELECT public.provider_customers(v_br1) INTO v_list;
  RESET ROLE;

  IF jsonb_array_length(v_list) <> 6 THEN
    RAISE EXCEPTION 'FAIL T1: the owner gets % elements, want 6 — %', jsonb_array_length(v_list), v_list;
  END IF;

  SELECT e INTO v_e FROM jsonb_array_elements(v_list) e WHERE e->>'key' = 'u:' || v_a::text;
  IF v_e IS NULL THEN
    RAISE EXCEPTION 'FAIL T2: no element for account A';
  END IF;
  IF (v_e->>'booking_count')::int <> 6 OR (v_e->>'last_visit')::date <> v_today + 7
     OR v_e->>'name' <> 'CC verify A' OR v_e->>'phone' <> '+972 50 111 0001' THEN
    RAISE EXCEPTION 'FAIL T2: A''s existing keys changed — %', v_e;
  END IF;
  IF (v_e->>'visits')::int <> 3
     OR (v_e->>'first_visit')::date <> v_today - 40
     OR (v_e->>'last_past_visit')::date <> v_today
     OR (v_e->>'next_booking')::date <> v_today + 7
     OR (v_e->>'cancelled')::int <> 1
     OR (v_e->>'booked_value')::int <> 150 THEN
    RAISE EXCEPTION 'FAIL T3: A''s new keys — got %, want visits 3, first %, last_past %, next %, cancelled 1, booked_value 150',
      v_e, v_today - 40, v_today, v_today + 7;
  END IF;

  SELECT e INTO v_e FROM jsonb_array_elements(v_list) e WHERE e->>'key' = 'p:501110001';
  IF v_e IS NULL OR v_e->>'fold_into' IS DISTINCT FROM 'u:' || v_a::text THEN
    RAISE EXCEPTION 'FAIL T4: the walk-in with A''s phone should fold into A — %', v_e;
  END IF;

  SELECT e INTO v_e FROM jsonb_array_elements(v_list) e WHERE e->>'key' = 'p:501110002';
  IF v_e IS NULL OR v_e->>'fold_into' IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL T5: the walk-in whose phone two accounts share must not fold — %', v_e;
  END IF;

  SELECT e INTO v_e FROM jsonb_array_elements(v_list) e WHERE e->>'key' = 'p:501110003';
  IF v_e IS NULL OR v_e->>'fold_into' IS NOT NULL OR (v_e->>'visits')::int <> 1 THEN
    RAISE EXCEPTION 'FAIL T6: the walk-in with nobody''s phone — %', v_e;
  END IF;

  SELECT count(*) INTO v_n FROM jsonb_array_elements(v_list) e
  WHERE e->>'key' LIKE 'u:%' AND e->>'fold_into' IS NOT NULL;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'FAIL T7: % account element(s) carry fold_into', v_n;
  END IF;

  -- ── as owner 2 ───────────────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner2, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_owner2::text, true);
  SET LOCAL ROLE authenticated;
  SELECT public.provider_customers(v_br1) INTO v_list;
  RESET ROLE;
  IF jsonb_array_length(v_list) <> 0 THEN
    RAISE EXCEPTION 'FAIL T8: another owner gets % of this branch''s customers, want 0', jsonb_array_length(v_list);
  END IF;

  -- ── as customer A ────────────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_a::text, true);
  SET LOCAL ROLE authenticated;
  SELECT public.provider_customers(v_br1) INTO v_list;
  RESET ROLE;
  IF jsonb_array_length(v_list) <> 1 OR v_list->0->>'key' <> 'u:' || v_a::text THEN
    RAISE EXCEPTION 'FAIL T9: customer A gets % — want exactly their own element', v_list;
  END IF;

  -- ── as anon ──────────────────────────────────────────────────────────────
  BEGIN
    SET LOCAL ROLE anon;
    PERFORM public.provider_customers(v_br1);
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  RESET ROLE;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL T10: anon can execute provider_customers';
  END IF;

  RAISE EXCEPTION 'PASS: T1–T10 passed; all fixtures rolled back';
END;
$b$;


-- ── §E ROLLBACK (only if needed; do NOT run as part of verification) ──────
--     Re-run the CREATE OR REPLACE FUNCTION statement of
--     20261117000001_provider_customers.sql (the five-key definition), then:
--
--   REVOKE ALL ON FUNCTION public.provider_customers(uuid) FROM PUBLIC, anon, authenticated;
--   GRANT EXECUTE ON FUNCTION public.provider_customers(uuid) TO authenticated;
--
--     The new app keeps working against it: the customers are listed, every
--     one with "no visits yet", the filters match nobody and nothing folds.
--     Roll the app back too if that state would last.
