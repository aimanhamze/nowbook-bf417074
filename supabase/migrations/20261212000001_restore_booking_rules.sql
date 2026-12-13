-- Restore the lost booking rules in prevent_booking_conflicts().
--
-- WHAT IS LIVE. PROD and DEV run the same body (CR-stripped md5
-- df437a3a10bed417abf71b654353b570), installed on PROD outside the repo around
-- 2026-08-31 and copied to DEV on 2026-12-05. It is SECURITY DEFINER, which it
-- must be: under RLS a customer cannot read other customers' bookings, so an
-- invoker function sees no conflict and lets two customers take one slot.
-- That rewrite dropped three rules the function had before, and changed the
-- SQLSTATE other code relies on.
--
-- WHAT THIS DOES. It takes the LIVE body, character for character, and makes
-- only these four changes (the body below was built from the stored text by
-- anchored insertions, not retyped):
--   1. Advisory lock per provider + date, right after the two early returns
--      (same key expression as 20260830000002). Two inserts in the same
--      instant can no longer both pass.
--   2. Same-customer guard, after the lock and the (unchanged) duration maths
--      it needs, BEFORE the DUPLICATE_SERVICE_BOOKING check: a customer can
--      never hold two overlapping confirmed/pending bookings at one provider,
--      whatever the staff member or service type → DUPLICATE_USER_BOOKING
--      (P0001). Walk-ins (user_id NULL) are never refused by it, and
--      linked_user_id is deliberately ignored.
--   3. Parallel services, in the final BOOKING_CONFLICT check only: an
--      overlapping booking does not count when BOTH first services have
--      is_parallel = true (missing or NULL = false). No customer comparison
--      here: rule 2 already covers the same customer. The
--      DUPLICATE_SERVICE_BOOKING check stays ahead, so the SAME parallel
--      service twice is still refused.
--   4. ERRCODE '23505' on BOOKING_CONFLICT and DUPLICATE_SERVICE_BOOKING
--      (messages and hints unchanged). create_recurring_series skips a taken
--      date only on unique_violation; with P0001 the whole series failed.
--      GROUP_CLASS_FULL stays P0001.
--
-- NOT CHANGED, byte for byte: the status gate, the class early return, the
-- duration maths, the group branch, the staff predicates, SECURITY DEFINER,
-- SET search_path, the trigger, the owner and the grants (CREATE OR REPLACE
-- keeps the ACL and owner).
--
-- SAFE ON BOTH DATABASES. One DO statement, atomic:
--   - live md5 is already the new one  → "already applied", nothing changes;
--   - live md5 is anything but df437a3a10bed417abf71b654353b570
--     → ABORT, nothing changes (it never overwrites an unknown version);
--   - after replacing, the md5, SECURITY DEFINER and search_path are checked;
--     a wrong result raises and the replace is undone.
-- The SELECT after it shows the outcome (the SQL editor does not show NOTICEs).
--
-- ORDER: VERIFY §0 → this file → §A → §B (DEV only) → the by-hand race
-- recipe (DEV). Then PROD: §0, this file, §A. The app commit that turns
-- parallel overlaps back on ships only AFTER this is live on PROD.
-- Rollback: VERIFY §E.

DO $migrate$
DECLARE
  c_old constant text := 'df437a3a10bed417abf71b654353b570';
  c_new constant text := 'fb65cd0e3b3ad3614977da91d2d69b54';
  v_fn      regprocedure := to_regprocedure('public.prevent_booking_conflicts()');
  v_hash    text;
  v_definer boolean;
  v_config  text[];
  v_missing text;
BEGIN
  IF v_fn IS NULL THEN
    RAISE EXCEPTION 'ABORT: public.prevent_booking_conflicts() does not exist. Nothing changed.';
  END IF;

  SELECT md5(replace(p.prosrc, E'\r', '')), p.prosecdef, p.proconfig
    INTO v_hash, v_definer, v_config
    FROM pg_proc p WHERE p.oid = v_fn;

  IF v_hash = c_new THEN
    PERFORM set_config('restore_booking_rules.result', 'ALREADY APPLIED: the repaired body was already live. Nothing changed.', false);
    RAISE NOTICE 'ALREADY APPLIED: the repaired body was already live. Nothing changed.';
    RETURN;
  END IF;
  IF v_hash <> c_old THEN
    RAISE EXCEPTION 'ABORT: the live function hashes to % (CR stripped). This migration only replaces % . Nothing changed.', v_hash, c_old;
  END IF;
  IF NOT v_definer OR v_config IS DISTINCT FROM ARRAY['search_path=public'] THEN
    RAISE EXCEPTION 'ABORT: the live function is prosecdef % / proconfig %, expected true / {search_path=public}. Nothing changed.', v_definer, v_config;
  END IF;

  -- Everything the four additions read exists here.
  SELECT string_agg(w.item, ', ') INTO v_missing
    FROM (VALUES ('bookings.user_id'), ('bookings.class_schedule_id'), ('bookings.duration_override'),
                 ('bookings.staff_id'), ('provider_services.is_parallel'), ('provider_services.provider_id')
         ) AS w(item)
   WHERE NOT EXISTS (
     SELECT 1 FROM information_schema.columns c
      WHERE c.table_schema = 'public'
        AND c.table_name  = split_part(w.item, '.', 1)
        AND c.column_name = split_part(w.item, '.', 2));
  IF v_missing IS NOT NULL THEN
    RAISE EXCEPTION 'ABORT: missing on this database: %. Nothing changed.', v_missing;
  END IF;

  -- ── The live body + the four changes ───────────────────────────────────────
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

  PERFORM pg_advisory_xact_lock(hashtext(NEW.provider_id || '|' || NEW.booking_date::text));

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

  IF NEW.user_id IS NOT NULL AND EXISTS (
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
      AND b.user_id = NEW.user_id
      AND booking_time_to_minutes(b.booking_time) < new_end_mins
      AND booking_time_to_minutes(b.booking_time) + svc.duration_minutes > new_start_mins
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_USER_BOOKING'
      USING ERRCODE = 'P0001';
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
      AND b.service_ids && NEW.service_ids
      AND booking_time_to_minutes(b.booking_time) < new_end_mins
      AND booking_time_to_minutes(b.booking_time) + svc.duration_minutes > new_start_mins
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_SERVICE_BOOKING'
      USING ERRCODE = '23505', HINT = 'overlapping booking for same service';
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
      AND NOT (
        COALESCE((
          SELECT psn.is_parallel
          FROM public.provider_services psn
          WHERE psn.provider_id = NEW.provider_id
            AND psn.id = NEW.service_ids[1]
        ), false)
        AND COALESCE((
          SELECT pse.is_parallel
          FROM public.provider_services pse
          WHERE pse.provider_id = b.provider_id
            AND pse.id = b.service_ids[1]
        ), false)
      )
      AND booking_time_to_minutes(b.booking_time) < new_end_mins
      AND booking_time_to_minutes(b.booking_time) + svc.duration_minutes > new_start_mins
  ) THEN
    RAISE EXCEPTION 'BOOKING_CONFLICT'
      USING ERRCODE = '23505', HINT = 'time slot overlaps with existing booking';
  END IF;

  RETURN NEW;
END;
$function$
$ddl$;
  -- ── end ────────────────────────────────────────────────────────────────────

  -- Post-check inside the same statement: a wrong result undoes the replace.
  SELECT md5(replace(p.prosrc, E'\r', '')), p.prosecdef, p.proconfig
    INTO v_hash, v_definer, v_config
    FROM pg_proc p WHERE p.oid = v_fn;
  IF v_hash <> c_new THEN
    RAISE EXCEPTION 'ABORT: the installed body hashes to % (CR stripped), want %. Undone, nothing changed.', v_hash, c_new;
  END IF;
  IF NOT v_definer OR v_config IS DISTINCT FROM ARRAY['search_path=public'] THEN
    RAISE EXCEPTION 'ABORT: the installed function is prosecdef % / proconfig %, want true / {search_path=public}. Undone, nothing changed.', v_definer, v_config;
  END IF;

  PERFORM set_config('restore_booking_rules.result', 'APPLIED: prevent_booking_conflicts() now runs the repaired body.', false);
END
$migrate$;

-- The outcome, as a result grid. `live_md5` must be fb65cd0e3b3ad3614977da91d2d69b54.
SELECT coalesce(nullif(current_setting('restore_booking_rules.result', true), ''),
                '(no message from this session — read live_md5)') AS result,
       md5(replace(p.prosrc, E'\r', ''))                         AS live_md5,
       md5(replace(p.prosrc, E'\r', '')) = 'fb65cd0e3b3ad3614977da91d2d69b54' AS repaired_body_is_live,
       p.prosecdef, p.proconfig
FROM pg_proc p
WHERE p.oid = 'public.prevent_booking_conflicts()'::regprocedure;
