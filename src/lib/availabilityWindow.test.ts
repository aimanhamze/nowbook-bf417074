import { describe, it, expect } from "vitest";
import { AVAILABILITY_WINDOW_DAYS, availabilityWindow } from "./availabilityWindow";
import { BOOKING_WINDOW_OPTIONS, MAX_BOOKING_WINDOW_DAYS } from "./bookingWindow";

describe("availabilityWindow", () => {
  it("starts at today, in LOCAL calendar terms", () => {
    expect(availabilityWindow(new Date(2026, 8, 4, 12, 0)).fromStr).toBe("2026-09-04");
  });

  it("ends AVAILABILITY_WINDOW_DAYS later", () => {
    // 2026-09-04 + 90 days = 2026-12-03.
    expect(AVAILABILITY_WINDOW_DAYS).toBe(90);
    expect(availabilityWindow(new Date(2026, 8, 4)).toStr).toBe("2026-12-03");
  });

  it("covers every booking window a provider can choose", () => {
    // Every flow caps its calendar at booking_window_days. A day the customer
    // can reach but the fetch does not cover resolves as though nothing were
    // booked, and every time on it is offered. Checked against EACH option, so
    // adding a larger one to the settings can never outrun the fetch again.
    for (const days of BOOKING_WINDOW_OPTIONS) {
      expect(AVAILABILITY_WINDOW_DAYS).toBeGreaterThanOrEqual(days);
    }
    expect(AVAILABILITY_WINDOW_DAYS).toBe(MAX_BOOKING_WINDOW_DAYS);
  });

  it("reaches the last day of the longest booking window", () => {
    // The calendar's last selectable day is today + (window - 1).
    const now = new Date(2026, 8, 4);
    const lastDay = new Date(2026, 8, 4 + MAX_BOOKING_WINDOW_DAYS - 1);
    const lastStr = `${lastDay.getFullYear()}-${String(lastDay.getMonth() + 1).padStart(2, "0")}-${String(lastDay.getDate()).padStart(2, "0")}`;
    expect(availabilityWindow(now).toStr >= lastStr).toBe(true);
  });

  // The hazard this helper exists to avoid: toISOString() on a local-midnight
  // Date reports the PREVIOUS day for a UTC+2/+3 timezone, which would drop today
  // out of the window entirely.
  it("does not roll back a day at local midnight", () => {
    expect(availabilityWindow(new Date(2026, 8, 4, 0, 0)).fromStr).toBe("2026-09-04");
  });

  it("crosses a year boundary correctly", () => {
    const { fromStr, toStr } = availabilityWindow(new Date(2026, 11, 15));
    expect(fromStr).toBe("2026-12-15");
    expect(toStr).toBe("2027-03-15");
  });

  it("does not mutate the Date it is given", () => {
    // It derives the end by mutating a COPY; mutating the caller's Date would
    // corrupt whatever else that render is using it for.
    const now = new Date(2026, 8, 4);
    availabilityWindow(now);
    expect(now.getDate()).toBe(4);
    expect(now.getMonth()).toBe(8);
  });

  it("is deterministic for the same instant, so two callers key identically", () => {
    // The whole reason this module exists: two independent derivations would be
    // free to disagree and split one React Query cache into two.
    const now = new Date(2026, 8, 4, 9, 30);
    expect(availabilityWindow(now)).toEqual(availabilityWindow(now));
  });
});
