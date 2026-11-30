// ─────────────────────────────────────────────────────────────────────────────
// The provider's customers LIST: folding, filters and sorting. Pure — no
// hooks, no I/O, and "today" is always passed in — so every rule is unit
// tested (customerList.test.ts).
//
// Rulings (2026-11-30):
//   visit    a CONFIRMED booking already in the past (computed in
//            provider_customers(); there is no no-show mark)
//   new      first visit within the last 30 days
//   regular  3 or more visits
//   lapsed   last visit more than 60 days ago AND no upcoming booking
//   fold     a walk-in whose phone matches exactly one registered customer of
//            this branch is the same person — shown once, under the account
// ─────────────────────────────────────────────────────────────────────────────

import { looksLikeEmail } from "./customerLabel";

/** One customer as provider_customers() returns it. New keys are optional:
 *  the function before 20261130000001 does not send them. */
export interface CustomerRow {
  key: string;
  name: string | null;
  phone: string | null;
  booking_count: number;
  last_visit: string | null;
  visits?: number | null;
  first_visit?: string | null;
  last_past_visit?: string | null;
  next_booking?: string | null;
  cancelled?: number | null;
  booked_value?: number | null;
  fold_into?: string | null;
}

/** The facts the list rules read. ProviderCustomer satisfies it. */
export interface CustomerFacts {
  name: string | null;
  phone: string | null;
  visits: number;
  firstVisit: string | null;
  lastPastVisit: string | null;
  nextBooking: string | null;
  bookedValue: number;
}

export const NEW_WITHIN_DAYS = 30;
export const REGULAR_MIN_VISITS = 3;
export const LAPSED_AFTER_DAYS = 60;

const earlier = (a: string | null, b: string | null) => (a && b ? (a < b ? a : b) : a ?? b);
const later = (a: string | null, b: string | null) => (a && b ? (a > b ? a : b) : a ?? b);

/**
 * Merge every walk-in row that names an account (fold_into) into that account's
 * row, and return the rows that remain.
 *
 * The ACCOUNT's name and phone win — they are the customer's own. Counts add
 * up; first dates take the earlier, last dates the later. A row whose target
 * is not in the list (it never should be) is kept as it is rather than lost.
 * Input rows are not mutated.
 */
export function foldCustomers(rows: CustomerRow[]): CustomerRow[] {
  const byKey = new Map(rows.map((r) => [r.key, r]));
  const merged = new Map<string, CustomerRow>();
  const out: CustomerRow[] = [];

  for (const row of rows) {
    const target = row.fold_into ? byKey.get(row.fold_into) : undefined;
    if (!target || target.key === row.key || !target.key.startsWith("u:")) continue;
    const base = merged.get(target.key) ?? { ...target };
    base.booking_count += row.booking_count;
    base.last_visit = later(base.last_visit, row.last_visit);
    base.visits = (base.visits ?? 0) + (row.visits ?? 0);
    base.cancelled = (base.cancelled ?? 0) + (row.cancelled ?? 0);
    base.booked_value = (base.booked_value ?? 0) + (row.booked_value ?? 0);
    base.first_visit = earlier(base.first_visit ?? null, row.first_visit ?? null);
    base.last_past_visit = later(base.last_past_visit ?? null, row.last_past_visit ?? null);
    base.next_booking = earlier(base.next_booking ?? null, row.next_booking ?? null);
    merged.set(target.key, base);
  }

  for (const row of rows) {
    const target = row.fold_into ? byKey.get(row.fold_into) : undefined;
    const folded = !!target && target.key !== row.key && target.key.startsWith("u:");
    if (folded) continue;
    out.push(merged.get(row.key) ?? row);
  }
  return out;
}

/** Whole days from one "YYYY-MM-DD" to another (b − a), by the calendar. */
export function daysBetween(a: string, b: string): number {
  const [ay, am, ad] = a.split("-").map(Number);
  const [by, bm, bd] = b.split("-").map(Number);
  return Math.round((Date.UTC(by, bm - 1, bd) - Date.UTC(ay, am - 1, ad)) / 86_400_000);
}

export type CustomerFilter = "all" | "new" | "regular" | "lapsed";
export const CUSTOMER_FILTERS: CustomerFilter[] = ["all", "new", "regular", "lapsed"];

/** First visit within the last 30 days (today counts as day 0). */
export function isNewCustomer(c: CustomerFacts, todayStr: string): boolean {
  if (!c.firstVisit) return false;
  const days = daysBetween(c.firstVisit, todayStr);
  return days >= 0 && days <= NEW_WITHIN_DAYS;
}

/** Three or more visits. */
export function isRegularCustomer(c: CustomerFacts): boolean {
  return c.visits >= REGULAR_MIN_VISITS;
}

/** Last visit more than 60 days ago, and nothing booked ahead. */
export function isLapsedCustomer(c: CustomerFacts, todayStr: string): boolean {
  if (!c.lastPastVisit || c.nextBooking) return false;
  return daysBetween(c.lastPastVisit, todayStr) > LAPSED_AFTER_DAYS;
}

export function matchesFilter(c: CustomerFacts, filter: CustomerFilter, todayStr: string): boolean {
  switch (filter) {
    case "new": return isNewCustomer(c, todayStr);
    case "regular": return isRegularCustomer(c);
    case "lapsed": return isLapsedCustomer(c, todayStr);
    default: return true;
  }
}

export type CustomerSort = "lastVisit" | "visits" | "value";
export const CUSTOMER_SORTS: CustomerSort[] = ["lastVisit", "visits", "value"];

const label = (c: CustomerFacts) => c.name || c.phone || "";

/**
 * A sorted COPY.
 *   lastVisit  most recent visit first; customers who never visited last
 *   visits     most visits first
 *   value      highest booked value first
 * Ties: more visits, then name — so the order is stable between renders.
 */
export function sortCustomers<T extends CustomerFacts>(customers: T[], sort: CustomerSort): T[] {
  const tie = (a: T, b: T) => b.visits - a.visits || label(a).localeCompare(label(b));
  return [...customers].sort((a, b) => {
    if (sort === "visits") return b.visits - a.visits || tie(a, b);
    if (sort === "value") return b.bookedValue - a.bookedValue || tie(a, b);
    return (b.lastPastVisit ?? "").localeCompare(a.lastPastVisit ?? "") || tie(a, b);
  });
}

/**
 * The name on a row of the customers page (and the client card).
 *
 * profiles.display_name can hold the account's EMAIL (see lib/customerLabel).
 * This page is provider-only, so instead of hiding such a customer behind
 * "Customer" it shows the part before the @ — enough to tell two of them
 * apart, without printing an address as if it were a name.
 *   a real name              → the name
 *   an email                 → the part before the @        (placeholder)
 *   nothing usable           → the translated fallback      (placeholder)
 * `placeholder` tells the row to draw the person icon instead of an initial.
 *
 * PAGE-ONLY: every other screen keeps lib/customerLabel's rule.
 */
export function listName(
  name: string | null | undefined,
  fallback: string,
): { text: string; placeholder: boolean } {
  const n = name?.trim() ?? "";
  if (!n) return { text: fallback, placeholder: true };
  if (!looksLikeEmail(n)) return { text: n, placeholder: false };
  const local = n.slice(0, n.indexOf("@")).trim();
  return { text: local || fallback, placeholder: true };
}

export type RowBadge = { kind: "next"; date: string } | { kind: "new" } | null;

/**
 * The ONE badge a row may carry, by priority:
 *   1. a booking ahead        → "next", with its date
 *   2. otherwise a new customer (first visit in the last 30 days) → "new"
 *   3. otherwise nothing
 */
export function rowBadge(c: CustomerFacts, todayStr: string): RowBadge {
  if (c.nextBooking) return { kind: "next", date: c.nextBooking };
  if (isNewCustomer(c, todayStr)) return { kind: "new" };
  return null;
}
