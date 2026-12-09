-- VERIFY for 20261209000001_provider_slug.sql
-- DEV first, then PROD.
--
-- HOW TO RUN. The SQL editor shows only the LAST statement's result, so run
-- ONE block at a time. Every block is a single statement; none ends on
-- ROLLBACK.
--   §0   catalog SELECTs — read-only, DEV and PROD, BEFORE applying.
--        Keep the results: §A compares against them.
--   §A   catalog SELECTs — read-only, DEV and PROD, AFTER applying.
--   §B   ONE DO block, DEV ONLY (it refuses on PROD). Builds its own
--        fixtures; the final exception rolls everything back.
--        Ends in an ERROR on purpose: "PASS: …" or "FAIL Tn: …".
--   §E   rollback.
--
-- ORDER: §0 → apply 20261209000001 → §A → §B (DEV).


-- ── §0 BEFORE applying — the LIVE database, not the repo ──────────────────

-- 0a. Rows and columns. Note both numbers. Expect has_slug = false.
SELECT (SELECT count(*) FROM public.provider_profiles) AS provider_rows,
       count(*)                                        AS columns,
       bool_or(c.column_name = 'slug')                 AS has_slug
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.table_name = 'provider_profiles';

-- 0b. The policies. Expect 4 rows. Note `fingerprint` (the same on every
--     row): §A4 must show the same value.
SELECT p.policyname, p.cmd, p.roles, p.qual, p.with_check,
       md5((array_agg(p.policyname || '|' || p.cmd || '|' || p.roles::text || '|' ||
                      COALESCE(p.qual, '') || '|' || COALESCE(p.with_check, ''))
            OVER (ORDER BY p.policyname
                  ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING))::text) AS fingerprint
FROM pg_policies p
WHERE p.schemaname = 'public' AND p.tablename = 'provider_profiles'
ORDER BY p.policyname;

-- 0c. The triggers. Expect 4 rows, none named trg_provider_slug_guard.
--     Note `fingerprint`: §A5 shows the same 4 definitions plus one.
SELECT t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS definition,
       md5((array_agg(pg_get_triggerdef(t.oid))
            OVER (ORDER BY t.tgname
                  ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING))::text) AS fingerprint
FROM pg_trigger t
WHERE t.tgrelid = 'public.provider_profiles'::regclass AND NOT t.tgisinternal
ORDER BY t.tgname;

-- 0d. The constraints. Expect 8 rows, none named provider_profiles_slug_format.
SELECT c.conname, c.contype, pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
WHERE c.conrelid = 'public.provider_profiles'::regclass
ORDER BY c.conname;

-- 0e. The names are free. Expect ZERO rows.
SELECT 'function' AS kind, p.oid::regprocedure::text AS name
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND p.proname IN ('provider_slug_reserved_words', 'provider_slug_problem', 'provider_slug_guard',
                    'resolve_provider_slug', 'check_provider_slug')
UNION ALL
SELECT 'relation', c.relname
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE n.nspname = 'public'
  AND c.relname IN ('provider_slug_history', 'provider_profiles_slug_unique',
                    'provider_slug_history_provider_id_idx');

-- 0f. What the functions read. Expect 4 rows, every found = true
--     (user_roles.role may be the enum app_role or text — both work).
SELECT w.tbl, w.col, (c.column_name IS NOT NULL) AS found, c.data_type, c.udt_name
FROM (VALUES ('provider_profiles', 'id'), ('provider_profiles', 'user_id'),
             ('user_roles', 'user_id'), ('user_roles', 'role')) AS w(tbl, col)
LEFT JOIN information_schema.columns c
       ON c.table_schema = 'public' AND c.table_name = w.tbl AND c.column_name = w.col
ORDER BY w.tbl, w.col;


-- ── §A AFTER applying ─────────────────────────────────────────────────────

-- A1. The column, its CHECK, its unique index, and no data. Expect ONE row:
--       columns        = 0a's number + 1
--       provider_rows  = 0a's number
--       slug_type text   slug_nullable YES   slug_default NULL
--       check_def  slug IS NULL, OR char_length(slug) >= 3 AND <= 30 AND
--                  slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'  (Postgres prints it with
--                  its own brackets; the three conditions are what matters)
--       index_def  CREATE UNIQUE INDEX provider_profiles_slug_unique ON
--                  public.provider_profiles USING btree (slug)
--       rows_without_slug = provider_rows   (nothing was backfilled)
SELECT (SELECT count(*) FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'provider_profiles')            AS columns,
       (SELECT count(*) FROM public.provider_profiles)                                 AS provider_rows,
       (SELECT count(*) FROM public.provider_profiles WHERE slug IS NULL)              AS rows_without_slug,
       c.data_type AS slug_type, c.is_nullable AS slug_nullable, c.column_default AS slug_default,
       (SELECT pg_get_constraintdef(k.oid) FROM pg_constraint k
        WHERE k.conrelid = 'public.provider_profiles'::regclass
          AND k.conname = 'provider_profiles_slug_format')                             AS check_def,
       (SELECT i.indexdef FROM pg_indexes i
        WHERE i.schemaname = 'public' AND i.indexname = 'provider_profiles_slug_unique') AS index_def
FROM information_schema.columns c
WHERE c.table_schema = 'public' AND c.table_name = 'provider_profiles' AND c.column_name = 'slug';

-- A2. The history table. Expect ONE row:
--       rls_on true   rls_forced false   policies 0   rows 0
--       columns  slug text, provider_id uuid, retired_at timestamp with time zone
--       pkey     PRIMARY KEY (slug)
--       fkey     FOREIGN KEY (provider_id) REFERENCES provider_profiles(id) ON DELETE CASCADE
--       anon_privs and auth_privs: EMPTY ({} or NULL) — not one privilege
--       public_privs 0
--       service_privs: whatever Supabase's default gives service_role (it
--       bypasses RLS anyway; this migration neither uses nor touches it)
SELECT c.relrowsecurity AS rls_on, c.relforcerowsecurity AS rls_forced,
       (SELECT count(*) FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = 'provider_slug_history')        AS policies,
       (SELECT count(*) FROM public.provider_slug_history)                              AS rows,
       (SELECT string_agg(a.attname || ' ' || format_type(a.atttypid, a.atttypmod), ', ' ORDER BY a.attnum)
        FROM pg_attribute a WHERE a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped) AS columns,
       (SELECT pg_get_constraintdef(k.oid) FROM pg_constraint k
        WHERE k.conrelid = c.oid AND k.contype = 'p')                                   AS pkey,
       (SELECT pg_get_constraintdef(k.oid) FROM pg_constraint k
        WHERE k.conrelid = c.oid AND k.contype = 'f')                                   AS fkey,
       (SELECT array_agg(x.priv) FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS x(priv)
        WHERE has_table_privilege('anon', c.oid, x.priv))                               AS anon_privs,
       (SELECT array_agg(x.priv) FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE','TRUNCATE','REFERENCES','TRIGGER']) AS x(priv)
        WHERE has_table_privilege('authenticated', c.oid, x.priv))                      AS auth_privs,
       (SELECT array_agg(x.priv) FROM unnest(ARRAY['SELECT','INSERT','UPDATE','DELETE']) AS x(priv)
        WHERE has_table_privilege('service_role', c.oid, x.priv))                       AS service_privs,
       (SELECT count(*) FROM aclexplode(COALESCE(c.relacl, acldefault('r', c.relowner))) a
        WHERE a.grantee = 0)                                                            AS public_privs
FROM pg_class c
WHERE c.oid = 'public.provider_slug_history'::regclass;

-- A3. The functions. Expect FIVE rows, every config = {"search_path=public, pg_temp"},
--     every public_exec = false:
--       check_provider_slug          args p_provider_id uuid, p_slug text   result text
--                                    secdef TRUE   volatility s   anon F  auth T
--       provider_slug_guard          no args   result trigger
--                                    secdef TRUE   volatility v   anon F  auth F
--       provider_slug_problem        args p_slug text   result text
--                                    secdef false  volatility i   anon F  auth F
--       provider_slug_reserved_words no args   result text[]
--                                    secdef false  volatility i   anon F  auth F
--       resolve_provider_slug        args p_slug text
--                                    result TABLE(provider_id uuid, slug text, is_current boolean)
--                                    secdef TRUE   volatility s   anon T  auth T
--     service_exec: Supabase's default grant, not used and not touched.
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
WHERE n.nspname = 'public'
  AND p.proname IN ('provider_slug_reserved_words', 'provider_slug_problem', 'provider_slug_guard',
                    'resolve_provider_slug', 'check_provider_slug')
ORDER BY p.proname;

-- A4. The policies, unchanged. Expect the SAME 4 rows and the SAME
--     fingerprint as 0b.
SELECT p.policyname, p.cmd, p.roles, p.qual, p.with_check,
       md5((array_agg(p.policyname || '|' || p.cmd || '|' || p.roles::text || '|' ||
                      COALESCE(p.qual, '') || '|' || COALESCE(p.with_check, ''))
            OVER (ORDER BY p.policyname
                  ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING))::text) AS fingerprint
FROM pg_policies p
WHERE p.schemaname = 'public' AND p.tablename = 'provider_profiles'
ORDER BY p.policyname;

-- A5. The triggers: the old 4 plus one. Expect 5 rows.
--       old4_fingerprint = 0c's fingerprint (the same on every row)
--       the new row: trg_provider_slug_guard, tgenabled O, definition
--         CREATE TRIGGER trg_provider_slug_guard BEFORE INSERT OR UPDATE OF slug
--         ON public.provider_profiles FOR EACH ROW EXECUTE FUNCTION
--         provider_slug_guard()   (with or without the "public." prefix)
SELECT t.tgname, t.tgenabled, pg_get_triggerdef(t.oid) AS definition,
       md5((array_agg(pg_get_triggerdef(t.oid)) FILTER (WHERE t.tgname <> 'trg_provider_slug_guard')
            OVER (ORDER BY t.tgname
                  ROWS BETWEEN UNBOUNDED PRECEDING AND UNBOUNDED FOLLOWING))::text) AS old4_fingerprint
FROM pg_trigger t
WHERE t.tgrelid = 'public.provider_profiles'::regclass AND NOT t.tgisinternal
ORDER BY t.tgname;

-- A6. The constraints: 0d's 8 rows, unchanged, plus provider_profiles_slug_format.
--     Expect 9 rows.
SELECT c.conname, c.contype, pg_get_constraintdef(c.oid) AS definition
FROM pg_constraint c
WHERE c.conrelid = 'public.provider_profiles'::regclass
ORDER BY c.conname;

-- A7. The reserved list, read as the editor's role. Expect ONE row:
--       words 61   distinct_words 61   not_a_valid_slug 0
--     (not_a_valid_slug > 0 would mean a word in the list could never be
--     typed as a slug anyway — harmless, but a typo worth fixing.)
SELECT count(*)                                                              AS words,
       count(DISTINCT w)                                                     AS distinct_words,
       count(*) FILTER (WHERE w !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
                           OR char_length(w) NOT BETWEEN 3 AND 30)           AS not_a_valid_slug
FROM unnest(public.provider_slug_reserved_words()) AS w;


-- ── §B BEHAVIOUR WITH FIXTURES — DEV ONLY ─────────────────────────────────
--     ONE DO block. It REFUSES on PROD: it stops at once if any pg_cron job
--     on this database calls the PROD project (aqlcjjrgsxispdjwrnqf).
--     It builds its own world and the final exception rolls ALL of it back:
--       three auth.users (owner 1, owner 2, a stranger — the same insert
--       the earlier VERIFY files use; handle_new_user makes their profiles);
--       owner 1 with provider P1; owner 2 with providers P2 and P3 (two
--       branches of one owner); the stranger owns nothing.
--     Triggers, foreign keys and row-level security are ON throughout —
--     nothing is switched off, not even for the fixtures.
--     Every slug write is made AS THE OWNER (request.jwt.claims + SET LOCAL
--     ROLE authenticated), through the existing "Providers can update own
--     profile" policy — except T13's DELETE and T15's INSERTs, which no
--     provider can do through the API and which run as the editor's role.
--     The test slugs are random ("zzt" + 10 hex chars + a suffix), so they
--     cannot collide with a real one.
--       ERROR: PASS: …      -> all tests passed
--       ERROR: FAIL Tn: …   -> that test failed
--     T1  owner sets a valid slug → accepted
--     T2  uppercase / 2 chars / 31 chars / leading hyphen / trailing hyphen /
--         "--" / a dot / a space / empty → each refused with SLUG_INVALID
--     T3  reserved words → SLUG_RESERVED
--     T4  a second provider takes the first one's current slug → SLUG_TAKEN
--     T5  owner changes the slug → the old one is in history
--     T6  as anon: resolve(old) → that provider, current slug, is_current
--         false; resolve(current) → is_current true; resolve(unknown) → no
--         row; resolve(UPPERCASE with spaces around) works
--     T7  second provider takes the first one's OLD slug → SLUG_TAKEN; the
--         owner's OTHER branch is refused too
--     T8  first owner takes their old slug back → accepted, history row gone,
--         the slug they left is now in history
--     T9  a non-owner's UPDATE of someone else's slug changes 0 rows
--     T10 anon: cannot read the history table; can call resolve; cannot call
--         check. authenticated cannot read or write the history table either
--     T11 check: yours / invalid / reserved / available (free, and own old
--         slug) / taken (another's current, another's old); a non-owner and a
--         stranger are refused
--     T12 slug set back to NULL → accepted, the old one goes to history and
--         still resolves; three rows with NULL slug coexist
--     T13 deleting a provider removes its history rows; its current and old
--         slugs become available and can be taken
--     T14 updating business_name leaves the slug and the history unchanged
--     T15 INSERT (the edge functions' path): a reserved slug and a taken
--         slug (current, old) are refused on insert as well; a valid one is
--         accepted and resolves
--     NOT TESTED HERE: two transactions racing for one slug — that needs two
--     sessions. To try it by hand on DEV, see the note under the block.
DO $b$
DECLARE
  v_o1   uuid := gen_random_uuid();   v_o2 uuid := gen_random_uuid();
  v_x    uuid := gen_random_uuid();   -- a logged-in stranger, owns nothing
  v_p1   uuid := gen_random_uuid();   v_p2 uuid := gen_random_uuid();
  v_p3   uuid := gen_random_uuid();   -- second branch of owner 2
  v_base text := 'zzt' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 10);
  v_a    text;  v_b text;  v_c text;  v_d text;  v_free text;  v_ins text;
  v_bad  text;
  v_msg  text;
  v_n    integer;
  v_cur  text;
  v_txt  text;
  v_prod boolean := false;
  v_denied boolean;
  r      record;
BEGIN
  v_a := v_base || '-a';  v_b := v_base || '-b';  v_c := v_base || '-c';
  v_d := v_base || '-d';  v_free := v_base || '-free';  v_ins := v_base || '-ins';

  IF to_regclass('public.provider_slug_history') IS NULL THEN
    RAISE EXCEPTION 'FAIL T0: provider_slug_history does not exist — apply 20261209000001 first';
  END IF;

  -- DEV ONLY.
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM cron.job WHERE command LIKE '%aqlcjjrgsxispdjwrnqf%')$q$
      INTO v_prod;
  END IF;
  IF v_prod THEN
    RAISE EXCEPTION 'FAIL T0: this is PROD (a cron job here calls aqlcjjrgsxispdjwrnqf) — §B is DEV ONLY, nothing was run';
  END IF;

  -- Fixtures, as the editor's role, with every trigger and foreign key ON.
  INSERT INTO auth.users (id, instance_id, aud, role, phone, phone_confirmed_at,
                          raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
  SELECT u.id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
         u.ph || lpad((floor(random() * 100000))::int::text, 5, '0'), now(),
         '{"provider":"phone","providers":["phone"]}'::jsonb, '{}'::jsonb, now(), now()
  FROM (VALUES (v_o1, '9720006'), (v_o2, '9720007'), (v_x, '9720008')) AS u(id, ph);

  INSERT INTO public.provider_profiles (id, user_id, business_name) VALUES
    (v_p1, v_o1, 'ZZ slug test 1'),
    (v_p2, v_o2, 'ZZ slug test 2'),
    (v_p3, v_o2, 'ZZ slug test 3');
  IF (SELECT count(*) FROM public.provider_profiles WHERE id IN (v_p1, v_p2, v_p3) AND slug IS NULL) <> 3 THEN
    RAISE EXCEPTION 'FAIL T0: a new provider row did not start with slug NULL';
  END IF;

  -- ── T1: owner 1 sets a valid slug ────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_o1, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_o1::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.provider_profiles SET slug = v_a WHERE id = v_p1;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RESET ROLE;
  SELECT slug INTO v_cur FROM public.provider_profiles WHERE id = v_p1;
  IF v_n <> 1 OR v_cur IS DISTINCT FROM v_a THEN
    RAISE EXCEPTION 'FAIL T1: owner set % — rows %, stored %', v_a, v_n, v_cur;
  END IF;

  -- ── T2: bad formats, as owner 1 ──────────────────────────────────────────
  FOREACH v_bad IN ARRAY ARRAY[
    'Zzt-Upper', 'ab', repeat('a', 31), '-zzt-lead', 'zzt-trail-', 'zzt--double',
    'zzt.dot', 'zzt space', ''
  ] LOOP
    v_msg := NULL;
    SET LOCAL ROLE authenticated;
    BEGIN
      UPDATE public.provider_profiles SET slug = v_bad WHERE id = v_p1;
    EXCEPTION WHEN OTHERS THEN
      v_msg := SQLERRM;
    END;
    RESET ROLE;
    IF v_msg IS DISTINCT FROM 'SLUG_INVALID' THEN
      RAISE EXCEPTION 'FAIL T2: slug "%" — expected SLUG_INVALID, got %', v_bad, COALESCE(v_msg, 'ACCEPTED');
    END IF;
  END LOOP;

  -- ── T3: reserved words, as owner 1 ───────────────────────────────────────
  FOREACH v_bad IN ARRAY ARRAY['admin', 'qr-code', 'provider', 'dorak', 'api'] LOOP
    v_msg := NULL;
    SET LOCAL ROLE authenticated;
    BEGIN
      UPDATE public.provider_profiles SET slug = v_bad WHERE id = v_p1;
    EXCEPTION WHEN OTHERS THEN
      v_msg := SQLERRM;
    END;
    RESET ROLE;
    IF v_msg IS DISTINCT FROM 'SLUG_RESERVED' THEN
      RAISE EXCEPTION 'FAIL T3: slug "%" — expected SLUG_RESERVED, got %', v_bad, COALESCE(v_msg, 'ACCEPTED');
    END IF;
  END LOOP;
  SELECT slug INTO v_cur FROM public.provider_profiles WHERE id = v_p1;
  IF v_cur IS DISTINCT FROM v_a OR EXISTS (SELECT 1 FROM public.provider_slug_history WHERE provider_id = v_p1) THEN
    RAISE EXCEPTION 'FAIL T3: the refused writes left a trace — slug %, or a history row', v_cur;
  END IF;

  -- ── T4: owner 2 takes owner 1's CURRENT slug ─────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_o2, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_o2::text, true);
  v_msg := NULL;
  SET LOCAL ROLE authenticated;
  BEGIN
    UPDATE public.provider_profiles SET slug = v_a WHERE id = v_p2;
  EXCEPTION WHEN OTHERS THEN
    v_msg := SQLERRM;
  END;
  RESET ROLE;
  IF v_msg IS DISTINCT FROM 'SLUG_TAKEN' THEN
    RAISE EXCEPTION 'FAIL T4: another provider''s current slug — expected SLUG_TAKEN, got %', COALESCE(v_msg, 'ACCEPTED');
  END IF;

  -- ── T5: owner 1 changes a → b ────────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_o1, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_o1::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.provider_profiles SET slug = v_b WHERE id = v_p1;
  RESET ROLE;
  SELECT slug INTO v_cur FROM public.provider_profiles WHERE id = v_p1;
  IF v_cur IS DISTINCT FROM v_b
     OR NOT EXISTS (SELECT 1 FROM public.provider_slug_history WHERE slug = v_a AND provider_id = v_p1)
     OR (SELECT count(*) FROM public.provider_slug_history WHERE provider_id = v_p1) <> 1 THEN
    RAISE EXCEPTION 'FAIL T5: after a → b: current %, history %', v_cur,
      (SELECT array_agg(slug) FROM public.provider_slug_history WHERE provider_id = v_p1);
  END IF;

  -- ── T6: resolve, as anon ─────────────────────────────────────────────────
  SET LOCAL ROLE anon;
  SELECT count(*), min(x.provider_id::text), min(x.slug), bool_and(x.is_current)
    INTO v_n, v_txt, v_cur, v_denied FROM public.resolve_provider_slug(v_a) x;
  IF v_n <> 1 OR v_txt <> v_p1::text OR v_cur <> v_b OR v_denied IS NOT FALSE THEN
    RESET ROLE; RAISE EXCEPTION 'FAIL T6: resolve(old) — rows %, provider %, slug %, is_current %', v_n, v_txt, v_cur, v_denied;
  END IF;
  SELECT count(*), min(x.provider_id::text), min(x.slug), bool_and(x.is_current)
    INTO v_n, v_txt, v_cur, v_denied FROM public.resolve_provider_slug(v_b) x;
  IF v_n <> 1 OR v_txt <> v_p1::text OR v_cur <> v_b OR v_denied IS NOT TRUE THEN
    RESET ROLE; RAISE EXCEPTION 'FAIL T6: resolve(current) — rows %, provider %, slug %, is_current %', v_n, v_txt, v_cur, v_denied;
  END IF;
  SELECT count(*) INTO v_n FROM public.resolve_provider_slug(v_free);
  IF v_n <> 0 THEN
    RESET ROLE; RAISE EXCEPTION 'FAIL T6: resolve(unknown) returned % rows', v_n;
  END IF;
  SELECT count(*) INTO v_n FROM public.resolve_provider_slug(NULL);
  IF v_n <> 0 THEN
    RESET ROLE; RAISE EXCEPTION 'FAIL T6: resolve(NULL) returned % rows', v_n;
  END IF;
  SELECT count(*), min(x.provider_id::text), bool_and(x.is_current)
    INTO v_n, v_txt, v_denied FROM public.resolve_provider_slug('  ' || upper(v_b) || ' ') x;
  IF v_n <> 1 OR v_txt <> v_p1::text OR v_denied IS NOT TRUE THEN
    RESET ROLE; RAISE EXCEPTION 'FAIL T6: resolve(UPPERCASE) — rows %, provider %', v_n, v_txt;
  END IF;
  RESET ROLE;

  -- ── T7: owner 2 takes owner 1's OLD slug — on either of their branches ───
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_o2, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_o2::text, true);
  FOR r IN SELECT unnest(ARRAY[v_p2, v_p3]) AS pid LOOP
    v_msg := NULL;
    SET LOCAL ROLE authenticated;
    BEGIN
      UPDATE public.provider_profiles SET slug = v_a WHERE id = r.pid;
    EXCEPTION WHEN OTHERS THEN
      v_msg := SQLERRM;
    END;
    RESET ROLE;
    IF v_msg IS DISTINCT FROM 'SLUG_TAKEN' THEN
      RAISE EXCEPTION 'FAIL T7: another provider''s OLD slug — expected SLUG_TAKEN, got %', COALESCE(v_msg, 'ACCEPTED');
    END IF;
  END LOOP;

  -- ── T9: owner 2 writes owner 1's row ─────────────────────────────────────
  SET LOCAL ROLE authenticated;
  UPDATE public.provider_profiles SET slug = v_free WHERE id = v_p1;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RESET ROLE;
  SELECT slug INTO v_cur FROM public.provider_profiles WHERE id = v_p1;
  IF v_n <> 0 OR v_cur IS DISTINCT FROM v_b THEN
    RAISE EXCEPTION 'FAIL T9: a non-owner''s UPDATE changed % rows; slug is now %', v_n, v_cur;
  END IF;

  -- ── T8: owner 1 takes a back (b → a) ─────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_o1, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_o1::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.provider_profiles SET slug = v_a WHERE id = v_p1;
  RESET ROLE;
  SELECT slug INTO v_cur FROM public.provider_profiles WHERE id = v_p1;
  IF v_cur IS DISTINCT FROM v_a
     OR EXISTS (SELECT 1 FROM public.provider_slug_history WHERE slug = v_a)
     OR NOT EXISTS (SELECT 1 FROM public.provider_slug_history WHERE slug = v_b AND provider_id = v_p1)
     OR (SELECT count(*) FROM public.provider_slug_history WHERE provider_id = v_p1) <> 1 THEN
    RAISE EXCEPTION 'FAIL T8: after taking a back: current %, history %', v_cur,
      (SELECT array_agg(slug) FROM public.provider_slug_history WHERE provider_id = v_p1);
  END IF;

  -- ── T10: what anon and authenticated may touch ───────────────────────────
  v_denied := false;
  BEGIN
    SET LOCAL ROLE anon;
    PERFORM 1 FROM public.provider_slug_history LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  RESET ROLE;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL T10: anon can read provider_slug_history';
  END IF;

  v_denied := false;
  BEGIN
    SET LOCAL ROLE anon;
    PERFORM public.check_provider_slug(v_p1, v_free);
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  RESET ROLE;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL T10: anon can call check_provider_slug';
  END IF;

  SET LOCAL ROLE anon;
  SELECT count(*) INTO v_n FROM public.resolve_provider_slug(v_a);
  RESET ROLE;
  IF v_n <> 1 THEN
    RAISE EXCEPTION 'FAIL T10: anon resolve(current) returned % rows', v_n;
  END IF;

  v_denied := false;
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM 1 FROM public.provider_slug_history LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  RESET ROLE;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL T10: authenticated can read provider_slug_history';
  END IF;

  v_denied := false;
  BEGIN
    SET LOCAL ROLE authenticated;
    DELETE FROM public.provider_slug_history WHERE slug = v_b;
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  RESET ROLE;
  IF NOT v_denied OR NOT EXISTS (SELECT 1 FROM public.provider_slug_history WHERE slug = v_b) THEN
    RAISE EXCEPTION 'FAIL T10: authenticated can delete from provider_slug_history (a provider could free their own old slug by hand)';
  END IF;

  v_denied := false;
  BEGIN
    SET LOCAL ROLE authenticated;
    PERFORM public.provider_slug_problem(v_free);
  EXCEPTION WHEN insufficient_privilege THEN
    v_denied := true;
  END;
  RESET ROLE;
  IF NOT v_denied THEN
    RAISE EXCEPTION 'FAIL T10: authenticated can call the internal provider_slug_problem';
  END IF;

  -- ── T11: check ───────────────────────────────────────────────────────────
  --    State: P1 current a, old b. P2, P3: nothing.
  SET LOCAL ROLE authenticated;            -- still owner 1
  v_txt := concat_ws(',',
    public.check_provider_slug(v_p1, v_a),          -- yours
    public.check_provider_slug(v_p1, upper(v_a)),   -- invalid
    public.check_provider_slug(v_p1, 'ab'),         -- invalid
    COALESCE(public.check_provider_slug(v_p1, NULL), 'NULL'),  -- invalid
    public.check_provider_slug(v_p1, 'admin'),      -- reserved
    public.check_provider_slug(v_p1, v_free),       -- available
    public.check_provider_slug(v_p1, v_b));         -- available (own old slug)
  RESET ROLE;
  IF v_txt <> 'yours,invalid,invalid,invalid,reserved,available,available' THEN
    RAISE EXCEPTION 'FAIL T11: owner 1 got % — want yours,invalid,invalid,invalid,reserved,available,available', v_txt;
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_o2, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_o2::text, true);
  SET LOCAL ROLE authenticated;
  v_txt := concat_ws(',',
    public.check_provider_slug(v_p2, v_a),          -- taken (P1's current)
    public.check_provider_slug(v_p2, v_b),          -- taken (P1's old)
    public.check_provider_slug(v_p3, v_free));      -- available (their other branch)
  RESET ROLE;
  IF v_txt <> 'taken,taken,available' THEN
    RAISE EXCEPTION 'FAIL T11: owner 2 got % — want taken,taken,available', v_txt;
  END IF;

  v_msg := NULL;
  SET LOCAL ROLE authenticated;
  BEGIN
    PERFORM public.check_provider_slug(v_p1, v_free);     -- owner 2 asking about P1
  EXCEPTION WHEN OTHERS THEN
    v_msg := SQLERRM;
  END;
  RESET ROLE;
  IF v_msg IS DISTINCT FROM 'SLUG_CHECK_FORBIDDEN' THEN
    RAISE EXCEPTION 'FAIL T11: a non-owner asking about another provider — expected SLUG_CHECK_FORBIDDEN, got %', COALESCE(v_msg, 'AN ANSWER');
  END IF;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_x, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_x::text, true);
  FOR r IN SELECT unnest(ARRAY[v_p1, gen_random_uuid()]) AS pid LOOP
    v_msg := NULL;
    SET LOCAL ROLE authenticated;
    BEGIN
      PERFORM public.check_provider_slug(r.pid, v_free);
    EXCEPTION WHEN OTHERS THEN
      v_msg := SQLERRM;
    END;
    RESET ROLE;
    IF v_msg IS DISTINCT FROM 'SLUG_CHECK_FORBIDDEN' THEN
      RAISE EXCEPTION 'FAIL T11: a stranger (real or unknown provider id) — expected SLUG_CHECK_FORBIDDEN, got %', COALESCE(v_msg, 'AN ANSWER');
    END IF;
  END LOOP;

  -- ── T12: back to NULL ────────────────────────────────────────────────────
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_o1, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_o1::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.provider_profiles SET slug = NULL WHERE id = v_p1;
  GET DIAGNOSTICS v_n = ROW_COUNT;
  RESET ROLE;
  IF v_n <> 1
     OR (SELECT count(*) FROM public.provider_profiles WHERE id IN (v_p1, v_p2, v_p3) AND slug IS NULL) <> 3
     OR (SELECT count(*) FROM public.provider_slug_history WHERE provider_id = v_p1 AND slug IN (v_a, v_b)) <> 2 THEN
    RAISE EXCEPTION 'FAIL T12: slug → NULL: rows %, NULL rows %, history %', v_n,
      (SELECT count(*) FROM public.provider_profiles WHERE id IN (v_p1, v_p2, v_p3) AND slug IS NULL),
      (SELECT array_agg(slug) FROM public.provider_slug_history WHERE provider_id = v_p1);
  END IF;
  SET LOCAL ROLE anon;
  SELECT count(*), min(x.provider_id::text), min(x.slug), bool_and(x.is_current)
    INTO v_n, v_txt, v_cur, v_denied FROM public.resolve_provider_slug(v_a) x;
  RESET ROLE;
  IF v_n <> 1 OR v_txt <> v_p1::text OR v_cur IS NOT NULL OR v_denied IS NOT FALSE THEN
    RAISE EXCEPTION 'FAIL T12: resolve(old) after NULL — rows %, provider %, current slug %, is_current %', v_n, v_txt, v_cur, v_denied;
  END IF;

  -- ── T14: renaming the business ───────────────────────────────────────────
  SET LOCAL ROLE authenticated;            -- owner 1
  UPDATE public.provider_profiles SET slug = v_a WHERE id = v_p1;
  UPDATE public.provider_profiles SET business_name = 'ZZ slug test renamed' WHERE id = v_p1;
  RESET ROLE;
  SELECT slug INTO v_cur FROM public.provider_profiles WHERE id = v_p1 AND business_name = 'ZZ slug test renamed';
  IF v_cur IS DISTINCT FROM v_a
     OR (SELECT array_agg(slug ORDER BY slug) FROM public.provider_slug_history WHERE provider_id = v_p1)
        IS DISTINCT FROM ARRAY[v_b] THEN
    RAISE EXCEPTION 'FAIL T14: after a rename: slug %, history %', v_cur,
      (SELECT array_agg(slug) FROM public.provider_slug_history WHERE provider_id = v_p1);
  END IF;

  -- ── T13: deleting a provider releases its slugs ──────────────────────────
  --    P2 gets c, then d: current d, old c. Then P2 is deleted.
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_o2, 'role', 'authenticated')::text, true);
  PERFORM set_config('request.jwt.claim.sub', v_o2::text, true);
  SET LOCAL ROLE authenticated;
  UPDATE public.provider_profiles SET slug = v_c WHERE id = v_p2;
  UPDATE public.provider_profiles SET slug = v_d WHERE id = v_p2;
  RESET ROLE;
  IF NOT EXISTS (SELECT 1 FROM public.provider_slug_history WHERE slug = v_c AND provider_id = v_p2) THEN
    RAISE EXCEPTION 'FAIL T13: setup — P2''s old slug is not in history';
  END IF;

  DELETE FROM public.provider_profiles WHERE id = v_p2;      -- as the editor's role
  IF EXISTS (SELECT 1 FROM public.provider_slug_history WHERE provider_id = v_p2 OR slug IN (v_c, v_d)) THEN
    RAISE EXCEPTION 'FAIL T13: history rows survived the provider''s deletion';
  END IF;
  SET LOCAL ROLE anon;
  SELECT count(*) INTO v_n FROM (SELECT 1 FROM public.resolve_provider_slug(v_c)
                                 UNION ALL SELECT 1 FROM public.resolve_provider_slug(v_d)) q;
  RESET ROLE;
  IF v_n <> 0 THEN
    RAISE EXCEPTION 'FAIL T13: a deleted provider''s slugs still resolve';
  END IF;

  SET LOCAL ROLE authenticated;            -- still owner 2, on their other branch
  v_txt := concat_ws(',', public.check_provider_slug(v_p3, v_c), public.check_provider_slug(v_p3, v_d));
  UPDATE public.provider_profiles SET slug = v_c WHERE id = v_p3;
  UPDATE public.provider_profiles SET slug = v_d WHERE id = v_p3;
  RESET ROLE;
  SELECT slug INTO v_cur FROM public.provider_profiles WHERE id = v_p3;
  IF v_txt <> 'available,available' OR v_cur IS DISTINCT FROM v_d THEN
    RAISE EXCEPTION 'FAIL T13: the released slugs — check said %, P3 now has %', v_txt, v_cur;
  END IF;

  -- ── T15: INSERT is guarded too (as the editor's role) ────────────────────
  v_msg := NULL;
  BEGIN
    INSERT INTO public.provider_profiles (user_id, business_name, slug) VALUES (v_o1, 'ZZ slug test ins', 'dashboard');
  EXCEPTION WHEN OTHERS THEN
    v_msg := SQLERRM;
  END;
  IF v_msg IS DISTINCT FROM 'SLUG_RESERVED' THEN
    RAISE EXCEPTION 'FAIL T15: INSERT with a reserved slug — expected SLUG_RESERVED, got %', COALESCE(v_msg, 'ACCEPTED');
  END IF;
  FOREACH v_bad IN ARRAY ARRAY[v_a, v_b] LOOP          -- P1's current, P1's old
    v_msg := NULL;
    BEGIN
      INSERT INTO public.provider_profiles (user_id, business_name, slug) VALUES (v_o1, 'ZZ slug test ins', v_bad);
    EXCEPTION WHEN OTHERS THEN
      v_msg := SQLERRM;
    END;
    IF v_msg IS DISTINCT FROM 'SLUG_TAKEN' THEN
      RAISE EXCEPTION 'FAIL T15: INSERT with a taken slug — expected SLUG_TAKEN, got %', COALESCE(v_msg, 'ACCEPTED');
    END IF;
  END LOOP;

  INSERT INTO public.provider_profiles (user_id, business_name, slug) VALUES (v_o1, 'ZZ slug test ins', v_ins);
  SET LOCAL ROLE anon;
  SELECT count(*), bool_and(x.is_current) INTO v_n, v_denied FROM public.resolve_provider_slug(v_ins) x;
  RESET ROLE;
  IF v_n <> 1 OR v_denied IS NOT TRUE THEN
    RAISE EXCEPTION 'FAIL T15: INSERT with a valid slug — resolve gives % row(s)', v_n;
  END IF;

  RAISE EXCEPTION 'PASS: T1–T15 passed; all fixtures rolled back';
END;
$b$;

-- THE RACE, BY HAND (DEV only, optional). Two SQL editor tabs, two DEV
-- providers you own, a slug nobody has. Tab 1:
--     BEGIN;
--     UPDATE public.provider_profiles SET slug = 'zzt-race' WHERE id = '<provider 1>';
-- Tab 2 (it WAITS — that is the advisory lock):
--     UPDATE public.provider_profiles SET slug = 'zzt-race' WHERE id = '<provider 2>';
-- Tab 1:
--     COMMIT;
-- Tab 2 now fails with SLUG_TAKEN. Repeat with tab 1 changing provider 1
-- AWAY from 'zzt-race' (so it lands in history) while tab 2 asks for it:
-- SLUG_TAKEN again. Clean up: set provider 1's slug to NULL, then
--     DELETE FROM public.provider_slug_history WHERE slug LIKE 'zzt-race%';


-- ── §E ROLLBACK (only if needed; do NOT run as part of verification) ──────
--     Roll the app back first once any app code reads slug or calls the two
--     functions. This DELETES every slug and every old slug: export them
--     first if any exist —
--       SELECT id, slug FROM public.provider_profiles WHERE slug IS NOT NULL;
--       SELECT * FROM public.provider_slug_history;
--     Removes everything 20261209000001 adds and nothing else. Run as ONE
--     block (BEGIN … COMMIT).
--
--   BEGIN;
--   DROP TRIGGER IF EXISTS trg_provider_slug_guard ON public.provider_profiles;
--   DROP FUNCTION IF EXISTS public.check_provider_slug(uuid, text);
--   DROP FUNCTION IF EXISTS public.resolve_provider_slug(text);
--   DROP FUNCTION IF EXISTS public.provider_slug_guard();
--   DROP FUNCTION IF EXISTS public.provider_slug_problem(text);
--   DROP FUNCTION IF EXISTS public.provider_slug_reserved_words();
--   DROP TABLE IF EXISTS public.provider_slug_history;
--   DROP INDEX IF EXISTS public.provider_profiles_slug_unique;
--   ALTER TABLE public.provider_profiles DROP CONSTRAINT IF EXISTS provider_profiles_slug_format;
--   ALTER TABLE public.provider_profiles DROP COLUMN IF EXISTS slug;
--   COMMIT;
