import type { Lang } from "./translations";

// ─────────────────────────────────────────────────────────────────────────────
// Wording that depends on a NUMBER, for the customers list and the client
// card: "3 days ago", "2 months ago", "12 visits".
//
// Kept out of translations.ts because one string per key cannot express it:
// Hebrew and Arabic have a dual ("יומיים", "يومين") and Arabic changes the
// noun again from 11 up ("11 شهرًا"). Pure and unit tested per language.
// ─────────────────────────────────────────────────────────────────────────────

type Unit = "day" | "week" | "month" | "year";

const HE: Record<Unit, { one: string; two: string; many: string }> = {
  day: { one: "אתמול", two: "לפני יומיים", many: "ימים" },
  week: { one: "לפני שבוע", two: "לפני שבועיים", many: "שבועות" },
  month: { one: "לפני חודש", two: "לפני חודשיים", many: "חודשים" },
  year: { one: "לפני שנה", two: "לפני שנתיים", many: "שנים" },
};

// few = 3–10, many = 11 and up (the noun returns to the singular accusative).
const AR: Record<Unit, { one: string; two: string; few: string; many: string }> = {
  day: { one: "أمس", two: "قبل يومين", few: "أيام", many: "يومًا" },
  week: { one: "قبل أسبوع", two: "قبل أسبوعين", few: "أسابيع", many: "أسبوعًا" },
  month: { one: "قبل شهر", two: "قبل شهرين", few: "أشهر", many: "شهرًا" },
  year: { one: "قبل سنة", two: "قبل سنتين", few: "سنوات", many: "سنة" },
};

const EN: Record<Unit, string> = { day: "day", week: "week", month: "month", year: "year" };

function ago(n: number, unit: Unit, lang: Lang): string {
  if (lang === "he") {
    if (n === 1) return HE[unit].one;
    if (n === 2) return HE[unit].two;
    return `לפני ${n} ${HE[unit].many}`;
  }
  if (lang === "ar") {
    if (n === 1) return AR[unit].one;
    if (n === 2) return AR[unit].two;
    return `قبل ${n} ${n <= 10 ? AR[unit].few : AR[unit].many}`;
  }
  if (n === 1 && unit === "day") return "Yesterday";
  return `${n} ${EN[unit]}${n === 1 ? "" : "s"} ago`;
}

/**
 * How long ago, in plain words, given the number of whole days that passed.
 *
 *   0          today
 *   1–6        days        ("yesterday", "2 days ago" …)
 *   7–29       weeks       (7–13 → 1, 14–20 → 2 …)
 *   30–364     months of 30 days
 *   365+       years
 *
 * A negative number (a date ahead) is treated as today: callers show future
 * dates as dates, never through this.
 */
export function daysAgoLabel(days: number, lang: Lang): string {
  const d = Math.max(0, Math.floor(days));
  if (d === 0) return lang === "he" ? "היום" : lang === "ar" ? "اليوم" : "Today";
  if (d < 7) return ago(d, "day", lang);
  if (d < 30) return ago(Math.floor(d / 7), "week", lang);
  if (d < 365) return ago(Math.floor(d / 30), "month", lang);
  return ago(Math.floor(d / 365), "year", lang);
}

/** "12 visits", with each language's own singular / dual / plural. */
export function visitsLabel(n: number, lang: Lang): string {
  if (lang === "he") return n === 1 ? "ביקור אחד" : `${n} ביקורים`;
  if (lang === "ar") {
    if (n === 0) return "0 زيارات";
    if (n === 1) return "زيارة واحدة";
    if (n === 2) return "زيارتان";
    return `${n} ${n <= 10 ? "زيارات" : "زيارة"}`;
  }
  return `${n} ${n === 1 ? "visit" : "visits"}`;
}

const HE_SHORT: Record<Unit, { one: string; two: string; many: string }> = {
  day: { one: "אתמול", two: "יומיים", many: "ימים" },
  week: { one: "שבוע", two: "שבועיים", many: "שבועות" },
  month: { one: "חודש", two: "חודשיים", many: "חודשים" },
  year: { one: "שנה", two: "שנתיים", many: "שנים" },
};

const AR_SHORT: Record<Unit, { one: string; two: string; few: string; many: string }> = {
  day: { one: "أمس", two: "يومين", few: "أيام", many: "يومًا" },
  week: { one: "أسبوع", two: "أسبوعين", few: "أسابيع", many: "أسبوعًا" },
  month: { one: "شهر", two: "شهرين", few: "أشهر", many: "شهرًا" },
  year: { one: "سنة", two: "سنتين", few: "سنوات", many: "سنة" },
};

function span(n: number, unit: Unit, lang: Lang): string {
  if (lang === "he") {
    if (n === 1) return HE_SHORT[unit].one;
    if (n === 2) return HE_SHORT[unit].two;
    return `${n} ${HE_SHORT[unit].many}`;
  }
  if (lang === "ar") {
    if (n === 1) return AR_SHORT[unit].one;
    if (n === 2) return AR_SHORT[unit].two;
    return `${n} ${n <= 10 ? AR_SHORT[unit].few : AR_SHORT[unit].many}`;
  }
  if (n === 1 && unit === "day") return "Yesterday";
  return `${n} ${EN[unit]}${n === 1 ? "" : "s"}`;
}

/**
 * The same steps as daysAgoLabel, WITHOUT the word "ago" — for a narrow tile
 * whose label already says "last visit": "שבועיים", "3 חודשים", "2 weeks".
 *
 * Why it exists: a third-width tile at 360px has about 85px for its value.
 * "לפני 3 חודשים" at 17px bold measures 100–110px; "3 חודשים" measures ~72px.
 */
export function daysAgoShort(days: number, lang: Lang): string {
  const d = Math.max(0, Math.floor(days));
  if (d === 0) return lang === "he" ? "היום" : lang === "ar" ? "اليوم" : "Today";
  if (d < 7) return span(d, "day", lang);
  if (d < 30) return span(Math.floor(d / 7), "week", lang);
  if (d < 365) return span(Math.floor(d / 30), "month", lang);
  return span(Math.floor(d / 365), "year", lang);
}
