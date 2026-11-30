-- VERIFY for 20261130000002_provider_customer_card.sql
-- DEV first, then PROD.
--
-- HOW TO RUN. The SQL editor shows only the LAST statement's result, so run
-- ONE block at a time. Every block is a single statement; none ends on
-- ROLLBACK.
--   §0   catalog SELECTs — read-only, DEV and PROD, BEFORE applying.
--   §A   catalog SELECT — read-only, DEV and PROD, AFTER applying.
--   §B1  ONE DO block, read-only, DEV and PROD, with REAL users.
--        Ends in an ERROR on purpose: "PASS: …" or "FAIL Tn: …".
--   §B2  ONE DO block, DEV ONLY. Builds its own fixtures; the final exception
--        rolls everything back. "PASS: …" or "FAIL Tn: …".
--   §E   rollback.
--
-- ORDER: §0 → apply 20261130000002 → §A → §B1 → §B2 (DEV).


-- ── §0 BEFORE applying — the LIVE database, not the repo ──────────────────

-- 0a. The name is free. Expect ZERO rows.
SELECT p.oid::regprocedure AS function
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public' AND p.proname = 'provider_customer_card';

-- 0b. 20261130000001 is applied (the list reports the fold). Expect: true.
SELECT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
               WHERE n.nspname = 'public' AND p.proname = 'provider_customers'
                 AND p.prosrc LIKE '%fold_into%') AS list_reports_fold;

-- 0c. Every column the function reads that 20261130000001 did not already
--     use. Expect 25 rows, every one found = true.
--     Any found = false: do NOT apply — the function would not compile.
--     Types to glance at:
--       bookings.service_ids       ARRAY, udt_name _uuid (the function works
--                                  with _text too; §B2's fixtures assume _uuid)
--       bookings.class_schedule_id uuid, provider_class_schedule.id uuid
--       bookings.total_price       numeric (or integer)
SELECT w.tbl, w.col, (c.column_name IS NOT NULL) AS found, c.data_type, c.udt_name
FROM (VALUES
        ('bookings', 'service_ids'), ('bookings', 'class_schedule_id'),
        ('bookings', 'treatment_notes'), ('bookings', 'customer_notes'), ('bookings', 'guest_notes'),
        ('provider_profiles', 'user_id'), ('provider_profiles', 'treatment_notes_enabled'),
        ('provider_services', 'id'), ('provider_services', 'provider_id'), ('provider_services', 'name'),
        ('provider_class_schedule', 'id'), ('provider_class_schedule', 'class_name'),
        ('customer_packages', 'id'), ('customer_packages', 'customer_id'), ('customer_packages', 'provider_id'),
        ('customer_packages', 'template_id'), ('customer_packages', 'status'),
        ('customer_packages', 'entries_remaining'), ('customer_packages', 'total_entries'),
        ('customer_packages', 'purchased_at'), ('customer_packages', 'expires_at'),
        ('package_templates', 'name'),
        ('reviews', 'rating'), ('reviews', 'comment'), ('reviews', 'created_at')
     ) AS w(tbl, col)
LEFT JOIN information_schema.columns c
       ON c.table_schema = 'public' AND c.table_name = w.tbl AND c.column_name = w.col
ORDER BY w.tbl, w.col;


-- ── §A AFTER applying ─────────────────────────────────────────────────────

-- A1. The function. Expect ONE row:
--       args p_provider_id uuid, p_key text, p_history_offset integer
--       result jsonb   secdef false (SECURITY INVOKER)   volatility s
--       config {"search_path=public, pg_temp"}
--       anon_exec false   auth_exec true   public_exec false
--       service_exec true (Supabase's default grant; this migration neither
--       uses nor touches it — tell me if it is false, nothing breaks)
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
WHERE n.nspname = 'public' AND p.proname = 'provider_customer_card';


-- ── §B1 BEHAVIOUR WITH REAL USERS, read-only — DEV and PROD ───────────────
--     ONE DO block. It only reads, and ends in an exception on purpose:
--       ERROR: PASS: …      -> every test passed (the text carries the numbers)
--       ERROR: FAIL Tn: …   -> that test failed
--     It picks the branch with the most bookings and its owner, then:
--     T1 AS THE OWNER, for EVERY customer the new list shows for that branch
--        (walk-ins folded into their account, as the app does): the card's
--        booking_count, visits, cancelled, first_visit and last_past_visit
--        equal the list's, and booked_value agrees to the rounding the list
--        applies. This is "the card matches the row I tapped", for all of
--        them. It also checks history_total = booking_count and that at most
--        50 history rows come back.
--     T2 the first and second pages of the busiest customer's history do not
--        overlap, and together cover min(100, total) bookings.
--     T3 another owner (any other branch's owner), asking for the same
--        branch and key, gets NULL.
--     T4 a registered CUSTOMER of that branch, asking for their own key,
--        gets NULL.
--     T5 anon cannot execute the function.
--     (On a database without a second owner / a registered customer the test
--     is reported as "skipped" inside the PASS text.)
--     If T1 fails on booking_count for ONE customer only, re-run once: a
--     booking created during the run, or the clock crossing an appointment's
--     minute between the two calls, moves one number.
DO $b1$
DECLARE
  v_pid     uuid;
  v_owner   uuid;
  v_other   uuid;
  v_cust    uuid;
  v_row     record;
  v_card    jsonb;
  v_n       integer := 0;
  v_folded  integer := 0;
  v_big_key text;
  v_big_n   integer := 0;
  v_p1      jsonb;
  v_p2      jsonb;
  v_denied  boolean := false;
  v_note    text := '';
BEGIN
  SELECT pp.id, pp.user_id INTO v_pid, v_owner
  FROM public.provider_profiles pp
  JOIN public.bookings b ON b.provider_id = pp.id
  GROUP BY pp.id, pp.user_id
  ORDER BY count(*) DESC
  LIMIT 1;
  IF v_pid IS NULL THEN
    RAISE EXCEPTION 'PASS: nothing to test — no bookings on this database';
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_owner::text, true);
  SET LOCAL ROLE authenticated;

  -- T1: the list, folded as the app folds it, against the card.
  FOR v_row IN
    WITH l AS (
      SELECT e FROM jsonb_array_elements(public.provider_customers(v_pid)) e
    )
    SELECT t.e->>'key' AS key,
           count(*) - 1                                                   AS folded,
           sum((x.e->>'booking_count')::int)                              AS booking_count,
           sum((x.e->>'visits')::int)                                     AS visits,
           sum((x.e->>'cancelled')::int)                                  AS cancelled,
           min((x.e->>'first_visit')::date)                               AS first_visit,
           max((x.e->>'last_past_visit')::date)                           AS last_past_visit,
           sum((x.e->>'booked_value')::numeric)                           AS booked_value
    FROM l t
    JOIN l x ON x.e->>'key' = t.e->>'key' OR x.e->>'fold_into' = t.e->>'key'
    WHERE t.e->>'fold_into' IS NULL
    GROUP BY t.e->>'key'
  LOOP
    v_card := public.provider_customer_card(v_pid, v_row.key);
    IF v_card IS NULL THEN
      RESET ROLE; RAISE EXCEPTION 'FAIL T1: the owner gets NULL for customer % of branch %', v_row.key, v_pid;
    END IF;
    IF (v_card->'stats'->>'booking_count')::int <> v_row.booking_count
       OR (v_card->'stats'->>'visits')::int <> v_row.visits
       OR (v_card->'stats'->>'cancelled')::int <> v_row.cancelled
       OR (v_card->'stats'->>'first_visit')::date IS DISTINCT FROM v_row.first_visit
       OR (v_card->'stats'->>'last_past_visit')::date IS DISTINCT FROM v_row.last_past_visit
       OR abs((v_card->'stats'->>'booked_value')::numeric - v_row.booked_value) > 0.5 * (v_row.folded + 1) THEN
      RESET ROLE;
      RAISE EXCEPTION 'FAIL T1: card and list disagree for % — card stats %, list: bookings % visits % cancelled % first % last % value %',
        v_row.key, v_card->'stats', v_row.booking_count, v_row.visits, v_row.cancelled,
        v_row.first_visit, v_row.last_past_visit, v_row.booked_value;
    END IF;
    IF (v_card->>'history_total')::int <> v_row.booking_count
       OR jsonb_array_length(v_card->'history') <> LEAST(v_row.booking_count, 50) THEN
      RESET ROLE;
      RAISE EXCEPTION 'FAIL T1: history of % — total %, rows %, bookings %',
        v_row.key, v_card->>'history_total', jsonb_array_length(v_card->'history'), v_row.booking_count;
    END IF;
    v_n := v_n + 1;
    v_folded := v_folded + v_row.folded;
    IF v_row.booking_count > v_big_n THEN
      v_big_n := v_row.booking_count;
      v_big_key := v_row.key;
    END IF;
  END LOOP;
  v_note := format(' the owner''s card matches the list for all %s customers (%s walk-ins folded in);', v_n, v_folded);

  -- T2: paging.
  v_p1 := public.provider_customer_card(v_pid, v_big_key, 0)->'history';
  v_p2 := COALESCE(public.provider_customer_card(v_pid, v_big_key, 50)->'history', '[]'::jsonb);
  RESET ROLE;
  IF EXISTS (SELECT 1 FROM jsonb_array_elements(v_p1) a JOIN jsonb_array_elements(v_p2) b ON a->>'id' = b->>'id')
     OR jsonb_array_length(v_p1) + jsonb_array_length(v_p2) <> LEAST(v_big_n, 100) THEN
    RAISE EXCEPTION 'FAIL T2: history pages of % (% bookings): page 1 has %, page 2 has %, or they overlap',
      v_big_key, v_big_n, jsonb_array_length(v_p1), jsonb_array_length(v_p2);
  END IF;
  v_note := v_note || format(' paging ok on a customer with %s bookings;', v_big_n);

  -- T3: another owner.
  SELECT pp.user_id INTO v_other FROM public.provider_profiles pp WHERE pp.user_id <> v_owner LIMIT 1;
  IF v_other IS NULL THEN
    v_note := v_note || ' [T3 skipped: no second owner here]';
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_other::text, true);
    SET LOCAL ROLE authenticated;
    v_card := public.provider_customer_card(v_pid, v_big_key);
    RESET ROLE;
    IF v_card IS NOT NULL THEN
      RAISE EXCEPTION 'FAIL T3: another owner gets a card for % of branch %', v_big_key, v_pid;
    END IF;
    v_note := v_note || ' another owner gets nothing;';
  END IF;

  -- T4: a customer, for themselves.
  SELECT b.user_id INTO v_cust
  FROM public.bookings b
  WHERE b.provider_id = v_pid AND b.user_id IS NOT NULL
    AND NOT EXISTS (SELECT 1 FROM public.provider_profiles pp WHERE pp.user_id = b.user_id)
    AND NOT EXISTS (SELECT 1 FROM public.user_roles r WHERE r.user_id = b.user_id AND r.role::text = 'admin')
  LIMIT 1;
  IF v_cust IS NULL THEN
    v_note := v_note || ' [T4 skipped: no registered customer at this branch]';
  ELSE
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_cust, 'role', 'authenticated')::text, true);
    PERFORM set_config('request.jwt.claim.sub', v_cust::text, true);
    SET LOCAL ROLE authenticated;
    v_card := public.provider_customer_card(v_pid, 'u:' || v_cust::text);
    RESET ROLE;
    IF v_card IS NOT NULL THEN
      RAISE EXCEPTION 'FAIL T4: a customer gets their own card (it carries the provider''s notes)';
    END IF;
    v_note := v_note || ' a customer gets nothing for themselves;';
  END IF;

  -- T5: anon.
  BEGIN
    SET LOCAL ROLE anon;
    PERFORM public.provider_customer_card(v_pid, v_big_key);
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  RESET ROLE;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL T5: anon can execute provider_customer_card';
  END IF;

  RAISE EXCEPTION 'PASS:% anon refused', v_note;
END;
$b1$;


-- ── §B2 BEHAVIOUR WITH FIXTURES — DEV ONLY ────────────────────────────────
--     ONE DO block. It builds its own world and the final exception rolls
--     ALL of it back:
--       owner 1 with one branch (treatment notes ON), owner 2 with one;
--       two services; account A (profile phone +972 50 222 0001) with six
--       app bookings; a walk-in typed 050-222-0001 (A's phone, other
--       format) and a walk-in typed 050-222-0003 (nobody's); a package and
--       a review of A at the branch.
--     Triggers and foreign keys are off for the fixtures
--     (session_replication_role = replica, local to this block), which also
--     keeps the walk-ins UNLINKED. Row-level security stays ON.
--     The fixtures write bookings.service_ids as uuid[] (what 0c shows as
--     udt_name _uuid). If 0c showed _text, tell me before running this block.
--       ERROR: PASS: …      -> all tests passed
--       ERROR: FAIL Tn: …   -> that test failed
--     T1  the owner gets A's card: A's profile name and phone
--     T2  stats INCLUDE the folded walk-in: booking_count 7, visits 4,
--         cancelled 1, first_visit, last_past_visit
--     T3  money stays numeric: booked_value 180.5 (100 + 0 + 50.5 + 30),
--         priced_visits 3 — the cancelled 999 and the future booking are
--         not in it
--     T4  next = the future booking, with its service name
--     T5  services: Cut ×3, Beard ×1 — visits only: the cancelled, the
--         pending and the future booking are not counted
--     T6  history: 7 rows, newest first, total 7; offset 5 → 2 rows;
--         offset 50 → 0 rows
--     T7  notes: the treatment note, the customer's note and the walk-in
--         note each come back on their own booking
--     T8  with treatment notes switched OFF, treatment_notes is null on
--         every row and the other two notes are still there
--     T9  packages 1, reviews 1 for the account
--     T10 the unfolded walk-in has its own card: 1 booking, no packages,
--         no reviews; the FOLDED walk-in's own key still answers (1 booking)
--     T11 a key with no bookings → NULL
--     T12 owner 2 → NULL for A at branch 1
--     T13 customer A, for their own key → NULL
--     T14 anon cannot execute
DO $b2$
DECLARE
  v_owner1 uuid := gen_random_uuid();   v_owner2 uuid := gen_random_uuid();
  v_br1    uuid := gen_random_uuid();   v_br2    uuid := gen_random_uuid();
  v_a      uuid := gen_random_uuid();
  v_cut    uuid := gen_random_uuid();   v_beard  uuid := gen_random_uuid();
  v_today  date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_key    text;
  v_card   jsonb;
  v_h      jsonb;
  v_denied boolean := false;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
                 WHERE n.nspname = 'public' AND p.proname = 'provider_customer_card') THEN
    RAISE EXCEPTION 'FAIL T0: provider_customer_card does not exist — apply 20261130000002 first';
  END IF;
  v_key := 'u:' || v_a::text;

  -- Fixtures only: no triggers, no FK checks. RLS is unaffected.
  BEGIN
    SET LOCAL session_replication_role = replica;
  EXCEPTION WHEN insufficient_privilege THEN
    RAISE EXCEPTION 'FAIL T0: this role may not set session_replication_role — tell me, the fixtures need another way in';
  END;

  INSERT INTO public.profiles (user_id, display_name, phone) VALUES
    (v_a, 'CC card A', '+972 50 222 0001'),
    (v_owner1, 'CC card owner 1', NULL),
    (v_owner2, 'CC card owner 2', NULL);

  INSERT INTO public.provider_profiles (id, user_id, business_name, treatment_notes_enabled) VALUES
    (v_br1, v_owner1, 'CC card branch 1', true),
    (v_br2, v_owner2, 'CC card branch 2', false);

  INSERT INTO public.provider_services (id, provider_id, name) VALUES
    (v_cut, v_br1, 'CC Cut'), (v_beard, v_br1, 'CC Beard');

  -- Account A: six bookings.
  INSERT INTO public.bookings (provider_id, user_id, booking_date, booking_time, service_ids, total_price, status,
                               treatment_notes, customer_notes) VALUES
    (v_br1, v_a, v_today - 40, '09:00', ARRAY[v_cut, v_beard], 100,  'confirmed', 'CC treatment note', NULL),
    (v_br1, v_a, v_today - 10, '09:00', ARRAY[v_cut],          0,    'confirmed', NULL, 'CC customer note'),
    (v_br1, v_a, v_today,      '00:00', ARRAY[v_cut],          50.5, 'confirmed', NULL, NULL),
    (v_br1, v_a, v_today - 5,  '09:00', ARRAY[v_cut],          999,  'cancelled', NULL, NULL),
    (v_br1, v_a, v_today - 3,  '09:00', ARRAY[v_cut],          70,   'pending',   NULL, NULL),
    (v_br1, v_a, v_today + 7,  '09:00', ARRAY[v_beard],        80,   'confirmed', NULL, NULL);
  -- Walk-ins (unlinked because triggers are off).
  INSERT INTO public.bookings (provider_id, user_id, booking_date, booking_time, service_ids, total_price, status,
                               customer_name, customer_phone, guest_notes) VALUES
    (v_br1, NULL, v_today - 2, '12:00', '{}', 30, 'confirmed', 'CC walk-in A', '050-222-0001', 'CC walk-in note'),
    (v_br1, NULL, v_today - 2, '14:00', '{}', 30, 'confirmed', 'CC walk-in X', '0502220003',   NULL);

  INSERT INTO public.customer_packages (customer_id, provider_id, template_id, entries_remaining, total_entries)
  VALUES (v_a, v_br1, gen_random_uuid(), 5, 10);
  INSERT INTO public.reviews (provider_id, user_id, rating, comment) VALUES (v_br1, v_a, 5, 'CC review');

  -- ── as owner 1 ───────────────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner1, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_owner1::text, true);
  SET LOCAL ROLE authenticated;
  v_card := public.provider_customer_card(v_br1, v_key);
  RESET ROLE;

  IF v_card IS NULL OR v_card->>'name' <> 'CC card A' OR v_card->>'phone' <> '+972 50 222 0001' THEN
    RAISE EXCEPTION 'FAIL T1: the owner''s card for A — %', v_card;
  END IF;
  IF (v_card->'stats'->>'booking_count')::int <> 7
     OR (v_card->'stats'->>'visits')::int <> 4
     OR (v_card->'stats'->>'cancelled')::int <> 1
     OR (v_card->'stats'->>'first_visit')::date <> v_today - 40
     OR (v_card->'stats'->>'last_past_visit')::date <> v_today THEN
    RAISE EXCEPTION 'FAIL T2: stats with the folded walk-in — got %, want bookings 7, visits 4, cancelled 1, first %, last %',
      v_card->'stats', v_today - 40, v_today;
  END IF;
  IF (v_card->'stats'->>'booked_value')::numeric <> 180.5
     OR (v_card->'stats'->>'priced_visits')::int <> 3 THEN
    RAISE EXCEPTION 'FAIL T3: money — got booked_value % priced_visits %, want 180.5 and 3 (if total_price is INTEGER on this database 50.5 was stored as 51 and 181 is correct — tell me)',
      v_card->'stats'->>'booked_value', v_card->'stats'->>'priced_visits';
  END IF;
  IF (v_card->'next'->>'booking_date')::date <> v_today + 7
     OR v_card->'next'->'service_names' <> '["CC Beard"]'::jsonb THEN
    RAISE EXCEPTION 'FAIL T4: next booking — %', v_card->'next';
  END IF;
  IF v_card->'services' <> '[{"name": "CC Cut", "visits": 3}, {"name": "CC Beard", "visits": 1}]'::jsonb THEN
    RAISE EXCEPTION 'FAIL T5: favourite services — %', v_card->'services';
  END IF;

  v_h := v_card->'history';
  IF jsonb_array_length(v_h) <> 7 OR (v_card->>'history_total')::int <> 7
     OR (v_h->0->>'booking_date')::date <> v_today + 7
     OR (v_h->6->>'booking_date')::date <> v_today - 40 THEN
    RAISE EXCEPTION 'FAIL T6: history order/size — %', v_h;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_h) e
                 WHERE e->>'treatment_notes' = 'CC treatment note'
                   AND e->'service_names' = '["CC Cut", "CC Beard"]'::jsonb)
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_h) e WHERE e->>'customer_notes' = 'CC customer note')
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_h) e WHERE e->>'guest_notes' = 'CC walk-in note') THEN
    RAISE EXCEPTION 'FAIL T7: notes — %', v_h;
  END IF;
  IF jsonb_array_length(v_card->'packages') <> 1 OR jsonb_array_length(v_card->'reviews') <> 1
     OR (v_card->'packages'->0->>'entries_remaining')::int <> 5
     OR v_card->'reviews'->0->>'comment' <> 'CC review' THEN
    RAISE EXCEPTION 'FAIL T9: packages % reviews %', v_card->'packages', v_card->'reviews';
  END IF;

  SET LOCAL ROLE authenticated;
  IF jsonb_array_length(public.provider_customer_card(v_br1, v_key, 5)->'history') <> 2
     OR jsonb_array_length(public.provider_customer_card(v_br1, v_key, 50)->'history') <> 0 THEN
    RESET ROLE; RAISE EXCEPTION 'FAIL T6: history paging (offset 5 should give 2 rows, offset 50 none)';
  END IF;

  v_card := public.provider_customer_card(v_br1, 'p:502220003');
  IF v_card IS NULL OR (v_card->'stats'->>'booking_count')::int <> 1 OR v_card->>'name' <> 'CC walk-in X'
     OR jsonb_array_length(v_card->'packages') <> 0 OR jsonb_array_length(v_card->'reviews') <> 0 THEN
    RESET ROLE; RAISE EXCEPTION 'FAIL T10: the unfolded walk-in''s card — %', v_card;
  END IF;
  v_card := public.provider_customer_card(v_br1, 'p:502220001');
  IF v_card IS NULL OR (v_card->'stats'->>'booking_count')::int <> 1 THEN
    RESET ROLE; RAISE EXCEPTION 'FAIL T10: the folded walk-in''s own key — %', v_card;
  END IF;

  IF public.provider_customer_card(v_br1, 'u:' || gen_random_uuid()::text) IS NOT NULL
     OR public.provider_customer_card(v_br1, 'nonsense') IS NOT NULL THEN
    RESET ROLE; RAISE EXCEPTION 'FAIL T11: a key with no bookings should give NULL';
  END IF;
  RESET ROLE;

  -- T8: treatment notes off.
  UPDATE public.provider_profiles SET treatment_notes_enabled = false WHERE id = v_br1;
  SET LOCAL ROLE authenticated;
  v_card := public.provider_customer_card(v_br1, v_key);
  RESET ROLE;
  IF (v_card->>'treatment_notes_enabled')::boolean
     OR EXISTS (SELECT 1 FROM jsonb_array_elements(v_card->'history') e WHERE e->>'treatment_notes' IS NOT NULL)
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_card->'history') e WHERE e->>'customer_notes' = 'CC customer note')
     OR NOT EXISTS (SELECT 1 FROM jsonb_array_elements(v_card->'history') e WHERE e->>'guest_notes' = 'CC walk-in note') THEN
    RAISE EXCEPTION 'FAIL T8: with treatment notes off — %', v_card->'history';
  END IF;

  -- ── as owner 2 ───────────────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_owner2, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_owner2::text, true);
  SET LOCAL ROLE authenticated;
  v_card := public.provider_customer_card(v_br1, v_key);
  RESET ROLE;
  IF v_card IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL T12: another owner gets A''s card';
  END IF;

  -- ── as customer A ────────────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_a, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_a::text, true);
  SET LOCAL ROLE authenticated;
  v_card := public.provider_customer_card(v_br1, v_key);
  RESET ROLE;
  IF v_card IS NOT NULL THEN
    RAISE EXCEPTION 'FAIL T13: customer A gets their own card — %', v_card;
  END IF;

  -- ── as anon ──────────────────────────────────────────────────────────────
  BEGIN
    SET LOCAL ROLE anon;
    PERFORM public.provider_customer_card(v_br1, v_key);
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  RESET ROLE;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL T14: anon can execute provider_customer_card';
  END IF;

  RAISE EXCEPTION 'PASS: T1–T14 passed; all fixtures rolled back';
END;
$b2$;


-- ── §E ROLLBACK (only if needed; do NOT run as part of verification) ──────
--     Roll the app back first: the card page calls this function.
--
--   DROP FUNCTION IF EXISTS public.provider_customer_card(uuid, text, integer);
