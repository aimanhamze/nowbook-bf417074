-- VERIFY for 20261212000001_restore_booking_rules.sql
-- DEV first, then PROD.
--
-- HOW TO RUN. The SQL editor shows only the LAST statement's result, so run
-- ONE block at a time. Every block is a single statement; none ends on
-- ROLLBACK.
--   §0   catalog SELECTs — read-only, DEV and PROD, BEFORE applying.
--        SAVE the results of 0.3 and 0.4: §A compares against them.
--   §A   catalog SELECTs — read-only, DEV and PROD, AFTER applying.
--   §B   three DO blocks, DEV ONLY (each refuses on PROD). Each builds its own
--        fixtures and ENDS IN AN ERROR on purpose — that is how it rolls
--        back:  "PASS: …" = success,  "FAIL <case>: …" = send it to me,
--        "SETUP: …" = DEV lacks something the test needs, nothing was tested.
--   §R   the two-session race tests, by hand, DEV ONLY.
--   §E   rollback (inside a comment block).
--
-- ORDER: §0 → apply 20261212000001 → §A → §B1, §B2, §B3 → §R.
--
-- md5 values are of prosrc with CR removed, so a paste with Windows line
-- endings compares equal:
--   before  df437a3a10bed417abf71b654353b570
--   after   fb65cd0e3b3ad3614977da91d2d69b54


-- ═════════════════════════════════════════════════════════════════════════════
-- §0  BEFORE applying — read-only
-- ═════════════════════════════════════════════════════════════════════════════

-- 0.1 The live function. Expect md5_no_cr = df437a3a10bed417abf71b654353b570,
--     prosecdef true, proconfig {search_path=public}. Note owner and the three
--     privilege columns: §A.1 must show the same. (A trigger function needs no
--     EXECUTE grant; this migration does not touch grants. If anon or
--     authenticated show true here, that belongs to the EXECUTE-grants ticket.)
SELECT md5(replace(p.prosrc, E'\r', ''))                          AS md5_no_cr,
       p.prosecdef, p.proconfig, p.proowner::regrole              AS owner,
       has_function_privilege('anon', p.oid, 'EXECUTE')           AS anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE')  AS authenticated_can_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE')   AS service_role_can_execute
FROM pg_proc p
WHERE p.oid = 'public.prevent_booking_conflicts()'::regprocedure;

-- 0.2 Its trigger. Expect 1 row, enabled = O, and exactly:
--   CREATE TRIGGER trg_prevent_booking_conflicts BEFORE INSERT OR UPDATE OF
--   provider_id, booking_date, booking_time, service_ids, status, staff_id,
--   duration_override ON public.bookings FOR EACH ROW EXECUTE FUNCTION
--   prevent_booking_conflicts()
SELECT t.tgname, t.tgenabled AS enabled, pg_get_triggerdef(t.oid) AS definition
FROM pg_trigger t
WHERE t.tgrelid = 'public.bookings'::regclass
  AND NOT t.tgisinternal
  AND t.tgfoid = 'public.prevent_booking_conflicts()'::regprocedure;

-- 0.3 FINGERPRINTS — SAVE THIS ROW. §A.3 runs the same query and must return
--     the same row. Expect trigger_count = 15.
--       triggers_md5         every trigger on bookings: name, enabled, definition
--       other_functions_md5  every function those triggers call EXCEPT
--                            prevent_booking_conflicts: body, definer, config
--       policies_md5         every policy on bookings
SELECT
  (SELECT count(*) FROM pg_trigger t
    WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal)        AS trigger_count,
  (SELECT md5(string_agg(t.tgname || '|' || t.tgenabled::text || '|' || pg_get_triggerdef(t.oid),
                         '#' ORDER BY t.tgname))
     FROM pg_trigger t
    WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal)        AS triggers_md5,
  (SELECT md5(string_agg(f.sig || '|' || f.body_md5 || '|' || f.prosecdef::text || '|' || coalesce(f.proconfig::text, ''),
                         '#' ORDER BY f.sig))
     FROM (SELECT DISTINCT p.oid::regprocedure::text AS sig,
                  md5(replace(p.prosrc, E'\r', ''))  AS body_md5,
                  p.prosecdef, p.proconfig
             FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
            WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal
              AND p.oid <> 'public.prevent_booking_conflicts()'::regprocedure) f) AS other_functions_md5,
  (SELECT md5(string_agg(policyname || '|' || cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''),
                         '#' ORDER BY policyname))
     FROM pg_policies WHERE schemaname = 'public' AND tablename = 'bookings')    AS policies_md5;

-- 0.4 The same, one row per trigger — SAVE IT. If 0.3 ever differs after the
--     migration, this shows which trigger or function moved. Expect 15 rows.
SELECT t.tgname, t.tgenabled AS enabled, p.oid::regprocedure::text AS calls,
       md5(replace(p.prosrc, E'\r', '')) AS function_md5, p.prosecdef, p.proconfig,
       md5(pg_get_triggerdef(t.oid)) AS definition_md5
FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal
ORDER BY t.tgname;

-- 0.5 No customer holds two overlapping future bookings at one provider —
--     rows here would be refused by the new guard the next time either is
--     rescheduled or approved. Expect 0 rows.
SELECT x.provider_id, x.user_id, x.booking_date,
       x.id AS booking_a, x.booking_time AS time_a, y.id AS booking_b, y.booking_time AS time_b
FROM public.bookings x
JOIN public.bookings y ON y.provider_id = x.provider_id AND y.booking_date = x.booking_date
                      AND y.user_id = x.user_id AND y.id > x.id
CROSS JOIN LATERAL (SELECT COALESCE(x.duration_override, COALESCE(NULLIF(SUM(s.duration), 0), 30)) AS m
                      FROM public.provider_services s
                     WHERE s.provider_id = x.provider_id AND s.id = ANY(x.service_ids)) dx
CROSS JOIN LATERAL (SELECT COALESCE(y.duration_override, COALESCE(NULLIF(SUM(s.duration), 0), 30)) AS m
                      FROM public.provider_services s
                     WHERE s.provider_id = y.provider_id AND s.id = ANY(y.service_ids)) dy
WHERE x.user_id IS NOT NULL
  AND x.booking_date >= (now() AT TIME ZONE 'Asia/Jerusalem')::date
  AND x.status IN ('confirmed', 'pending') AND y.status IN ('confirmed', 'pending')
  AND x.class_schedule_id IS NULL AND y.class_schedule_id IS NULL
  AND public.booking_time_to_minutes(x.booking_time) < public.booking_time_to_minutes(y.booking_time) + dy.m
  AND public.booking_time_to_minutes(y.booking_time) < public.booking_time_to_minutes(x.booking_time) + dx.m;


-- ═════════════════════════════════════════════════════════════════════════════
-- §A  AFTER applying — read-only
-- ═════════════════════════════════════════════════════════════════════════════

-- A.1 The function. Expect md5_no_cr = fb65cd0e3b3ad3614977da91d2d69b54 — the SAME
--     value on DEV and on PROD — prosecdef true, proconfig {search_path=public},
--     and owner + the three privilege columns exactly as in 0.1.
SELECT md5(replace(p.prosrc, E'\r', ''))                          AS md5_no_cr,
       md5(replace(p.prosrc, E'\r', '')) = 'fb65cd0e3b3ad3614977da91d2d69b54' AS is_repaired_body,
       p.prosecdef, p.proconfig, p.proowner::regrole              AS owner,
       has_function_privilege('anon', p.oid, 'EXECUTE')           AS anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE')  AS authenticated_can_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE')   AS service_role_can_execute
FROM pg_proc p
WHERE p.oid = 'public.prevent_booking_conflicts()'::regprocedure;

-- A.2 The shape of the body. Expect ONE row and every column true.
WITH f AS (
  SELECT replace(p.prosrc, E'\r', '') AS s
  FROM pg_proc p WHERE p.oid = 'public.prevent_booking_conflicts()'::regprocedure
)
SELECT
  (length(s) - length(replace(s, 'pg_advisory_xact_lock', ''))) / length('pg_advisory_xact_lock') = 1  AS exactly_one_lock,
  position('pg_advisory_xact_lock' IN s) > position('NEW.class_schedule_id IS NOT NULL' IN s)
    AND position('pg_advisory_xact_lock' IN s) < position('SELECT COALESCE' IN s)                     AS lock_right_after_early_returns,
  (length(s) - length(replace(s, 'DUPLICATE_USER_BOOKING', ''))) / length('DUPLICATE_USER_BOOKING') = 1 AS exactly_one_same_customer_guard,
  position('DUPLICATE_USER_BOOKING' IN s) > position('pg_advisory_xact_lock' IN s)
    AND position('DUPLICATE_USER_BOOKING' IN s) < position('DUPLICATE_SERVICE_BOOKING' IN s)          AS guard_after_lock_before_duplicate_service,
  split_part(split_part(s, 'IF NEW.user_id IS NOT NULL AND EXISTS', 2), 'DUPLICATE_USER_BOOKING', 1)
    NOT LIKE '%staff_id%'                                                                             AS guard_has_no_staff_id,
  split_part(split_part(s, 'IF NEW.user_id IS NOT NULL AND EXISTS', 2), 'DUPLICATE_USER_BOOKING', 1)
    LIKE '%b.user_id = NEW.user_id%'
    AND split_part(split_part(s, 'IF NEW.user_id IS NOT NULL AND EXISTS', 2), 'DUPLICATE_USER_BOOKING', 1)
    LIKE '%b.class_schedule_id IS NULL%'
    AND s NOT LIKE '%linked_user_id%'                                                                 AS guard_same_user_no_class_no_linked,
  (length(s) - length(replace(s, 'is_parallel', ''))) / length('is_parallel') = 2                     AS is_parallel_read_twice,
  split_part(s, 'GROUP_CLASS_FULL', 1) NOT LIKE '%is_parallel%'
    AND split_part(s, 'BOOKING_CONFLICT', 2) NOT LIKE '%is_parallel%'                                 AS parallel_only_in_final_check,
  (length(s) - length(replace(s, '''23505''', ''))) / length('''23505''') = 2                         AS exactly_two_23505,
  s LIKE '%RAISE EXCEPTION ''DUPLICATE_SERVICE_BOOKING''%USING ERRCODE = ''23505'', HINT = ''overlapping booking for same service'';%'
    AND s LIKE '%RAISE EXCEPTION ''BOOKING_CONFLICT''%USING ERRCODE = ''23505'', HINT = ''time slot overlaps with existing booking'';%' AS both_slot_errors_are_23505,
  s LIKE '%USING HINT = ''group class is at capacity'';%'                                             AS group_full_unchanged
FROM f;

-- A.3 FINGERPRINTS again. Must equal the row saved from 0.3, column for column.
SELECT
  (SELECT count(*) FROM pg_trigger t
    WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal)        AS trigger_count,
  (SELECT md5(string_agg(t.tgname || '|' || t.tgenabled::text || '|' || pg_get_triggerdef(t.oid),
                         '#' ORDER BY t.tgname))
     FROM pg_trigger t
    WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal)        AS triggers_md5,
  (SELECT md5(string_agg(f.sig || '|' || f.body_md5 || '|' || f.prosecdef::text || '|' || coalesce(f.proconfig::text, ''),
                         '#' ORDER BY f.sig))
     FROM (SELECT DISTINCT p.oid::regprocedure::text AS sig,
                  md5(replace(p.prosrc, E'\r', ''))  AS body_md5,
                  p.prosecdef, p.proconfig
             FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
            WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal
              AND p.oid <> 'public.prevent_booking_conflicts()'::regprocedure) f) AS other_functions_md5,
  (SELECT md5(string_agg(policyname || '|' || cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''),
                         '#' ORDER BY policyname))
     FROM pg_policies WHERE schemaname = 'public' AND tablename = 'bookings')    AS policies_md5;

-- A.4 One row per trigger. Must equal 0.4 on every row EXCEPT function_md5 of
--     trg_prevent_booking_conflicts, which is now fb65cd0e3b3ad3614977da91d2d69b54.
SELECT t.tgname, t.tgenabled AS enabled, p.oid::regprocedure::text AS calls,
       md5(replace(p.prosrc, E'\r', '')) AS function_md5, p.prosecdef, p.proconfig,
       md5(pg_get_triggerdef(t.oid)) AS definition_md5
FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal
ORDER BY t.tgname;

-- A.5 The trigger itself. Must equal 0.2.
SELECT t.tgname, t.tgenabled AS enabled, pg_get_triggerdef(t.oid) AS definition
FROM pg_trigger t
WHERE t.tgrelid = 'public.bookings'::regclass
  AND NOT t.tgisinternal
  AND t.tgfoid = 'public.prevent_booking_conflicts()'::regprocedure;


-- ═════════════════════════════════════════════════════════════════════════════
-- §B  BEHAVIOUR TESTS — DEV ONLY, PERSIST NOTHING
-- ═════════════════════════════════════════════════════════════════════════════
-- Triggers ON, row-level security ON. Every booking is written by the real
-- actor under the `authenticated` role with JWT claims: a customer books for
-- themselves, a walk-in is written by the provider's owner, approvals,
-- reschedules, staff changes and duration changes are made by the owner.
-- Every insert sets status explicitly (the column default differs between DEV
-- and PROD). Fixture services and staff are created as the SQL editor; no
-- booking is.
--
-- A result is 'OK' or 'SQLSTATE message', e.g. '23505 BOOKING_CONFLICT'.
--
-- ⚠  EACH BLOCK ALWAYS ENDS IN AN ERROR — that is how it rolls back.
--      "PASS: …" = success.   "FAIL <case>: got …, want …" = send it to me.
--      "SETUP: …" = nothing was tested.
--
-- Nothing to edit. Each block picks the first non-fitness provider with an
-- owner and approval OFF, two customer accounts with no provider/admin role,
-- and free days. To choose the provider, set v_provider.
--
-- NOT COVERED HERE: class bookings (class_schedule_id). The function returns
-- for them before any of the new code, exactly as before; A.2 shows the lock
-- sits after that return.


-- ─────────────────────────────────────────────────────────────────────────────
-- §B1  Parallel a–h, T1–T6, same customer, walk-ins (no staff)
-- ─────────────────────────────────────────────────────────────────────────────
--   a  two DIFFERENT parallel services, two customers, same time → both accepted
--   b  parallel vs NON-parallel, either order                    → second refused, BOOKING_CONFLICT
--   c  two non-parallel services overlapping (= T1, T3)          → second refused, BOOKING_CONFLICT
--      T1 also: customer B cannot read A's row (why SECURITY DEFINER)
--      T2 same service, same time, another customer              → DUPLICATE_SERVICE_BOOKING
--   d  the SAME parallel service, two customers                  → DUPLICATE_SERVICE_BOOKING
--   e  three different parallel services (2 customers + a walk-in)→ all accepted
--   f  group service, capacity 2 (= T6): first accepted; second customer and
--      a walk-in refused DUPLICATE_SERVICE_BOOKING (today's behaviour, unchanged);
--      the SAME customer again → DUPLICATE_USER_BOOKING (the guard runs first)
--   g  same customer, two parallel services                      → DUPLICATE_USER_BOOKING
--   h  same customer, two non-parallel services                  → DUPLICATE_USER_BOOKING
--   walk-ins: two walk-ins + a customer on three parallel services → accepted;
--      two walk-ins non-parallel → BOOKING_CONFLICT; same service → DUPLICATE_SERVICE_BOOKING
--   T4 a free time → accepted.   T5 A cancels, B books that time → accepted
--   same customer: touching but not overlapping → accepted; over their own
--      CANCELLED booking → accepted; overlapping time at ANOTHER provider → accepted
--   SQLSTATE: 23505 on BOOKING_CONFLICT and DUPLICATE_SERVICE_BOOKING, P0001 on
--      DUPLICATE_USER_BOOKING.
DO $verify$
DECLARE
  v_provider uuid := NULL;   -- optional: a DEV provider_profiles.id

  v_today date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_prod boolean := false;
  v_owner uuid; a uuid; b uuid;
  d date;
  v_other uuid; v_other_note text := 'checked';
  p1 uuid; p2 uuid; p3 uuid; n1 uuid; n2 uuid; g uuid; v_osvc uuid;
  v_id uuid; v_status text;
  BC  constant text := '23505 BOOKING_CONFLICT';
  DS  constant text := '23505 DUPLICATE_SERVICE_BOOKING';
  DU  constant text := 'P0001 DUPLICATE_USER_BOOKING';
BEGIN
  -- ── DEV ONLY ───────────────────────────────────────────────────────────────
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM cron.job WHERE command LIKE '%aqlcjjrgsxispdjwrnqf%')$q$
      INTO v_prod;
  END IF;
  IF v_prod THEN
    RAISE EXCEPTION 'SETUP: this is PROD (a cron job here calls aqlcjjrgsxispdjwrnqf) — §B is DEV ONLY, nothing was run';
  END IF;
  IF coalesce((SELECT pg_get_expr(ad.adbin, ad.adrelid)
                 FROM pg_attribute att
                 JOIN pg_attrdef ad ON ad.adrelid = att.attrelid AND ad.adnum = att.attnum
                WHERE att.attrelid = 'public.bookings'::regclass AND att.attname = 'status'), '') LIKE '%confirmed%' THEN
    RAISE EXCEPTION 'SETUP: bookings.status defaults to confirmed here — that is PROD, not DEV. §B is DEV ONLY, nothing was run';
  END IF;

  -- ── The conditions the test is only valid under ────────────────────────────
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p
       WHERE p.oid = 'public.prevent_booking_conflicts()'::regprocedure) <> 'fb65cd0e3b3ad3614977da91d2d69b54' THEN
    RAISE EXCEPTION 'SETUP: the repaired body is not live — apply 20261212000001 first';
  END IF;
  IF current_setting('session_replication_role') <> 'origin' THEN
    RAISE EXCEPTION 'SETUP: session_replication_role is %, must be origin (triggers would not fire)', current_setting('session_replication_role');
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.bookings'::regclass) THEN
    RAISE EXCEPTION 'SETUP: row-level security is not enabled on public.bookings';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = 'public.bookings'::regclass AND t.tgname = 'trg_prevent_booking_conflicts'
                    AND t.tgenabled = 'O') THEN
    RAISE EXCEPTION 'SETUP: trg_prevent_booking_conflicts is missing or not enabled on public.bookings';
  END IF;
  IF (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'SETUP: role authenticated bypasses RLS on this database';
  END IF;

  -- ── Helpers, dropped with the rollback ─────────────────────────────────────
  -- JWT claims only (auth.uid()); NULL = no user, i.e. the SQL editor.
  CREATE FUNCTION pg_temp.rb_as(p_uid uuid) RETURNS void LANGUAGE sql AS $h$
    SELECT set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true),
           set_config('request.jwt.claims',
                      CASE WHEN p_uid IS NULL THEN '' ELSE json_build_object('sub', p_uid, 'role', 'authenticated')::text END,
                      true);
  $h$;
  -- Runs p_sql as account p_uid under the authenticated role, exactly what the
  -- app sends. Returns 'OK', or 'SQLSTATE message'. Refuses to run anything if
  -- the role did not actually switch.
  CREATE FUNCTION pg_temp.rb_try(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $h$
  BEGIN
    PERFORM pg_temp.rb_as(p_uid);
    SET LOCAL ROLE authenticated;
    IF current_user <> 'authenticated' OR auth.uid() IS DISTINCT FROM p_uid THEN
      RAISE EXCEPTION 'HARNESS: running as % / %, not as the intended account', current_user, auth.uid();
    END IF;
    EXECUTE p_sql;
    RESET ROLE;
    PERFORM pg_temp.rb_as(NULL);
    RETURN 'OK';
  EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE || ' ' || SQLERRM;   -- the failed block's SET LOCAL ROLE / claims roll back with it
  END $h$;
  -- A CUSTOMER books for themselves (user_id = the caller). Status is always
  -- explicit: the column default differs between DEV and PROD.
  CREATE FUNCTION pg_temp.rb_cust(p_uid uuid, p_prov uuid, p_svc uuid, p_date date, p_time text,
                                  p_status text, p_staff uuid)
  RETURNS text LANGUAGE sql AS $h$
    SELECT pg_temp.rb_try(p_uid, format(
      'INSERT INTO public.bookings (provider_id, user_id, service_ids, booking_date, booking_time, total_price, status, staff_id) '
      || 'VALUES (%L, %L, ARRAY[%L]::uuid[], %L, %L, 0, %L, %L)',
      p_prov, p_uid, p_svc, p_date, p_time, p_status, p_staff));
  $h$;
  -- A WALK-IN, written by the provider's owner (user_id NULL), as the app does.
  CREATE FUNCTION pg_temp.rb_walk(p_owner uuid, p_prov uuid, p_svc uuid, p_date date, p_time text, p_staff uuid)
  RETURNS text LANGUAGE sql AS $h$
    SELECT pg_temp.rb_try(p_owner, format(
      'INSERT INTO public.bookings (provider_id, user_id, service_ids, booking_date, booking_time, total_price, status, customer_name, customer_phone, staff_id) '
      || 'VALUES (%L, NULL, ARRAY[%L]::uuid[], %L, %L, 0, ''confirmed'', ''RB VERIFY WALKIN'', ''0500000000'', %L)',
      p_prov, p_svc, p_date, p_time, p_staff));
  $h$;
  CREATE FUNCTION pg_temp.rb_expect(p_label text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $h$
  BEGIN
    IF p_got IS DISTINCT FROM p_want THEN
      RAISE EXCEPTION 'FAIL %: got %, want %', p_label, coalesce(p_got, 'NULL'), p_want;
    END IF;
  END $h$;
  -- The one active booking of p_uid (NULL = a walk-in) at that provider, date and time.
  CREATE FUNCTION pg_temp.rb_id(p_prov uuid, p_date date, p_time text, p_uid uuid) RETURNS uuid LANGUAGE sql AS $h$
    SELECT bk.id FROM public.bookings bk
     WHERE bk.provider_id = p_prov AND bk.booking_date = p_date AND bk.booking_time = p_time
       AND bk.user_id IS NOT DISTINCT FROM p_uid AND bk.status IN ('confirmed', 'pending')
     ORDER BY bk.created_at DESC LIMIT 1;
  $h$;

  PERFORM pg_temp.rb_as(NULL);

  -- ── Accounts and provider (as the SQL editor; no booking is inserted here) ──
  -- A provider that does NOT require approval: with approval on, another
  -- trigger rewrites an inserted 'confirmed' to 'pending'.
  IF v_provider IS NULL THEN
    SELECT pp.id INTO v_provider FROM public.provider_profiles pp
     WHERE pp.user_id IS NOT NULL AND pp.category IS DISTINCT FROM 'fitness_studio'
       AND NOT coalesce(pp.requires_booking_approval, false)
     ORDER BY pp.id LIMIT 1;
  END IF;
  SELECT pp.user_id INTO v_owner FROM public.provider_profiles pp
   WHERE pp.id = v_provider AND pp.category IS DISTINCT FROM 'fitness_studio'
     AND NOT coalesce(pp.requires_booking_approval, false);
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'SETUP: no usable provider (need one with a user_id, not a fitness_studio, requires_booking_approval off)';
  END IF;

  SELECT min(u.id::text) FILTER (WHERE u.rn = 1)::uuid,
         min(u.id::text) FILTER (WHERE u.rn = 2)::uuid
    INTO a, b
    FROM (SELECT x.id, row_number() OVER (ORDER BY x.created_at, x.id) AS rn
            FROM auth.users x
           WHERE x.id <> v_owner
             AND NOT EXISTS (SELECT 1 FROM public.user_roles ur
                              WHERE ur.user_id = x.id AND ur.role::text IN ('provider', 'admin'))) u
   WHERE u.rn <= 2;
  IF a IS NULL OR b IS NULL THEN RAISE EXCEPTION 'SETUP: need 2 customer accounts with no provider/admin role'; END IF;

  -- Another provider, for "the same customer at another provider".
  SELECT pp.id INTO v_other FROM public.provider_profiles pp
   WHERE pp.id <> v_provider AND pp.category IS DISTINCT FROM 'fitness_studio'
     AND NOT coalesce(pp.requires_booking_approval, false)
   ORDER BY pp.id LIMIT 1;

  -- A day from the day after tomorrow on (no lead-time check) with no active
  -- booking at either provider, so nothing already on DEV can change a result.
  SELECT gs::date INTO d
    FROM generate_series(v_today + 2, v_today + 60, interval '1 day') gs
   WHERE NOT EXISTS (SELECT 1 FROM public.bookings bk
                      WHERE bk.provider_id IN (v_provider, v_other) AND bk.booking_date = gs::date
                        AND bk.status IN ('confirmed', 'pending'))
   ORDER BY gs LIMIT 1;
  IF d IS NULL THEN RAISE EXCEPTION 'SETUP: no free day in the next 60 for this provider'; END IF;

  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY PAR 1', 30, 100, 'private', 1, true) RETURNING id INTO p1;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY PAR 2', 30, 100, 'private', 1, true) RETURNING id INTO p2;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY PAR 3', 30, 100, 'private', 1, true) RETURNING id INTO p3;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY NON 1', 30, 100, 'private', 1, false) RETURNING id INTO n1;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY NON 2', 30, 100, 'private', 1, false) RETURNING id INTO n2;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY GROUP', 30, 50, 'group', 2, false) RETURNING id INTO g;

  -- ── a  two different parallel services ─────────────────────────────────────
  PERFORM pg_temp.rb_expect('a.1', pg_temp.rb_cust(a, v_provider, p1, d, '07:00', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('a.2', pg_temp.rb_cust(b, v_provider, p2, d, '07:00', 'confirmed', NULL), 'OK');

  -- ── b  parallel vs non-parallel, both orders ───────────────────────────────
  PERFORM pg_temp.rb_expect('b.1', pg_temp.rb_cust(a, v_provider, p1, d, '08:00', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('b.2 (non-parallel onto parallel)', pg_temp.rb_cust(b, v_provider, n1, d, '08:00', 'confirmed', NULL), BC);
  PERFORM pg_temp.rb_expect('b.3', pg_temp.rb_cust(a, v_provider, n1, d, '08:30', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('b.4 (parallel onto non-parallel)', pg_temp.rb_cust(b, v_provider, p2, d, '08:30', 'confirmed', NULL), BC);

  -- ── c / T1 / T2 / T3  non-parallel ─────────────────────────────────────────
  PERFORM pg_temp.rb_expect('c.1 / T1', pg_temp.rb_cust(a, v_provider, n1, d, '09:30', 'confirmed', NULL), 'OK');
  v_id := pg_temp.rb_id(v_provider, d, '09:30', a);
  IF v_id IS NULL THEN RAISE EXCEPTION 'FAIL T1: insert reported OK but the row is not there'; END IF;
  SELECT bk.status INTO v_status FROM public.bookings bk WHERE bk.id = v_id;
  PERFORM pg_temp.rb_expect('T1 (stored status)', v_status, 'confirmed');
  -- B cannot see it under RLS: this is why an INVOKER trigger finds no conflict.
  PERFORM pg_temp.rb_expect('T1 (B must not be able to read A''s booking)',
    pg_temp.rb_try(b, format(
      'DO $x$ BEGIN IF EXISTS (SELECT 1 FROM public.bookings WHERE id = %L) THEN RAISE EXCEPTION ''VISIBLE''; END IF; END $x$', v_id)),
    'OK');
  PERFORM pg_temp.rb_expect('T2', pg_temp.rb_cust(b, v_provider, n1, d, '09:30', 'confirmed', NULL), DS);
  PERFORM pg_temp.rb_expect('c.2 / T3', pg_temp.rb_cust(b, v_provider, n2, d, '09:45', 'confirmed', NULL), BC);

  -- ── d  the same parallel service twice ─────────────────────────────────────
  PERFORM pg_temp.rb_expect('d.1', pg_temp.rb_cust(a, v_provider, p1, d, '10:30', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('d.2', pg_temp.rb_cust(b, v_provider, p1, d, '10:30', 'confirmed', NULL), DS);

  -- ── e  three different parallel services ───────────────────────────────────
  PERFORM pg_temp.rb_expect('e.1', pg_temp.rb_cust(a, v_provider, p1, d, '11:30', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('e.2', pg_temp.rb_cust(b, v_provider, p2, d, '11:30', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('e.3 (walk-in)', pg_temp.rb_walk(v_owner, v_provider, p3, d, '11:30', NULL), 'OK');

  -- ── f / T6  group service, capacity 2 ──────────────────────────────────────
  PERFORM pg_temp.rb_expect('f.1 / T6 first', pg_temp.rb_cust(a, v_provider, g, d, '12:30', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('f.2 / T6 second customer', pg_temp.rb_cust(b, v_provider, g, d, '12:30', 'confirmed', NULL), DS);
  PERFORM pg_temp.rb_expect('f.3 / T6 third (walk-in)', pg_temp.rb_walk(v_owner, v_provider, g, d, '12:30', NULL), DS);
  PERFORM pg_temp.rb_expect('f.4 same customer again', pg_temp.rb_cust(a, v_provider, g, d, '12:30', 'confirmed', NULL), DU);

  -- ── g  same customer, two parallel services ────────────────────────────────
  PERFORM pg_temp.rb_expect('g.1', pg_temp.rb_cust(a, v_provider, p1, d, '13:30', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('g.2', pg_temp.rb_cust(a, v_provider, p2, d, '13:30', 'confirmed', NULL), DU);

  -- ── h  same customer, two non-parallel services ────────────────────────────
  PERFORM pg_temp.rb_expect('h.1', pg_temp.rb_cust(a, v_provider, n1, d, '14:30', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('h.2', pg_temp.rb_cust(a, v_provider, n2, d, '14:45', 'confirmed', NULL), DU);

  -- ── Walk-ins are different people ──────────────────────────────────────────
  PERFORM pg_temp.rb_expect('walk-in 1 parallel', pg_temp.rb_walk(v_owner, v_provider, p1, d, '15:30', NULL), 'OK');
  PERFORM pg_temp.rb_expect('walk-in 2 parallel, same time', pg_temp.rb_walk(v_owner, v_provider, p2, d, '15:30', NULL), 'OK');
  PERFORM pg_temp.rb_expect('customer parallel over two walk-ins', pg_temp.rb_cust(b, v_provider, p3, d, '15:30', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('walk-in non-parallel', pg_temp.rb_walk(v_owner, v_provider, n1, d, '16:30', NULL), 'OK');
  PERFORM pg_temp.rb_expect('walk-in non-parallel overlapping a walk-in', pg_temp.rb_walk(v_owner, v_provider, n2, d, '16:45', NULL), BC);
  PERFORM pg_temp.rb_expect('walk-in same service, same time', pg_temp.rb_walk(v_owner, v_provider, n1, d, '16:30', NULL), DS);

  -- ── T4  a free time ────────────────────────────────────────────────────────
  PERFORM pg_temp.rb_expect('T4', pg_temp.rb_cust(b, v_provider, n1, d, '17:30', 'confirmed', NULL), 'OK');

  -- ── T5  A cancels (as customer A, as the app does), then B books that time ─
  PERFORM pg_temp.rb_expect('T5 (cancel as A)',
    pg_temp.rb_try(a, format('UPDATE public.bookings SET status = ''cancelled'' WHERE id = %L', v_id)), 'OK');
  SELECT bk.status INTO v_status FROM public.bookings bk WHERE bk.id = v_id;
  PERFORM pg_temp.rb_expect('T5 (A''s booking status after cancel)', v_status, 'cancelled');
  PERFORM pg_temp.rb_expect('T5', pg_temp.rb_cust(b, v_provider, n1, d, '09:30', 'confirmed', NULL), 'OK');

  -- ── Same customer: touching is not overlapping ─────────────────────────────
  PERFORM pg_temp.rb_expect('touching 1', pg_temp.rb_cust(a, v_provider, n1, d, '18:00', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('touching 2 (starts when the first ends)', pg_temp.rb_cust(a, v_provider, n2, d, '18:30', 'confirmed', NULL), 'OK');

  -- ── Same customer: their own cancelled booking does not block them ─────────
  PERFORM pg_temp.rb_expect('own cancelled 1', pg_temp.rb_cust(a, v_provider, n1, d, '19:00', 'confirmed', NULL), 'OK');
  v_id := pg_temp.rb_id(v_provider, d, '19:00', a);
  PERFORM pg_temp.rb_expect('own cancelled (cancel)',
    pg_temp.rb_try(a, format('UPDATE public.bookings SET status = ''cancelled'' WHERE id = %L', v_id)), 'OK');
  SELECT bk.status INTO v_status FROM public.bookings bk WHERE bk.id = v_id;
  PERFORM pg_temp.rb_expect('own cancelled (status)', v_status, 'cancelled');
  PERFORM pg_temp.rb_expect('own cancelled 2 (same time again)', pg_temp.rb_cust(a, v_provider, n2, d, '19:00', 'confirmed', NULL), 'OK');

  -- ── Same customer, overlapping time, ANOTHER provider ──────────────────────
  IF v_other IS NULL THEN
    v_other_note := 'SKIPPED (DEV has no second usable provider)';
  ELSE
    INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
      VALUES (v_other, 'RB VERIFY OTHER', 30, 100, 'private', 1, false) RETURNING id INTO v_osvc;
    PERFORM pg_temp.rb_expect('other provider, same customer, same time as "touching 1"',
      pg_temp.rb_cust(a, v_other, v_osvc, d, '18:00', 'confirmed', NULL), 'OK');
  END IF;

  RAISE EXCEPTION 'PASS: §B1 parallel a–h, T1–T6, same customer and walk-ins (rolled back). Other-provider case: %', v_other_note;
END
$verify$;


-- ─────────────────────────────────────────────────────────────────────────────
-- §B2  Staff lanes
-- ─────────────────────────────────────────────────────────────────────────────
--   B8   staff A and staff B, same time, same service, two customers → both accepted
--   B9   staff A twice: same service → DUPLICATE_SERVICE_BOOKING;
--        another service overlapping → BOOKING_CONFLICT
--   B10  the SAME customer with staff A and staff B at one time → DUPLICATE_USER_BOOKING
--        (the guard has no staff predicate, on purpose)
--   B11  the owner moves a booking onto an already-booked staff member → refused
--   B12  a NULL-staff booking and a staff-A booking, same time → accepted
--        (separate lanes: unchanged behaviour)
--   PS   two parallel services, two customers, the SAME staff member → both
--        accepted; a non-parallel walk-in on that member → BOOKING_CONFLICT
--   A4   a private service with capacity 2: the second customer is refused,
--        DUPLICATE_SERVICE_BOOKING (today's behaviour, unchanged)
DO $verify$
DECLARE
  v_provider uuid := NULL;   -- optional: a DEV provider_profiles.id

  v_today date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_prod boolean := false;
  v_owner uuid; a uuid; b uuid;
  d date;
  sa uuid; sb uuid;
  p1 uuid; p2 uuid; n1 uuid; n2 uuid; cap2 uuid;
  v_id uuid; v_staff uuid;
  BC  constant text := '23505 BOOKING_CONFLICT';
  DS  constant text := '23505 DUPLICATE_SERVICE_BOOKING';
  DU  constant text := 'P0001 DUPLICATE_USER_BOOKING';
BEGIN
  -- ── DEV ONLY ───────────────────────────────────────────────────────────────
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM cron.job WHERE command LIKE '%aqlcjjrgsxispdjwrnqf%')$q$
      INTO v_prod;
  END IF;
  IF v_prod THEN
    RAISE EXCEPTION 'SETUP: this is PROD (a cron job here calls aqlcjjrgsxispdjwrnqf) — §B is DEV ONLY, nothing was run';
  END IF;
  IF coalesce((SELECT pg_get_expr(ad.adbin, ad.adrelid)
                 FROM pg_attribute att
                 JOIN pg_attrdef ad ON ad.adrelid = att.attrelid AND ad.adnum = att.attnum
                WHERE att.attrelid = 'public.bookings'::regclass AND att.attname = 'status'), '') LIKE '%confirmed%' THEN
    RAISE EXCEPTION 'SETUP: bookings.status defaults to confirmed here — that is PROD, not DEV. §B is DEV ONLY, nothing was run';
  END IF;

  -- ── The conditions the test is only valid under ────────────────────────────
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p
       WHERE p.oid = 'public.prevent_booking_conflicts()'::regprocedure) <> 'fb65cd0e3b3ad3614977da91d2d69b54' THEN
    RAISE EXCEPTION 'SETUP: the repaired body is not live — apply 20261212000001 first';
  END IF;
  IF current_setting('session_replication_role') <> 'origin' THEN
    RAISE EXCEPTION 'SETUP: session_replication_role is %, must be origin (triggers would not fire)', current_setting('session_replication_role');
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.bookings'::regclass) THEN
    RAISE EXCEPTION 'SETUP: row-level security is not enabled on public.bookings';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = 'public.bookings'::regclass AND t.tgname = 'trg_prevent_booking_conflicts'
                    AND t.tgenabled = 'O') THEN
    RAISE EXCEPTION 'SETUP: trg_prevent_booking_conflicts is missing or not enabled on public.bookings';
  END IF;
  IF (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'SETUP: role authenticated bypasses RLS on this database';
  END IF;

  -- ── Helpers, dropped with the rollback ─────────────────────────────────────
  -- JWT claims only (auth.uid()); NULL = no user, i.e. the SQL editor.
  CREATE FUNCTION pg_temp.rb_as(p_uid uuid) RETURNS void LANGUAGE sql AS $h$
    SELECT set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true),
           set_config('request.jwt.claims',
                      CASE WHEN p_uid IS NULL THEN '' ELSE json_build_object('sub', p_uid, 'role', 'authenticated')::text END,
                      true);
  $h$;
  -- Runs p_sql as account p_uid under the authenticated role, exactly what the
  -- app sends. Returns 'OK', or 'SQLSTATE message'. Refuses to run anything if
  -- the role did not actually switch.
  CREATE FUNCTION pg_temp.rb_try(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $h$
  BEGIN
    PERFORM pg_temp.rb_as(p_uid);
    SET LOCAL ROLE authenticated;
    IF current_user <> 'authenticated' OR auth.uid() IS DISTINCT FROM p_uid THEN
      RAISE EXCEPTION 'HARNESS: running as % / %, not as the intended account', current_user, auth.uid();
    END IF;
    EXECUTE p_sql;
    RESET ROLE;
    PERFORM pg_temp.rb_as(NULL);
    RETURN 'OK';
  EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE || ' ' || SQLERRM;   -- the failed block's SET LOCAL ROLE / claims roll back with it
  END $h$;
  -- A CUSTOMER books for themselves (user_id = the caller). Status is always
  -- explicit: the column default differs between DEV and PROD.
  CREATE FUNCTION pg_temp.rb_cust(p_uid uuid, p_prov uuid, p_svc uuid, p_date date, p_time text,
                                  p_status text, p_staff uuid)
  RETURNS text LANGUAGE sql AS $h$
    SELECT pg_temp.rb_try(p_uid, format(
      'INSERT INTO public.bookings (provider_id, user_id, service_ids, booking_date, booking_time, total_price, status, staff_id) '
      || 'VALUES (%L, %L, ARRAY[%L]::uuid[], %L, %L, 0, %L, %L)',
      p_prov, p_uid, p_svc, p_date, p_time, p_status, p_staff));
  $h$;
  -- A WALK-IN, written by the provider's owner (user_id NULL), as the app does.
  CREATE FUNCTION pg_temp.rb_walk(p_owner uuid, p_prov uuid, p_svc uuid, p_date date, p_time text, p_staff uuid)
  RETURNS text LANGUAGE sql AS $h$
    SELECT pg_temp.rb_try(p_owner, format(
      'INSERT INTO public.bookings (provider_id, user_id, service_ids, booking_date, booking_time, total_price, status, customer_name, customer_phone, staff_id) '
      || 'VALUES (%L, NULL, ARRAY[%L]::uuid[], %L, %L, 0, ''confirmed'', ''RB VERIFY WALKIN'', ''0500000000'', %L)',
      p_prov, p_svc, p_date, p_time, p_staff));
  $h$;
  CREATE FUNCTION pg_temp.rb_expect(p_label text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $h$
  BEGIN
    IF p_got IS DISTINCT FROM p_want THEN
      RAISE EXCEPTION 'FAIL %: got %, want %', p_label, coalesce(p_got, 'NULL'), p_want;
    END IF;
  END $h$;
  -- The one active booking of p_uid (NULL = a walk-in) at that provider, date and time.
  CREATE FUNCTION pg_temp.rb_id(p_prov uuid, p_date date, p_time text, p_uid uuid) RETURNS uuid LANGUAGE sql AS $h$
    SELECT bk.id FROM public.bookings bk
     WHERE bk.provider_id = p_prov AND bk.booking_date = p_date AND bk.booking_time = p_time
       AND bk.user_id IS NOT DISTINCT FROM p_uid AND bk.status IN ('confirmed', 'pending')
     ORDER BY bk.created_at DESC LIMIT 1;
  $h$;

  PERFORM pg_temp.rb_as(NULL);

  -- ── Accounts and provider (as the SQL editor; no booking is inserted here) ──
  -- A provider that does NOT require approval: with approval on, another
  -- trigger rewrites an inserted 'confirmed' to 'pending'.
  IF v_provider IS NULL THEN
    SELECT pp.id INTO v_provider FROM public.provider_profiles pp
     WHERE pp.user_id IS NOT NULL AND pp.category IS DISTINCT FROM 'fitness_studio'
       AND NOT coalesce(pp.requires_booking_approval, false)
     ORDER BY pp.id LIMIT 1;
  END IF;
  SELECT pp.user_id INTO v_owner FROM public.provider_profiles pp
   WHERE pp.id = v_provider AND pp.category IS DISTINCT FROM 'fitness_studio'
     AND NOT coalesce(pp.requires_booking_approval, false);
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'SETUP: no usable provider (need one with a user_id, not a fitness_studio, requires_booking_approval off)';
  END IF;

  SELECT min(u.id::text) FILTER (WHERE u.rn = 1)::uuid,
         min(u.id::text) FILTER (WHERE u.rn = 2)::uuid
    INTO a, b
    FROM (SELECT x.id, row_number() OVER (ORDER BY x.created_at, x.id) AS rn
            FROM auth.users x
           WHERE x.id <> v_owner
             AND NOT EXISTS (SELECT 1 FROM public.user_roles ur
                              WHERE ur.user_id = x.id AND ur.role::text IN ('provider', 'admin'))) u
   WHERE u.rn <= 2;
  IF a IS NULL OR b IS NULL THEN RAISE EXCEPTION 'SETUP: need 2 customer accounts with no provider/admin role'; END IF;

  SELECT gs::date INTO d
    FROM generate_series(v_today + 2, v_today + 60, interval '1 day') gs
   WHERE NOT EXISTS (SELECT 1 FROM public.bookings bk
                      WHERE bk.provider_id = v_provider AND bk.booking_date = gs::date
                        AND bk.status IN ('confirmed', 'pending'))
   ORDER BY gs LIMIT 1;
  IF d IS NULL THEN RAISE EXCEPTION 'SETUP: no free day in the next 60 for this provider'; END IF;

  INSERT INTO public.provider_staff (provider_id, name) VALUES (v_provider, 'RB VERIFY STAFF A') RETURNING id INTO sa;
  INSERT INTO public.provider_staff (provider_id, name) VALUES (v_provider, 'RB VERIFY STAFF B') RETURNING id INTO sb;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY PAR 1', 30, 100, 'private', 1, true) RETURNING id INTO p1;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY PAR 2', 30, 100, 'private', 1, true) RETURNING id INTO p2;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY NON 1', 30, 100, 'private', 1, false) RETURNING id INTO n1;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY NON 2', 30, 100, 'private', 1, false) RETURNING id INTO n2;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY CAP 2', 30, 100, 'private', 2, false) RETURNING id INTO cap2;

  -- ── B8  two staff members, same time, same service ─────────────────────────
  PERFORM pg_temp.rb_expect('B8.1', pg_temp.rb_cust(a, v_provider, n1, d, '07:00', 'confirmed', sa), 'OK');
  PERFORM pg_temp.rb_expect('B8.2', pg_temp.rb_cust(b, v_provider, n1, d, '07:00', 'confirmed', sb), 'OK');

  -- ── B9  the same staff member twice ────────────────────────────────────────
  PERFORM pg_temp.rb_expect('B9.1', pg_temp.rb_cust(a, v_provider, n1, d, '08:00', 'confirmed', sa), 'OK');
  PERFORM pg_temp.rb_expect('B9.2 (same service)', pg_temp.rb_cust(b, v_provider, n1, d, '08:00', 'confirmed', sa), DS);
  PERFORM pg_temp.rb_expect('B9.3 (another service, overlapping)', pg_temp.rb_cust(b, v_provider, n2, d, '08:15', 'confirmed', sa), BC);

  -- ── B10  one customer, two staff members, one time ─────────────────────────
  PERFORM pg_temp.rb_expect('B10.1', pg_temp.rb_cust(a, v_provider, n1, d, '09:00', 'confirmed', sa), 'OK');
  PERFORM pg_temp.rb_expect('B10.2 (same service, other staff)', pg_temp.rb_cust(a, v_provider, n1, d, '09:00', 'confirmed', sb), DU);
  PERFORM pg_temp.rb_expect('B10.3 (another service, other staff)', pg_temp.rb_cust(a, v_provider, n2, d, '09:15', 'confirmed', sb), DU);

  -- ── B11  the owner reassigns onto an already-booked staff member ───────────
  PERFORM pg_temp.rb_expect('B11.1', pg_temp.rb_cust(a, v_provider, n1, d, '10:00', 'confirmed', sa), 'OK');
  PERFORM pg_temp.rb_expect('B11.2', pg_temp.rb_cust(b, v_provider, n1, d, '10:00', 'confirmed', sb), 'OK');
  v_id := pg_temp.rb_id(v_provider, d, '10:00', b);
  PERFORM pg_temp.rb_expect('B11.3 (reassign B''s booking to staff A)',
    pg_temp.rb_try(v_owner, format('UPDATE public.bookings SET staff_id = %L WHERE id = %L', sa, v_id)), DS);
  SELECT bk.staff_id INTO v_staff FROM public.bookings bk WHERE bk.id = v_id;
  PERFORM pg_temp.rb_expect('B11.3 (staff unchanged after the refusal)', v_staff::text, sb::text);

  -- ── B12  NULL-staff and staff-A rows are separate lanes ────────────────────
  PERFORM pg_temp.rb_expect('B12.1 (walk-in, no staff)', pg_temp.rb_walk(v_owner, v_provider, n1, d, '11:00', NULL), 'OK');
  PERFORM pg_temp.rb_expect('B12.2 (customer, staff A, same time)', pg_temp.rb_cust(a, v_provider, n1, d, '11:00', 'confirmed', sa), 'OK');

  -- ── PS  parallel services on ONE staff member ──────────────────────────────
  PERFORM pg_temp.rb_expect('PS.1', pg_temp.rb_cust(a, v_provider, p1, d, '12:00', 'confirmed', sa), 'OK');
  PERFORM pg_temp.rb_expect('PS.2 (other parallel service, same staff)', pg_temp.rb_cust(b, v_provider, p2, d, '12:00', 'confirmed', sa), 'OK');
  PERFORM pg_temp.rb_expect('PS.3 (non-parallel walk-in, same staff)', pg_temp.rb_walk(v_owner, v_provider, n1, d, '12:00', sa), BC);

  -- ── A4  capacity 2 on a private service is still one per time ──────────────
  PERFORM pg_temp.rb_expect('A4.1', pg_temp.rb_cust(a, v_provider, cap2, d, '13:00', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('A4.2', pg_temp.rb_cust(b, v_provider, cap2, d, '13:00', 'confirmed', NULL), DS);

  RAISE EXCEPTION 'PASS: §B2 staff lanes B8–B12, parallel on one staff member, capacity (rolled back)';
END
$verify$;


-- ─────────────────────────────────────────────────────────────────────────────
-- §B3  Approval, reschedule, duration_override, cancel, recurring series
-- ─────────────────────────────────────────────────────────────────────────────
--   AP   a PENDING booking blocks another customer (BOOKING_CONFLICT); the
--        owner approves it (pending → confirmed) → accepted; a pending booking
--        that overlaps another customer's PARALLEL booking is approved too
--   RS   the owner reschedules onto a taken time → BOOKING_CONFLICT; onto a
--        free time → accepted; onto a time where the SAME customer already
--        has a booking → DUPLICATE_USER_BOOKING
--   DO   the owner stretches duration_override into the next booking →
--        BOOKING_CONFLICT (SQLSTATE 23505, what the calendar's message keys
--        on); a length that fits → accepted
--   CA   cancelling is never refused (owner and customer); once the neighbour
--        is cancelled the longer length is accepted
--   SE   a weekly series of 3 with the middle date already taken: that date is
--        reported 'taken' and SKIPPED, the other two are created (this is the
--        unique_violation path in create_recurring_series)
DO $verify$
DECLARE
  v_provider uuid := NULL;   -- optional: a DEV provider_profiles.id

  v_today date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_prod boolean := false;
  v_owner uuid; a uuid; b uuid;
  w date[]; d date; v_off integer;
  p1 uuid; p2 uuid; n1 uuid; n2 uuid;
  v_a uuid; v_b uuid; v_a2 uuid;
  v_status text; v_time text; v_n integer;
  r jsonb;
  BC  constant text := '23505 BOOKING_CONFLICT';
  DS  constant text := '23505 DUPLICATE_SERVICE_BOOKING';
  DU  constant text := 'P0001 DUPLICATE_USER_BOOKING';
BEGIN
  -- ── DEV ONLY ───────────────────────────────────────────────────────────────
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM cron.job WHERE command LIKE '%aqlcjjrgsxispdjwrnqf%')$q$
      INTO v_prod;
  END IF;
  IF v_prod THEN
    RAISE EXCEPTION 'SETUP: this is PROD (a cron job here calls aqlcjjrgsxispdjwrnqf) — §B is DEV ONLY, nothing was run';
  END IF;
  IF coalesce((SELECT pg_get_expr(ad.adbin, ad.adrelid)
                 FROM pg_attribute att
                 JOIN pg_attrdef ad ON ad.adrelid = att.attrelid AND ad.adnum = att.attnum
                WHERE att.attrelid = 'public.bookings'::regclass AND att.attname = 'status'), '') LIKE '%confirmed%' THEN
    RAISE EXCEPTION 'SETUP: bookings.status defaults to confirmed here — that is PROD, not DEV. §B is DEV ONLY, nothing was run';
  END IF;

  -- ── The conditions the test is only valid under ────────────────────────────
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p
       WHERE p.oid = 'public.prevent_booking_conflicts()'::regprocedure) <> 'fb65cd0e3b3ad3614977da91d2d69b54' THEN
    RAISE EXCEPTION 'SETUP: the repaired body is not live — apply 20261212000001 first';
  END IF;
  IF current_setting('session_replication_role') <> 'origin' THEN
    RAISE EXCEPTION 'SETUP: session_replication_role is %, must be origin (triggers would not fire)', current_setting('session_replication_role');
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.bookings'::regclass) THEN
    RAISE EXCEPTION 'SETUP: row-level security is not enabled on public.bookings';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = 'public.bookings'::regclass AND t.tgname = 'trg_prevent_booking_conflicts'
                    AND t.tgenabled = 'O') THEN
    RAISE EXCEPTION 'SETUP: trg_prevent_booking_conflicts is missing or not enabled on public.bookings';
  END IF;
  IF (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = 'authenticated') THEN
    RAISE EXCEPTION 'SETUP: role authenticated bypasses RLS on this database';
  END IF;

  -- ── Helpers, dropped with the rollback ─────────────────────────────────────
  -- JWT claims only (auth.uid()); NULL = no user, i.e. the SQL editor.
  CREATE FUNCTION pg_temp.rb_as(p_uid uuid) RETURNS void LANGUAGE sql AS $h$
    SELECT set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true),
           set_config('request.jwt.claims',
                      CASE WHEN p_uid IS NULL THEN '' ELSE json_build_object('sub', p_uid, 'role', 'authenticated')::text END,
                      true);
  $h$;
  -- Runs p_sql as account p_uid under the authenticated role, exactly what the
  -- app sends. Returns 'OK', or 'SQLSTATE message'. Refuses to run anything if
  -- the role did not actually switch.
  CREATE FUNCTION pg_temp.rb_try(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $h$
  BEGIN
    PERFORM pg_temp.rb_as(p_uid);
    SET LOCAL ROLE authenticated;
    IF current_user <> 'authenticated' OR auth.uid() IS DISTINCT FROM p_uid THEN
      RAISE EXCEPTION 'HARNESS: running as % / %, not as the intended account', current_user, auth.uid();
    END IF;
    EXECUTE p_sql;
    RESET ROLE;
    PERFORM pg_temp.rb_as(NULL);
    RETURN 'OK';
  EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE || ' ' || SQLERRM;   -- the failed block's SET LOCAL ROLE / claims roll back with it
  END $h$;
  -- A CUSTOMER books for themselves (user_id = the caller). Status is always
  -- explicit: the column default differs between DEV and PROD.
  CREATE FUNCTION pg_temp.rb_cust(p_uid uuid, p_prov uuid, p_svc uuid, p_date date, p_time text,
                                  p_status text, p_staff uuid)
  RETURNS text LANGUAGE sql AS $h$
    SELECT pg_temp.rb_try(p_uid, format(
      'INSERT INTO public.bookings (provider_id, user_id, service_ids, booking_date, booking_time, total_price, status, staff_id) '
      || 'VALUES (%L, %L, ARRAY[%L]::uuid[], %L, %L, 0, %L, %L)',
      p_prov, p_uid, p_svc, p_date, p_time, p_status, p_staff));
  $h$;
  -- A WALK-IN, written by the provider's owner (user_id NULL), as the app does.
  CREATE FUNCTION pg_temp.rb_walk(p_owner uuid, p_prov uuid, p_svc uuid, p_date date, p_time text, p_staff uuid)
  RETURNS text LANGUAGE sql AS $h$
    SELECT pg_temp.rb_try(p_owner, format(
      'INSERT INTO public.bookings (provider_id, user_id, service_ids, booking_date, booking_time, total_price, status, customer_name, customer_phone, staff_id) '
      || 'VALUES (%L, NULL, ARRAY[%L]::uuid[], %L, %L, 0, ''confirmed'', ''RB VERIFY WALKIN'', ''0500000000'', %L)',
      p_prov, p_svc, p_date, p_time, p_staff));
  $h$;
  CREATE FUNCTION pg_temp.rb_expect(p_label text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $h$
  BEGIN
    IF p_got IS DISTINCT FROM p_want THEN
      RAISE EXCEPTION 'FAIL %: got %, want %', p_label, coalesce(p_got, 'NULL'), p_want;
    END IF;
  END $h$;
  -- The one active booking of p_uid (NULL = a walk-in) at that provider, date and time.
  CREATE FUNCTION pg_temp.rb_id(p_prov uuid, p_date date, p_time text, p_uid uuid) RETURNS uuid LANGUAGE sql AS $h$
    SELECT bk.id FROM public.bookings bk
     WHERE bk.provider_id = p_prov AND bk.booking_date = p_date AND bk.booking_time = p_time
       AND bk.user_id IS NOT DISTINCT FROM p_uid AND bk.status IN ('confirmed', 'pending')
     ORDER BY bk.created_at DESC LIMIT 1;
  $h$;

  PERFORM pg_temp.rb_as(NULL);

  -- ── Accounts and provider (as the SQL editor; no booking is inserted here) ──
  -- A provider that does NOT require approval: with approval on, another
  -- trigger rewrites an inserted 'confirmed' to 'pending'.
  IF v_provider IS NULL THEN
    SELECT pp.id INTO v_provider FROM public.provider_profiles pp
     WHERE pp.user_id IS NOT NULL AND pp.category IS DISTINCT FROM 'fitness_studio'
       AND NOT coalesce(pp.requires_booking_approval, false)
     ORDER BY pp.id LIMIT 1;
  END IF;
  SELECT pp.user_id INTO v_owner FROM public.provider_profiles pp
   WHERE pp.id = v_provider AND pp.category IS DISTINCT FROM 'fitness_studio'
     AND NOT coalesce(pp.requires_booking_approval, false);
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'SETUP: no usable provider (need one with a user_id, not a fitness_studio, requires_booking_approval off)';
  END IF;

  SELECT min(u.id::text) FILTER (WHERE u.rn = 1)::uuid,
         min(u.id::text) FILTER (WHERE u.rn = 2)::uuid
    INTO a, b
    FROM (SELECT x.id, row_number() OVER (ORDER BY x.created_at, x.id) AS rn
            FROM auth.users x
           WHERE x.id <> v_owner
             AND NOT EXISTS (SELECT 1 FROM public.user_roles ur
                              WHERE ur.user_id = x.id AND ur.role::text IN ('provider', 'admin'))) u
   WHERE u.rn <= 2;
  IF a IS NULL OR b IS NULL THEN RAISE EXCEPTION 'SETUP: need 2 customer accounts with no provider/admin role'; END IF;

  IF to_regprocedure('public.create_recurring_series(uuid, uuid, uuid, text, date[], integer, text, text, text, boolean)') IS NULL THEN
    RAISE EXCEPTION 'SETUP: create_recurring_series is not on this database';
  END IF;
  -- create_recurring_series as the owner under the authenticated role → jsonb
  -- rows; an error comes back as one row with r_code 'RAISED <SQLSTATE> <text>'.
  CREATE FUNCTION pg_temp.rb_series(p_uid uuid, p_prov uuid, p_svc uuid, p_time text, p_dates date[], p_req integer)
  RETURNS jsonb LANGUAGE plpgsql AS $h$
  DECLARE v jsonb;
  BEGIN
    PERFORM pg_temp.rb_as(p_uid);
    SET LOCAL ROLE authenticated;
    SELECT coalesce(jsonb_agg(to_jsonb(s) ORDER BY s.r_date), '[]'::jsonb) INTO v
      FROM public.create_recurring_series(p_prov, p_svc, NULL, p_time, p_dates, p_req,
                                          'RB VERIFY SERIES', '0500000001', NULL, false) s;
    RESET ROLE;
    PERFORM pg_temp.rb_as(NULL);
    RETURN v;
  EXCEPTION WHEN OTHERS THEN
    RETURN jsonb_build_array(jsonb_build_object('r_code', 'RAISED ' || SQLSTATE || ' ' || SQLERRM));
  END $h$;

  -- Three weekly dates, from the day after tomorrow on, with no active booking.
  FOR v_off IN 2..60 LOOP
    SELECT array_agg(v_today + v_off + 7 * k ORDER BY k) INTO w
      FROM generate_series(0, 2) AS k
     WHERE NOT EXISTS (SELECT 1 FROM public.bookings bk
                        WHERE bk.provider_id = v_provider AND bk.booking_date = v_today + v_off + 7 * k
                          AND bk.status IN ('confirmed', 'pending'));
    EXIT WHEN cardinality(w) = 3;
  END LOOP;
  IF coalesce(cardinality(w), 0) < 3 THEN RAISE EXCEPTION 'SETUP: no weekday with 3 free weeks for this provider'; END IF;
  d := w[1];

  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY PAR 1', 30, 100, 'private', 1, true) RETURNING id INTO p1;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY PAR 2', 30, 100, 'private', 1, true) RETURNING id INTO p2;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY NON 1', 30, 100, 'private', 1, false) RETURNING id INTO n1;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity, is_parallel)
    VALUES (v_provider, 'RB VERIFY NON 2', 30, 100, 'private', 1, false) RETURNING id INTO n2;

  -- ── AP  approval ───────────────────────────────────────────────────────────
  PERFORM pg_temp.rb_expect('AP.1 (customer A, pending)', pg_temp.rb_cust(a, v_provider, n1, d, '07:00', 'pending', NULL), 'OK');
  v_a := pg_temp.rb_id(v_provider, d, '07:00', a);
  SELECT bk.status INTO v_status FROM public.bookings bk WHERE bk.id = v_a;
  PERFORM pg_temp.rb_expect('AP.1 (stored status)', v_status, 'pending');
  PERFORM pg_temp.rb_expect('AP.2 (a pending booking blocks)', pg_temp.rb_cust(b, v_provider, n2, d, '07:15', 'confirmed', NULL), BC);
  PERFORM pg_temp.rb_expect('AP.3 (owner approves)',
    pg_temp.rb_try(v_owner, format('UPDATE public.bookings SET status = ''confirmed'' WHERE id = %L', v_a)), 'OK');
  SELECT bk.status INTO v_status FROM public.bookings bk WHERE bk.id = v_a;
  PERFORM pg_temp.rb_expect('AP.3 (stored status)', v_status, 'confirmed');

  PERFORM pg_temp.rb_expect('AP.4 (customer A, parallel, pending)', pg_temp.rb_cust(a, v_provider, p1, d, '08:00', 'pending', NULL), 'OK');
  PERFORM pg_temp.rb_expect('AP.5 (customer B, other parallel service, same time)', pg_temp.rb_cust(b, v_provider, p2, d, '08:00', 'confirmed', NULL), 'OK');
  v_a := pg_temp.rb_id(v_provider, d, '08:00', a);
  PERFORM pg_temp.rb_expect('AP.6 (owner approves over a parallel overlap)',
    pg_temp.rb_try(v_owner, format('UPDATE public.bookings SET status = ''confirmed'' WHERE id = %L', v_a)), 'OK');
  SELECT bk.status INTO v_status FROM public.bookings bk WHERE bk.id = v_a;
  PERFORM pg_temp.rb_expect('AP.6 (stored status)', v_status, 'confirmed');

  -- ── RS  reschedule, by the owner ───────────────────────────────────────────
  PERFORM pg_temp.rb_expect('RS.1', pg_temp.rb_cust(a, v_provider, n1, d, '09:00', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('RS.2', pg_temp.rb_cust(b, v_provider, n2, d, '10:00', 'confirmed', NULL), 'OK');
  v_b := pg_temp.rb_id(v_provider, d, '10:00', b);
  PERFORM pg_temp.rb_expect('RS.3 (onto a taken time)',
    pg_temp.rb_try(v_owner, format('UPDATE public.bookings SET booking_time = ''09:15'' WHERE id = %L', v_b)), BC);
  SELECT bk.booking_time INTO v_time FROM public.bookings bk WHERE bk.id = v_b;
  PERFORM pg_temp.rb_expect('RS.3 (time unchanged after the refusal)', v_time, '10:00');
  PERFORM pg_temp.rb_expect('RS.4 (onto a free time)',
    pg_temp.rb_try(v_owner, format('UPDATE public.bookings SET booking_time = ''11:00'' WHERE id = %L', v_b)), 'OK');
  SELECT bk.booking_time INTO v_time FROM public.bookings bk WHERE bk.id = v_b;
  PERFORM pg_temp.rb_expect('RS.4 (stored time)', v_time, '11:00');
  PERFORM pg_temp.rb_expect('RS.5', pg_temp.rb_cust(a, v_provider, n2, d, '12:00', 'confirmed', NULL), 'OK');
  v_a2 := pg_temp.rb_id(v_provider, d, '12:00', a);
  PERFORM pg_temp.rb_expect('RS.6 (onto the same customer''s other booking)',
    pg_temp.rb_try(v_owner, format('UPDATE public.bookings SET booking_time = ''09:15'' WHERE id = %L', v_a2)), DU);

  -- ── DO  duration_override, by the owner ────────────────────────────────────
  PERFORM pg_temp.rb_expect('DO.1', pg_temp.rb_cust(a, v_provider, n1, d, '13:00', 'confirmed', NULL), 'OK');
  PERFORM pg_temp.rb_expect('DO.2 (the next booking)', pg_temp.rb_cust(b, v_provider, n2, d, '13:30', 'confirmed', NULL), 'OK');
  v_a := pg_temp.rb_id(v_provider, d, '13:00', a);
  v_b := pg_temp.rb_id(v_provider, d, '13:30', b);
  PERFORM pg_temp.rb_expect('DO.3 (stretch to 45 min, into the next booking)',
    pg_temp.rb_try(v_owner, format('UPDATE public.bookings SET duration_override = 45 WHERE id = %L', v_a)), BC);
  PERFORM pg_temp.rb_expect('DO.4 (30 min fits)',
    pg_temp.rb_try(v_owner, format('UPDATE public.bookings SET duration_override = 30 WHERE id = %L', v_a)), 'OK');

  -- ── CA  cancelling is never refused ────────────────────────────────────────
  PERFORM pg_temp.rb_expect('CA.1 (owner cancels the next booking)',
    pg_temp.rb_try(v_owner, format('UPDATE public.bookings SET status = ''cancelled'' WHERE id = %L', v_b)), 'OK');
  SELECT bk.status INTO v_status FROM public.bookings bk WHERE bk.id = v_b;
  PERFORM pg_temp.rb_expect('CA.1 (stored status)', v_status, 'cancelled');
  PERFORM pg_temp.rb_expect('CA.2 (45 min now fits)',
    pg_temp.rb_try(v_owner, format('UPDATE public.bookings SET duration_override = 45 WHERE id = %L', v_a)), 'OK');
  PERFORM pg_temp.rb_expect('CA.3 (customer A cancels their own)',
    pg_temp.rb_try(a, format('UPDATE public.bookings SET status = ''cancelled'' WHERE id = %L', v_a2)), 'OK');
  SELECT bk.status INTO v_status FROM public.bookings bk WHERE bk.id = v_a2;
  PERFORM pg_temp.rb_expect('CA.3 (stored status)', v_status, 'cancelled');

  -- ── SE  a series with one taken date ───────────────────────────────────────
  PERFORM pg_temp.rb_expect('SE.0 (a walk-in already holds week 2)', pg_temp.rb_walk(v_owner, v_provider, n1, w[2], '15:00', NULL), 'OK');
  r := pg_temp.rb_series(v_owner, v_provider, n1, '15:00', w, 3);
  PERFORM pg_temp.rb_expect('SE.1 (first row code)', r->0->>'r_code', 'OK');
  PERFORM pg_temp.rb_expect('SE.1 (rows)', jsonb_array_length(r)::text, '3');
  SELECT count(*) INTO v_n FROM jsonb_array_elements(r) e
   WHERE e->>'r_code' = 'OK' AND e->>'r_outcome' = 'created' AND e->>'r_booking_id' IS NOT NULL
     AND (e->>'r_date')::date IN (w[1], w[3]);
  PERFORM pg_temp.rb_expect('SE.2 (weeks 1 and 3 created)', v_n::text, '2');
  SELECT count(*) INTO v_n FROM jsonb_array_elements(r) e
   WHERE e->>'r_outcome' = 'taken' AND (e->>'r_date')::date = w[2] AND e->>'r_booking_id' IS NULL;
  PERFORM pg_temp.rb_expect('SE.3 (week 2 skipped as taken)', v_n::text, '1');
  SELECT count(*) INTO v_n FROM public.bookings bk
   WHERE bk.series_id = (r->0->>'r_series_id')::uuid AND bk.status = 'confirmed' AND bk.booking_time = '15:00';
  PERFORM pg_temp.rb_expect('SE.4 (two bookings carry the series id)', v_n::text, '2');

  RAISE EXCEPTION 'PASS: §B3 approval, reschedule, duration_override, cancel and a recurring series with one taken date (rolled back)';
END
$verify$;


-- ═════════════════════════════════════════════════════════════════════════════
-- §R  TWO SESSIONS RACING — BY HAND, DEV ONLY
-- ═════════════════════════════════════════════════════════════════════════════
-- The advisory lock cannot be tested inside one block: it needs two sessions.
-- Open TWO SQL editor tabs on DEV. Rows are walk-ins named 'RB RACE' on a date
-- far beyond any booking window, written as the editor's role (the trigger
-- fires for every role). R.0 gives the values to paste; R.9 removes whatever a
-- test left behind — run it after EACH test. If another rule on DEV refuses
-- the 2027 date, use any date with no bookings for that provider instead, in
-- the tests and in R.9.
--
-- R.0  Pick the values (read-only). Paste them where the tests say
--      <provider>, <svc_non_parallel>, <svc_parallel_1>, <svc_parallel_2>.
--      Needs a provider with two parallel private services and one that is
--      not; on DEV that is the provider you tested parallel services on.
/*
SELECT ps.provider_id,
       (array_agg(ps.id ORDER BY ps.id) FILTER (WHERE NOT coalesce(ps.is_parallel, false)))[1] AS svc_non_parallel,
       (array_agg(ps.id ORDER BY ps.id) FILTER (WHERE coalesce(ps.is_parallel, false)))[1]     AS svc_parallel_1,
       (array_agg(ps.id ORDER BY ps.id) FILTER (WHERE coalesce(ps.is_parallel, false)))[2]     AS svc_parallel_2
FROM public.provider_services ps
WHERE ps.service_type IS DISTINCT FROM 'group'
GROUP BY ps.provider_id
HAVING count(*) FILTER (WHERE coalesce(ps.is_parallel, false)) >= 2
   AND count(*) FILTER (WHERE NOT coalesce(ps.is_parallel, false)) >= 1;
*/
--
-- In every test: run TAB 1 first, then TAB 2 within the 25 seconds.
--
-- R.1  SAME TIME, first tab COMMITS → the second waits, then is refused.
--      TAB 1 (one run, all four statements together):
/*
BEGIN;
INSERT INTO public.bookings (provider_id, user_id, service_ids, booking_date, booking_time, total_price, status, customer_name, customer_phone)
VALUES ('<provider>', NULL, ARRAY['<svc_non_parallel>']::uuid[], DATE '2027-12-01', '10:00', 0, 'confirmed', 'RB RACE', '0500000000');
SELECT pg_sleep(25);
COMMIT;
*/
--      TAB 2 (the same INSERT alone, no BEGIN):
/*
INSERT INTO public.bookings (provider_id, user_id, service_ids, booking_date, booking_time, total_price, status, customer_name, customer_phone)
VALUES ('<provider>', NULL, ARRAY['<svc_non_parallel>']::uuid[], DATE '2027-12-01', '10:00', 0, 'confirmed', 'RB RACE', '0500000000');
*/
--      EXPECT: tab 2 does not answer until tab 1 finishes, then fails with
--      DUPLICATE_SERVICE_BOOKING. (Without the lock it answers at once and
--      both rows exist.) Then R.9.
--
-- R.2  SAME TIME, first tab ROLLS BACK → the second waits, then SUCCEEDS.
--      TAB 1: as R.1 but end with ROLLBACK; instead of COMMIT;
--      TAB 2: as R.1.
--      EXPECT: tab 2 waits, then succeeds (1 row). Then R.9.
--
-- R.3  TWO PARALLEL SERVICES → the second waits, then SUCCEEDS.
--      TAB 1: as R.1 (COMMIT) with '<svc_parallel_1>'.
--      TAB 2: as R.1 with '<svc_parallel_2>'.
--      EXPECT: tab 2 waits (the lock is per provider and date, whatever the
--      service), then succeeds: 2 rows at 10:00. Then R.9.
--
-- R.4  A DIFFERENT DATE must NOT wait.
--      TAB 1: as R.1 (COMMIT).
--      TAB 2: as R.1 with DATE '2027-12-02'.
--      EXPECT: tab 2 answers AT ONCE and succeeds, while tab 1 is still
--      sleeping. Then R.9.
--
-- R.9  CLEAN UP after each test (DEV). Run it again: expect 0 rows returned.
--      Deleting fires the waiting-list capture trigger; on a 2027 date nobody
--      is waiting, so nothing is sent.
/*
DELETE FROM public.bookings
WHERE customer_name = 'RB RACE' AND booking_date IN (DATE '2027-12-01', DATE '2027-12-02')
RETURNING id, booking_date, booking_time, status;
*/


-- ═════════════════════════════════════════════════════════════════════════════
-- §E  ROLLBACK — inside a comment block on purpose
-- ═════════════════════════════════════════════════════════════════════════════
-- Restores the body that was live before 20261212000001, exactly
-- (df437a3a10bed417abf71b654353b570). ONE DO statement, atomic. It runs only when
-- the repaired body (fb65cd0e3b3ad3614977da91d2d69b54) is live: on any other
-- version it aborts and changes nothing. Roll the APP back first (or keep
-- PARALLEL_OVERLAP_ENABLED false): the restored body refuses parallel overlaps.
-- To run: copy everything between the comment markers.
/*
DO $rollback$
DECLARE
  c_old constant text := 'df437a3a10bed417abf71b654353b570';
  c_new constant text := 'fb65cd0e3b3ad3614977da91d2d69b54';
  v_fn      regprocedure := to_regprocedure('public.prevent_booking_conflicts()');
  v_hash    text;
  v_definer boolean;
  v_config  text[];
BEGIN
  IF v_fn IS NULL THEN
    RAISE EXCEPTION 'ABORT: public.prevent_booking_conflicts() does not exist. Nothing changed.';
  END IF;
  SELECT md5(replace(p.prosrc, E'\r', '')) INTO v_hash FROM pg_proc p WHERE p.oid = v_fn;
  IF v_hash = c_old THEN
    RAISE EXCEPTION 'ABORT: the previous body is already live — nothing to roll back. Nothing changed.';
  END IF;
  IF v_hash <> c_new THEN
    RAISE EXCEPTION 'ABORT: the live function hashes to % (CR stripped), not the repaired body % . Nothing changed.', v_hash, c_new;
  END IF;

  EXECUTE $ddl$
CREATE OR REPLACE FUNCTION public.prevent_booking_conflicts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  new_duration   integer;
  new_start_mins integer;
  new_end_mins   integer;
BEGIN
  IF NEW.status NOT IN ('confirmed','pending') THEN
    RETURN NEW;
  END IF;

  IF NEW.class_schedule_id IS NOT NULL THEN
    RETURN NEW;
  END IF;

  SELECT COALESCE(
    NEW.duration_override,
    COALESCE(NULLIF(SUM(ps.duration), 0), 30)
  )
  INTO new_duration
  FROM public.provider_services ps
  WHERE ps.provider_id = NEW.provider_id
    AND ps.id = ANY(NEW.service_ids);

  new_start_mins := booking_time_to_minutes(NEW.booking_time);
  new_end_mins   := new_start_mins + new_duration;

  IF EXISTS (
    SELECT 1
    FROM public.bookings b
    LEFT JOIN LATERAL (
      SELECT COALESCE(
        b.duration_override,
        COALESCE(NULLIF(SUM(ps2.duration), 0), 30)
      ) AS duration_minutes
      FROM public.provider_services ps2
      WHERE ps2.provider_id = b.provider_id
        AND ps2.id = ANY(b.service_ids)
    ) svc ON TRUE
    WHERE b.provider_id  = NEW.provider_id
      AND b.booking_date = NEW.booking_date
      AND b.status IN ('confirmed','pending')
      AND b.id IS DISTINCT FROM NEW.id
      AND b.class_schedule_id IS NULL
      AND b.staff_id IS NOT DISTINCT FROM NEW.staff_id
      AND b.service_ids && NEW.service_ids
      AND booking_time_to_minutes(b.booking_time) < new_end_mins
      AND booking_time_to_minutes(b.booking_time) + svc.duration_minutes > new_start_mins
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_SERVICE_BOOKING'
      USING HINT = 'overlapping booking for same service';
  END IF;

  IF NEW.service_ids IS NOT NULL AND array_length(NEW.service_ids,1) = 1 THEN
    DECLARE
      svc_type text;
      svc_cap  integer;
      cur_cnt  integer;
    BEGIN
      SELECT service_type, max_capacity
        INTO svc_type, svc_cap
        FROM public.provider_services
       WHERE id = NEW.service_ids[1];

      IF svc_type = 'group' THEN
        SELECT COUNT(*)
          INTO cur_cnt
          FROM public.bookings b2
          LEFT JOIN LATERAL (
            SELECT COALESCE(
              b2.duration_override,
              COALESCE(NULLIF(SUM(ps3.duration),0),30)
            ) AS duration_minutes
            FROM public.provider_services ps3
            WHERE ps3.provider_id = b2.provider_id
              AND ps3.id = ANY(b2.service_ids)
          ) svc3 ON TRUE
         WHERE b2.provider_id  = NEW.provider_id
           AND b2.booking_date = NEW.booking_date
           AND b2.status IN ('confirmed','pending')
           AND b2.id IS DISTINCT FROM NEW.id
           AND b2.service_ids[1] = NEW.service_ids[1]
           AND booking_time_to_minutes(b2.booking_time) < new_end_mins
           AND booking_time_to_minutes(b2.booking_time) + svc3.duration_minutes > new_start_mins;

        IF cur_cnt >= svc_cap THEN
          RAISE EXCEPTION 'GROUP_CLASS_FULL'
            USING HINT = 'group class is at capacity';
        END IF;
        RETURN NEW;
      END IF;
    END;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.bookings b
    LEFT JOIN LATERAL (
      SELECT COALESCE(
        b.duration_override,
        COALESCE(NULLIF(SUM(ps2.duration), 0), 30)
      ) AS duration_minutes
      FROM public.provider_services ps2
      WHERE ps2.provider_id = b.provider_id
        AND ps2.id = ANY(b.service_ids)
    ) svc ON TRUE
    WHERE b.provider_id  = NEW.provider_id
      AND b.booking_date = NEW.booking_date
      AND b.status IN ('confirmed','pending')
      AND b.id IS DISTINCT FROM NEW.id
      AND b.class_schedule_id IS NULL
      AND b.staff_id IS NOT DISTINCT FROM NEW.staff_id
      AND booking_time_to_minutes(b.booking_time) < new_end_mins
      AND booking_time_to_minutes(b.booking_time) + svc.duration_minutes > new_start_mins
  ) THEN
    RAISE EXCEPTION 'BOOKING_CONFLICT'
      USING HINT = 'time slot overlaps with existing booking';
  END IF;

  RETURN NEW;
END;
$function$
$ddl$;

  SELECT md5(replace(p.prosrc, E'\r', '')), p.prosecdef, p.proconfig
    INTO v_hash, v_definer, v_config
    FROM pg_proc p WHERE p.oid = v_fn;
  IF v_hash <> c_old THEN
    RAISE EXCEPTION 'ABORT: the restored body hashes to % (CR stripped), want %. Undone, nothing changed.', v_hash, c_old;
  END IF;
  IF NOT v_definer OR v_config IS DISTINCT FROM ARRAY['search_path=public'] THEN
    RAISE EXCEPTION 'ABORT: the restored function is prosecdef % / proconfig %, want true / {search_path=public}. Undone, nothing changed.', v_definer, v_config;
  END IF;
END
$rollback$;
*/
-- After a rollback, A.1 must show md5_no_cr = df437a3a10bed417abf71b654353b570.
