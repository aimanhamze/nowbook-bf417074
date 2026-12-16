/**
 * THE TYPED-TIME CHECK.
 *
 * The provider's "other time" field (walk-in sheet, reschedule sheet) skips
 * the offered list, so nothing told them a typed time collides with a booking
 * until the database refused the save. This answers, for ONE typed start time,
 * "which existing bookings are in the way?" — before anything is sent.
 *
 * It mirrors what prevent_booking_conflicts() refuses for a private booking,
 * NOT the offered list (the list is deliberately stricter on staff lanes, and
 * also applies hours, the grid, breaks and lead time, none of which a typed
 * time is bound by). A time is blocked here only when the database would
 * refuse it:
 *
 *   - length: duration_override when set, else the sum of the booked
 *     services' durations (30 when nothing resolves, as the trigger does)
 *   - overlap is half-open, [start, start + length): two bookings that only
 *     touch do not overlap
 *   - same lane only: staff A collides with staff A, "no staff member" with
 *     "no staff member" (the trigger's IS NOT DISTINCT FROM)
 *   - a shared service always blocks, parallel or not
 *   - otherwise the overlap is allowed only when BOTH first services are
 *     parallel
 *   - class bookings never block. The busy-slot rows carry no class marker;
 *     a class booking is the row with an empty service list.
 *
 * Not checked here, on purpose: the same-customer rule (walk-ins have no
 * account; a moved customer booking is still judged by the database), group
 * services (callers skip the check for them) and working hours.
 *
 * This file is its own copy of the rule. It does not call, and is not called
 * by, the slot pipeline in useAllProviders.
 */

/** One row of get_provider_busy_slots, as far as this check reads it. */
export interface BusyBookingRow {
  booking_date: string;
  booking_time: string;
  service_ids?: readonly string[] | null;
  staff_id?: string | null;
  duration_override?: number | null;
}

export interface OverlapService {
  id: string;
  duration: number;
  is_parallel?: boolean | null;
}

/** A booking in the way, in minutes from midnight. */
export interface BookingInTheWay {
  start: number;
  end: number;
}

const toMinutes = (hhmm: string): number => {
  const [h, m] = hhmm.split(":").map(Number);
  return (h || 0) * 60 + (m || 0);
};

const rowLength = (row: BusyBookingRow, services: readonly OverlapService[]): number => {
  if (row.duration_override) return row.duration_override;
  const sum = (row.service_ids ?? []).reduce(
    (total, id) => total + (services.find((s) => s.id === id)?.duration ?? 0),
    0,
  );
  return sum || 30;
};

const isParallel = (id: string | undefined, services: readonly OverlapService[]): boolean =>
  !!services.find((s) => s.id === id)?.is_parallel;

export interface TypedTimeInput {
  /** "YYYY-MM-DD", local. */
  dateStr: string;
  /** The typed start, "HH:MM". */
  time: string;
  /** How long the booking being placed runs, in minutes. */
  duration: number;
  /** The booking's services, first one first. */
  serviceIds: readonly string[];
  /** The booking's staff member; null = none. */
  staffId: string | null | undefined;
  rows: readonly BusyBookingRow[];
  services: readonly OverlapService[];
}

/** The bookings a booking placed at `time` would collide with, earliest first. */
export function bookingsInTheWay(input: TypedTimeInput): BookingInTheWay[] {
  const { dateStr, time, duration, serviceIds, rows, services } = input;
  const lane = input.staffId ?? null;
  const start = toMinutes(time);
  const end = start + duration;
  const newParallel = isParallel(serviceIds[0], services);

  const found: BookingInTheWay[] = [];
  for (const row of rows) {
    if (row.booking_date !== dateStr) continue;
    const rowServices = row.service_ids ?? [];
    if (rowServices.length === 0) continue; // a class booking
    if ((row.staff_id ?? null) !== lane) continue;

    const rowStart = toMinutes(row.booking_time);
    const rowEnd = rowStart + rowLength(row, services);
    if (!(rowStart < end && rowEnd > start)) continue;

    const sharesService = rowServices.some((id) => serviceIds.includes(id));
    if (!sharesService && newParallel && isParallel(rowServices[0], services)) continue;

    found.push({ start: rowStart, end: rowEnd });
  }
  return found.sort((a, b) => a.start - b.start || a.end - b.end);
}

/**
 * `rows` without the booking being MOVED, so it cannot block itself (the
 * database skips it by id; the busy-slot rows have no id). Removes ONE row
 * matching its date, time, services, staff member and custom length — if two
 * identical bookings exist, the other one still counts.
 */
export function withoutOwnRow<T extends BusyBookingRow>(rows: readonly T[], own: BusyBookingRow): T[] {
  const ownServices = own.service_ids ?? [];
  const index = rows.findIndex((row) => {
    const rowServices = row.service_ids ?? [];
    return (
      row.booking_date === own.booking_date &&
      toMinutes(row.booking_time) === toMinutes(own.booking_time) &&
      (row.staff_id ?? null) === (own.staff_id ?? null) &&
      (row.duration_override ?? null) === (own.duration_override ?? null) &&
      rowServices.length === ownServices.length &&
      rowServices.every((id, i) => id === ownServices[i])
    );
  });
  return index === -1 ? [...rows] : [...rows.slice(0, index), ...rows.slice(index + 1)];
}

const hhmm = (minutes: number): string =>
  `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;

/** "14:15–14:45". Always shown left to right (see TypedTimeOverlapNote). */
export function formatTimeRange(booking: BookingInTheWay): string {
  return `${hhmm(booking.start)}–${hhmm(booking.end)}`;
}
