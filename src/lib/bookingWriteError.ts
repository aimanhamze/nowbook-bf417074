/**
 * What a refused booking write (insert or reschedule) means for the person
 * looking at the screen.
 *
 * prevent_booking_conflicts() raises bare, stable strings. Which ones, and
 * with which SQLSTATE, depends on the body the database runs:
 *   - since migration 20261212000001: 23505 with BOOKING_CONFLICT or
 *     DUPLICATE_SERVICE_BOOKING, P0001 with GROUP_CLASS_FULL or
 *     DUPLICATE_USER_BOOKING;
 *   - the body before it: the same names, all P0001, no DUPLICATE_USER_BOOKING;
 *   - the repo's older migrations: 23505 "The selected time is no longer
 *     available", GROUP_CAPACITY_EXCEEDED and DUPLICATE_USER_BOOKING.
 * All of them are recognised here so the app reads the same whichever body is
 * live. Every screen that writes a booking's time goes through this one
 * function.
 *
 *   slot-taken   the chosen time overlaps another booking: pick another time
 *   group-full   the group slot has no spot left: pick another time
 *   own-overlap  the CUSTOMER already holds a booking at this provider that
 *                overlaps the chosen time (any staff member, any service)
 *   other        anything else: the caller keeps its own generic message
 *
 * Names are read before the code: DUPLICATE_USER_BOOKING and the group names
 * must never be mistaken for "somebody else took it", whatever SQLSTATE they
 * arrive with.
 *
 * Duck-typed on `.message` / `.code`: a PostgREST error is a plain object,
 * not an Error instance (see supabaseError.ts).
 */
import { supabaseErrorCode, supabaseErrorMessage } from "./supabaseError";

export type BookingWriteErrorKind = "slot-taken" | "group-full" | "own-overlap" | "other";

const OWN_OVERLAP = /DUPLICATE_USER_BOOKING/;
const GROUP_FULL = /GROUP_CLASS_FULL|GROUP_CAPACITY_EXCEEDED/;
const SLOT_TAKEN = /BOOKING_CONFLICT|DUPLICATE_SERVICE_BOOKING|no longer available/i;

export function classifyBookingWriteError(err: unknown): BookingWriteErrorKind {
  const message = supabaseErrorMessage(err, "");
  if (OWN_OVERLAP.test(message)) return "own-overlap";
  if (GROUP_FULL.test(message)) return "group-full";
  if (supabaseErrorCode(err) === "23505" || SLOT_TAKEN.test(message)) return "slot-taken";
  return "other";
}

export type BookingRefusalMessageKey =
  | "walkInSlotTaken"
  | "bookingCapacityFullError"
  | "duplicateUserBookingError"
  | "customerAlreadyBookedAtTime";

/**
 * Translation key for a refusal the customer or provider can act on.
 * `audience` only matters for own-overlap: the customer is told "you already
 * have a booking at this time", the provider "this customer already has…".
 */
export function bookingRefusalMessageKey(
  kind: Exclude<BookingWriteErrorKind, "other">,
  audience: "customer" | "provider" = "customer",
): BookingRefusalMessageKey {
  if (kind === "own-overlap") {
    return audience === "provider" ? "customerAlreadyBookedAtTime" : "duplicateUserBookingError";
  }
  return kind === "group-full" ? "bookingCapacityFullError" : "walkInSlotTaken";
}

/** The booking was no longer confirmed, so moving it changed nothing. */
export class BookingChangedError extends Error {
  constructor() {
    super("BOOKING_CHANGED");
    this.name = "BookingChangedError";
  }
}
