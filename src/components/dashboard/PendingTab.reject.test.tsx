// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

/** The reject button's message: "already handled" is not a failure. */

const m = vi.hoisted(() => ({
  error: null as Error | null,
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("sonner", () => ({ toast: m.toast }));
vi.mock("@/contexts/LangContext", () => ({ useLang: () => ({ t: (k: string) => k, lang: "he", dir: "rtl" }) }));
vi.mock("@/hooks/useProviderProfile", () => ({ useProviderProfile: () => ({ profile: { id: "pp" } }) }));
vi.mock("@/components/dashboard/BusinessProfileTab", () => ({ DEFAULT_DEPOSIT_TEMPLATE: "" }));
vi.mock("@/hooks/useProviderBookings", () => {
  class BookingAlreadyHandledError extends Error {}
  return {
    BookingAlreadyHandledError,
    usePendingCount: () => 1,
    useProviderPendingBookings: () => ({
      isLoading: false,
      data: [{
        id: "b1", status: "pending", booking_date: "2026-12-30", booking_time: "10:30",
        customer_name: "Dana", customer_phone: null, service_names: ["Haircut"], total_price: 100,
      }],
    }),
    useApproveBooking: () => ({ mutate: vi.fn(), isPending: false }),
    useRejectBooking: () => ({
      isPending: false,
      mutate: (_id: string, cb: { onSuccess: () => void; onError: (e: Error) => void }) =>
        m.error ? cb.onError(m.error) : cb.onSuccess(),
    }),
  };
});

const { BookingAlreadyHandledError } = await import("@/hooks/useProviderBookings");
const PendingTab = (await import("./PendingTab")).PendingTab;

describe("PendingTab reject", () => {
  it.each([
    ["success", null, "success", "reRejected"],
    ["already handled", new BookingAlreadyHandledError(), "error", "reAlreadyHandled"],
    ["another failure", new Error("boom"), "error", "reRejectError"],
  ] as const)("%s", (_name, error, kind, key) => {
    m.error = error;
    m.toast.success.mockClear();
    m.toast.error.mockClear();
    render(<PendingTab />);
    fireEvent.click(screen.getByText("דחה תור"));
    expect(m.toast[kind]).toHaveBeenCalledExactlyOnceWith(key);
  });
});
