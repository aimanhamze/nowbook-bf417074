// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { addDays, format } from "date-fns";
import type { ReactNode } from "react";
import { bookingsInTheWay, type BusyBookingRow } from "@/lib/typedTimeOverlap";

/**
 * The typed-time check against the REAL offered list (useRealAvailability's
 * getAvailableSlots, untouched), over generated days of bookings.
 *
 *  (a) Whenever the check blocks a grid time, the list hides that time too.
 *  (b) For a provider with no staff and private services, the check blocks an
 *      in-hours grid time exactly when the list hides it because of a booking.
 *
 * Scope, stated honestly: every service has capacity 1 and every booking has
 * one service. Outside that the list is LOOSER than the database (it lets
 * same-service bookings share a time up to max_capacity, and compares first
 * services only), and the check follows the database — so there the check
 * can block a time the list still offers.
 */

const SERVICES = [
  { id: "p1", duration: 30, service_type: "private", max_capacity: 1, latest_start_time: null, is_parallel: true },
  { id: "p2", duration: 45, service_type: "private", max_capacity: 1, latest_start_time: null, is_parallel: true },
  { id: "n1", duration: 30, service_type: "private", max_capacity: 1, latest_start_time: null, is_parallel: false },
  { id: "n2", duration: 20, service_type: "private", max_capacity: 1, latest_start_time: null, is_parallel: false },
];

// Deterministic generator (mulberry32) — the same days on every run.
function rng(seed: number) {
  let a = seed;
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const next = rng(20261216);
const pick = <T,>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)];
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;

const today = new Date();
const dayAt = (offset: number) => addDays(today, offset);
const key = (offset: number) => format(dayAt(offset), "yyyy-MM-dd");

const NO_STAFF_DAYS = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const LANE_DAYS = [11, 12, 13, 14, 15, 16, 17, 18, 19, 20];

const rows: BusyBookingRow[] = [];
const genDay = (offset: number, lanes: readonly (string | null)[], withClasses: boolean) => {
  const count = 3 + Math.floor(next() * 8);
  for (let i = 0; i < count; i++) {
    rows.push({
      booking_date: key(offset),
      booking_time: hhmm(9 * 60 + Math.floor(next() * 102) * 5), // 09:00 … 17:25, odd times included
      service_ids: withClasses && next() < 0.15 ? [] : [pick(SERVICES).id],
      staff_id: pick(lanes),
      duration_override: next() < 0.2 ? pick([10, 25, 50, 75]) : null,
    });
  }
};
NO_STAFF_DAYS.forEach((d) => genDay(d, [null], false));
LANE_DAYS.forEach((d) => genDay(d, [null, "A", "B"], true));

const TABLES: Record<string, unknown[]> = {
  provider_availability: [0, 1, 2, 3, 4, 5, 6].map((day_of_week) => ({
    day_of_week, start_time: "09:00", end_time: "18:00", is_available: true, break_start: null, break_end: null,
  })),
  provider_services: SERVICES,
  provider_profiles: [{ slot_interval_minutes: 15, availability_mode: "weekly" }],
};
const answer = (data: unknown[]): unknown =>
  new Proxy(function () {}, {
    get: (_t, prop) => {
      if (prop === "then") return (resolve: (v: unknown) => unknown) => resolve({ data, error: null });
      if (prop === "maybeSingle" || prop === "single") {
        return () => Promise.resolve({ data: data[0] ?? null, error: null });
      }
      return () => answer(data);
    },
  });
vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => answer(TABLES[table] ?? []),
    rpc: (name: string) => answer(name === "get_provider_busy_slots" ? rows : []),
  },
}));

const { useRealAvailability } = await import("./useAllProviders");

async function listFor(staffId?: string) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useRealAvailability("pp", staffId), { wrapper });
  await waitFor(() => expect(result.current.slotsLoading).toBe(false));
  return result.current.getAvailableSlots;
}

/** Every grid start the open day can hold for a booking of `duration`. */
const gridTimes = (duration: number): string[] => {
  const out: string[] = [];
  for (let t = 9 * 60; t + duration <= 18 * 60; t += 15) out.push(hhmm(t));
  return out;
};

describe("the typed-time check agrees with the offered list", () => {
  it("(b) no staff, private services: blocked exactly when the list hides the time because of a booking", async () => {
    const getAvailableSlots = await listFor();
    let blockedCount = 0;
    let judged = 0;
    for (const offset of NO_STAFF_DAYS) {
      for (const svc of SERVICES) {
        const listed = new Set(getAvailableSlots(dayAt(offset), svc.duration, 1, svc.id));
        const withoutBookings = new Set(
          getAvailableSlots(dayAt(offset), svc.duration, 1, svc.id, undefined, { ignoreBookings: true }),
        );
        const grid = gridTimes(svc.duration);
        // In-hours grid times are exactly what an empty day offers.
        expect([...withoutBookings]).toEqual(grid);
        for (const time of grid) {
          const blocked =
            bookingsInTheWay({
              dateStr: key(offset), time, duration: svc.duration, serviceIds: [svc.id], staffId: null, rows, services: SERVICES,
            }).length > 0;
          const hiddenByABooking = !listed.has(time);
          expect({ offset, svc: svc.id, time, blocked }).toEqual({ offset, svc: svc.id, time, blocked: hiddenByABooking });
          judged++;
          if (blocked) blockedCount++;
        }
      }
    }
    // The generated days really exercise both answers.
    expect(blockedCount).toBeGreaterThan(100);
    expect(judged - blockedCount).toBeGreaterThan(100);
  });

  it.each([
    ["no staff member chosen", undefined, null],
    ["staff member A chosen", "A", "A"],
  ] as const)("(a) %s: a time the check blocks is never offered by the list", async (_name, listStaff, lane) => {
    const getAvailableSlots = await listFor(listStaff);
    let blockedCount = 0;
    let stricterList = 0;
    for (const offset of [...NO_STAFF_DAYS, ...LANE_DAYS]) {
      for (const svc of SERVICES) {
        const listed = new Set(getAvailableSlots(dayAt(offset), svc.duration, 1, svc.id));
        for (const time of gridTimes(svc.duration)) {
          const blocked =
            bookingsInTheWay({
              dateStr: key(offset), time, duration: svc.duration, serviceIds: [svc.id], staffId: lane, rows, services: SERVICES,
            }).length > 0;
          if (blocked) {
            blockedCount++;
            expect({ offset, svc: svc.id, time, listed: listed.has(time) }).toEqual({ offset, svc: svc.id, time, listed: false });
          } else if (!listed.has(time)) {
            stricterList++;
          }
        }
      }
    }
    expect(blockedCount).toBeGreaterThan(100);
    // And the list is stricter somewhere (other lanes, class bookings): the
    // check deliberately does not copy that.
    expect(stricterList).toBeGreaterThan(0);
  });
});
