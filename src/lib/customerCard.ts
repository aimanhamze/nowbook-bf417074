// ─────────────────────────────────────────────────────────────────────────────
// The client card ("כרטיס לקוח"): the shape provider_customer_card() returns
// and the display rules that need no I/O. Pure and unit tested.
// ─────────────────────────────────────────────────────────────────────────────

/** One booking as the card shows it. */
export interface CardBooking {
  id: string;
  booking_date: string; // "YYYY-MM-DD"
  booking_time: string; // "HH:MM" or "HH:MM:SS"
  status: string;
  /** Already in the past on the Israeli clock, decided by the database. */
  is_past: boolean;
  /** numeric in the database: may carry agorot, and may arrive as a string. */
  total_price: number | string | null;
  service_names: string[];
  class_name: string | null;
  /** null unless the branch has treatment notes switched on. */
  treatment_notes: string | null;
  customer_notes: string | null;
  guest_notes: string | null;
}

export interface CardStats {
  booking_count: number;
  visits: number;
  cancelled: number;
  first_visit: string | null;
  last_past_visit: string | null;
  /** Sum of total_price over visits — BOOKED, not collected. Not rounded. */
  booked_value: number | string;
  /** Visits whose total_price is above zero. */
  priced_visits: number;
}

export interface CardPackage {
  id: string;
  status: string;
  entries_remaining: number;
  total_entries: number;
  purchased_at: string | null;
  expires_at: string | null;
  template_name: string | null;
}

export interface CardReview {
  id: string;
  rating: number;
  comment: string | null;
  created_at: string;
}

/** provider_customer_card()'s answer. */
export interface CustomerCard {
  key: string;
  name: string | null;
  phone: string | null;
  treatment_notes_enabled: boolean;
  stats: CardStats;
  next: CardBooking | null;
  services: { name: string; visits: number }[];
  history: CardBooking[];
  history_total: number;
  packages: CardPackage[];
  reviews: CardReview[];
}

/** A numeric that PostgREST may hand over as a number or a string. */
export function toAmount(value: number | string | null | undefined): number {
  const n = typeof value === "string" ? Number(value) : value ?? 0;
  return Number.isFinite(n) ? (n as number) : 0;
}

/**
 * The money block of the card (ruling 2026-11-30).
 *
 *   total    the booked value of the customer's visits, rounded to the shekel
 *   average  total ÷ PRICED visits only — a free class or an unpriced visit
 *            must not pull the average down
 *   null     when no visit carried a price: the block is hidden entirely
 *
 * Sums stay exact until here; rounding happens once, for display.
 */
export function moneyStats(stats: Pick<CardStats, "booked_value" | "priced_visits">): {
  total: number;
  average: number;
} | null {
  const total = toAmount(stats.booked_value);
  if (stats.priced_visits <= 0 || total <= 0) return null;
  return { total: Math.round(total), average: Math.round(total / stats.priced_visits) };
}

export type SummaryTile = "visits" | "lastVisit" | "value" | "since" | "cancelled" | "average";

/**
 * The summary tiles, in reading order, and how many columns they sit in.
 *   a priced visit exists → six tiles, 3 × 2:
 *        visits · last visit · booked value
 *        customer since · cancellations · average per visit
 *   no priced visit       → the two money tiles are left out and the four
 *                           that remain sit 2 × 2, so no row is ever ragged
 */
export function summaryTiles(stats: Pick<CardStats, "booked_value" | "priced_visits">): {
  columns: 2 | 3;
  tiles: SummaryTile[];
  money: { total: number; average: number } | null;
} {
  const money = moneyStats(stats);
  return money
    ? { columns: 3, tiles: ["visits", "lastVisit", "value", "since", "cancelled", "average"], money }
    : { columns: 2, tiles: ["visits", "lastVisit", "since", "cancelled"], money: null };
}

/** "₪1,440" — whole shekels, digits always Latin. */
export function formatShekels(amount: number): string {
  return `₪${Math.round(amount).toLocaleString("en-US")}`;
}

/** A single booking's price: agorot kept when there are any ("₪50.5"). */
export function formatPrice(value: number | string | null | undefined): string {
  return `₪${toAmount(value).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
}

export type HistoryStatus = "done" | "upcoming" | "pending" | "cancelled";

/**
 * The chip on a history row.
 *   cancelled                     → cancelled
 *   pending                       → pending (past or ahead: it was never approved)
 *   confirmed and in the past     → done — a past confirmed booking is a visit
 *   confirmed and still ahead     → upcoming
 * 'completed' is allowed by the database and never written; if it ever is, it
 * reads as done.
 */
export function historyStatus(b: Pick<CardBooking, "status" | "is_past">): HistoryStatus {
  if (b.status === "cancelled") return "cancelled";
  if (b.status === "pending") return "pending";
  if (b.status === "completed") return "done";
  return b.is_past ? "done" : "upcoming";
}

export type NoteKind = "treatment" | "customer" | "provider";

/** The notes of one booking, in a fixed order, empty ones left out. */
export function bookingNotes(
  b: Pick<CardBooking, "treatment_notes" | "customer_notes" | "guest_notes">,
): { kind: NoteKind; text: string }[] {
  const notes: { kind: NoteKind; text: string }[] = [];
  const add = (kind: NoteKind, text: string | null) => {
    const trimmed = text?.trim();
    if (trimmed) notes.push({ kind, text: trimmed });
  };
  add("treatment", b.treatment_notes);
  add("customer", b.customer_notes);
  add("provider", b.guest_notes);
  return notes;
}

/** "27.11.2026" from "2026-11-27". */
export function fullDate(d: string): string {
  return `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}.${d.slice(0, 4)}`;
}

/** "20.10.26" from "2026-10-20" — for a tile, where the full year does not fit. */
export function compactDate(d: string): string {
  return `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}.${d.slice(2, 4)}`;
}

/** "14:30" from "14:30" or "14:30:00". */
export function shortTime(t: string): string {
  return t.slice(0, 5);
}
