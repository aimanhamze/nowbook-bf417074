-- VERIFY for 20261228000001_booking_moves.sql
-- DEV first, then PROD.
--
-- HOW TO RUN. The SQL editor shows only the LAST statement's result, so run
-- ONE block at a time. Every block is a single statement.
--   §0   read-only, DEV and PROD, BEFORE applying. SAVE the results of 0.2 and
--        0.3: §A compares against them.
--   §A   read-only, DEV and PROD, AFTER applying.
--   §B   one DO block, DEV ONLY (refuses on PROD). It builds its own fixtures
--        and ENDS IN A RED ERROR on purpose: that is how it rolls back.
--          "PASS: …" = success.   "FAIL <case>: …" = send it to me.
--          "SETUP: …" = nothing was tested.
--   §R   rollback (commented out).
--
-- ORDER on DEV: §0 → apply → §A → §B.   On PROD: §0 → apply → §A.
--
-- md5 values are of prosrc with CR removed, so Windows line endings compare
-- equal. prevent_booking_conflicts must be fb65cd0e3b3ad3614977da91d2d69b54
-- before and after, on both projects.

-- ═════════════════════════════════════════════════════════════════════════════
-- §0  BEFORE applying — read-only
-- ═════════════════════════════════════════════════════════════════════════════

-- 0.1 Nothing with these names exists, and the bookings columns have the types
--     the trigger copies. Expect every column true.
SELECT to_regclass('public.booking_moves') IS NULL                              AS no_table_yet,
       to_regprocedure('public.log_booking_move()') IS NULL                     AS no_function_yet,
       NOT EXISTS (SELECT 1 FROM pg_trigger
                    WHERE tgrelid = 'public.bookings'::regclass
                      AND tgname = 'trg_log_booking_move')                      AS no_trigger_yet,
       (SELECT count(*) = 6
          FROM (VALUES ('id', 'uuid'), ('provider_id', 'uuid'), ('class_schedule_id', 'uuid'),
                       ('booking_date', 'date'), ('booking_time', 'text'), ('status', 'text')) w(col, typ)
          JOIN pg_attribute a ON a.attrelid = 'public.bookings'::regclass AND a.attname = w.col
                             AND NOT a.attisdropped AND format_type(a.atttypid, a.atttypmod) = w.typ)
                                                                                AS booking_columns_ok;

-- 0.2 FINGERPRINTS — SAVE THIS ROW. Expect trigger_count = 15,
--     existing_trigger_count = 15 and prevent_booking_conflicts_md5 =
--     fb65cd0e3b3ad3614977da91d2d69b54.
SELECT
  (SELECT count(*) FROM pg_trigger t
    WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal)        AS trigger_count,
  (SELECT count(*) FROM pg_trigger t
    WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal
      AND t.tgname <> 'trg_log_booking_move')                                    AS existing_trigger_count,
  (SELECT md5(string_agg(t.tgname || '|' || t.tgenabled::text || '|' || pg_get_triggerdef(t.oid),
                         '#' ORDER BY t.tgname))
     FROM pg_trigger t
    WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal
      AND t.tgname <> 'trg_log_booking_move')                                    AS existing_triggers_md5,
  (SELECT md5(string_agg(f.sig || '|' || f.body_md5 || '|' || f.prosecdef::text || '|' || coalesce(f.proconfig::text, ''),
                         '#' ORDER BY f.sig))
     FROM (SELECT DISTINCT p.oid::regprocedure::text AS sig,
                  md5(replace(p.prosrc, E'\r', ''))  AS body_md5,
                  p.prosecdef, p.proconfig
             FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
            WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal
              AND t.tgname <> 'trg_log_booking_move') f)                         AS existing_functions_md5,
  (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p
    WHERE p.oid = to_regprocedure('public.prevent_booking_conflicts()'))         AS prevent_booking_conflicts_md5,
  (SELECT count(*) FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'bookings')                      AS policy_count,
  (SELECT md5(string_agg(policyname || '|' || permissive || '|' || cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''),
                         '#' ORDER BY policyname))
     FROM pg_policies WHERE schemaname = 'public' AND tablename = 'bookings')    AS policies_md5;

-- 0.3 One row per trigger — SAVE IT. If a fingerprint differs after the
--     migration, this shows which trigger or function moved. Expect 15 rows.
SELECT t.tgname, t.tgenabled AS enabled, p.oid::regprocedure::text AS calls,
       md5(replace(p.prosrc, E'\r', '')) AS function_md5, p.prosecdef, p.proconfig,
       md5(pg_get_triggerdef(t.oid)) AS definition_md5
FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal
ORDER BY t.tgname;

-- 0.4 Times stored in another format. Read-only information, not a condition:
--     the trigger compares the first 5 characters, so a stored "9:30" that is
--     re-saved as "09:30" would count as a move. Expect 0 rows.
SELECT CASE WHEN booking_time ~ '^[0-9]{2}:[0-9]{2}:' THEN 'HH:MM:SS (fine)'
            ELSE 'other (tell me)' END AS format,
       count(*) AS bookings, min(booking_time) AS example, max(booking_date) AS latest_date
FROM public.bookings
WHERE booking_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
GROUP BY 1;


-- ═════════════════════════════════════════════════════════════════════════════
-- §A  AFTER applying — read-only
-- ═════════════════════════════════════════════════════════════════════════════

-- A.1 The table. Expect 11 rows, exactly:
--       id          uuid                      not null  gen_random_uuid()
--       booking_id  uuid                      not null
--       provider_id uuid                      not null
--       old_date    date                      not null
--       old_time    text                      not null
--       new_date    date                      not null
--       new_time    text                      not null
--       old_status  text                      not null
--       new_status  text                      not null
--       moved_by    uuid                      NULL allowed
--       created_at  timestamp with time zone  not null  now()
SELECT a.attname AS column_name, format_type(a.atttypid, a.atttypmod) AS type,
       a.attnotnull AS not_null, pg_get_expr(d.adbin, d.adrelid) AS default_value
FROM pg_attribute a
LEFT JOIN pg_attrdef d ON d.adrelid = a.attrelid AND d.adnum = a.attnum
WHERE a.attrelid = 'public.booking_moves'::regclass AND a.attnum > 0 AND NOT a.attisdropped
ORDER BY a.attnum;

-- A.2 RLS, keys and index. Expect every column true.
SELECT c.relrowsecurity                                                          AS rls_on,
       NOT c.relforcerowsecurity                                                 AS rls_not_forced,
       NOT EXISTS (SELECT 1 FROM pg_policies
                    WHERE schemaname = 'public' AND tablename = 'booking_moves') AS no_policies,
       (SELECT count(*) = 1 FROM pg_constraint k
         WHERE k.conrelid = c.oid AND k.contype = 'p'
           AND pg_get_constraintdef(k.oid) = 'PRIMARY KEY (id)')                 AS primary_key_ok,
       (SELECT count(*) = 1 AND bool_and(k.confrelid = 'public.bookings'::regclass AND k.confdeltype = 'c'
                                     AND pg_get_constraintdef(k.oid) LIKE 'FOREIGN KEY (booking_id)%(id) ON DELETE CASCADE')
          FROM pg_constraint k WHERE k.conrelid = c.oid AND k.contype = 'f')     AS booking_fk_cascades,
       EXISTS (SELECT 1 FROM pg_index i
                WHERE i.indrelid = c.oid AND i.indisvalid
                  AND pg_get_indexdef(i.indexrelid) LIKE '%USING btree (booking_id, created_at DESC)') AS index_ok
FROM pg_class c WHERE c.oid = 'public.booking_moves'::regclass;

-- A.3 Table access. Expect 3 rows: anon and authenticated all false;
--     service_role can_select true and everything else false.
--     Then public_has_grant false on every row.
SELECT r.rolname AS role,
       has_table_privilege(r.rolname, 'public.booking_moves', 'SELECT')     AS can_select,
       has_table_privilege(r.rolname, 'public.booking_moves', 'INSERT')     AS can_insert,
       has_table_privilege(r.rolname, 'public.booking_moves', 'UPDATE')     AS can_update,
       has_table_privilege(r.rolname, 'public.booking_moves', 'DELETE')     AS can_delete,
       has_table_privilege(r.rolname, 'public.booking_moves', 'TRUNCATE')   AS can_truncate,
       has_table_privilege(r.rolname, 'public.booking_moves', 'REFERENCES') AS can_reference,
       has_table_privilege(r.rolname, 'public.booking_moves', 'TRIGGER')    AS can_trigger,
       EXISTS (SELECT 1 FROM pg_class c, aclexplode(c.relacl) x
                WHERE c.oid = 'public.booking_moves'::regclass AND x.grantee = 0) AS public_has_grant
FROM (VALUES ('anon'), ('authenticated'), ('service_role')) r(rolname)
ORDER BY 1;

-- A.4 The function. Expect security_definer, search_path_pinned, same_owner,
--     returns_trigger and catches_errors true; anon, authenticated and public
--     false. service_role_can_execute is true: Supabase's default grant, and
--     harmless (a trigger function cannot be called directly).
SELECT p.prosecdef                                                AS security_definer,
       p.proconfig,
       p.proconfig IS NOT DISTINCT FROM ARRAY['search_path=""']   AS search_path_pinned,
       p.proowner = (SELECT relowner FROM pg_class WHERE oid = 'public.booking_moves'::regclass) AS same_owner,
       p.prorettype = 'pg_catalog.trigger'::regtype               AS returns_trigger,
       p.prosrc LIKE '%EXCEPTION WHEN OTHERS THEN%RAISE WARNING%' AS catches_errors,
       has_function_privilege('anon', p.oid, 'EXECUTE')           AS anon_can_execute,
       has_function_privilege('authenticated', p.oid, 'EXECUTE')  AS authenticated_can_execute,
       EXISTS (SELECT 1 FROM aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) x
                WHERE x.grantee = 0)                              AS public_can_execute,
       has_function_privilege('service_role', p.oid, 'EXECUTE')   AS service_role_can_execute
FROM pg_proc p
WHERE p.oid = 'public.log_booking_move()'::regprocedure;

-- A.5 The trigger. Expect 1 row: enabled = O, after_update_row true,
--     no_column_list true, and a WHEN that names class_schedule_id,
--     booking_date and "left"(booking_time, 5).
SELECT t.tgname, t.tgenabled AS enabled,
       pg_get_triggerdef(t.oid) LIKE '%AFTER UPDATE ON public.bookings FOR EACH ROW WHEN %' AS after_update_row,
       cardinality(t.tgattr::int2[]) = 0                                          AS no_column_list,
       pg_get_triggerdef(t.oid)                                                   AS definition
FROM pg_trigger t
WHERE t.tgrelid = 'public.bookings'::regclass AND t.tgname = 'trg_log_booking_move';

-- A.6 FINGERPRINTS again. Must equal the row saved from 0.2, column for column,
--     EXCEPT trigger_count, which goes 15 -> 16.
SELECT
  (SELECT count(*) FROM pg_trigger t
    WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal)        AS trigger_count,
  (SELECT count(*) FROM pg_trigger t
    WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal
      AND t.tgname <> 'trg_log_booking_move')                                    AS existing_trigger_count,
  (SELECT md5(string_agg(t.tgname || '|' || t.tgenabled::text || '|' || pg_get_triggerdef(t.oid),
                         '#' ORDER BY t.tgname))
     FROM pg_trigger t
    WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal
      AND t.tgname <> 'trg_log_booking_move')                                    AS existing_triggers_md5,
  (SELECT md5(string_agg(f.sig || '|' || f.body_md5 || '|' || f.prosecdef::text || '|' || coalesce(f.proconfig::text, ''),
                         '#' ORDER BY f.sig))
     FROM (SELECT DISTINCT p.oid::regprocedure::text AS sig,
                  md5(replace(p.prosrc, E'\r', ''))  AS body_md5,
                  p.prosecdef, p.proconfig
             FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
            WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal
              AND t.tgname <> 'trg_log_booking_move') f)                         AS existing_functions_md5,
  (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p
    WHERE p.oid = to_regprocedure('public.prevent_booking_conflicts()'))         AS prevent_booking_conflicts_md5,
  (SELECT count(*) FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'bookings')                      AS policy_count,
  (SELECT md5(string_agg(policyname || '|' || permissive || '|' || cmd || '|' || roles::text || '|' || coalesce(qual, '') || '|' || coalesce(with_check, ''),
                         '#' ORDER BY policyname))
     FROM pg_policies WHERE schemaname = 'public' AND tablename = 'bookings')    AS policies_md5;

-- A.7 One row per trigger. Must equal 0.3 plus ONE new row, trg_log_booking_move.
SELECT t.tgname, t.tgenabled AS enabled, p.oid::regprocedure::text AS calls,
       md5(replace(p.prosrc, E'\r', '')) AS function_md5, p.prosecdef, p.proconfig,
       md5(pg_get_triggerdef(t.oid)) AS definition_md5
FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
WHERE t.tgrelid = 'public.bookings'::regclass AND NOT t.tgisinternal
ORDER BY t.tgname;


-- ═════════════════════════════════════════════════════════════════════════════
-- §B  BEHAVIOUR TESTS — DEV ONLY, PERSISTS NOTHING
-- ═════════════════════════════════════════════════════════════════════════════

-- Triggers ON, row-level security ON. Every booking is written, moved, approved,
-- cancelled and deleted by the real actor under the `authenticated` role with
-- JWT claims. Every such write must change exactly 1 row: an update that RLS
-- silently filters to 0 rows is a FAIL, not a quiet pass.
--
--   T1   provider moves a confirmed booking (date and time)  → 1 row, confirmed → confirmed, moved_by = provider
--   T2   customer moves, no approval                         → 1 row, moved_by = customer
--   T3   customer moves, approval required                   → 1 row, confirmed → pending
--   T4   same time saved again, and 09:00 → 09:00:00         → no row
--   T5   approve, duration change, cancel                    → no row
--   T6   two moves                                           → 2 rows
--   T7   class booking moved                                 → no row
--   T8   the log table refuses every insert                  → the move still succeeds
--   T9   anon and authenticated: select/insert/update/delete → permission denied
--   T10  deleting the booking deletes its moves
--   T11  (extra) moved with no user session                  → 1 row, moved_by NULL
--
-- Nothing to edit. The block picks the first non-fitness provider with an owner,
-- two customer accounts with no provider/admin role, and free days. It changes
-- that provider's reschedule and approval settings, inside the rollback only.
DO $verify$
DECLARE
  v_provider uuid := NULL;   -- optional: a DEV provider_profiles.id

  v_today date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_prod boolean := false;
  v_owner uuid; a uuid; b uuid;
  d date; d2 date;
  svc uuid; cls uuid; bk uuid;
  v_n integer; v_txt text; v_role text; v_sql text;
  NOGO constant text := '42501 permission denied for table booking_moves';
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
  IF to_regclass('public.booking_moves') IS NULL
     OR NOT EXISTS (SELECT 1 FROM pg_trigger t
                     WHERE t.tgrelid = 'public.bookings'::regclass AND t.tgname = 'trg_log_booking_move'
                       AND t.tgenabled = 'O') THEN
    RAISE EXCEPTION 'SETUP: apply 20261228000001_booking_moves.sql first';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_trigger t
                  WHERE t.tgrelid = 'public.bookings'::regclass AND t.tgname = 'trg_enforce_customer_reschedule'
                    AND t.tgenabled = 'O') THEN
    RAISE EXCEPTION 'SETUP: trg_enforce_customer_reschedule is missing or not enabled on public.bookings';
  END IF;
  IF (SELECT md5(replace(p.prosrc, E'\r', '')) FROM pg_proc p
       WHERE p.oid = 'public.prevent_booking_conflicts()'::regprocedure) <> 'fb65cd0e3b3ad3614977da91d2d69b54' THEN
    RAISE EXCEPTION 'SETUP: prevent_booking_conflicts is not the PROD body (fb65cd0e…) here';
  END IF;
  IF current_setting('session_replication_role') <> 'origin' THEN
    RAISE EXCEPTION 'SETUP: session_replication_role is %, must be origin (triggers would not fire)', current_setting('session_replication_role');
  END IF;
  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.bookings'::regclass) THEN
    RAISE EXCEPTION 'SETUP: row-level security is not enabled on public.bookings';
  END IF;
  IF (SELECT bool_or(rolsuper OR rolbypassrls) FROM pg_roles WHERE rolname IN ('anon', 'authenticated')) THEN
    RAISE EXCEPTION 'SETUP: role anon or authenticated bypasses RLS on this database';
  END IF;

  -- ── Helpers, dropped with the rollback ─────────────────────────────────────
  -- JWT claims only (auth.uid()); NULL = no user, i.e. the SQL editor.
  CREATE FUNCTION pg_temp.bm_as(p_uid uuid) RETURNS void LANGUAGE sql AS $h$
    SELECT set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true),
           set_config('request.jwt.claims',
                      CASE WHEN p_uid IS NULL THEN '' ELSE json_build_object('sub', p_uid, 'role', 'authenticated')::text END,
                      true);
  $h$;
  -- Runs p_sql as p_role / p_uid. Returns 'OK <rows>', or 'SQLSTATE message'.
  CREATE FUNCTION pg_temp.bm_try(p_role text, p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $h$
  DECLARE n integer;
  BEGIN
    PERFORM pg_temp.bm_as(p_uid);
    EXECUTE format('SET LOCAL ROLE %I', p_role);
    IF current_user <> p_role OR auth.uid() IS DISTINCT FROM p_uid THEN
      RAISE EXCEPTION 'HARNESS: running as % / %, not as the intended account', current_user, auth.uid();
    END IF;
    EXECUTE p_sql;
    GET DIAGNOSTICS n = ROW_COUNT;
    RESET ROLE;
    PERFORM pg_temp.bm_as(NULL);
    RETURN 'OK ' || n;
  EXCEPTION WHEN OTHERS THEN
    RETURN SQLSTATE || ' ' || SQLERRM;   -- the failed block's SET LOCAL ROLE / claims roll back with it
  END $h$;
  CREATE FUNCTION pg_temp.bm_expect(p_label text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $h$
  BEGIN
    IF p_got IS DISTINCT FROM p_want THEN
      RAISE EXCEPTION 'FAIL %: got %, want %', p_label, coalesce(p_got, 'NULL'), p_want;
    END IF;
  END $h$;
  -- Changes one booking as that account; must hit exactly 1 row.
  CREATE FUNCTION pg_temp.bm_set(p_label text, p_uid uuid, p_id uuid, p_set text) RETURNS void LANGUAGE sql AS $h$
    SELECT pg_temp.bm_expect(p_label, pg_temp.bm_try('authenticated', p_uid,
      format('UPDATE public.bookings SET %s WHERE id = %L', p_set, p_id)), 'OK 1');
  $h$;
  -- A customer books for themselves, as the app does. Returns the id.
  CREATE FUNCTION pg_temp.bm_book(p_label text, p_uid uuid, p_prov uuid, p_svc uuid, p_date date, p_time text, p_status text)
  RETURNS uuid LANGUAGE plpgsql AS $h$
  DECLARE v uuid := gen_random_uuid();
  BEGIN
    PERFORM pg_temp.bm_expect(p_label || ' (booking)', pg_temp.bm_try('authenticated', p_uid, format(
      'INSERT INTO public.bookings (id, provider_id, user_id, service_ids, booking_date, booking_time, total_price, status) '
      || 'VALUES (%L, %L, %L, ARRAY[%L]::uuid[], %L, %L, 0, %L)', v, p_prov, p_uid, p_svc, p_date, p_time, p_status)), 'OK 1');
    PERFORM pg_temp.bm_expect(p_label || ' (stored status)', (SELECT x.status FROM public.bookings x WHERE x.id = v), p_status);
    RETURN v;
  END $h$;
  -- The booking as stored now: 'date time status'.
  CREATE FUNCTION pg_temp.bm_now(p_id uuid) RETURNS text LANGUAGE sql AS $h$
    SELECT x.booking_date || ' ' || x.booking_time || ' ' || x.status FROM public.bookings x WHERE x.id = p_id;
  $h$;
  -- Every recorded move of a booking, on one line; 'none' if there is none.
  CREATE FUNCTION pg_temp.bm_moves(p_id uuid) RETURNS text LANGUAGE sql AS $h$
    SELECT coalesce(string_agg(format('%s %s %s > %s %s %s by %s', m.old_date, m.old_time, m.old_status,
                                      m.new_date, m.new_time, m.new_status, coalesce(m.moved_by::text, 'server')),
                               ' ; ' ORDER BY m.old_date, m.old_time), 'none')
      FROM public.booking_moves m WHERE m.booking_id = p_id;
  $h$;

  PERFORM pg_temp.bm_as(NULL);

  -- ── Fixtures (as the SQL editor) ───────────────────────────────────────────
  IF v_provider IS NULL THEN
    SELECT pp.id INTO v_provider FROM public.provider_profiles pp
     WHERE pp.user_id IS NOT NULL AND pp.category IS DISTINCT FROM 'fitness_studio'
     ORDER BY pp.id LIMIT 1;
  END IF;
  SELECT pp.user_id INTO v_owner FROM public.provider_profiles pp
   WHERE pp.id = v_provider AND pp.category IS DISTINCT FROM 'fitness_studio';
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'SETUP: no usable provider (need one with a user_id, not a fitness_studio)';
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

  -- Two days from the day after tomorrow on (no lead-time check) with no active
  -- booking and not blocked, so nothing already on DEV can change a result.
  SELECT min(f.g), max(f.g) INTO d, d2
    FROM (SELECT gs::date AS g FROM generate_series(v_today + 2, v_today + 50, interval '1 day') gs
           WHERE NOT EXISTS (SELECT 1 FROM public.bookings x
                              WHERE x.provider_id = v_provider AND x.booking_date = gs::date
                                AND x.status IN ('confirmed', 'pending'))
             AND NOT EXISTS (SELECT 1 FROM public.provider_blocked_dates bd
                              WHERE bd.provider_id = v_provider AND bd.blocked_date = gs::date)
           ORDER BY gs LIMIT 2) f;
  IF d IS NULL OR d = d2 THEN RAISE EXCEPTION 'SETUP: need 2 free days in the next 50 for this provider'; END IF;

  UPDATE public.provider_profiles
     SET allow_customer_reschedule = true, requires_booking_approval = false,
         cancellation_notice_hours = 0, booking_window_days = 60
   WHERE id = v_provider;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity)
    VALUES (v_provider, 'BM VERIFY', 30, 100, 'private', 1) RETURNING id INTO svc;

  -- ── T1  provider moves a confirmed booking ─────────────────────────────────
  bk := pg_temp.bm_book('T1', a, v_provider, svc, d, '08:00', 'confirmed');
  PERFORM pg_temp.bm_expect('T1 (a new booking is not a move)', pg_temp.bm_moves(bk), 'none');
  PERFORM pg_temp.bm_set('T1 (move)', v_owner, bk, format('booking_date = %L, booking_time = ''09:00''', d2));
  PERFORM pg_temp.bm_expect('T1 (booking)', pg_temp.bm_now(bk), d2 || ' 09:00 confirmed');
  PERFORM pg_temp.bm_expect('T1', pg_temp.bm_moves(bk),
    format('%s 08:00 confirmed > %s 09:00 confirmed by %s', d, d2, v_owner));
  IF (SELECT m.provider_id FROM public.booking_moves m WHERE m.booking_id = bk) IS DISTINCT FROM v_provider THEN
    RAISE EXCEPTION 'FAIL T1: wrong provider_id on the move';
  END IF;

  -- ── T2  customer moves, no approval ────────────────────────────────────────
  bk := pg_temp.bm_book('T2', b, v_provider, svc, d, '10:00', 'confirmed');
  PERFORM pg_temp.bm_set('T2 (move)', b, bk, format('booking_date = %L, booking_time = ''11:00''', d));
  PERFORM pg_temp.bm_expect('T2', pg_temp.bm_moves(bk),
    format('%s 10:00 confirmed > %s 11:00 confirmed by %s', d, d, b));

  -- ── T3  customer moves, approval required ──────────────────────────────────
  -- Booked while approval is off (with it on, a new booking starts pending).
  bk := pg_temp.bm_book('T3', a, v_provider, svc, d, '12:00', 'confirmed');
  UPDATE public.provider_profiles SET requires_booking_approval = true WHERE id = v_provider;
  PERFORM pg_temp.bm_set('T3 (move)', a, bk, format('booking_date = %L, booking_time = ''13:00''', d));
  PERFORM pg_temp.bm_expect('T3 (booking)', pg_temp.bm_now(bk), d || ' 13:00 pending');
  PERFORM pg_temp.bm_expect('T3', pg_temp.bm_moves(bk),
    format('%s 12:00 confirmed > %s 13:00 pending by %s', d, d, a));

  -- ── T5  approve, duration change, cancel ───────────────────────────────────
  -- Before T4 because approval is still on, so the booking starts pending.
  bk := pg_temp.bm_book('T5', b, v_provider, svc, d, '14:00', 'pending');
  PERFORM pg_temp.bm_set('T5 (approve)', v_owner, bk, 'status = ''confirmed''');
  PERFORM pg_temp.bm_set('T5 (duration)', v_owner, bk, 'duration_override = 45');
  PERFORM pg_temp.bm_set('T5 (cancel)', b, bk, 'status = ''cancelled''');
  PERFORM pg_temp.bm_expect('T5 (booking)', pg_temp.bm_now(bk), d || ' 14:00 cancelled');
  PERFORM pg_temp.bm_expect('T5', pg_temp.bm_moves(bk), 'none');
  UPDATE public.provider_profiles SET requires_booking_approval = false WHERE id = v_provider;

  -- ── T4  the same time saved again ──────────────────────────────────────────
  bk := pg_temp.bm_book('T4', a, v_provider, svc, d2, '15:00', 'confirmed');
  PERFORM pg_temp.bm_set('T4 (same time, provider)', v_owner, bk, format('booking_date = %L, booking_time = ''15:00''', d2));
  PERFORM pg_temp.bm_set('T4 (same time, customer)', a, bk, format('booking_date = %L, booking_time = ''15:00''', d2));
  PERFORM pg_temp.bm_set('T4 (15:00 to 15:00:00)', v_owner, bk, 'booking_time = ''15:00:00''');
  PERFORM pg_temp.bm_expect('T4 (booking)', pg_temp.bm_now(bk), d2 || ' 15:00:00 confirmed');
  PERFORM pg_temp.bm_set('T4 (15:00:00 to 15:00)', v_owner, bk, 'booking_time = ''15:00''');
  PERFORM pg_temp.bm_expect('T4', pg_temp.bm_moves(bk), 'none');

  -- ── T6  two moves ──────────────────────────────────────────────────────────
  bk := pg_temp.bm_book('T6', b, v_provider, svc, d2, '16:00', 'confirmed');
  PERFORM pg_temp.bm_set('T6 (first move)', v_owner, bk, 'booking_time = ''17:00''');
  PERFORM pg_temp.bm_set('T6 (second move)', v_owner, bk, 'booking_time = ''18:00''');
  v_txt := format('%s 16:00 confirmed > %s 17:00 confirmed by %s ; %s 17:00 confirmed > %s 18:00 confirmed by %s',
                  d2, d2, v_owner, d2, d2, v_owner);
  PERFORM pg_temp.bm_expect('T6', pg_temp.bm_moves(bk), v_txt);

  -- ── T9  nobody signed in, or signed out, can touch the table ───────────────
  FOREACH v_role IN ARRAY ARRAY['anon', 'authenticated'] LOOP
    FOREACH v_sql IN ARRAY ARRAY[
      'SELECT 1 FROM public.booking_moves',
      format('INSERT INTO public.booking_moves (booking_id, provider_id, old_date, old_time, new_date, new_time, old_status, new_status) '
             || 'VALUES (%L, %L, %L, ''16:00'', %L, ''17:00'', ''confirmed'', ''confirmed'')', bk, v_provider, d2, d2),
      'UPDATE public.booking_moves SET new_time = ''00:00''',
      'DELETE FROM public.booking_moves'
    ] LOOP
      -- signed in: as the customer whose booking it is, and as the provider
      PERFORM pg_temp.bm_expect('T9 ' || v_role || ': ' || left(v_sql, 6),
        pg_temp.bm_try(v_role, CASE WHEN v_role = 'authenticated' THEN b END, v_sql), NOGO);
      IF v_role = 'authenticated' THEN
        PERFORM pg_temp.bm_expect('T9 provider: ' || left(v_sql, 6), pg_temp.bm_try(v_role, v_owner, v_sql), NOGO);
      END IF;
    END LOOP;
  END LOOP;
  PERFORM pg_temp.bm_expect('T9 (moves untouched)', pg_temp.bm_moves(bk), v_txt);

  -- ── T10  deleting the booking deletes its moves ────────────────────────────
  PERFORM pg_temp.bm_expect('T10 (delete as the provider)', pg_temp.bm_try('authenticated', v_owner,
    format('DELETE FROM public.bookings WHERE id = %L', bk)), 'OK 1');
  PERFORM pg_temp.bm_expect('T10', pg_temp.bm_moves(bk), 'none');

  -- ── T11  moved with no user session (the server) ───────────────────────────
  bk := pg_temp.bm_book('T11', b, v_provider, svc, d2, '19:00', 'confirmed');
  UPDATE public.bookings SET booking_time = '20:00' WHERE id = bk;
  PERFORM pg_temp.bm_expect('T11', pg_temp.bm_moves(bk),
    format('%s 19:00 confirmed > %s 20:00 confirmed by server', d2, d2));

  -- ── T7  class booking ──────────────────────────────────────────────────────
  INSERT INTO public.provider_class_schedule (provider_id, class_name, class_type, day_of_week, start_time, duration_minutes, max_capacity)
    VALUES (v_provider, 'BM VERIFY CLASS', 'group', extract(dow FROM d)::int, '06:00', 30, 5) RETURNING id INTO cls;
  bk := gen_random_uuid();
  PERFORM pg_temp.bm_expect('T7 (class booking, added by the provider)', pg_temp.bm_try('authenticated', v_owner, format(
    'INSERT INTO public.bookings (id, provider_id, user_id, service_ids, booking_date, booking_time, total_price, status, customer_name, customer_phone, class_schedule_id) '
    || 'VALUES (%L, %L, NULL, ''{}''::uuid[], %L, ''06:00'', 0, ''confirmed'', ''BM VERIFY WALKIN'', ''0500000000'', %L)',
    bk, v_provider, d, cls)), 'OK 1');
  PERFORM pg_temp.bm_set('T7 (move)', v_owner, bk, format('booking_date = %L, booking_time = ''07:00''', d2));
  PERFORM pg_temp.bm_expect('T7 (booking)', pg_temp.bm_now(bk), d2 || ' 07:00 confirmed');
  PERFORM pg_temp.bm_expect('T7', pg_temp.bm_moves(bk), 'none');

  -- ── T8  a broken log table does not block the move ─────────────────────────
  bk := pg_temp.bm_book('T8', a, v_provider, svc, d, '21:00', 'confirmed');
  SELECT count(*) INTO v_n FROM public.booking_moves;
  ALTER TABLE public.booking_moves ADD CONSTRAINT bm_verify_broken CHECK (false) NOT VALID;
  PERFORM pg_temp.bm_set('T8 (provider move)', v_owner, bk, 'booking_time = ''22:00''');
  PERFORM pg_temp.bm_set('T8 (customer move)', a, bk, 'booking_time = ''22:30''');
  PERFORM pg_temp.bm_expect('T8 (booking)', pg_temp.bm_now(bk), d || ' 22:30 confirmed');
  IF (SELECT count(*) FROM public.booking_moves) <> v_n THEN
    RAISE EXCEPTION 'FAIL T8: the table was not really broken, so nothing was tested';
  END IF;

  RAISE EXCEPTION 'PASS: booking_moves T1–T11 (rolled back)';
END
$verify$;


-- ═════════════════════════════════════════════════════════════════════════════
-- §R  ROLLBACK — commented out on purpose
-- ═════════════════════════════════════════════════════════════════════════════

-- Removes the trigger, the function and the table WITH every recorded move.
-- bookings itself is not changed. Do this only while nothing reads
-- booking_moves: once the WhatsApp "moved" message is live, take that out first.
-- To use: select the lines between the markers, without the markers.
/* ───────────────────────────── §R begin ─────────────────────────────
BEGIN;
SET LOCAL lock_timeout = '3s';
DROP TRIGGER IF EXISTS trg_log_booking_move ON public.bookings;
DROP FUNCTION IF EXISTS public.log_booking_move();
DROP TABLE IF EXISTS public.booking_moves;
COMMIT;
   ────────────────────────────── §R end ────────────────────────────── */
