// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import type { CustomerCard } from "@/lib/customerCard";

/**
 * The client card page. What must hold:
 *   - no key in navigation state (a hard refresh) → back to the list;
 *   - the key is never read from the URL;
 *   - the name follows the list's rule (an email → the part before the @);
 *   - the summary is a grid of compact, equal tiles; the money tiles show only
 *     when a visit carried a price, with the explanation behind an info button;
 *   - notes are folded under their booking, each with its own label.
 */

let pages: (CustomerCard | null)[] | undefined;
let asked: (string | null)[] = [];
vi.mock("@/hooks/useProviderCustomerCard", () => ({
  useProviderCustomerCard: (key: string | null) => {
    asked.push(key);
    return {
      data: pages ? { pages } : undefined,
      isLoading: false,
      isError: false,
      refetch: vi.fn(),
      hasNextPage: false,
      fetchNextPage: vi.fn(),
      isFetchingNextPage: false,
    };
  },
}));
vi.mock("@/hooks/useProviderProfile", () => ({
  useProviderProfile: () => ({ profile: { id: "pp", category: "barber" }, isLoading: false }),
}));
let services: { id: string; is_active?: boolean }[] = [{ id: "s1", is_active: true }];
vi.mock("@/hooks/useProviderServices", () => ({ useProviderServices: () => ({ services, isLoading: false }) }));
// The real sheet is tested on its own (NewBookingSheet.test.tsx); here only
// what the card hands it.
const sheetProps: { open?: boolean; presetCustomer?: { name: string; phone: string } | null }[] = [];
vi.mock("@/components/dashboard/NewBookingSheet", () => ({
  NewBookingSheet: (props: { open?: boolean; presetCustomer?: { name: string; phone: string } | null }) => {
    sheetProps.push(props);
    return props.open ? <div role="dialog">booking sheet</div> : null;
  },
}));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "owner" }, isProvider: true }) }));
vi.mock("@/contexts/LangContext", () => ({ useLang: () => ({ t: (k: string) => k, lang: "he", isRtl: true }) }));
vi.mock("@/components/branch/ProviderPageTitle", () => ({
  ProviderPageTitle: ({ children }: { children: React.ReactNode }) => <h1>{children}</h1>,
}));

const { default: ProviderCustomerCard } = await import("./ProviderCustomerCard");

const card = (over: Partial<CustomerCard> = {}): CustomerCard => ({
  key: "u:acc-1",
  name: "דנה כהן",
  phone: "050-1234567",
  treatment_notes_enabled: true,
  stats: {
    booking_count: 3, visits: 2, cancelled: 1,
    first_visit: "2026-09-01", last_past_visit: "2026-11-27",
    booked_value: "180.50", priced_visits: 2,
  },
  next: null,
  services: [{ name: "תספורת", visits: 2 }],
  history: [
    {
      id: "b1", booking_date: "2026-11-27", booking_time: "14:30:00", status: "confirmed", is_past: true,
      total_price: "100.50", service_names: ["תספורת", "זקן"], class_name: null,
      treatment_notes: "צבע 6.1", customer_notes: "רגישה לחומרים", guest_notes: null,
    },
    {
      id: "b2", booking_date: "2026-10-30", booking_time: "10:00", status: "cancelled", is_past: true,
      total_price: 80, service_names: ["תספורת"], class_name: null,
      treatment_notes: null, customer_notes: null, guest_notes: null,
    },
  ],
  history_total: 2,
  packages: [],
  reviews: [],
  ...over,
});

const renderAt = (state: unknown, url = "/customers/card") =>
  render(
    <MemoryRouter initialEntries={[{ pathname: url.split("?")[0], search: url.includes("?") ? `?${url.split("?")[1]}` : "", state }]}>
      <Routes>
        <Route path="/customers" element={<p>the list</p>} />
        <Route path="/customers/card" element={<ProviderCustomerCard />} />
      </Routes>
    </MemoryRouter>,
  );

beforeEach(() => {
  pages = [card()];
  asked = [];
  services = [{ id: "s1", is_active: true }];
  sheetProps.length = 0;
});

describe("ProviderCustomerCard", () => {
  it("without a key in navigation state (hard refresh) it goes back to the list", () => {
    renderAt(null);
    expect(screen.getByText("the list")).toBeTruthy();
  });

  it("never takes the key from the URL", () => {
    renderAt(null, "/customers/card?customerKey=p:501234567");
    expect(screen.getByText("the list")).toBeTruthy();
    expect(asked.every((k) => k === null)).toBe(true);
  });

  it("asks for the key it was opened with, and shows the customer", () => {
    renderAt({ customerKey: "u:acc-1" });
    expect(asked).toContain("u:acc-1");
    const name = screen.getByRole("heading", { name: "דנה כהן" });
    expect(name.getAttribute("dir")).toBe("auto");
    expect(screen.getByText("050-1234567")).toBeTruthy();
    expect(screen.getByRole("link", { name: "custCall" }).getAttribute("href")).toBe("tel:050-1234567");
    expect(screen.getByRole("link", { name: "custWhatsapp" }).getAttribute("href")).toBe("https://wa.me/972501234567");
  });

  it("no such customer at this branch → back to the list", () => {
    pages = [null];
    renderAt({ customerKey: "u:gone" });
    expect(screen.getByText("the list")).toBeTruthy();
  });

  it("an email is not a name: the part before the @; no phone → no actions", () => {
    pages = [card({ name: "naseem.r@example.com", phone: null })];
    renderAt({ customerKey: "u:acc-1" });
    expect(screen.getByRole("heading", { name: "naseem.r" })).toBeTruthy();
    expect(screen.getByText("custNoPhone")).toBeTruthy();
    expect(screen.queryByRole("link", { name: "custCall" })).toBeNull();
    expect(screen.queryByRole("link", { name: "custWhatsapp" })).toBeNull();
  });

  it("summary: six compact tiles, 3 columns, in order", () => {
    renderAt({ customerKey: "u:acc-1" });
    const summary = screen.getByTestId("customer-card-summary");
    expect(summary.className).toContain("grid-cols-3");
    const terms = within(summary).getAllByRole("term").map((el) => el.textContent);
    expect(terms).toEqual([
      "custStatVisits", "custStatLastVisit", "custStatBookedValue",
      "custStatSince", "custStatCancelled", "custStatAverage",
    ]);
    const values = within(summary).getAllByTestId("customer-card-value").map((el) => el.textContent);
    // 2026-09-01 → "1.9.26"; 180.5 over 2 priced visits → ₪181 and ₪90.
    expect(values[0]).toBe("2");
    // Last visit is a short date, in the same format as "customer since".
    expect(values[1]).toBe("27.11.26");
    expect(values[2]).toBe("₪181");
    expect(values[3]).toBe("1.9.26");
    expect(values[4]).toBe("1");
    expect(values[5]).toBe("₪90");
  });

  it("summary: every value has the same size and weight, on one line; labels never wrap", () => {
    renderAt({ customerKey: "u:acc-1" });
    const summary = screen.getByTestId("customer-card-summary");
    const values = within(summary).getAllByTestId("customer-card-value");
    expect(values).toHaveLength(6);
    for (const v of values) {
      expect(v.className).toContain("text-[17px]");
      expect(v.className).toContain("font-bold");
      expect(v.className).toContain("whitespace-nowrap");
    }
    for (const term of within(summary).getAllByRole("term")) {
      expect(term.className).toContain("whitespace-nowrap");
    }
    // Same fixed height on every tile.
    const tiles = values.map((v) => v.parentElement!);
    expect(new Set(tiles.map((el) => el.className.includes("h-[4.25rem]"))).size).toBe(1);
    expect(tiles[0].className).toContain("h-[4.25rem]");
  });

  it("summary: only the booked value is orange; cancellations are neutral, not red", () => {
    renderAt({ customerKey: "u:acc-1" });
    const values = within(screen.getByTestId("customer-card-summary")).getAllByTestId("customer-card-value");
    expect(values.filter((v) => v.className.includes("text-orange-700"))).toHaveLength(1);
    expect(values[2].className).toContain("text-orange-700");
    expect(values[4].parentElement!.className).not.toMatch(/rose|red/);
  });

  it("no priced visit: the money tiles go and the four that remain sit 2 × 2", () => {
    const base = card();
    pages = [card({ stats: { ...base.stats, booked_value: 0, priced_visits: 0, cancelled: 2 } })];
    renderAt({ customerKey: "u:acc-1" });
    const summary = screen.getByTestId("customer-card-summary");
    expect(summary.className).toContain("grid-cols-2");
    const terms = within(summary).getAllByRole("term").map((el) => el.textContent);
    expect(terms).toEqual(["custStatVisits", "custStatLastVisit", "custStatSince", "custStatCancelled"]);
    expect(screen.queryByRole("button", { name: "custBookedValueInfo" })).toBeNull();
  });

  it("the booked-value explanation is behind an info button inside its tile", () => {
    renderAt({ customerKey: "u:acc-1" });
    expect(screen.queryByText("custStatBookedValueHint")).toBeNull();
    const info = screen.getByRole("button", { name: "custBookedValueInfo" });
    expect(info.className).toContain("h-11");
    expect(info.className).toContain("w-11");
    // Positioned over the tile, so it cannot change the tile's height.
    expect(info.className).toContain("absolute");
    const values = within(screen.getByTestId("customer-card-summary")).getAllByTestId("customer-card-value");
    expect(values[2].parentElement!.contains(info)).toBe(true);
    fireEvent.click(info);
    expect(screen.getByText("custStatBookedValueHint")).toBeTruthy();
  });

  it("hero: the name wraps and never truncates; the phone is the one that may", () => {
    renderAt({ customerKey: "u:acc-1" });
    const name = screen.getByRole("heading", { name: "דנה כהן" });
    expect(name.className).not.toContain("truncate");
    expect(name.className).toContain("break-words");
    expect(screen.getByText("050-1234567").parentElement?.className).toContain("truncate");
    expect(within(screen.getByTestId("customer-card-actions")).getAllByRole("link")).toHaveLength(2);
  });

  it("book: the third action opens the walk-in sheet with this customer preset; the card stays", () => {
    renderAt({ customerKey: "u:acc-1" });
    const actions = screen.getByTestId("customer-card-actions");
    expect(Array.from(actions.children).map((el) => el.textContent)).toEqual(["custCall", "custWhatsapp", "custBook"]);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(within(actions).getByRole("button", { name: "custBook" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(sheetProps[sheetProps.length - 1].presetCustomer).toEqual({ name: "דנה כהן", phone: "050-1234567" });
    expect(screen.getByRole("heading", { name: "דנה כהן" })).toBeTruthy();
  });

  it("book: an email is not handed over as the customer's name", () => {
    pages = [card({ name: "naseem.r@example.com" })];
    renderAt({ customerKey: "u:acc-1" });
    fireEvent.click(screen.getByRole("button", { name: "custBook" }));
    expect(sheetProps[sheetProps.length - 1].presetCustomer).toEqual({ name: "", phone: "050-1234567" });
  });

  it("book is not offered when the branch has no active service, or the customer no phone", () => {
    services = [{ id: "s1", is_active: false }];
    const { unmount } = renderAt({ customerKey: "u:acc-1" });
    expect(screen.queryByRole("button", { name: "custBook" })).toBeNull();
    expect(screen.getByRole("link", { name: "custCall" })).toBeTruthy();
    unmount();

    services = [{ id: "s1", is_active: true }];
    pages = [card({ phone: null })];
    renderAt({ customerKey: "u:acc-1" });
    expect(screen.queryByRole("button", { name: "custBook" })).toBeNull();
  });

  it("history: a past confirmed booking is done; notes are folded and labeled", () => {
    renderAt({ customerKey: "u:acc-1" });
    const rows = screen.getAllByRole("listitem").filter((li) => li.textContent?.includes("27.11.2026"));
    const row = rows[0];
    expect(within(row).getByText("custStatusDone")).toBeTruthy();
    expect(within(row).getByText("תספורת + זקן")).toBeTruthy();
    expect(within(row).getByText("₪100.5")).toBeTruthy();
    expect(within(row).queryByText("צבע 6.1")).toBeNull();
    fireEvent.click(within(row).getByRole("button", { name: /custNotes/ }));
    expect(within(row).getByText("custNoteTreatment")).toBeTruthy();
    expect(within(row).getByText("צבע 6.1")).toBeTruthy();
    expect(within(row).getByText("custNoteCustomer")).toBeTruthy();
    expect(within(row).getByText("רגישה לחומרים")).toBeTruthy();
  });

  it("a booking without notes has no notes control", () => {
    renderAt({ customerKey: "u:acc-1" });
    const row = screen.getAllByRole("listitem").filter((li) => li.textContent?.includes("30.10.2026"))[0];
    expect(within(row).getByText("custStatusCancelled")).toBeTruthy();
    expect(within(row).queryByRole("button")).toBeNull();
  });

  it("next appointment, packages and reviews appear only when they exist", () => {
    renderAt({ customerKey: "u:acc-1" });
    expect(screen.queryByText("custNextAppointment")).toBeNull();
    expect(screen.queryByText("packages")).toBeNull();
    expect(screen.queryByText("reviews")).toBeNull();
  });
});
