// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MemoryRouter, Route, Routes, useLocation, useParams } from "react-router-dom";
import type { ResolvedSlug } from "@/lib/providerSlugRoute";

/**
 * The /:slug route. What must hold:
 *   - the app's own routes win over it;
 *   - a current slug shows the provider page and KEEPS the short address;
 *   - an old slug, an uppercase or a padded one REPLACES the address
 *     (query and hash kept), never pushes;
 *   - unknown / still resolving / failed reach the page as a state, with no
 *     provider id — and resolving is never shown as not-found.
 */

const ID = "7e552c65-eac5-4254-ad4a-c9631fbb3c78";

type Lookup = { data?: ResolvedSlug | null; isPending: boolean; isError: boolean };
let lookup: (slug: string) => Lookup;
let asked: (string | undefined)[] = [];
vi.mock("@/hooks/useProviderSlug", () => ({
  useResolveProviderSlug: (param: string | undefined) => {
    asked.push(param);
    return lookup((param ?? "").trim().toLowerCase());
  },
}));

// The real page needs the whole data layer; here it only reports what it got.
vi.mock("./ProviderDetail", () => ({
  ProviderDetail: ({ providerId, slugState }: { providerId?: string; slugState?: string }) => {
    const location = useLocation();
    return (
      <p data-testid="page">
        {`detail id=${providerId ?? "-"} state=${slugState ?? "-"} at=${location.pathname}${location.search}${location.hash}`}
      </p>
    );
  },
}));

import ProviderBySlug from "./ProviderBySlug";

function UuidPage() {
  const { id } = useParams();
  const location = useLocation();
  return <p data-testid="page">{`uuid id=${id} at=${location.pathname}${location.search}`}</p>;
}

const found = (row: ResolvedSlug | null): Lookup => ({ data: row, isPending: false, isError: false });

function renderAt(url: string) {
  const view = render(
    <MemoryRouter initialEntries={["/somewhere-before", url]} initialIndex={1}>
      <Routes>
        <Route path="/explore" element={<p data-testid="page">explore</p>} />
        <Route path="/provider/:id" element={<UuidPage />} />
        <Route path="/:slug" element={<ProviderBySlug />} />
        <Route path="*" element={<p data-testid="page">catch-all</p>} />
      </Routes>
    </MemoryRouter>,
  );
  const text = screen.getByTestId("page").textContent;
  view.unmount();
  return text;
}

beforeEach(() => {
  asked = [];
  lookup = (slug) => {
    if (slug === "b-active") return found({ provider_id: ID, slug: "b-active", is_current: true });
    if (slug === "old-name") return found({ provider_id: ID, slug: "b-active", is_current: false });
    if (slug === "gone-name") return found({ provider_id: ID, slug: null, is_current: false });
    return found(null);
  };
});

describe("/:slug", () => {
  it("a current slug shows the provider and keeps the short address", () => {
    expect(renderAt("/b-active")).toBe(`detail id=${ID} state=- at=/b-active`);
  });

  it("keeps the query and hash of a current slug", () => {
    expect(renderAt("/b-active?course=abc#reviews")).toBe(`detail id=${ID} state=- at=/b-active?course=abc#reviews`);
  });

  it("a trailing slash works", () => {
    expect(renderAt("/b-active/")).toBe(`detail id=${ID} state=- at=/b-active/`);
  });

  it("an old slug is replaced with the current one", () => {
    expect(renderAt("/old-name?x=1")).toBe(`detail id=${ID} state=- at=/b-active?x=1`);
  });

  it("an old slug of a provider with no current slug goes to the uuid page", () => {
    expect(renderAt("/gone-name")).toBe(`uuid id=${ID} at=/provider/${ID}`);
  });

  it("uppercase is resolved and the address replaced with the lowercase form", () => {
    expect(renderAt("/B-Active")).toBe(`detail id=${ID} state=- at=/b-active`);
    expect(asked[0]).toBe("B-Active");
  });

  it("surrounding spaces are resolved and removed from the address", () => {
    expect(renderAt("/%20b-active%20")).toBe(`detail id=${ID} state=- at=/b-active`);
  });

  it("an unknown slug reaches the page as 'unknown', with no provider id", () => {
    expect(renderAt("/nobody-here")).toBe("detail id=- state=unknown at=/nobody-here");
  });

  it("while resolving, the page gets 'resolving' — never 'unknown'", () => {
    lookup = () => ({ data: undefined, isPending: true, isError: false });
    expect(renderAt("/b-active")).toBe("detail id=- state=resolving at=/b-active");
  });

  it("a failed lookup is 'failed', not 'unknown'", () => {
    lookup = () => ({ data: undefined, isPending: false, isError: true });
    expect(renderAt("/b-active")).toBe("detail id=- state=failed at=/b-active");
  });

  it("the app's own routes win", () => {
    expect(renderAt("/explore")).toBe("explore");
    expect(renderAt(`/provider/${ID}`)).toBe(`uuid id=${ID} at=/provider/${ID}`);
    expect(asked).toEqual([]);
  });

  it("deeper paths are not slugs", () => {
    expect(renderAt("/b-active/book")).toBe("catch-all");
  });
});
