import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { isProviderSlugPath, slugRoute, TOP_LEVEL_ROUTE_SEGMENTS } from "./providerSlugRoute";

const ID = "7e552c65-eac5-4254-ad4a-c9631fbb3c78";
const root = process.cwd();
const APP = "src/App.tsx";
const MIGRATION = "supabase/migrations/20261209000001_provider_slug.sql";

/** First path segment of every <Route path="…"> in App.tsx, as written there. */
function appRouteSegments(): string[] {
  const source = readFileSync(resolve(root, APP), "utf8");
  const paths = [...source.matchAll(/<Route\s+path="([^"]+)"/g)].map((m) => m[1]);
  const segments = paths.map((p) => p.split("/").filter(Boolean)[0] ?? "");
  // "/" has no segment; "*" and ":slug" are the two catch-alls, not names.
  return [...new Set(segments.filter((s) => s && s !== "*" && !s.startsWith(":")))];
}

/** The words in provider_slug_reserved_words(), read from the migration itself. */
function reservedWords(): string[] {
  const sql = readFileSync(resolve(root, MIGRATION), "utf8");
  const fn = sql.slice(sql.indexOf("CREATE OR REPLACE FUNCTION public.provider_slug_reserved_words()"));
  const list = fn.slice(fn.indexOf("SELECT ARRAY["), fn.indexOf("]::text[]"));
  const withoutComments = list.replace(/--.*$/gm, "");
  return [...withoutComments.matchAll(/'([^']+)'/g)].map((m) => m[1]);
}

describe("top-level routes vs the reserved slugs", () => {
  it("reads both lists (guards against this test silently parsing nothing)", () => {
    expect(appRouteSegments().length).toBeGreaterThan(20);
    expect(reservedWords().length).toBeGreaterThan(50);
    expect(reservedWords()).toContain("explore");
    expect(reservedWords()).toContain("dorak");
  });

  it("App.tsx has the /:slug route", () => {
    expect(readFileSync(resolve(root, APP), "utf8")).toMatch(/<Route\s+path="\/:slug"/);
  });

  // A route missing from the reserved list could be taken as a slug by a
  // provider — whose short link would then open that route instead of them.
  it("every top-level route in App.tsx is a reserved word in the database", () => {
    const reserved = new Set(reservedWords());
    const missing = appRouteSegments().filter((s) => !reserved.has(s));
    expect(
      missing,
      `Top-level route(s) missing from provider_slug_reserved_words() in ${MIGRATION}. ` +
        "Add them in a NEW migration (after checking no provider already holds the name).",
    ).toEqual([]);
  });

  // The BottomNav cannot ask the router which route matched; it uses this list.
  it("TOP_LEVEL_ROUTE_SEGMENTS is exactly the routes of App.tsx", () => {
    expect([...TOP_LEVEL_ROUTE_SEGMENTS].sort()).toEqual(appRouteSegments().sort());
  });

  it("every reserved word is a slug the format allows (otherwise it reserves nothing)", () => {
    const bad = reservedWords().filter(
      (w) => !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(w) || w.length < 3 || w.length > 30,
    );
    expect(bad).toEqual([]);
  });
});

describe("isProviderSlugPath", () => {
  it("is true for a one-segment path that is not an app route", () => {
    expect(isProviderSlugPath("/b-active")).toBe(true);
    expect(isProviderSlugPath("/b-active/")).toBe(true);
    expect(isProviderSlugPath("/B-Active")).toBe(true);
    expect(isProviderSlugPath("/%20b-active%20")).toBe(true);
    expect(isProviderSlugPath("/no-such-thing")).toBe(true);
  });

  it("is false for the app's own routes, in any case, with or without a slash", () => {
    for (const segment of TOP_LEVEL_ROUTE_SEGMENTS) {
      expect(isProviderSlugPath(`/${segment}`), segment).toBe(false);
      expect(isProviderSlugPath(`/${segment}/`), segment).toBe(false);
      expect(isProviderSlugPath(`/${segment.toUpperCase()}`), segment).toBe(false);
    }
  });

  it("is false for the home page and for anything deeper than one segment", () => {
    expect(isProviderSlugPath("/")).toBe(false);
    expect(isProviderSlugPath("")).toBe(false);
    expect(isProviderSlugPath(`/provider/${ID}`)).toBe(false);
    expect(isProviderSlugPath(`/provider/${ID}/book`)).toBe(false);
    expect(isProviderSlugPath("/b-active/book")).toBe(false);
    expect(isProviderSlugPath("/admin/providers")).toBe(false);
  });

  it("does not throw on a malformed escape", () => {
    expect(isProviderSlugPath("/%E0%A4%A")).toBe(true);
  });
});

describe("slugRoute", () => {
  it("current slug, asked for exactly → show the provider", () => {
    expect(slugRoute("b-active", { provider_id: ID, slug: "b-active", is_current: true }))
      .toEqual({ kind: "show", providerId: ID });
  });

  it("uppercase or padded → replace with the real form", () => {
    const resolved = { provider_id: ID, slug: "b-active", is_current: true };
    expect(slugRoute("B-Active", resolved)).toEqual({ kind: "replace", to: "/b-active" });
    expect(slugRoute(" b-active ", resolved)).toEqual({ kind: "replace", to: "/b-active" });
  });

  it("old slug → the current slug", () => {
    expect(slugRoute("old-name", { provider_id: ID, slug: "b-active", is_current: false }))
      .toEqual({ kind: "replace", to: "/b-active" });
  });

  it("old slug of a provider with no current slug → the uuid page", () => {
    expect(slugRoute("old-name", { provider_id: ID, slug: null, is_current: false }))
      .toEqual({ kind: "replace", to: `/provider/${ID}` });
  });

  it("unknown → unknown", () => {
    expect(slugRoute("nobody", null)).toEqual({ kind: "unknown" });
    expect(slugRoute(undefined, null)).toEqual({ kind: "unknown" });
  });
});
