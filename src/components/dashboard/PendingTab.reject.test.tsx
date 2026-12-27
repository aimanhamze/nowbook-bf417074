// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

/** The approve and reject messages: "already handled" is not a failure. */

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
  const mutate = (_id: string, cb: { onSuccess: () => void; onError: (e: Error) => void }) =>
    m.error ? cb.onError(m.error) : cb.onSuccess();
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
    useApproveBooking: () => ({ isPending: false, mutate }),
    useRejectBooking: () => ({ isPending: false, mutate }),
  };
});

const { BookingAlreadyHandledError } = await import("@/hooks/useProviderBookings");
const PendingTab = (await import("./PendingTab")).PendingTab;

describe("PendingTab approve and reject", () => {
  it.each([
    ["reject: success", "דחה תור", null, "success", "reRejected"],
    ["reject: already handled", "דחה תור", new BookingAlreadyHandledError(), "error", "reAlreadyHandled"],
    ["reject: another failure", "דחה תור", new Error("boom"), "error", "reRejectError"],
    ["approve: success", "אשר תור", null, "success", "reApproved"],
    ["approve: already handled", "אשר תור", new BookingAlreadyHandledError(), "error", "reAlreadyHandled"],
    ["approve: another failure", "אשר תור", new Error("boom"), "error", "reApproveError"],
  ] as const)("%s", (_name, button, error, kind, key) => {
    m.error = error;
    m.toast.success.mockClear();
    m.toast.error.mockClear();
    render(<PendingTab />);
    fireEvent.click(screen.getByText(button));
    expect(m.toast[kind]).toHaveBeenCalledExactlyOnceWith(key);
  });
});
