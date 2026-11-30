import { describe, it, expect } from "vitest";
import {
  daysBetween,
  foldCustomers,
  isLapsedCustomer,
  isNewCustomer,
  isRegularCustomer,
  listName,
  matchesFilter,
  rowBadge,
  sortCustomers,
  type CustomerFacts,
  type CustomerRow,
} from "./customerList";

const TODAY = "2026-11-30";

const facts = (over: Partial<CustomerFacts> = {}): CustomerFacts => ({
  name: "Dana",
  phone: "0501234567",
  visits: 1,
  firstVisit: "2026-11-01",
  lastPastVisit: "2026-11-01",
  nextBooking: null,
  bookedValue: 100,
  ...over,
});

const row = (over: Partial<CustomerRow> & { key: string }): CustomerRow => ({
  name: null,
  phone: null,
  booking_count: 1,
  last_visit: null,
  visits: 0,
  first_visit: null,
  last_past_visit: null,
  next_booking: null,
  cancelled: 0,
  booked_value: 0,
  fold_into: null,
  ...over,
});

describe("daysBetween", () => {
  it("counts calendar days, across months and years", () => {
    expect(daysBetween("2026-11-30", "2026-11-30")).toBe(0);
    expect(daysBetween("2026-11-29", "2026-11-30")).toBe(1);
    expect(daysBetween("2026-10-01", "2026-11-30")).toBe(60);
    expect(daysBetween("2025-11-30", "2026-11-30")).toBe(365);
    expect(daysBetween("2026-12-02", "2026-11-30")).toBe(-2);
  });
  it("is not thrown off by the clock change (Israel, late October)", () => {
    expect(daysBetween("2026-10-24", "2026-10-26")).toBe(2);
  });
});

describe("filters", () => {
  it("new: first visit within the last 30 days", () => {
    expect(isNewCustomer(facts({ firstVisit: TODAY }), TODAY)).toBe(true);
    expect(isNewCustomer(facts({ firstVisit: "2026-10-31" }), TODAY)).toBe(true); // 30 days
    expect(isNewCustomer(facts({ firstVisit: "2026-10-30" }), TODAY)).toBe(false); // 31 days
  });
  it("new: never without a visit — an upcoming first booking is not a visit", () => {
    expect(isNewCustomer(facts({ visits: 0, firstVisit: null, lastPastVisit: null, nextBooking: "2026-12-04" }), TODAY)).toBe(false);
  });
  it("regular: 3 or more visits", () => {
    expect(isRegularCustomer(facts({ visits: 2 }))).toBe(false);
    expect(isRegularCustomer(facts({ visits: 3 }))).toBe(true);
    expect(isRegularCustomer(facts({ visits: 40 }))).toBe(true);
  });
  it("not seen: last visit MORE than 60 days ago", () => {
    expect(isLapsedCustomer(facts({ lastPastVisit: "2026-10-01" }), TODAY)).toBe(false); // exactly 60
    expect(isLapsedCustomer(facts({ lastPastVisit: "2026-09-30" }), TODAY)).toBe(true); // 61
  });
  it("not seen: never when a booking is ahead, and never without a visit", () => {
    expect(isLapsedCustomer(facts({ lastPastVisit: "2026-01-01", nextBooking: "2026-12-10" }), TODAY)).toBe(false);
    expect(isLapsedCustomer(facts({ visits: 0, firstVisit: null, lastPastVisit: null }), TODAY)).toBe(false);
  });
  it("a customer can be both new and regular; 'all' matches everyone", () => {
    const c = facts({ visits: 3, firstVisit: "2026-11-10", lastPastVisit: "2026-11-28" });
    expect(matchesFilter(c, "new", TODAY)).toBe(true);
    expect(matchesFilter(c, "regular", TODAY)).toBe(true);
    expect(matchesFilter(c, "lapsed", TODAY)).toBe(false);
    expect(matchesFilter(facts({ visits: 0, firstVisit: null, lastPastVisit: null }), "all", TODAY)).toBe(true);
  });
});

describe("foldCustomers — the phone fold", () => {
  const account = row({
    key: "u:acc-1", name: "Dana Cohen", phone: "+972501234567", booking_count: 3, last_visit: "2026-12-05",
    visits: 2, first_visit: "2026-09-01", last_past_visit: "2026-11-02", next_booking: "2026-12-05",
    cancelled: 0, booked_value: 200,
  });
  const walkin = row({
    key: "p:501234567", name: "דנה", phone: "050-1234567", booking_count: 2, last_visit: "2026-11-20",
    visits: 1, first_visit: "2026-08-10", last_past_visit: "2026-11-20", next_booking: null,
    cancelled: 1, booked_value: 80, fold_into: "u:acc-1",
  });

  it("merges the walk-in into the account: one customer, the account's name and phone", () => {
    const out = foldCustomers([walkin, account]);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({
      key: "u:acc-1", name: "Dana Cohen", phone: "+972501234567",
      booking_count: 5, last_visit: "2026-12-05",
      visits: 3, first_visit: "2026-08-10", last_past_visit: "2026-11-20", next_booking: "2026-12-05",
      cancelled: 1, booked_value: 280,
    });
  });
  it("no booking is lost or counted twice", () => {
    const other = row({ key: "p:509999999", booking_count: 4 });
    const out = foldCustomers([account, walkin, other]);
    expect(out.map((r) => r.key)).toEqual(["u:acc-1", "p:509999999"]);
    expect(out.reduce((n, r) => n + r.booking_count, 0)).toBe(9);
  });
  it("leaves a walk-in alone when the function named nobody (no match, or two accounts share the phone)", () => {
    const shared = row({ key: "p:501110002", booking_count: 1, fold_into: null });
    const out = foldCustomers([account, shared]);
    expect(out).toEqual([account, shared]);
  });
  it("keeps a row whose target is missing or is not an account", () => {
    const orphan = row({ key: "p:500000001", fold_into: "u:gone" });
    const wrong = row({ key: "p:500000002", fold_into: "p:500000001" });
    expect(foldCustomers([orphan, wrong]).map((r) => r.key)).toEqual(["p:500000001", "p:500000002"]);
  });
  it("two walk-in spellings of one account both fold, and the next booking is the nearest", () => {
    const second = row({ key: "p:501234568", booking_count: 1, next_booking: "2026-12-01", fold_into: "u:acc-1" });
    const out = foldCustomers([account, walkin, second]);
    expect(out).toHaveLength(1);
    expect(out[0].booking_count).toBe(6);
    expect(out[0].next_booking).toBe("2026-12-01");
  });
  it("does not mutate its input, and tolerates the function before the migration (no new keys)", () => {
    const before = JSON.stringify([account, walkin]);
    foldCustomers([account, walkin]);
    expect(JSON.stringify([account, walkin])).toBe(before);
    const old: CustomerRow[] = [{ key: "u:1", name: "A", phone: null, booking_count: 2, last_visit: "2026-10-01" }];
    expect(foldCustomers(old)).toEqual(old);
  });
});

describe("sortCustomers", () => {
  const a = facts({ name: "Adam", visits: 5, lastPastVisit: "2026-10-01", bookedValue: 300 });
  const b = facts({ name: "Bella", visits: 2, lastPastVisit: "2026-11-29", bookedValue: 900 });
  const c = facts({ name: "Carmel", visits: 0, firstVisit: null, lastPastVisit: null, bookedValue: 0 });

  it("last visit: most recent first, never-visited last", () => {
    expect(sortCustomers([c, a, b], "lastVisit").map((x) => x.name)).toEqual(["Bella", "Adam", "Carmel"]);
  });
  it("most visits first", () => {
    expect(sortCustomers([c, b, a], "visits").map((x) => x.name)).toEqual(["Adam", "Bella", "Carmel"]);
  });
  it("highest booked value first", () => {
    expect(sortCustomers([c, a, b], "value").map((x) => x.name)).toEqual(["Bella", "Adam", "Carmel"]);
  });
  it("ties fall back to visits, then name; the input is not reordered", () => {
    const x = facts({ name: "Zed", visits: 1, lastPastVisit: "2026-11-01" });
    const y = facts({ name: "Amir", visits: 1, lastPastVisit: "2026-11-01" });
    const z = facts({ name: "Mor", visits: 4, lastPastVisit: "2026-11-01" });
    const input = [x, y, z];
    expect(sortCustomers(input, "lastVisit").map((k) => k.name)).toEqual(["Mor", "Amir", "Zed"]);
    expect(input.map((k) => k.name)).toEqual(["Zed", "Amir", "Mor"]);
  });
});

describe("rowBadge — at most one, by priority", () => {
  it("a booking ahead wins, with its date — even for a new customer", () => {
    const c = facts({ firstVisit: "2026-11-20", lastPastVisit: "2026-11-20", nextBooking: "2026-12-04" });
    expect(rowBadge(c, TODAY)).toEqual({ kind: "next", date: "2026-12-04" });
  });
  it("a booking ahead with no visit yet is still 'next'", () => {
    const c = facts({ visits: 0, firstVisit: null, lastPastVisit: null, nextBooking: "2026-12-01" });
    expect(rowBadge(c, TODAY)).toEqual({ kind: "next", date: "2026-12-01" });
  });
  it("otherwise 'new' when the first visit was in the last 30 days", () => {
    expect(rowBadge(facts({ firstVisit: "2026-10-31" }), TODAY)).toEqual({ kind: "new" });
    expect(rowBadge(facts({ firstVisit: TODAY, lastPastVisit: TODAY }), TODAY)).toEqual({ kind: "new" });
  });
  it("otherwise nothing: an older customer, or one who never visited", () => {
    expect(rowBadge(facts({ firstVisit: "2026-10-30" }), TODAY)).toBeNull();
    expect(rowBadge(facts({ visits: 0, firstVisit: null, lastPastVisit: null }), TODAY)).toBeNull();
  });
});

describe("listName — the name on a customers-page row", () => {
  it("a real name is shown as it is, with an initial", () => {
    expect(listName("  דנה כהן ", "לקוח")).toEqual({ text: "דנה כהן", placeholder: false });
    expect(listName("Dana @ studio", "Customer")).toEqual({ text: "Dana @ studio", placeholder: false });
  });
  it("an email shows the part before the @, with the person icon", () => {
    expect(listName("naseem.r@example.com", "לקוח")).toEqual({ text: "naseem.r", placeholder: true });
    expect(listName(" x@y ", "Customer")).toEqual({ text: "x", placeholder: true });
  });
  it("no usable name → the translated word, with the person icon", () => {
    expect(listName(null, "לקוח")).toEqual({ text: "לקוח", placeholder: true });
    expect(listName("   ", "عميل")).toEqual({ text: "عميل", placeholder: true });
    expect(listName(undefined, "Customer")).toEqual({ text: "Customer", placeholder: true });
  });
});
