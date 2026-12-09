// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";
import { providerPublicUrl, publicSiteOrigin, PUBLIC_SITE_ORIGIN } from "./providerPublicUrl";

const ID = "7e552c65-eac5-4254-ad4a-c9631fbb3c78";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("providerPublicUrl", () => {
  it("the fixed host is ehjezly.co.il, no www", () => {
    expect(PUBLIC_SITE_ORIGIN).toBe("https://ehjezly.co.il");
    expect(publicSiteOrigin()).toBe("https://ehjezly.co.il");
  });

  describe("with a slug", () => {
    it("is https://ehjezly.co.il/{slug}", () => {
      expect(providerPublicUrl({ id: ID, slug: "b-active" })).toBe("https://ehjezly.co.il/b-active");
    });

    it("never uses the origin the app is served from", () => {
      expect(window.location.origin).not.toBe(PUBLIC_SITE_ORIGIN);
      expect(providerPublicUrl({ id: ID, slug: "b-active" })).not.toContain(window.location.origin);
    });

    it("ignores the fallback", () => {
      expect(providerPublicUrl({ id: ID, slug: "b-active" }, "https://www.ehjezly.co.il/b-active?course=1"))
        .toBe("https://ehjezly.co.il/b-active");
    });

    it("the longest slug stays one plain path segment", () => {
      expect(providerPublicUrl({ id: ID, slug: "royal-smile-dental-clinic" }))
        .toBe("https://ehjezly.co.il/royal-smile-dental-clinic");
    });
  });

  describe("without a slug", () => {
    it("is the current origin + /provider/{uuid}, as before", () => {
      const before = `${window.location.origin}/provider/${ID}`;
      expect(providerPublicUrl({ id: ID, slug: null })).toBe(before);
      expect(providerPublicUrl({ id: ID })).toBe(before);
      expect(providerPublicUrl({ id: ID, slug: "" })).toBe(before);
      expect(providerPublicUrl({ id: ID, slug: "   " })).toBe(before);
    });

    it("is the call site's own fallback when it gives one (the share button)", () => {
      const current = `https://www.dorak.co.il/provider/${ID}?course=abc#reviews`;
      expect(providerPublicUrl({ id: ID, slug: null }, current)).toBe(current);
    });

    it("is not affected by the env override", () => {
      vi.stubEnv("VITE_PUBLIC_SITE_ORIGIN", "http://localhost:8080");
      expect(providerPublicUrl({ id: ID, slug: null })).toBe(`${window.location.origin}/provider/${ID}`);
    });
  });

  describe("with VITE_PUBLIC_SITE_ORIGIN", () => {
    it("builds the short link on the override", () => {
      vi.stubEnv("VITE_PUBLIC_SITE_ORIGIN", "http://localhost:8080");
      expect(providerPublicUrl({ id: ID, slug: "b-active" })).toBe("http://localhost:8080/b-active");
    });

    it("drops trailing slashes and surrounding spaces", () => {
      vi.stubEnv("VITE_PUBLIC_SITE_ORIGIN", "  http://localhost:8080//  ");
      expect(providerPublicUrl({ id: ID, slug: "b-active" })).toBe("http://localhost:8080/b-active");
    });

    it("blank = not set", () => {
      vi.stubEnv("VITE_PUBLIC_SITE_ORIGIN", "   ");
      expect(providerPublicUrl({ id: ID, slug: "b-active" })).toBe("https://ehjezly.co.il/b-active");
    });
  });
});
