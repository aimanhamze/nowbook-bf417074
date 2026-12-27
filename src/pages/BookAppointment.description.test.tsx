// @vitest-environment jsdom
import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MotionGlobalConfig } from "framer-motion";
import { MemoryRouter, Route, Routes } from "react-router-dom";

/**
 * The service step with a description. The card's select button resets the
 * date and time when tapped, so "read more" must never reach it. The page is
 * real; only its data hooks are stubbed.
 */

const service = (id: string, name: string, description: string | null) => ({
  id, name: { he: name, ar: name, en: name }, duration: 30, price: 50, service_type: "private",
  max_capacity: 1, latest_start_time: null, image_url: null, customer_notes_enabled: false, description,
});
const provider = {
  id: "p1", name: { he: "Shop", ar: "Shop", en: "Shop" }, category: "barber", showPrices: true,
  staffEnabled: false, waitlistEnabled: false, minLeadTimeMinutes: 0, bookingWindowDays: 14,
  services: [service("s1", "Cut", "A long text"), service("s2", "Beard", null)],
};
vi.mock("@/hooks/useAllProviders", () => ({
  useProviderById: () => ({ provider, isLoading: false }),
  usePublicProviderSchedule: () => ({ blockedDates: [] }),
  useRealAvailability: () => ({
    getAvailableSlots: () => ["23:58", "23:59"], getGroupSlotsWithCapacity: () => [],
    refetchBusySlots: vi.fn(), staffOffOnDate: () => false, slotsLoading: false,
    resolveDayWindows: () => ({ shop: null, narrowed: null }),
  }),
}));
vi.mock("@/hooks/useProviderStaff", () => ({
  useProviderActiveStaff: () => ({ activeStaff: [], isLoading: false }),
  useProviderStaffAssignments: () => ({ servicesByStaff: new Map(), isLoading: false }),
}));
vi.mock("@/hooks/useProviderSessions", () => ({ useProviderSessionsById: () => ({ data: [], isLoading: false }) }));
vi.mock("@/hooks/useProviderClassSchedule", () => ({ useProviderClassScheduleById: () => ({ data: [], isLoading: false }) }));
vi.mock("@/hooks/usePublicPackages", () => ({
  useMyPackagesAt: () => ({ data: [], isLoading: false }), useProviderPackages: () => ({ data: [] }),
  useRequestPackage: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("@/hooks/useWaitlist", () => ({
  useMyWaitlist: () => ({ data: [], isLoading: false }),
  useJoinWaitlist: () => ({ isPending: false, mutate: vi.fn() }),
  useLeaveWaitlist: () => ({ isPending: false, mutate: vi.fn() }),
}));
vi.mock("@/hooks/useMyUpcomingAt", () => ({ useMyUpcomingAt: () => ({ data: [], isLoading: false }) }));
vi.mock("@/hooks/useLiveSessionGuard", () => ({ useLiveSessionGuard: () => ({ ensureLiveSession: vi.fn(), endDeadSession: vi.fn() }) }));
vi.mock("@/hooks/useSmartBack", () => ({ useSmartBack: () => ({ isEntry: false, goBack: vi.fn() }) }));
vi.mock("@/contexts/AuthContext", () => ({ useAuth: () => ({ user: { id: "u1" }, isProvider: false }) }));
vi.mock("@/contexts/LangContext", () => ({ useLang: () => ({ t: (k: string) => k, isRtl: false, lang: "en" }) }));
vi.mock("@/integrations/supabase/client", () => ({ supabase: {} }));

const { default: BookAppointment } = await import("./BookAppointment");

beforeEach(() => {
  MotionGlobalConfig.skipAnimations = true;
  // Noon, so today still has the two late slots whatever the clock says.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date(2030, 0, 9, 12, 0) });
  Element.prototype.scrollTo = vi.fn() as never;
  vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockReturnValue(90);
  vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(40);
});
afterEach(() => {
  MotionGlobalConfig.skipAnimations = false;
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const open = () =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={["/provider/p1/book"]}>
        <Routes><Route path="/provider/:id/book" element={<BookAppointment />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
const next = () => screen.getByRole("button", { name: "continue" });
const back = () => fireEvent.click(screen.getByRole("button", { name: "back" }));

describe("BookAppointment — service description", () => {
  it("a service without a text keeps the one-button card", () => {
    open();
    const card = screen.getByRole("button", { name: /Beard/ });
    expect(card).toHaveTextContent("Beard30 min₪50");
    expect(card).toHaveClass("items-center");
    expect(card.querySelector("[id]")).toBeNull();
  });

  it("read more sits outside the select button and does not select", () => {
    open();
    const more = screen.getByRole("button", { name: "readMore" });
    expect(more.parentElement?.closest("button")).toBeNull();
    fireEvent.click(more);
    expect(screen.getByRole("button", { name: "showLess" })).toBeInTheDocument();
    expect(next()).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /^Cut/ }));
    expect(next()).toBeEnabled();
  });

  it("read more keeps the chosen service, date and time", async () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: /^Cut/ }));
    fireEvent.click(next());
    fireEvent.click(await screen.findByRole("gridcell", { name: "10" }));
    // Tapping a day moves on to the time step by itself.
    fireEvent.click(await screen.findByRole("button", { name: "23:59" }));
    back();
    await screen.findByRole("gridcell", { name: "10" });
    back();
    fireEvent.click(await screen.findByRole("button", { name: "readMore" }));
    fireEvent.click(screen.getByRole("button", { name: "showLess" }));

    // Forward again without choosing anything: every pick is still there.
    expect(next()).toBeEnabled();
    fireEvent.click(next());
    expect(await screen.findByRole("gridcell", { name: "10" })).toHaveAttribute("aria-selected", "true");
    expect(next()).toBeEnabled();
    fireEvent.click(next());
    expect(await screen.findByRole("button", { name: "23:59" })).toHaveClass("bg-accent");
    expect(next()).toBeEnabled();
    fireEvent.click(next());
    expect(await screen.findByText("payAtVenue")).toBeInTheDocument();
    expect(screen.getAllByText(/23:59/).length).toBeGreaterThan(0);
  }, 20_000); // six steps of role queries over the whole page are slow in jsdom
});
