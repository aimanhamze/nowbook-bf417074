/**
 * Times the signed-in customer cannot book because they already hold a
 * booking at this provider that overlaps them.
 *
 * Mirrors the same-customer guard in prevent_booking_conflicts() (migration
 * 20261212000001): a customer never holds two overlapping confirmed/pending
 * bookings at one provider — whatever the staff member, whatever the service,
 * parallel or not. The trigger refuses with DUPLICATE_USER_BOOKING; this keeps
 * such times out of the offered list so the customer rarely meets that error.
 *
 * Same maths as the trigger: [start, start + duration) on both sides, an
 * existing booking's length from bookingDuration() (override, else the sum of
 * its services, else 30). Touching is not overlapping.
 *
 * Only the customer's OWN rows count (user_id = the customer). A walk-in the
 * provider linked to them (linked_user_id) is ignored, exactly as the trigger
 * ignores it; class bookings (class_schedule_id) are ignored too.
 */
import { bookingDuration } from "./bookingDuration";

export interface OwnBookingRow {
  user_id: string | null;
  booking_date: string;
  booking_time: string;
  status?: string | null;
  service_ids?: string[] | null;
  duration_override?: number | null;
  class_schedule_id?: string | null;
}

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

/** The customer's own busy ranges on one date, in minutes from midnight. */
export function ownBusyRanges(
  dateStr: string,
  userId: string | null | undefined,
  own: readonly OwnBookingRow[],
  services: { id: string; duration: number }[],
): Array<{ start: number; end: number }> {
  if (!userId) return [];
  return own
    .filter(
      (b) =>
        b.user_id === userId &&
        b.booking_date === dateStr &&
        !b.class_schedule_id &&
        (b.status == null || b.status === "confirmed" || b.status === "pending"),
    )
    .map((b) => {
      const start = toMinutes(b.booking_time);
      const minutes = bookingDuration(
        { duration_override: b.duration_override, service_ids: b.service_ids ?? [] },
        services,
      );
      return { start, end: start + minutes };
    });
}

/** Does a booking of `duration` minutes starting at `time` overlap one of the customer's own? */
export function overlapsOwnBooking(
  time: string,
  duration: number,
  ranges: ReadonlyArray<{ start: number; end: number }>,
): boolean {
  const start = toMinutes(time);
  const end = start + duration;
  return ranges.some((r) => r.start < end && r.end > start);
}

/** `slots` without the times that overlap the customer's own bookings that day. */
export function withoutOwnOverlaps(
  slots: string[],
  duration: number,
  ranges: ReadonlyArray<{ start: number; end: number }>,
): string[] {
  if (ranges.length === 0) return slots;
  return slots.filter((s) => !overlapsOwnBooking(s, duration, ranges));
}
