import { describe, it, expect } from "vitest";
import {
  bookingNotes,
  formatPrice,
  formatShekels,
  fullDate,
  historyStatus,
  moneyStats,
  shortTime,
  summaryLayout,
  toAmount,
} from "./customerCard";

describe("moneyStats — the money rules", () => {
  it("average is over PRICED visits only, not all visits", () => {
    // 4 visits, one of them free: 300 / 3, not 300 / 4.
    expect(moneyStats({ booked_value: 300, priced_visits: 3 })).toEqual({ total: 300, average: 100 });
  });
  it("hidden entirely when no visit carried a price", () => {
    expect(moneyStats({ booked_value: 0, priced_visits: 0 })).toBeNull();
    expect(moneyStats({ booked_value: "0", priced_visits: 0 })).toBeNull();
  });
  it("sums stay exact; rounding happens once, for display", () => {
    // 50.5 + 50.5 + 80.25 = 181.25 → 181; average 60.42 → 60.
    expect(moneyStats({ booked_value: 181.25, priced_visits: 3 })).toEqual({ total: 181, average: 60 });
    expect(moneyStats({ booked_value: 180.5, priced_visits: 3 })).toEqual({ total: 181, average: 60 });
  });
  it("accepts a numeric that arrives as a string", () => {
    expect(moneyStats({ booked_value: "1440.00", priced_visits: 12 })).toEqual({ total: 1440, average: 120 });
  });
  it("never divides by zero or shows a negative block", () => {
    expect(moneyStats({ booked_value: 100, priced_visits: 0 })).toBeNull();
    expect(moneyStats({ booked_value: -5, priced_visits: 1 })).toBeNull();
  });
});

describe("amount formatting", () => {
  it("toAmount tolerates strings, null and junk", () => {
    expect(toAmount("50.50")).toBe(50.5);
    expect(toAmount(80)).toBe(80);
    expect(toAmount(null)).toBe(0);
    expect(toAmount("abc")).toBe(0);
  });
  it("totals are whole shekels with Latin digits", () => {
    expect(formatShekels(1440)).toBe("₪1,440");
    expect(formatShekels(180.5)).toBe("₪181");
  });
  it("a single price keeps its agorot", () => {
    expect(formatPrice("50.50")).toBe("₪50.5");
    expect(formatPrice(120)).toBe("₪120");
    expect(formatPrice(null)).toBe("₪0");
  });
});

describe("historyStatus", () => {
  it("a past confirmed booking is a visit", () => {
    expect(historyStatus({ status: "confirmed", is_past: true })).toBe("done");
  });
  it("a confirmed booking still ahead is upcoming", () => {
    expect(historyStatus({ status: "confirmed", is_past: false })).toBe("upcoming");
  });
  it("cancelled and pending keep their name whenever they were", () => {
    expect(historyStatus({ status: "cancelled", is_past: true })).toBe("cancelled");
    expect(historyStatus({ status: "cancelled", is_past: false })).toBe("cancelled");
    expect(historyStatus({ status: "pending", is_past: true })).toBe("pending");
    expect(historyStatus({ status: "pending", is_past: false })).toBe("pending");
  });
  it("'completed', if it is ever written, reads as done", () => {
    expect(historyStatus({ status: "completed", is_past: true })).toBe("done");
  });
});

describe("bookingNotes", () => {
  it("each note is labeled, in a fixed order, empty ones dropped", () => {
    expect(bookingNotes({ treatment_notes: " colour 6.1 ", customer_notes: "", guest_notes: "pays cash" })).toEqual([
      { kind: "treatment", text: "colour 6.1" },
      { kind: "provider", text: "pays cash" },
    ]);
    expect(bookingNotes({ treatment_notes: null, customer_notes: "allergic", guest_notes: null })).toEqual([
      { kind: "customer", text: "allergic" },
    ]);
    expect(bookingNotes({ treatment_notes: null, customer_notes: null, guest_notes: "   " })).toEqual([]);
  });
});

describe("dates and times", () => {
  it("formats without leading zeros on day and month", () => {
    expect(fullDate("2026-11-27")).toBe("27.11.2026");
    expect(fullDate("2026-02-03")).toBe("3.2.2026");
    expect(shortTime("14:30:00")).toBe("14:30");
    expect(shortTime("09:00")).toBe("09:00");
  });
});

describe("summaryLayout — always three key figures", () => {
  it("with a priced visit: booked value third; cancellations and average go to the line", () => {
    expect(summaryLayout({ booked_value: 300, priced_visits: 3, cancelled: 2 })).toEqual({
      third: "value",
      money: { total: 300, average: 100 },
      cancelledInLine: true,
    });
  });
  it("with a priced visit and no cancellations: the line omits them", () => {
    expect(summaryLayout({ booked_value: 300, priced_visits: 3, cancelled: 0 }).cancelledInLine).toBe(false);
  });
  it("no priced visit: cancellations take the third column and are not repeated below", () => {
    expect(summaryLayout({ booked_value: 0, priced_visits: 0, cancelled: 2 })).toEqual({
      third: "cancelled",
      money: null,
      cancelledInLine: false,
    });
    expect(summaryLayout({ booked_value: 0, priced_visits: 0, cancelled: 0 }).third).toBe("cancelled");
  });
});
