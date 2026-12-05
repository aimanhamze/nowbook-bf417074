-- ╔══════════════════════════════════════════════════════════════════════════╗
-- ║  DEV ONLY (ovpfjlqlfzxjfcbrtwra). NOT A MIGRATION. NEVER RUN ON PROD.    ║
-- ╚══════════════════════════════════════════════════════════════════════════╝
--
-- Function parity: prevent_booking_conflicts() differs between DEV and PROD.
-- Read by the user on both live databases, 2026-12-05:
--
--   DEV   prosecdef false   md5(prosrc) 3d77d9f987a8fc68a0aff2b2f911bb2b   {search_path=public}
--   PROD  prosecdef true    md5(prosrc) 39274b990ff17cfe2e732b08cf86f27b   {search_path=public}
--         (PROD stores CRLF; with CR stripped it is df437a3a10bed417abf71b654353b570)
--
-- WHY IT MATTERS. On DEV the function runs as the caller. A customer cannot
-- read other customers' bookings under RLS, so the overlap queries inside the
-- trigger see nothing and no conflict is raised: two customers booked the same
-- provider, date, time and service on DEV and both were confirmed. PROD's
-- function is SECURITY DEFINER and blocks it.
--
-- WHAT DEV HOLDS TODAY. 3d77d9f9… is exactly the body of repo migration
-- 20260830000002_duration_override_function.sql with its full-line comments
-- removed (checked by hash). So DEV runs the repo's latest version, and PROD
-- runs a body that is in NO repo migration. This script copies PROD's body as
-- the user read it with pg_get_functiondef; the copy below reproduces PROD's
-- hash 39274b99… when given CRLF line endings, so it is byte-exact.
--
-- WHAT DEV LOSES by taking PROD's body (all of it is behaviour PROD does not
-- have either — that is what parity means here, but know it before testing):
--   1. Class bookings (class_schedule_id set): the capacity check against
--      provider_class_schedule.max_capacity (GROUP_CAPACITY_EXCEEDED) and its
--      advisory lock. PROD's body returns at once for a class booking.
--   2. The per provider+date advisory lock (pg_advisory_xact_lock). PROD's
--      body takes no lock, so two inserts that are truly simultaneous can both
--      pass. Seconds apart, as in a double tap, they cannot.
--   3. DUPLICATE_USER_BOOKING: one customer, two overlapping bookings.
--   4. The is_parallel exemption between two parallel services.
--   5. Approving pending → confirmed counting only confirmed rows; PROD's body
--      always counts confirmed and pending.
--   6. Group services: DEV counts every booking at the exact same time and
--      raises GROUP_CAPACITY_EXCEEDED. PROD refuses a second booking of the
--      same service with DUPLICATE_SERVICE_BOOKING before capacity is looked
--      at (see §B T6), and its own capacity error is GROUP_CLASS_FULL.
--   7. Error names. DEV: 'The selected time is no longer available' (23505),
--      GROUP_CAPACITY_EXCEEDED, DUPLICATE_USER_BOOKING. PROD:
--      DUPLICATE_SERVICE_BOOKING, BOOKING_CONFLICT, GROUP_CLASS_FULL.
-- §0.4 and §0.5 show the same from the live database.
--
-- SAFE IF PASTED INTO PROD. APPLY is one DO statement and aborts before any
-- change unless the live function is exactly DEV's drift state (hash
-- 3d77d9f9… and not SECURITY DEFINER). PROD is 39274b99… / df437a3a…, so
-- nothing happens there. §E (rollback) cannot tell the two projects apart by
-- this function, so it is commented out and has its own PROD guard.
--
-- Grants are NOT touched: CREATE OR REPLACE keeps the existing ACL and owner.
-- The trigger is NOT touched: it is identical on both projects.
--
-- HOW TO RUN. One block at a time in the SQL editor, in this order:
--   §0.1 – §0.5  read-only. Save the output of §0.3.
--   APPLY        one statement.
--   §A.1 – §A.3  read-only.
--   §B           one DO block, ends in "PASS: …" or "FAIL Tn: …".
-- Nothing here ends on ROLLBACK. §B persists nothing: its last statement is a
-- deliberate error, which is how it rolls back.


-- ═════════════════════════════════════════════════════════════════════════════
-- §0.1  (read-only) Everything PROD's body uses exists on DEV
-- ═════════════════════════════════════════════════════════════════════════════
-- Expect 13 rows, found = true on every one. Any false: STOP, do not APPLY.
SELECT w.kind, w.item,
       CASE w.kind
         WHEN 'column' THEN EXISTS (
           SELECT 1 FROM information_schema.columns c
            WHERE c.table_schema = 'public'
              AND c.table_name  = split_part(w.item, '.', 1)
              AND c.column_name = split_part(w.item, '.', 2))
         ELSE to_regprocedure('public.' || w.item) IS NOT NULL
       END AS found
FROM (VALUES
  ('column',   'bookings.provider_id'),
  ('column',   'bookings.booking_date'),
  ('column',   'bookings.booking_time'),
  ('column',   'bookings.status'),
  ('column',   'bookings.service_ids'),
  ('column',   'bookings.staff_id'),
  ('column',   'bookings.class_schedule_id'),
  ('column',   'bookings.duration_override'),
  ('column',   'provider_services.provider_id'),
  ('column',   'provider_services.duration'),
  ('column',   'provider_services.service_type'),
  ('column',   'provider_services.max_capacity'),
  ('function', 'booking_time_to_minutes(text)')
) AS w(kind, item)
ORDER BY found, w.kind, w.item;


-- ═════════════════════════════════════════════════════════════════════════════
-- §0.2  (read-only) The current DEV function
-- ═════════════════════════════════════════════════════════════════════════════
-- Expect: prosecdef false, proconfig {search_path=public},
--         md5_raw = md5_no_cr = 3d77d9f987a8fc68a0aff2b2f911bb2b.
-- owner is shown because SECURITY DEFINER runs as the owner: it has to be a
-- role that reads every bookings row (the table owner, normally postgres).
SELECT p.prosecdef,
       p.proconfig,
       md5(p.prosrc)                      AS md5_raw,
       md5(replace(p.prosrc, E'\r', ''))  AS md5_no_cr,
       p.proowner::regrole                AS owner
FROM pg_proc p
WHERE p.oid = 'public.prevent_booking_conflicts()'::regprocedure;


-- ═════════════════════════════════════════════════════════════════════════════
-- §0.3  (read-only) The DEV function's full definition — SAVE THIS OUTPUT
-- ═════════════════════════════════════════════════════════════════════════════
-- Your rollback copy. §E carries the same body rebuilt from the repo, but the
-- text you save here is the authority.
SELECT pg_get_functiondef('public.prevent_booking_conflicts()'::regprocedure) AS dev_definition_before;


-- ═════════════════════════════════════════════════════════════════════════════
-- §0.4  (read-only) What DEV's body references that PROD's does not
-- ═════════════════════════════════════════════════════════════════════════════
-- Every public table, public function, error name and a few keywords found in
-- the live body, with whether PROD's body has it too. The rows with
-- in_prod_body = false are what DEV stops doing after APPLY.
-- Expected on DEV today, in_prod_body = false:
--   table    provider_class_schedule
--   keyword  is_parallel, pg_advisory_xact_lock, TG_OP, RAISE WARNING,
--            user_id (the same-customer guard)
--   error   GROUP_CAPACITY_EXCEEDED, DUPLICATE_USER_BOOKING,
--            The selected time is no longer available
-- Anything else with false: send it to me before APPLY.
WITH f AS (
  SELECT prosrc FROM pg_proc
   WHERE oid = 'public.prevent_booking_conflicts()'::regprocedure
), found AS (
  SELECT 'table' AS kind, c.relname::text AS name
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace
    CROSS JOIN f
   WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm')
     AND f.prosrc ~* ('\m' || c.relname || '\M')
  UNION
  SELECT 'function', p.proname::text
    FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    CROSS JOIN f
   WHERE n.nspname = 'public'
     AND f.prosrc ~* ('\m' || p.proname || '\s*\(')
  UNION
  SELECT 'keyword', k.word
    FROM (VALUES ('is_parallel'), ('pg_advisory_xact_lock'), ('TG_OP'),
                 ('RAISE WARNING'), ('auth.uid'), ('user_id')) AS k(word)
    CROSS JOIN f
   WHERE position(lower(k.word) IN lower(f.prosrc)) > 0
  UNION
  SELECT 'error', m[1]
    FROM f, regexp_matches(f.prosrc, 'RAISE EXCEPTION ''([^'']*)''', 'g') AS m
)
SELECT kind, name,
       name IN ('bookings', 'provider_services', 'booking_time_to_minutes',
                'DUPLICATE_SERVICE_BOOKING', 'GROUP_CLASS_FULL', 'BOOKING_CONFLICT')
         AS in_prod_body
FROM found
ORDER BY in_prod_body, kind, name;


-- ═════════════════════════════════════════════════════════════════════════════
-- §0.5  (read-only) Does anything ELSE enforce what DEV is about to lose?
-- ═════════════════════════════════════════════════════════════════════════════
-- Every public function whose body mentions the class-capacity or the
-- same-customer error. On DEV today expect prevent_booking_conflicts only
-- (plus any RPC that merely maps the error). Worth running on PROD too, read
-- only: if PROD returns no trigger function here, PROD does not enforce class
-- capacity or the same-customer rule in the database at all.
SELECT p.proname,
       p.prosrc LIKE '%GROUP_CAPACITY_EXCEEDED%' AS class_or_group_capacity,
       p.prosrc LIKE '%DUPLICATE_USER_BOOKING%'  AS same_customer_guard,
       p.prorettype = 'trigger'::regtype         AS is_trigger_function
FROM pg_proc p
JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE n.nspname = 'public'
  AND (p.prosrc LIKE '%GROUP_CAPACITY_EXCEEDED%' OR p.prosrc LIKE '%DUPLICATE_USER_BOOKING%')
ORDER BY p.proname;


-- ═════════════════════════════════════════════════════════════════════════════
-- APPLY — on DEV. ONE statement: guard, replace, post-check.
-- ═════════════════════════════════════════════════════════════════════════════
-- Any ABORT leaves the database exactly as it was (a DO block is atomic).
-- Success prints nothing but "DO"; then run §A.
DO $apply$
DECLARE
  v_fn      regprocedure := to_regprocedure('public.prevent_booking_conflicts()');
  v_hash    text;
  v_definer boolean;
  v_config  text[];
  v_missing text;
BEGIN
  IF v_fn IS NULL THEN
    RAISE EXCEPTION 'ABORT: public.prevent_booking_conflicts() does not exist. Nothing changed.';
  END IF;

  SELECT md5(replace(p.prosrc, E'\r', '')), p.prosecdef
    INTO v_hash, v_definer
    FROM pg_proc p WHERE p.oid = v_fn;

  IF v_hash = 'df437a3a10bed417abf71b654353b570' THEN
    RAISE EXCEPTION 'ABORT: the live function already has PROD''s body (is this PROD, or was this already applied?). Nothing changed.';
  END IF;
  IF v_hash <> '3d77d9f987a8fc68a0aff2b2f911bb2b' OR v_definer THEN
    RAISE EXCEPTION 'ABORT: live function is hash % / prosecdef %, not the DEV drift state 3d77d9f987a8fc68a0aff2b2f911bb2b / false this script was written for. Nothing changed.', v_hash, v_definer;
  END IF;

  -- §0.1 again, so APPLY cannot install a body that fails on its first insert.
  SELECT string_agg(w.item, ', ') INTO v_missing
    FROM (VALUES
      ('bookings.provider_id'), ('bookings.booking_date'), ('bookings.booking_time'),
      ('bookings.status'), ('bookings.service_ids'), ('bookings.staff_id'),
      ('bookings.class_schedule_id'), ('bookings.duration_override'),
      ('provider_services.provider_id'), ('provider_services.duration'),
      ('provider_services.service_type'), ('provider_services.max_capacity')
    ) AS w(item)
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name  = split_part(w.item, '.', 1)
        AND c.column_name = split_part(w.item, '.', 2));
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'ABORT: missing on this database: %. Nothing changed.', v_missing;
  END IF;
  IF to_regprocedure('public.booking_time_to_minutes(text)') IS NULL THEN
    RAISE EXCEPTION 'ABORT: public.booking_time_to_minutes(text) does not exist. Nothing changed.';
  END IF;

  -- ── PROD's definition, verbatim (pg_get_functiondef on PROD, 2026-12-05) ──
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
  -- ── end verbatim ──

  -- Post-check inside the same statement: a wrong result undoes the replace.
  SELECT md5(replace(p.prosrc, E'\r', '')), p.prosecdef, p.proconfig
    INTO v_hash, v_definer, v_config
    FROM pg_proc p WHERE p.oid = v_fn;

  IF v_hash <> 'df437a3a10bed417abf71b654353b570' THEN
    RAISE EXCEPTION 'ABORT: installed body hashes to % (CR stripped), want df437a3a10bed417abf71b654353b570. Undone, nothing changed.', v_hash;
  END IF;
  IF NOT v_definer OR v_config IS DISTINCT FROM ARRAY['search_path=public'] THEN
    RAISE EXCEPTION 'ABORT: installed function is prosecdef % / proconfig %, want true / {search_path=public}. Undone, nothing changed.', v_definer, v_config;
  END IF;
END
$apply$;


-- ═════════════════════════════════════════════════════════════════════════════
-- §A.1  (read-only) After: security and config
-- ═════════════════════════════════════════════════════════════════════════════
-- Expect: prosecdef true, proconfig {search_path=public}, owner unchanged from
-- §0.2, owner_is_bookings_owner true, bookings_force_rls false. (A definer
-- function owned by the table's owner reads every row unless RLS is FORCEd.)
SELECT p.prosecdef,
       p.proconfig,
       p.proowner::regrole                              AS owner,
       p.proowner = c.relowner                          AS owner_is_bookings_owner,
       c.relforcerowsecurity                            AS bookings_force_rls
FROM pg_proc p
CROSS JOIN pg_class c
WHERE p.oid = 'public.prevent_booking_conflicts()'::regprocedure
  AND c.oid = 'public.bookings'::regclass;


-- ═════════════════════════════════════════════════════════════════════════════
-- §A.2  (read-only) After: the body — run this SAME line on DEV and on PROD
-- ═════════════════════════════════════════════════════════════════════════════
-- The two values must be equal, and both must be
--   df437a3a10bed417abf71b654353b570
-- (PROD's raw md5 39274b99… includes its CRLF line endings; DEV's raw md5
-- depends on how the block was pasted. Only the CR-stripped value compares.)
SELECT md5(replace(prosrc, E'\r', '')) AS md5_no_cr FROM pg_proc WHERE oid = 'public.prevent_booking_conflicts()'::regprocedure;


-- ═════════════════════════════════════════════════════════════════════════════
-- §A.3  (read-only) After: the trigger is unchanged
-- ═════════════════════════════════════════════════════════════════════════════
-- Expect 1 row, enabled = O, and exactly:
--   CREATE TRIGGER trg_prevent_booking_conflicts BEFORE INSERT OR UPDATE OF
--   provider_id, booking_date, booking_time, service_ids, status, staff_id,
--   duration_override ON public.bookings FOR EACH ROW EXECUTE FUNCTION
--   prevent_booking_conflicts()
SELECT t.tgname, t.tgenabled AS enabled, pg_get_triggerdef(t.oid) AS definition
FROM pg_trigger t
WHERE t.tgrelid = 'public.bookings'::regclass
  AND NOT t.tgisinternal
  AND t.tgfoid = 'public.prevent_booking_conflicts()'::regprocedure;


-- ═════════════════════════════════════════════════════════════════════════════
-- §B  BEHAVIOUR TESTS — DEV ONLY, PERSISTS NOTHING
-- ═════════════════════════════════════════════════════════════════════════════
-- Triggers ON, row-level security ON. Every booking insert is made AS A
-- CUSTOMER: request.jwt.claims set to that customer and SET LOCAL ROLE
-- authenticated, exactly what the app sends. Nothing is inserted into bookings
-- as the editor's role. session_replication_role is never changed; the block
-- refuses to start unless it is 'origin'.
--
-- ⚠  THE BLOCK ALWAYS ENDS IN AN ERROR — that is how it rolls back.
--      SUCCESS = an error starting "PASS:".   "FAIL Tn: …" = send it to me.
--      "SETUP: …" = DEV lacks something the test needs; nothing was tested.
--
-- Run BEFORE APPLY it must say "FAIL T2: got OK" — that is the bug.
--
-- SETUP: nothing to edit. It picks the first non-fitness provider that has an
-- owner, the first free day in the next 60, and customer accounts with no
-- provider/admin role. DEV needs at least 2 such accounts; with only 2, the
-- provider's owner makes the third attempt in T6. To choose the provider, set
-- v_provider.
--
--   T1 customer A books service 1 at 10:00                → accepted
--      (and customer B cannot read A's row: the reason for SECURITY DEFINER)
--   T2 customer B, service 1 at 10:00                     → DUPLICATE_SERVICE_BOOKING
--   T3 customer B, service 2 at 10:15 (overlaps)          → BOOKING_CONFLICT
--   T4 customer B, service 1 at 14:00 (free)              → accepted
--   T5 A cancels the 10:00; B books service 1 at 10:00    → accepted
--   T6 group service, capacity 2, at 16:00:
--        first customer                                   → accepted
--        second customer                                  → DUPLICATE_SERVICE_BOOKING
--        third customer                                   → DUPLICATE_SERVICE_BOOKING
--      Why: PROD's first EXISTS (same service, overlapping time, same staff
--      lane) has no exemption for group services and runs BEFORE the capacity
--      block. With no staff member on the bookings every customer is in the
--      same lane, so the second booking of a group service is refused as a
--      duplicate and the count never reaches 2. GROUP_CLASS_FULL can only be
--      raised when the earlier bookings belong to a different staff member.
--      In effect a group service takes ONE customer per time on PROD. The
--      test asserts what the body does, not what the capacity says.
DO $verify$
DECLARE
  v_provider uuid := NULL;   -- optional: a DEV provider_profiles.id

  v_today date := (now() AT TIME ZONE 'Asia/Jerusalem')::date;
  v_owner uuid; v_cat text;
  a uuid; b uuid; c uuid; v_third text := 'a third customer';
  d date; s1 uuid; s2 uuid; sg uuid;
  v_a1 uuid; v_n integer; v_status text;
  ins text := 'INSERT INTO public.bookings (provider_id, user_id, service_ids, booking_date, booking_time, total_price, status) '
           || 'VALUES (%L, %L, ARRAY[%L]::uuid[], %L, %L, 0, ''confirmed'')';
BEGIN
  -- ── The conditions the test is only valid under ────────────────────────────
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
  CREATE FUNCTION pg_temp.bc_as(p_uid uuid) RETURNS void LANGUAGE sql AS $h$
    SELECT set_config('request.jwt.claim.sub', coalesce(p_uid::text, ''), true),
           set_config('request.jwt.claims',
                      CASE WHEN p_uid IS NULL THEN '' ELSE json_build_object('sub', p_uid, 'role', 'authenticated')::text END,
                      true);
  $h$;
  -- Runs p_sql as customer p_uid under the authenticated role. 'OK' or the
  -- error text. Refuses to run anything if the role did not actually switch.
  CREATE FUNCTION pg_temp.bc_try(p_uid uuid, p_sql text) RETURNS text LANGUAGE plpgsql AS $h$
  BEGIN
    PERFORM pg_temp.bc_as(p_uid);
    SET LOCAL ROLE authenticated;
    IF current_user <> 'authenticated' OR auth.uid() IS DISTINCT FROM p_uid THEN
      RAISE EXCEPTION 'HARNESS: running as % / %, not as the customer', current_user, auth.uid();
    END IF;
    EXECUTE p_sql;
    RESET ROLE;
    PERFORM pg_temp.bc_as(NULL);
    RETURN 'OK';
  EXCEPTION WHEN OTHERS THEN
    RETURN SQLERRM;   -- the failed block's SET LOCAL ROLE / claims roll back with it
  END $h$;
  CREATE FUNCTION pg_temp.bc_expect(p_label text, p_got text, p_want text) RETURNS void LANGUAGE plpgsql AS $h$
  BEGIN
    IF p_got IS DISTINCT FROM p_want THEN
      RAISE EXCEPTION 'FAIL %: got %, want %', p_label, coalesce(p_got, 'NULL'), p_want;
    END IF;
  END $h$;

  PERFORM pg_temp.bc_as(NULL);

  -- ── Fixtures (as the SQL editor; no booking is inserted here) ──────────────
  IF v_provider IS NULL THEN
    SELECT pp.id INTO v_provider FROM public.provider_profiles pp
     WHERE pp.user_id IS NOT NULL AND pp.category IS DISTINCT FROM 'fitness_studio'
     ORDER BY pp.id LIMIT 1;
  END IF;
  SELECT pp.user_id, pp.category INTO v_owner, v_cat FROM public.provider_profiles pp WHERE pp.id = v_provider;
  IF v_owner IS NULL THEN RAISE EXCEPTION 'SETUP: no usable provider (need a provider_profiles row with a user_id)'; END IF;
  IF v_cat IS NOT DISTINCT FROM 'fitness_studio' THEN
    RAISE EXCEPTION 'SETUP: pick a provider that is not a fitness_studio';
  END IF;

  SELECT min(u.id::text) FILTER (WHERE u.rn = 1)::uuid,
         min(u.id::text) FILTER (WHERE u.rn = 2)::uuid,
         min(u.id::text) FILTER (WHERE u.rn = 3)::uuid
    INTO a, b, c
    FROM (SELECT x.id, row_number() OVER (ORDER BY x.created_at, x.id) AS rn
            FROM auth.users x
           WHERE x.id <> v_owner
             AND NOT EXISTS (SELECT 1 FROM public.user_roles ur
                              WHERE ur.user_id = x.id AND ur.role::text IN ('provider', 'admin'))) u
   WHERE u.rn <= 3;
  IF a IS NULL OR b IS NULL THEN RAISE EXCEPTION 'SETUP: need 2 customer accounts with no provider/admin role'; END IF;
  IF c IS NULL THEN c := v_owner; v_third := 'the provider''s owner (only 2 customer accounts on DEV)'; END IF;

  -- A day from tomorrow on (no lead-time check) with no active booking, so
  -- nothing already on DEV can change a result.
  SELECT g::date INTO d
    FROM generate_series(v_today + 1, v_today + 60, interval '1 day') g
   WHERE NOT EXISTS (SELECT 1 FROM public.bookings bk
                      WHERE bk.provider_id = v_provider AND bk.booking_date = g::date
                        AND bk.status IN ('confirmed', 'pending'))
   ORDER BY g LIMIT 1;
  IF d IS NULL THEN RAISE EXCEPTION 'SETUP: no free day in the next 60 for this provider'; END IF;

  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity)
    VALUES (v_provider, 'BC VERIFY 1', 30, 100, 'private', 1) RETURNING id INTO s1;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity)
    VALUES (v_provider, 'BC VERIFY 2', 30, 100, 'private', 1) RETURNING id INTO s2;
  INSERT INTO public.provider_services (provider_id, name, duration, price, service_type, max_capacity)
    VALUES (v_provider, 'BC VERIFY GROUP', 30, 50, 'group', 2) RETURNING id INTO sg;

  -- ── T1  customer A books a slot ────────────────────────────────────────────
  PERFORM pg_temp.bc_expect('T1', pg_temp.bc_try(a, format(ins, v_provider, a, s1, d, '10:00')), 'OK');
  SELECT bk.id INTO v_a1 FROM public.bookings bk
   WHERE bk.provider_id = v_provider AND bk.booking_date = d AND bk.booking_time = '10:00' AND bk.user_id = a;
  IF v_a1 IS NULL THEN RAISE EXCEPTION 'FAIL T1: insert reported OK but the row is not there'; END IF;
  -- B cannot see it under RLS: this is why an INVOKER trigger finds no conflict.
  PERFORM pg_temp.bc_expect('T1 (B must not be able to read A''s booking)',
    pg_temp.bc_try(b, format(
      'DO $x$ BEGIN IF EXISTS (SELECT 1 FROM public.bookings WHERE id = %L) THEN RAISE EXCEPTION ''VISIBLE''; END IF; END $x$', v_a1)),
    'OK');

  -- ── T2  customer B, same slot, same service ────────────────────────────────
  PERFORM pg_temp.bc_expect('T2', pg_temp.bc_try(b, format(ins, v_provider, b, s1, d, '10:00')), 'DUPLICATE_SERVICE_BOOKING');

  -- ── T3  customer B, overlapping time, a different service ──────────────────
  PERFORM pg_temp.bc_expect('T3', pg_temp.bc_try(b, format(ins, v_provider, b, s2, d, '10:15')), 'BOOKING_CONFLICT');

  -- ── T4  customer B, a free time ────────────────────────────────────────────
  PERFORM pg_temp.bc_expect('T4', pg_temp.bc_try(b, format(ins, v_provider, b, s1, d, '14:00')), 'OK');

  -- ── T5  A cancels (as customer A, as the app does), then B books that slot ─
  PERFORM pg_temp.bc_expect('T5 (cancel as A)',
    pg_temp.bc_try(a, format('UPDATE public.bookings SET status = ''cancelled'' WHERE id = %L', v_a1)), 'OK');
  SELECT bk.status INTO v_status FROM public.bookings bk WHERE bk.id = v_a1;
  PERFORM pg_temp.bc_expect('T5 (A''s booking status after cancel)', v_status, 'cancelled');
  PERFORM pg_temp.bc_expect('T5', pg_temp.bc_try(b, format(ins, v_provider, b, s1, d, '10:00')), 'OK');

  -- ── T6  group service, capacity 2 ──────────────────────────────────────────
  PERFORM pg_temp.bc_expect('T6 (first customer)',  pg_temp.bc_try(a, format(ins, v_provider, a, sg, d, '16:00')), 'OK');
  PERFORM pg_temp.bc_expect('T6 (second customer)', pg_temp.bc_try(b, format(ins, v_provider, b, sg, d, '16:00')), 'DUPLICATE_SERVICE_BOOKING');
  PERFORM pg_temp.bc_expect('T6 (third customer)',  pg_temp.bc_try(c, format(ins, v_provider, c, sg, d, '16:00')), 'DUPLICATE_SERVICE_BOOKING');

  -- ── Nothing slipped through: exactly the three accepted bookings are active ─
  SELECT count(*) INTO v_n FROM public.bookings bk
   WHERE bk.provider_id = v_provider AND bk.booking_date = d AND bk.status IN ('confirmed', 'pending');
  IF v_n <> 3 THEN RAISE EXCEPTION 'FAIL T6: % active bookings on the test day, want 3', v_n; END IF;

  RAISE EXCEPTION 'PASS: prevent_booking_conflicts T1–T6 as on PROD (rolled back). T6: group capacity 2 → 1st accepted, 2nd and 3rd refused with DUPLICATE_SERVICE_BOOKING, GROUP_CLASS_FULL never reached; third attempt by %', v_third;
END
$verify$;


-- ═════════════════════════════════════════════════════════════════════════════
-- §E  ROLLBACK — DEV ONLY. Commented out on purpose.
-- ═════════════════════════════════════════════════════════════════════════════
-- Re-creates DEV's previous definition: SECURITY INVOKER, search_path public,
-- body 3d77d9f9… (repo migration 20260830000002 without its comment lines —
-- compare with what you saved from §0.3; if they differ, use your saved copy
-- instead of this block).
--
-- ⚠  PROD's function has the same hash as DEV's after APPLY, so the function
--    cannot tell this block which project it is on. Running it on PROD would
--    switch PROD to an invoker trigger and re-open double booking there. The
--    guard refuses when public.update_provider_average_rating() exists, which
--    is true on PROD and false on DEV (CLAUDE.md, DEV/PROD parity). If that
--    function is ever added to DEV this block will refuse there too — restore
--    from your §0.3 copy in that case.
--
-- To use: select everything between the two marker lines, without the
-- markers, and run it as one statement.
/* ───────────────────────────── §E begin ─────────────────────────────
DO $rollback$
DECLARE
  v_fn      regprocedure := to_regprocedure('public.prevent_booking_conflicts()');
  v_hash    text;
  v_definer boolean;
BEGIN
  IF to_regprocedure('public.update_provider_average_rating()') IS NOT NULL THEN
    RAISE EXCEPTION 'ABORT: public.update_provider_average_rating() exists — this looks like PROD. Nothing changed.';
  END IF;
  IF v_fn IS NULL THEN
    RAISE EXCEPTION 'ABORT: public.prevent_booking_conflicts() does not exist. Nothing changed.';
  END IF;
  SELECT md5(replace(p.prosrc, E'\r', '')) INTO v_hash FROM pg_proc p WHERE p.oid = v_fn;
  IF v_hash <> 'df437a3a10bed417abf71b654353b570' THEN
    RAISE EXCEPTION 'ABORT: live hash is %, not the body APPLY installs (df437a3a10bed417abf71b654353b570). Nothing changed.', v_hash;
  END IF;

  EXECUTE $ddl$
CREATE OR REPLACE FUNCTION public.prevent_booking_conflicts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'public'
AS $function$
DECLARE
  new_start integer;
  new_duration integer;
  primary_service_type text;
  primary_max_capacity integer;
  new_is_parallel boolean;
  current_count integer;
  conflict_statuses text[];
BEGIN
  IF NEW.status NOT IN ('confirmed', 'pending') THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.status = 'confirmed' AND OLD.status = 'pending' THEN
    conflict_statuses := ARRAY['confirmed'];
  ELSE
    conflict_statuses := ARRAY['confirmed', 'pending'];
  END IF;
  IF NEW.service_ids IS NULL OR array_length(NEW.service_ids, 1) IS NULL THEN
    IF NEW.class_schedule_id IS NOT NULL THEN
      IF NEW.duration_override IS NOT NULL THEN
        RAISE WARNING 'duration_override is ignored for class bookings (class_schedule_id=%, booking_date=%)',
          NEW.class_schedule_id, NEW.booking_date;
      END IF;
      PERFORM pg_advisory_xact_lock(
        hashtext(NEW.class_schedule_id::text || '|' || NEW.booking_date::text)
      );
      SELECT cs.max_capacity INTO primary_max_capacity
      FROM public.provider_class_schedule cs
      WHERE cs.id = NEW.class_schedule_id;
      SELECT COUNT(*) INTO current_count
      FROM public.bookings b
      WHERE b.class_schedule_id = NEW.class_schedule_id
        AND b.booking_date = NEW.booking_date
        AND b.status = ANY(conflict_statuses)
        AND (TG_OP = 'INSERT' OR b.id <> NEW.id);
      IF current_count >= COALESCE(primary_max_capacity, 1) THEN
        RAISE EXCEPTION 'GROUP_CAPACITY_EXCEEDED'
          USING ERRCODE = 'P0001';
      END IF;
    END IF;
    RETURN NEW;
  END IF;
  PERFORM pg_advisory_xact_lock(hashtext(NEW.provider_id || '|' || NEW.booking_date::text));
  SELECT ps.service_type, ps.max_capacity, ps.is_parallel
  INTO primary_service_type, primary_max_capacity, new_is_parallel
  FROM public.provider_services ps
  WHERE ps.provider_id = NEW.provider_id
    AND ps.id = NEW.service_ids[1];
  IF primary_service_type = 'group' THEN
    IF NEW.duration_override IS NOT NULL THEN
      RAISE WARNING 'duration_override is ignored for group services (service_id=%, booking_date=%, booking_time=%)',
        NEW.service_ids[1], NEW.booking_date, NEW.booking_time;
    END IF;
    SELECT COUNT(*)
    INTO current_count
    FROM public.bookings b
    WHERE b.provider_id = NEW.provider_id
      AND b.booking_date = NEW.booking_date
      AND b.booking_time = NEW.booking_time
      AND b.status = ANY(conflict_statuses)
      AND (TG_OP = 'INSERT' OR b.id <> NEW.id);
    IF current_count >= COALESCE(primary_max_capacity, 1) THEN
      RAISE EXCEPTION 'GROUP_CAPACITY_EXCEEDED'
        USING ERRCODE = 'P0001';
    END IF;
    RETURN NEW;
  END IF;
  new_start := public.booking_time_to_minutes(NEW.booking_time);
  SELECT COALESCE(NEW.duration_override, COALESCE(NULLIF(SUM(ps.duration), 0), 30))
  INTO new_duration
  FROM public.provider_services ps
  WHERE ps.provider_id = NEW.provider_id
    AND ps.id = ANY(NEW.service_ids);
  IF EXISTS (
    SELECT 1
    FROM public.bookings b
    LEFT JOIN LATERAL (
      SELECT COALESCE(b.duration_override, COALESCE(NULLIF(SUM(ps2.duration), 0), 30)) AS duration_minutes
      FROM public.provider_services ps2
      WHERE ps2.provider_id = b.provider_id
        AND ps2.id = ANY(b.service_ids)
    ) svc ON TRUE
    WHERE b.provider_id = NEW.provider_id
      AND b.booking_date = NEW.booking_date
      AND b.status = ANY(conflict_statuses)
      AND (TG_OP = 'INSERT' OR b.id <> NEW.id)
      AND new_start < (public.booking_time_to_minutes(b.booking_time) + svc.duration_minutes)
      AND public.booking_time_to_minutes(b.booking_time) < (new_start + new_duration)
      AND b.staff_id IS NOT DISTINCT FROM NEW.staff_id
      AND b.service_ids[1] IS DISTINCT FROM NEW.service_ids[1]
      AND NOT (
        COALESCE(new_is_parallel, false)
        AND COALESCE((
          SELECT ps3.is_parallel
          FROM public.provider_services ps3
          WHERE ps3.provider_id = b.provider_id
            AND ps3.id = b.service_ids[1]
        ), false)
      )
  ) THEN
    RAISE EXCEPTION 'The selected time is no longer available'
      USING ERRCODE = '23505';
  END IF;
  IF NEW.user_id IS NOT NULL AND EXISTS (
    SELECT 1
    FROM public.bookings b
    LEFT JOIN LATERAL (
      SELECT COALESCE(b.duration_override, COALESCE(NULLIF(SUM(ps2.duration), 0), 30)) AS duration_minutes
      FROM public.provider_services ps2
      WHERE ps2.provider_id = b.provider_id
        AND ps2.id = ANY(b.service_ids)
    ) svc ON TRUE
    WHERE b.provider_id = NEW.provider_id
      AND b.booking_date = NEW.booking_date
      AND b.status = ANY(conflict_statuses)
      AND (TG_OP = 'INSERT' OR b.id <> NEW.id)
      AND b.user_id = NEW.user_id
      AND new_start < (public.booking_time_to_minutes(b.booking_time) + svc.duration_minutes)
      AND public.booking_time_to_minutes(b.booking_time) < (new_start + new_duration)
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_USER_BOOKING'
      USING ERRCODE = 'P0001';
  END IF;
  SELECT COUNT(*)
  INTO current_count
  FROM public.bookings b
  LEFT JOIN LATERAL (
    SELECT COALESCE(b.duration_override, COALESCE(NULLIF(SUM(ps2.duration), 0), 30)) AS duration_minutes
    FROM public.provider_services ps2
    WHERE ps2.provider_id = b.provider_id
      AND ps2.id = ANY(b.service_ids)
  ) svc ON TRUE
  WHERE b.provider_id = NEW.provider_id
    AND b.booking_date = NEW.booking_date
    AND b.status = ANY(conflict_statuses)
    AND (TG_OP = 'INSERT' OR b.id <> NEW.id)
    AND new_start < (public.booking_time_to_minutes(b.booking_time) + svc.duration_minutes)
    AND public.booking_time_to_minutes(b.booking_time) < (new_start + new_duration)
    AND b.staff_id IS NOT DISTINCT FROM NEW.staff_id
    AND b.service_ids[1] IS NOT DISTINCT FROM NEW.service_ids[1];
  IF current_count >= COALESCE(primary_max_capacity, 1) THEN
    RAISE EXCEPTION 'The selected time is no longer available'
      USING ERRCODE = '23505';
  END IF;
  RETURN NEW;
END;
$function$
$ddl$;

  SELECT md5(replace(p.prosrc, E'\r', '')), p.prosecdef INTO v_hash, v_definer FROM pg_proc p WHERE p.oid = v_fn;
  IF v_hash <> '3d77d9f987a8fc68a0aff2b2f911bb2b' OR v_definer THEN
    RAISE EXCEPTION 'ABORT: restored function is hash % / prosecdef %, want 3d77d9f987a8fc68a0aff2b2f911bb2b / false. Undone, nothing changed.', v_hash, v_definer;
  END IF;
END
$rollback$;
   ───────────────────────────── §E end ───────────────────────────── */
