-- VERIFY for 20261227000001_service_description.sql
-- DEV first, then PROD.
--
-- HOW TO RUN. The SQL editor shows only the LAST statement's result, so run
-- ONE block at a time. Every block is a single statement.
--   §1   read-only, DEV and PROD. Run it BEFORE applying, keep the result,
--        and run the same block again AFTER.
--   §2   read-only, DEV and PROD, AFTER applying.
--   §3   ONE DO block, DEV ONLY (it refuses on PROD), AFTER applying.
--        Ends in an ERROR on purpose, which rolls everything back:
--        "PASS: …", "FAIL: …" or "SETUP: …" (= nothing was tested).
--   §R   rollback.
--
-- ORDER: §1 → apply 20261227000001 → §1 again → §2 → §3 (DEV).


-- ── §1 BEFORE and AFTER applying ──────────────────────────────────────────
--     Expect ONE row each time. Compare the two:
--       service_rows   the same (unless a provider added a service in between)
--       filled         0 both times (nothing was backfilled)
--       columns        AFTER = BEFORE + 1
--       check_def      BEFORE NULL; AFTER the check: description IS NULL OR
--                      char_length(description) <= 300 (Postgres adds brackets)
--       policies       the same
--       grants         the same
--     to_jsonb lets this block run before the column exists.
SELECT (SELECT count(*) FROM public.provider_services)                              AS service_rows,
       (SELECT count(to_jsonb(s) ->> 'description') FROM public.provider_services s) AS filled,
       (SELECT count(*) FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'provider_services')         AS columns,
       (SELECT pg_get_constraintdef(c.oid) FROM pg_constraint c
        WHERE c.conrelid = 'public.provider_services'::regclass
          AND c.conname = 'provider_services_description_length')                   AS check_def,
       (SELECT md5(string_agg(p::text, '|' ORDER BY p.policyname)) FROM pg_policies p
        WHERE p.schemaname = 'public' AND p.tablename = 'provider_services')        AS policies,
       (SELECT c.relacl::text FROM pg_class c
        WHERE c.oid = 'public.provider_services'::regclass)                         AS grants;


-- ── §2 AFTER applying — the column ────────────────────────────────────────
--     Expect ONE row: description | text | YES | NULL
SELECT column_name, data_type, is_nullable, column_default
FROM information_schema.columns
WHERE table_schema = 'public' AND table_name = 'provider_services' AND column_name = 'description';


-- ── §3 AFTER applying — the length limit, DEV ONLY ────────────────────────
--     Expect the ERROR:
--       PASS: 300 characters accepted, 301 refused — everything rolled back
--     It borrows one existing service; the final exception undoes the change.
--     Hebrew letters on purpose: the limit counts characters, not bytes.
DO $verify$
DECLARE
  v_id  uuid;
  v_hit boolean := false;
BEGIN
  -- Dynamic, so a database without pg_cron does not fail to parse it.
  IF to_regclass('cron.job') IS NOT NULL THEN
    EXECUTE $q$SELECT EXISTS (SELECT 1 FROM cron.job WHERE command LIKE '%aqlcjjrgsxispdjwrnqf%')$q$ INTO v_hit;
  END IF;
  IF v_hit THEN
    RAISE EXCEPTION 'SETUP: this is PROD (a cron job here calls aqlcjjrgsxispdjwrnqf) — §3 is DEV ONLY, nothing was run';
  END IF;

  IF NOT EXISTS (SELECT 1 FROM information_schema.columns
                 WHERE table_schema = 'public' AND table_name = 'provider_services'
                   AND column_name = 'description') THEN
    RAISE EXCEPTION 'SETUP: the column does not exist — apply 20261227000001 first';
  END IF;

  SELECT id INTO v_id FROM public.provider_services LIMIT 1;
  IF v_id IS NULL THEN
    RAISE EXCEPTION 'SETUP: provider_services is empty — add one service on DEV first, nothing was tested';
  END IF;

  BEGIN
    UPDATE public.provider_services SET description = repeat('א', 300) WHERE id = v_id;
  EXCEPTION WHEN check_violation THEN
    RAISE EXCEPTION 'FAIL: 300 characters were refused — %', SQLERRM;
  END;

  BEGIN
    UPDATE public.provider_services SET description = repeat('א', 301) WHERE id = v_id;
    RAISE EXCEPTION 'FAIL: 301 characters were accepted';
  EXCEPTION WHEN check_violation THEN
    NULL; -- refused, as it should be
  END;

  RAISE EXCEPTION 'PASS: 300 characters accepted, 301 refused — everything rolled back';
END
$verify$;


-- ── §R ROLLBACK (only if needed; do NOT run as part of verification) ──────
--     Revert the app FIRST: once it writes this column, every service save
--     fails without it. This DELETES every saved description: export them
--     first if any exist —
--       SELECT id, provider_id, name, description
--       FROM public.provider_services WHERE description IS NOT NULL;
--     Dropping the column also drops its length check.
--
--   BEGIN;
--   SET LOCAL lock_timeout = '3s';
--   ALTER TABLE public.provider_services DROP COLUMN IF EXISTS description;
--   COMMIT;
