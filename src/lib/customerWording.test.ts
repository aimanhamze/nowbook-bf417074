import { describe, it, expect } from "vitest";
import { cancellationsLabel, daysAgoLabel, visitsLabel } from "./customerWording";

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

describe("cancellationsLabel", () => {
  it("Hebrew: singular form for one", () => {
    expect(cancellationsLabel(1, "he")).toBe("ביטול אחד");
    expect(cancellationsLabel(2, "he")).toBe("2 ביטולים");
    expect(cancellationsLabel(7, "he")).toBe("7 ביטולים");
  });
  it("Arabic: one, dual, 3–10, 11 and up", () => {
    expect(cancellationsLabel(1, "ar")).toBe("إلغاء واحد");
    expect(cancellationsLabel(2, "ar")).toBe("إلغاءان");
    expect(cancellationsLabel(3, "ar")).toBe("3 إلغاءات");
    expect(cancellationsLabel(11, "ar")).toBe("11 إلغاءً");
  });
  it("English", () => {
    expect(cancellationsLabel(1, "en")).toBe("1 cancellation");
    expect(cancellationsLabel(4, "en")).toBe("4 cancellations");
  });
});
