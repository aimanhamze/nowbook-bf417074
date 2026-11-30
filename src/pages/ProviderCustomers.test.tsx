// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import type { ProviderCustomer } from "@/hooks/useProviderCustomers";

/**
 * The customers list page — layout rules that are easy to undo by accident:
 * the sort control sits at the START side (logical classes only), and the
 * filter chips are the page's only filled "selected" row.
 */

const customer = (key: string, name: string): ProviderCustomer => ({
  key, name, phone: "050-1234567", bookingCount: 2, lastVisit: "2026-11-20", registered: true,
  visits: 2, firstVisit: "2026-09-01", lastPastVisit: "2026-11-20", nextBooking: null, cancelled: 0, bookedValue: 200,
});

vi.mock("@/hooks/useProviderCustomers", () => ({
  useProviderCustomers: () => ({ data: [customer("u:1", "דנה כהן"), customer("u:2", "Adam")], isLoading: false }),
}));
vi.mock("@/hooks/useProviderProfile", () => ({
  useProviderProfile: () => ({ profile: { id: "pp", category: "barber" }, isLoading: false }),
}));
vi.mock("@/hooks/useCustomerPackages", () => ({ useCustomerPackages: () => ({ data: [] }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "owner" }, isProvider: true }) }));
vi.mock("@/contexts/LangContext", () => ({ useLang: () => ({ t: (k: string) => k, lang: "he", isRtl: true }) }));
vi.mock("@/components/branch/ProviderPageTitle", () => ({
  ProviderPageTitle: ({ children }: { children: React.ReactNode }) => <h1>{children}</h1>,
}));
vi.mock("@/components/dashboard/SellPackageSheet", () => ({ SellPackageSheet: () => null }));

const { default: ProviderCustomers } = await import("./ProviderCustomers");

const renderPage = () =>
  render(
    <MemoryRouter>
      <ProviderCustomers />
    </MemoryRouter>,
  );

describe("ProviderCustomers — sort control", () => {
  it("sits at the start side, with logical classes only", () => {
    renderPage();
    const wrap = screen.getByTestId("customers-sort");
    expect(wrap.className).toContain("justify-start");
    expect(wrap.className).not.toContain("justify-end");
    const trigger = within(wrap).getByRole("button");
    // Pulled to the start edge so its text lines up with the chips and the list.
    expect(trigger.className).toContain("-ms-2");
    expect(trigger.className).not.toMatch(/(^|\s)-?(me|mr|ml|pr|pl|right|left)-/);
    expect(trigger.textContent).toContain("custSortLabel");
    expect(trigger.textContent).toContain("custSortLastVisit");
  });

  it("is one quiet control: the filter chips are the only filled selected row", () => {
    renderPage();
    const trigger = within(screen.getByTestId("customers-sort")).getByRole("button");
    expect(trigger.className).not.toContain("bg-accent");
    const pressed = screen.getAllByRole("button", { pressed: true });
    expect(pressed).toHaveLength(1);
    expect(pressed[0].textContent).toBe("custFilterAll");
    expect(pressed[0].className).toContain("bg-accent");
  });

  it("lists the customers as plain rows", () => {
    renderPage();
    expect(screen.getAllByRole("listitem")).toHaveLength(2);
  });
});
