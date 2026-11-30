import { describe, it, expect } from "vitest";
import { daysAgoLabel, daysAgoShort, visitsLabel } from "./customerWording";

describe("daysAgoLabel — Hebrew", () => {
  it.each([
    [0, "היום"],
    [1, "אתמול"],
    [2, "לפני יומיים"],
    [3, "לפני 3 ימים"],
    [6, "לפני 6 ימים"],
    [7, "לפני שבוע"],
    [13, "לפני שבוע"],
    [14, "לפני שבועיים"],
    [21, "לפני 3 שבועות"],
    [29, "לפני 4 שבועות"],
    [30, "לפני חודש"],
    [59, "לפני חודש"],
    [60, "לפני חודשיים"],
    [90, "לפני 3 חודשים"],
    [364, "לפני 12 חודשים"],
    [365, "לפני שנה"],
    [730, "לפני שנתיים"],
    [1100, "לפני 3 שנים"],
  ])("%i days → %s", (days, want) => {
    expect(daysAgoLabel(days, "he")).toBe(want);
  });
});

describe("daysAgoLabel — Arabic", () => {
  it.each([
    [0, "اليوم"],
    [1, "أمس"],
    [2, "قبل يومين"],
    [3, "قبل 3 أيام"],
    [7, "قبل أسبوع"],
    [14, "قبل أسبوعين"],
    [21, "قبل 3 أسابيع"],
    [30, "قبل شهر"],
    [60, "قبل شهرين"],
    [90, "قبل 3 أشهر"],
    [300, "قبل 10 أشهر"],
    [330, "قبل 11 شهرًا"],
    [365, "قبل سنة"],
    [730, "قبل سنتين"],
    [1100, "قبل 3 سنوات"],
    [4100, "قبل 11 سنة"],
  ])("%i days → %s", (days, want) => {
    expect(daysAgoLabel(days, "ar")).toBe(want);
  });
});

describe("daysAgoLabel — English", () => {
  it.each([
    [0, "Today"],
    [1, "Yesterday"],
    [2, "2 days ago"],
    [7, "1 week ago"],
    [14, "2 weeks ago"],
    [30, "1 month ago"],
    [60, "2 months ago"],
    [365, "1 year ago"],
    [800, "2 years ago"],
  ])("%i days → %s", (days, want) => {
    expect(daysAgoLabel(days, "en")).toBe(want);
  });
});

describe("daysAgoLabel — edges", () => {
  it("a date ahead reads as today rather than a negative count", () => {
    expect(daysAgoLabel(-3, "he")).toBe("היום");
    expect(daysAgoLabel(-3, "en")).toBe("Today");
  });
});

describe("visitsLabel", () => {
  it("Hebrew: singular and plural", () => {
    expect(visitsLabel(1, "he")).toBe("ביקור אחד");
    expect(visitsLabel(2, "he")).toBe("2 ביקורים");
    expect(visitsLabel(12, "he")).toBe("12 ביקורים");
  });
  it("Arabic: one, dual, 3–10, 11 and up", () => {
    expect(visitsLabel(1, "ar")).toBe("زيارة واحدة");
    expect(visitsLabel(2, "ar")).toBe("زيارتان");
    expect(visitsLabel(3, "ar")).toBe("3 زيارات");
    expect(visitsLabel(10, "ar")).toBe("10 زيارات");
    expect(visitsLabel(11, "ar")).toBe("11 زيارة");
  });
  it("English", () => {
    expect(visitsLabel(1, "en")).toBe("1 visit");
    expect(visitsLabel(5, "en")).toBe("5 visits");
  });
});

describe("daysAgoShort — the tile's wording, without 'ago'", () => {
  it.each([
    [0, "היום"], [1, "אתמול"], [2, "יומיים"], [5, "5 ימים"],
    [7, "שבוע"], [14, "שבועיים"], [21, "3 שבועות"],
    [30, "חודש"], [60, "חודשיים"], [90, "3 חודשים"], [364, "12 חודשים"],
    [365, "שנה"], [730, "שנתיים"], [1100, "3 שנים"],
  ])("Hebrew: %i days → %s", (days, want) => {
    expect(daysAgoShort(days, "he")).toBe(want);
  });
  it.each([
    [0, "اليوم"], [1, "أمس"], [2, "يومين"], [3, "3 أيام"],
    [7, "أسبوع"], [14, "أسبوعين"], [21, "3 أسابيع"],
    [30, "شهر"], [60, "شهرين"], [90, "3 أشهر"], [330, "11 شهرًا"],
    [365, "سنة"], [730, "سنتين"], [1100, "3 سنوات"],
  ])("Arabic: %i days → %s", (days, want) => {
    expect(daysAgoShort(days, "ar")).toBe(want);
  });
  it.each([
    [0, "Today"], [1, "Yesterday"], [2, "2 days"], [7, "1 week"], [14, "2 weeks"],
    [30, "1 month"], [90, "3 months"], [365, "1 year"], [800, "2 years"],
  ])("English: %i days → %s", (days, want) => {
    expect(daysAgoShort(days, "en")).toBe(want);
  });
  it("follows the same steps as daysAgoLabel", () => {
    for (const d of [0, 1, 2, 6, 7, 13, 14, 29, 30, 59, 60, 364, 365, 729, 730]) {
      const long = daysAgoLabel(d, "en");
      const short = daysAgoShort(d, "en");
      expect(long === short || long === `${short} ago`).toBe(true);
    }
  });
});
