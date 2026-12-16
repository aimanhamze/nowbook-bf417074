import { describe, it, expect } from "vitest";
import { bookingsInTheWay, formatTimeRange, withoutOwnRow, type BusyBookingRow } from "./typedTimeOverlap";

const D = "2026-12-20";
const services = [
  { id: "cut", duration: 30, is_parallel: false },
  { id: "beard", duration: 20, is_parallel: false },
  { id: "color", duration: 45, is_parallel: true },
  { id: "mask", duration: 30, is_parallel: true },
];
const row = (time: string, ids: string[], extra: Partial<BusyBookingRow> = {}): BusyBookingRow => ({
  booking_date: D, booking_time: time, service_ids: ids, staff_id: null, duration_override: null, ...extra,
});
const check = (time: string, rows: BusyBookingRow[], over: { serviceIds?: string[]; duration?: number; staffId?: string | null } = {}) =>
  bookingsInTheWay({
    dateStr: D, time, duration: over.duration ?? 30, serviceIds: over.serviceIds ?? ["cut"],
    staffId: over.staffId ?? null, rows, services,
  }).map(formatTimeRange);

describe("bookingsInTheWay", () => {
  it("an overlap blocks; bookings that only touch do not", () => {
    const rows = [row("14:15", ["cut"])]; // 14:15–14:45
    expect(check("14:30", rows)).toEqual(["14:15–14:45"]);
    expect(check("14:00", rows)).toEqual(["14:15–14:45"]);
    expect(check("14:44", rows)).toEqual(["14:15–14:45"]);
    expect(check("13:45", rows)).toEqual([]); // ends as it starts
    expect(check("14:45", rows)).toEqual([]); // starts as it ends
  });

  it("another date never blocks", () => {
    expect(check("14:15", [row("14:15", ["cut"], { booking_date: "2026-12-21" })])).toEqual([]);
  });

  it("a custom length replaces the services' length; without one the services are summed", () => {
    expect(check("14:50", [row("14:15", ["cut"], { duration_override: 60 })])).toEqual(["14:15–15:15"]);
    expect(check("14:30", [row("14:15", ["cut"], { duration_override: 10 })])).toEqual([]);
    expect(check("15:00", [row("14:15", ["cut", "beard"])])).toEqual(["14:15–15:05"]);
    // Nothing resolves (service deleted): 30 minutes, as the trigger assumes.
    expect(check("14:40", [row("14:15", ["gone"])])).toEqual(["14:15–14:45"]);
  });

  it("the new booking's own length counts", () => {
    const rows = [row("15:00", ["beard"])];
    expect(check("14:30", rows, { duration: 30 })).toEqual([]);
    expect(check("14:30", rows, { duration: 45 })).toEqual(["15:00–15:20"]);
  });

  it("two different parallel services may overlap; one parallel is not enough", () => {
    expect(check("14:30", [row("14:15", ["mask"])], { serviceIds: ["color"] })).toEqual([]);
    expect(check("14:30", [row("14:15", ["cut"])], { serviceIds: ["color"] })).toEqual(["14:15–14:45"]);
    expect(check("14:30", [row("14:15", ["color"])], { serviceIds: ["cut"] })).toEqual(["14:15–15:00"]);
  });

  it("the same parallel service twice is always blocked, also as a later service", () => {
    expect(check("14:30", [row("14:15", ["color"])], { serviceIds: ["color"] })).toEqual(["14:15–15:00"]);
    // First services differ and are both parallel, but "color" is shared.
    expect(check("14:30", [row("14:15", ["mask", "color"])], { serviceIds: ["color"] })).toEqual(["14:15–15:30"]);
  });

  it("staff lanes: only the same lane collides, and no staff member is its own lane", () => {
    const rows = [row("14:15", ["cut"], { staff_id: "A" }), row("16:00", ["cut"]), row("17:00", ["cut"], { staff_id: "B" })];
    expect(check("14:30", rows, { staffId: "A" })).toEqual(["14:15–14:45"]);
    expect(check("14:30", rows, { staffId: "B" })).toEqual([]);
    expect(check("14:30", rows, { staffId: null })).toEqual([]);
    expect(check("16:10", rows, { staffId: null })).toEqual(["16:00–16:30"]);
    expect(check("16:10", rows, { staffId: "A" })).toEqual([]);
  });

  it("class bookings (no services) never block", () => {
    expect(check("18:10", [row("18:00", []), row("18:00", null as never)])).toEqual([]);
  });

  it("several in the way: earliest first", () => {
    const rows = [row("14:40", ["beard"]), row("14:15", ["cut"]), row("13:00", ["cut"])];
    expect(check("14:20", rows, { duration: 30 })).toEqual(["14:15–14:45", "14:40–15:00"]);
  });

  it("an unpadded stored time is read as the same minute", () => {
    expect(check("09:40", [row("9:30", ["cut"])])).toEqual(["09:30–10:00"]);
  });
});

describe("withoutOwnRow", () => {
  const own = row("14:15", ["cut"]);

  it("the booking being moved does not block itself", () => {
    const rows = [row("14:15", ["cut"]), row("16:00", ["cut"])];
    expect(check("14:30", withoutOwnRow(rows, own))).toEqual([]);
    expect(check("16:10", withoutOwnRow(rows, own))).toEqual(["16:00–16:30"]);
  });

  it("removes ONE matching row: an identical second booking still counts", () => {
    const rows = [row("14:15", ["cut"]), row("14:15", ["cut"])];
    expect(withoutOwnRow(rows, own)).toHaveLength(1);
    expect(check("14:30", withoutOwnRow(rows, own))).toEqual(["14:15–14:45"]);
  });

  it("a row that differs in staff, length, services or date is not taken for it", () => {
    const others = [
      row("14:15", ["cut"], { staff_id: "A" }),
      row("14:15", ["cut"], { duration_override: 40 }),
      row("14:15", ["cut", "beard"]),
      row("14:15", ["cut"], { booking_date: "2026-12-21" }),
    ];
    expect(withoutOwnRow(others, own)).toHaveLength(4);
  });

  it("nothing matches: the rows are returned as they were", () => {
    const rows = [row("16:00", ["cut"])];
    expect(withoutOwnRow(rows, own)).toEqual(rows);
  });
});
