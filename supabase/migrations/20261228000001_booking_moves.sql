-- booking_moves: one row every time an appointment's date or time really
-- changes, with the OLD and the NEW date and time.
--
-- WHY. A reschedule overwrites the bookings row, so the old date and time are
-- gone at once. The WhatsApp message "your appointment was moved" needs both,
-- and it needs an id per move so that each real move is sent once.
--
-- THE TRIGGER
--   * AFTER UPDATE with NO column list. The WHEN clause decides, on the final
--     row, after every BEFORE trigger has run: a customer move that
--     enforce_customer_reschedule turns into 'pending' is recorded as
--     confirmed -> pending.
--   * booking_time is TEXT. Only its first 5 characters are compared, so
--     "09:00" and "09:00:00" are the same time, and only those 5 characters
--     are stored (HH:MM).
--   * Class bookings (class_schedule_id set) are never recorded.
--   * It can never block a reschedule: the insert sits in its own EXCEPTION
--     block and a failure becomes a WARNING in the Postgres log.
--   * One transaction moving a booking twice writes two rows with the same
--     created_at (now() is the transaction time). The app moves once per call.
--
-- ACCESS. RLS on with ZERO policies, and no grants to anon or authenticated.
-- The function is SECURITY DEFINER and owned by the table owner, which bypasses
-- RLS: do not add FORCE ROW LEVEL SECURITY, or every insert would fail and be
-- swallowed. service_role gets SELECT only: Supabase's default privileges give
-- it everything on a new table, so that is revoked by name first.
--
-- Nothing existing is changed: no other trigger, function or policy.
-- Plain CREATEs on purpose: a second run fails instead of hiding a difference.
-- If it stops on lock_timeout nothing was changed: run it again.
--
-- VERIFY: 20261228000001_booking_moves.VERIFY.sql (run its §0 BEFORE this).

BEGIN;
SET LOCAL lock_timeout = '3s';

-- 1. Table
CREATE TABLE public.booking_moves (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id  uuid        NOT NULL REFERENCES public.bookings(id) ON DELETE CASCADE,
  provider_id uuid        NOT NULL,
  old_date    date        NOT NULL,
  old_time    text        NOT NULL,
  new_date    date        NOT NULL,
  new_time    text        NOT NULL,
  old_status  text        NOT NULL,
  new_status  text        NOT NULL,
  moved_by    uuid        NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.booking_moves IS
  'One row per real change of an appointment''s date or time. Written only by trg_log_booking_move; read only by service_role.';
COMMENT ON COLUMN public.booking_moves.moved_by IS
  'auth.uid() of whoever moved it. NULL = done by the server (no user session).';

CREATE INDEX idx_booking_moves_booking_created
  ON public.booking_moves (booking_id, created_at DESC);

-- 2. Access
ALTER TABLE public.booking_moves ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.booking_moves FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.booking_moves TO service_role;

-- 3. Function
CREATE FUNCTION public.log_booking_move()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
  BEGIN
    INSERT INTO public.booking_moves (
      booking_id, provider_id, old_date, old_time, new_date, new_time,
      old_status, new_status, moved_by
    ) VALUES (
      NEW.id, NEW.provider_id,
      OLD.booking_date, left(OLD.booking_time, 5),
      NEW.booking_date, left(NEW.booking_time, 5),
      OLD.status, NEW.status, auth.uid()
    );
  EXCEPTION WHEN OTHERS THEN
    RAISE WARNING 'log_booking_move: move not recorded for booking % (% %)',
      NEW.id, SQLSTATE, SQLERRM;
  END;
  RETURN NULL;
END;
$fn$;

COMMENT ON FUNCTION public.log_booking_move() IS
  'AFTER UPDATE trigger on bookings: records a date/time change in booking_moves. Can never fail the booking write.';

REVOKE ALL ON FUNCTION public.log_booking_move() FROM PUBLIC, anon, authenticated;

-- 4. Trigger
CREATE TRIGGER trg_log_booking_move
  AFTER UPDATE ON public.bookings
  FOR EACH ROW
  WHEN (
        NEW.class_schedule_id IS NULL
    AND (
          NEW.booking_date IS DISTINCT FROM OLD.booking_date
       OR left(NEW.booking_time, 5) IS DISTINCT FROM left(OLD.booking_time, 5)
    )
  )
  EXECUTE FUNCTION public.log_booking_move();

COMMIT;
