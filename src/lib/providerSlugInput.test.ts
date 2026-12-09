import { describe, it, expect } from "vitest";
import { sanitizeSlugInput, slugFormatProblem, slugRefusal } from "./providerSlugInput";

describe("sanitizeSlugInput", () => {
  it("lowercases, turns spaces into hyphens and drops everything else", () => {
    expect(sanitizeSlugInput("B Active")).toBe("b-active");
    expect(sanitizeSlugInput("Dr.Haya_Clinic!")).toBe("drhayaclinic");
    expect(sanitizeSlugInput("מספרת noor صالون 2")).toBe("-noor--2");
    expect(sanitizeSlugInput("a".repeat(40))).toHaveLength(30);
  });
});

describe("slugFormatProblem", () => {
  it("matches the database's format rule", () => {
    expect(slugFormatProblem("b-active")).toBeNull();
    expect(slugFormatProblem("abc")).toBeNull();
    expect(slugFormatProblem("a1")).toBe("tooShort");
    expect(slugFormatProblem("")).toBe("tooShort");
    expect(slugFormatProblem("-abc")).toBe("edges");
    expect(slugFormatProblem("abc-")).toBe("edges");
    expect(slugFormatProblem("a--b")).toBe("doubleHyphen");
  });

  it("agrees with the CHECK's regular expression on every accepted name", () => {
    const db = /^[a-z0-9]+(-[a-z0-9]+)*$/;
    for (const s of ["abc", "a-b", "a-b-c", "-ab", "ab-", "a--b", "---", "a-1-b", "0-0"]) {
      expect(slugFormatProblem(s) === null, s).toBe(db.test(s));
    }
  });
});

describe("slugRefusal", () => {
  it("maps the trigger's errors and the unique index", () => {
    expect(slugRefusal({ code: "P0001", message: "SLUG_TAKEN" })).toBe("taken");
    expect(slugRefusal({ code: "P0001", message: "SLUG_RESERVED" })).toBe("reserved");
    expect(slugRefusal({ code: "P0001", message: "SLUG_INVALID" })).toBe("invalid");
    expect(slugRefusal({ code: "23505", message: 'duplicate key value violates unique constraint "provider_profiles_slug_unique"' })).toBe("taken");
    expect(slugRefusal({ code: "23514", message: 'violates check constraint "provider_profiles_slug_format"' })).toBe("invalid");
    expect(slugRefusal(new Error("network"))).toBeNull();
    expect(slugRefusal({ code: "23514", message: 'violates check constraint "other"' })).toBeNull();
  });
});
