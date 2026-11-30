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
 *   - the money block shows only when a visit carried a price, and says it is
 *     the booked value;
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

  it("money: booked value and the average over priced visits, rounded for display", () => {
    renderAt({ customerKey: "u:acc-1" });
    expect(screen.getByText("custStatBookedValue")).toBeTruthy();
    expect(screen.getByText("custStatBookedValueHint")).toBeTruthy();
    expect(screen.getByText("₪181")).toBeTruthy();
    expect(screen.getByText("₪90")).toBeTruthy();
  });

  it("money block is hidden entirely when no visit carried a price", () => {
    const base = card();
    pages = [card({ stats: { ...base.stats, booked_value: 0, priced_visits: 0 } })];
    renderAt({ customerKey: "u:acc-1" });
    expect(screen.queryByText("custStatBookedValue")).toBeNull();
    expect(screen.queryByText("custStatAverage")).toBeNull();
    expect(screen.getByText("custStatVisits")).toBeTruthy();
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
