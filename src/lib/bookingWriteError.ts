/**
 * What a refused booking write (insert or reschedule) means for the person
 * looking at the screen.
 *
 * prevent_booking_conflicts() raises bare, stable strings. Which ones depends
 * on the body the database runs:
 *   - PROD (and DEV since the parity script): P0001 with BOOKING_CONFLICT,
 *     DUPLICATE_SERVICE_BOOKING or GROUP_CLASS_FULL.
 *   - the repo's migrations: 23505 "The selected time is no longer available"
 *     and GROUP_CAPACITY_EXCEEDED.
 * Both sets are recognised here so the app reads the same whichever body is
 * live. Every screen that writes a booking's time goes through this one
 * function — they had drifted apart and none of them knew PROD's names.
 *
 *   slot-taken  the chosen time overlaps another booking: pick another time
 *   group-full  the group slot has no spot left: pick another time
 *   other       anything else: the caller keeps its own generic message
 *
 * Duck-typed on `.message` / `.code`: a PostgREST error is a plain object,
 * not an Error instance (see supabaseError.ts).
 */
import { supabaseErrorCode, supabaseErrorMessage } from "./supabaseError";

export type BookingWriteErrorKind = "slot-taken" | "group-full" | "other";

const GROUP_FULL = /GROUP_CLASS_FULL|GROUP_CAPACITY_EXCEEDED/;
const SLOT_TAKEN = /BOOKING_CONFLICT|DUPLICATE_SERVICE_BOOKING|no longer available/i;

export function classifyBookingWriteError(err: unknown): BookingWriteErrorKind {
  const message = supabaseErrorMessage(err, "");
  if (GROUP_FULL.test(message)) return "group-full";
  if (supabaseErrorCode(err) === "23505" || SLOT_TAKEN.test(message)) return "slot-taken";
  return "other";
}

/** Translation key for a refusal the customer or provider can act on. */
export function bookingRefusalMessageKey(
  kind: Exclude<BookingWriteErrorKind, "other">,
): "walkInSlotTaken" | "bookingCapacityFullError" {
  return kind === "group-full" ? "bookingCapacityFullError" : "walkInSlotTaken";
}
