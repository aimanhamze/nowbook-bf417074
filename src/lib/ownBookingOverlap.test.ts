import { describe, it, expect } from "vitest";
import { ownBusyRanges, overlapsOwnBooking, withoutOwnOverlaps, type OwnBookingRow } from "./ownBookingOverlap";

const SERVICES = [
  { id: "cut", duration: 30 },
  { id: "color", duration: 60 },
];
const ME = "user-1";
const DAY = "2026-12-20";
const row = (over: Partial<OwnBookingRow> = {}): OwnBookingRow => ({
  user_id: ME,
  booking_date: DAY,
  booking_time: "10:00",
  status: "confirmed",
  service_ids: ["cut"],
  duration_override: null,
  class_schedule_id: null,
  ...over,
});

describe("ownBusyRanges", () => {
  it("a visitor has none", () => {
    expect(ownBusyRanges(DAY, null, [row()], SERVICES)).toEqual([]);
    expect(ownBusyRanges(DAY, undefined, [row()], SERVICES)).toEqual([]);
  });

  it("uses the summed service length", () => {
    expect(ownBusyRanges(DAY, ME, [row({ service_ids: ["cut", "color"] })], SERVICES)).toEqual([
      { start: 600, end: 690 },
    ]);
  });

  it("duration_override wins over the services", () => {
    expect(ownBusyRanges(DAY, ME, [row({ duration_override: 45 })], SERVICES)).toEqual([{ start: 600, end: 645 }]);
  });

  it("falls back to 30 minutes when no service resolves", () => {
    expect(ownBusyRanges(DAY, ME, [row({ service_ids: ["gone"] })], SERVICES)).toEqual([{ start: 600, end: 630 }]);
  });

  it("pending counts, cancelled does not", () => {
    expect(ownBusyRanges(DAY, ME, [row({ status: "pending" })], SERVICES)).toHaveLength(1);
    expect(ownBusyRanges(DAY, ME, [row({ status: "cancelled" })], SERVICES)).toEqual([]);
  });

  it("ignores other dates, linked walk-ins, other people and class bookings", () => {
    expect(ownBusyRanges(DAY, ME, [row({ booking_date: "2026-12-21" })], SERVICES)).toEqual([]);
    expect(ownBusyRanges(DAY, ME, [row({ user_id: null })], SERVICES)).toEqual([]);
    expect(ownBusyRanges(DAY, ME, [row({ user_id: "someone-else" })], SERVICES)).toEqual([]);
    expect(ownBusyRanges(DAY, ME, [row({ class_schedule_id: "class-1" })], SERVICES)).toEqual([]);
  });

  it("reads HH:MM:SS as HH:MM", () => {
    expect(ownBusyRanges(DAY, ME, [row({ booking_time: "10:15:00" })], SERVICES)).toEqual([{ start: 615, end: 645 }]);
  });
});

describe("overlapsOwnBooking / withoutOwnOverlaps", () => {
  const ranges = [{ start: 600, end: 630 }]; // 10:00–10:30

  it("touching is not overlapping", () => {
    expect(overlapsOwnBooking("09:30", 30, ranges)).toBe(false);
    expect(overlapsOwnBooking("10:30", 30, ranges)).toBe(false);
  });

  it("any shared minute overlaps", () => {
    expect(overlapsOwnBooking("09:45", 30, ranges)).toBe(true);
    expect(overlapsOwnBooking("10:00", 30, ranges)).toBe(true);
    expect(overlapsOwnBooking("10:15", 15, ranges)).toBe(true);
    expect(overlapsOwnBooking("09:00", 120, ranges)).toBe(true);
  });

  it("removes only the overlapping times, for the new booking's own length", () => {
    const slots = ["09:00", "09:15", "09:30", "09:45", "10:00", "10:15", "10:30", "10:45"];
    expect(withoutOwnOverlaps(slots, 30, ranges)).toEqual(["09:00", "09:15", "09:30", "10:30", "10:45"]);
    expect(withoutOwnOverlaps(slots, 60, ranges)).toEqual(["09:00", "10:30", "10:45"]);
  });

  it("returns the same list when the customer has nothing that day", () => {
    const slots = ["09:00", "09:15"];
    expect(withoutOwnOverlaps(slots, 30, [])).toBe(slots);
  });
});
