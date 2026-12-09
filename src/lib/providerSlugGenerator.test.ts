import { describe, it, expect, vi } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  insertWithAutoSlug, isSlugError, isSlugRetryable, slugCandidate, slugFromBusinessName,
  SLUG_MAX_ATTEMPTS, type SlugInsertError,
} from "./providerSlugGenerator";

// The database's own rules, read from the migration (never a second copy).
const migration = readFileSync(
  path.resolve(__dirname, "../../supabase/migrations/20261209000001_provider_slug.sql"), "utf8",
);
const DB_FORMAT = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const reservedBody = migration.match(/provider_slug_reserved_words\(\)[\s\S]*?ARRAY\[([\s\S]*?)\]/);
const RESERVED = [...(reservedBody?.[1] ?? "").matchAll(/'([a-z0-9-]+)'/g)].map((m) => m[1]);

describe("slugFromBusinessName", () => {
  it.each([
    ["B-Active", "b-active"],
    ["LAVOÚ Clinic", "lavou-clinic"],
    ["Dr.Ayham - Aesthetic Clinic", "dr-ayham-aesthetic-clinic"],
    ["Mua.Areenz", "mua-areenz"],
    ["  Reem   Salon  ", "reem-salon"],
    // 41 characters once cleaned: cut at the last full word within 30.
    ["Dr.HAYA KHALAILA  Dentist & Facial aesthetic", "dr-haya-khalaila-dentist"],
    ["Admin", "admin"],
    ["Royal Smile Dental Clinic", "royal-smile-dental-clinic"],
    ["Café Zoë & Señor Müller", "cafe-zoe-senor-muller"],
    ["Noor סלון יופי", "noor"],
    ["Studio 54", "studio-54"],
    ["A.B", "a-b"],
    ["--Nails__by..Lama--", "nails-by-lama"],
  ])("%s → %s", (name, slug) => {
    expect(slugFromBusinessName(name)).toBe(slug);
  });

  it.each([
    ["AB"], ["סלון יופי"], ["صالون نور"], [""], ["   "], ["!!!"], ["A."], ["סלון 2000"], ["12345"],
  ])("%s gives no slug", (name) => {
    expect(slugFromBusinessName(name)).toBeNull();
  });

  it("a non-string name gives no slug instead of throwing", () => {
    for (const v of [undefined, null, 42, {}, []]) expect(slugFromBusinessName(v)).toBeNull();
  });

  it("a name of exactly 30 characters is kept whole", () => {
    const name = "Abcde Fghij Klmno Pqrst Uvwx Y"; // 30
    expect(name).toHaveLength(30);
    expect(slugFromBusinessName(name)).toBe("abcde-fghij-klmno-pqrst-uvwx-y");
  });

  it("a word ending exactly at 30 is kept; the next word is dropped", () => {
    expect(slugFromBusinessName("Abcde Fghij Klmno Pqrst Uvwxyz More")).toBe("abcde-fghij-klmno-pqrst-uvwxyz");
  });

  it("a 31-character single word is cut at 30", () => {
    const word = "a".repeat(31);
    expect(slugFromBusinessName(word)).toBe("a".repeat(30));
  });

  it("a long first word followed by others is cut at 30, not dropped", () => {
    expect(slugFromBusinessName(`${"b".repeat(35)} clinic`)).toBe("b".repeat(30));
  });

  it("everything it returns passes the database's format rule", () => {
    const names = [
      "B-Active", "LAVOÚ Clinic", "Dr.HAYA KHALAILA  Dentist & Facial aesthetic", "x".repeat(31),
      "A - B - C", "a1", "Abc", "Nails & Co. (Haifa)", "Zzz---", "İstanbul Kuaför", "Dr. Yosif and Dr. Samah Clinic Nazareth",
    ];
    for (const name of names) {
      const slug = slugFromBusinessName(name);
      if (slug === null) continue;
      expect(DB_FORMAT.test(slug), `${name} → ${slug}`).toBe(true);
      expect(slug.length).toBeGreaterThanOrEqual(3);
      expect(slug.length).toBeLessThanOrEqual(30);
    }
  });
});

describe("slugCandidate", () => {
  it("adds -2, -3, … and stays within 30 characters", () => {
    expect(slugCandidate("b-active", 1)).toBe("b-active");
    expect(slugCandidate("b-active", 2)).toBe("b-active-2");
    expect(slugCandidate("b-active", 5)).toBe("b-active-5");
    const long = "abcde-fghij-klmno-pqrst-uvwx-y"; // 30
    expect(slugCandidate(long, 2)).toBe("abcde-fghij-klmno-pqrst-uvwx-2");
    expect(slugCandidate("a".repeat(30), 3)).toBe(`${"a".repeat(28)}-3`);
    for (let n = 1; n <= SLUG_MAX_ATTEMPTS; n++) {
      const c = slugCandidate(long, n);
      expect(c.length).toBeLessThanOrEqual(30);
      expect(DB_FORMAT.test(c)).toBe(true);
    }
  });
});

describe("error classification", () => {
  const TAKEN = { code: "P0001", message: "SLUG_TAKEN" };
  const RESERVED_ERR = { code: "P0001", message: "SLUG_RESERVED" };
  const INDEX = { code: "23505", message: 'duplicate key value violates unique constraint "provider_profiles_slug_unique"' };
  const INVALID = { code: "P0001", message: "SLUG_INVALID" };
  const USER_UNIQUE = { code: "23505", message: 'duplicate key value violates unique constraint "provider_profiles_user_id_key"' };
  const NO_COLUMN = { code: "PGRST204", message: "Could not find the 'slug' column of 'provider_profiles' in the schema cache" };

  it("retries only taken / reserved / the slug index", () => {
    expect([TAKEN, RESERVED_ERR, INDEX].every(isSlugRetryable)).toBe(true);
    expect([INVALID, USER_UNIQUE, NO_COLUMN, { message: "timeout" }].some(isSlugRetryable)).toBe(false);
  });

  it("knows which errors are about the slug at all", () => {
    expect([TAKEN, RESERVED_ERR, INDEX, INVALID, NO_COLUMN].every(isSlugError)).toBe(true);
    expect([USER_UNIQUE, { message: "timeout" }, { code: "23503", message: "fk" }].some(isSlugError)).toBe(false);
  });
});

/** A stand-in for the insert: refuses reserved words and names in `taken`. */
function fakeDb(taken: string[] = [], extra?: (slug: string | null) => SlugInsertError | null) {
  const calls: Array<string | null> = [];
  const insert = vi.fn(async (slug: string | null) => {
    calls.push(slug);
    const forced = extra?.(slug) ?? null;
    if (forced) return { data: null, error: forced };
    if (slug && RESERVED.includes(slug)) return { data: null, error: { code: "P0001", message: "SLUG_RESERVED" } };
    if (slug && taken.includes(slug)) return { data: null, error: { code: "P0001", message: "SLUG_TAKEN" } };
    return { data: { id: "pp1", slug }, error: null };
  });
  return { insert, calls };
}

describe("insertWithAutoSlug", () => {
  it("the reserved list was read from the migration", () => {
    expect(RESERVED).toContain("admin");
    expect(RESERVED.length).toBeGreaterThan(50);
  });

  it("a free name is inserted once, with its slug", async () => {
    const db = fakeDb();
    const res = await insertWithAutoSlug("B-Active", db.insert);
    expect(db.calls).toEqual(["b-active"]);
    expect(res.data).toEqual({ id: "pp1", slug: "b-active" });
  });

  it("a reserved base (Admin) moves on to -2", async () => {
    const db = fakeDb();
    const res = await insertWithAutoSlug("Admin", db.insert);
    expect(db.calls).toEqual(["admin", "admin-2"]);
    expect(res.error).toBeNull();
  });

  it("a branch named like its parent gets -2; the next one -3", async () => {
    const db = fakeDb(["womed", "womed-2"]);
    await insertWithAutoSlug("Womed", db.insert);
    expect(db.calls).toEqual(["womed", "womed-2", "womed-3"]);
  });

  it("losing a race on the unique index also moves on", async () => {
    let first = true;
    const db = fakeDb([], (slug) => {
      if (slug && first) {
        first = false;
        return { code: "23505", message: 'duplicate key value violates unique constraint "provider_profiles_slug_unique"' };
      }
      return null;
    });
    await insertWithAutoSlug("Noor", db.insert);
    expect(db.calls).toEqual(["noor", "noor-2"]);
  });

  it("every attempt refused → created without a slug", async () => {
    const db = fakeDb(["noor", "noor-2", "noor-3", "noor-4", "noor-5"]);
    const log = vi.fn();
    const res = await insertWithAutoSlug("Noor", db.insert, log);
    expect(db.calls).toEqual(["noor", "noor-2", "noor-3", "noor-4", "noor-5", null]);
    expect(res.error).toBeNull();
    expect(res.data).toEqual({ id: "pp1", slug: null });
    expect(log).toHaveBeenCalledTimes(1);
  });

  it.each([
    [{ code: "P0001", message: "SLUG_INVALID" }],
    [{ code: "PGRST204", message: "Could not find the 'slug' column of 'provider_profiles' in the schema cache" }],
    [{ code: "23514", message: 'violates check constraint "provider_profiles_slug_format"' }],
  ])("any other slug error (%o) → created without a slug, no more attempts", async (error) => {
    const db = fakeDb([], (slug) => (slug ? error : null));
    const res = await insertWithAutoSlug("Noor", db.insert);
    expect(db.calls).toEqual(["noor", null]);
    expect(res.error).toBeNull();
  });

  it.each([["סלון יופי"], ["صالون نور"], ["AB"], [undefined]])("a name with no slug (%s) is inserted once, without one", async (name) => {
    const db = fakeDb();
    await insertWithAutoSlug(name, db.insert);
    expect(db.calls).toEqual([null]);
  });

  it("an error that is not about the slug comes back untouched, with no retry", async () => {
    const userUnique = { code: "23505", message: 'duplicate key value violates unique constraint "provider_profiles_user_id_key"' };
    const db = fakeDb([], () => userUnique);
    const res = await insertWithAutoSlug("Noor", db.insert);
    expect(db.calls).toEqual(["noor"]);
    expect(res.error).toBe(userUnique);
  });

  it("the same non-slug error on a no-slug name is returned as today", async () => {
    const boom = { code: "23503", message: "insert or update violates foreign key constraint" };
    const db = fakeDb([], () => boom);
    const res = await insertWithAutoSlug("סלון", db.insert);
    expect(db.calls).toEqual([null]);
    expect(res.error).toBe(boom);
  });

  it("the final no-slug insert failing returns that failure (the row itself is the problem)", async () => {
    const boom = { code: "23503", message: "fk" };
    const db = fakeDb([], (slug) => (slug ? { code: "P0001", message: "SLUG_INVALID" } : boom));
    const res = await insertWithAutoSlug("Noor", db.insert);
    expect(res.error).toBe(boom);
  });
});
