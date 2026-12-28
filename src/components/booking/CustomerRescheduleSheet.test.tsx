// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { Tables } from "@/integrations/supabase/types";
import type { Provider } from "@/lib/mock-data";

/**
 * The customer moves their own booking. WhatsApp is asked for only when the new
 * time is final, an old screen moves nothing, and every refusal keeps its own
 * message. The real whatsappConfirm helper runs; the database is faked.
 */

Element.prototype.scrollTo = () => {};

const db = vi.hoisted(() => ({
  status: "confirmed",
  needsApproval: false,
  updateError: null as null | { code: string; message: string },
  moved: 0,
  notifications: [] as unknown[],
  invoke: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    let patch = false;
    const run = () => {
      if (table !== "bookings") return { data: { user_id: "owner" }, error: null, status: 200 };
      if (!patch) throw new Error("unexpected read");
      if ("status" in filters && filters.status !== db.status) return { data: null, error: null, status: 200 };
      if (db.updateError) return { data: null, error: db.updateError, status: 400 };
      db.moved += 1;
      if (db.needsApproval) db.status = "pending";
      return { data: { status: db.status }, error: null, status: 200 };
    };
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters[column] = value; return query; },
      update: () => { patch = true; return query; },
      single: () => Promise.resolve(run()),
      maybeSingle: () => Promise.resolve(run()),
      insert: (row: unknown) => { db.notifications.push(row); return Promise.resolve({ error: null }); },
    };
    return query;
  };
  return {
    supabase: {
      from,
      auth: { getUser: () => Promise.resolve({ data: { user: { id: "cust" } } }) },
      functions: { invoke: db.invoke },
    },
  };
});
vi.mock("@/contexts/LangContext", () => ({ useLang: () => ({ lang: "he", t: (k: string) => k, isRtl: true }) }));
vi.mock("@/hooks/useLiveSessionGuard", () => ({
  useLiveSessionGuard: () => ({ ensureLiveSession: () => Promise.resolve(true), endDeadSession: vi.fn() }),
}));
vi.mock("@/hooks/useAllProviders", () => ({
  useRealAvailability: () => ({ getAvailableSlots: () => ["12:00"], getGroupSlotsWithCapacity: () => [] }),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/booking/BookingMonthCalendar", () => ({
  BookingMonthCalendar: ({ onSelectDay }: { onSelectDay: (d: Date) => void }) => (
    <button type="button" onClick={() => onSelectDay(new Date())}>pick-day</button>
  ),
}));
vi.mock("framer-motion", () => {
  const Plain = ({ children, className, onClick }: { children?: ReactNode; className?: string; onClick?: () => void }) => (
    <div className={className} onClick={onClick}>{children}</div>
  );
  return {
    AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
    motion: new Proxy({}, { get: () => Plain }),
  };
});

const { toast } = await import("sonner");
const { CustomerRescheduleSheet } = await import("./CustomerRescheduleSheet");

const booking = {
  id: "b1", provider_id: "pp", service_ids: ["svc-1"], booking_date: "2026-12-30", booking_time: "10:30",
  status: "confirmed", staff_id: null, duration_override: null,
} as unknown as Tables<"bookings">;
const provider = {
  id: "pp", name: { he: "Studio" }, bookingWindowDays: 14,
  services: [{ id: "svc-1", name: { he: "Cut" }, duration: 30, price: 100, service_type: "private", max_capacity: 1 }],
} as unknown as Provider;

const confirmButton = () => screen.queryByRole("button", { name: "confirmReschedule" });
function moveIt() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  render(
    <QueryClientProvider client={client}>
      <CustomerRescheduleSheet booking={booking} provider={provider} trigger={<button type="button">open</button>} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "open" }));
  fireEvent.click(screen.getByRole("button", { name: "pick-day" }));
  if (!screen.queryByRole("button", { name: "12:00" })) fireEvent.click(screen.getByRole("button", { name: "next" }));
  fireEvent.click(screen.getByRole("button", { name: "12:00" }));
  fireEvent.click(confirmButton()!);
  return { invalidate };
}

beforeEach(() => {
  Object.assign(db, { status: "confirmed", needsApproval: false, updateError: null, moved: 0, notifications: [] });
  db.invoke.mockReset().mockResolvedValue({ error: null });
  vi.mocked(toast.error).mockClear();
  vi.mocked(toast.success).mockClear();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("CustomerRescheduleSheet", () => {
  it("no approval needed: both bells and one WhatsApp event with only the id", async () => {
    moveIt();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("rescheduleSuccess"));
    expect(db.notifications).toHaveLength(2);
    expect(db.invoke.mock.calls).toEqual([
      ["whatsapp-booking-confirm", { body: { booking_id: "b1", kind: "booking_rescheduled" } }],
    ]);
  });

  it("approval needed: the bells only", async () => {
    db.needsApproval = true;
    moveIt();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("rescheduleSuccessPending"));
    expect(db.notifications).toHaveLength(2);
    expect(db.invoke).not.toHaveBeenCalled();
  });

  it("old screen, the booking was cancelled: nothing moves or is sent, refreshed, closed", async () => {
    db.status = "cancelled";
    const { invalidate } = moveIt();
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("rescheduleBookingChanged"));
    expect([db.moved, db.notifications.length, db.invoke.mock.calls.length]).toEqual([0, 0, 0]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["bookings"] });
    await waitFor(() => expect(confirmButton()).toBeNull());
  });

  it.each([
    ["too late", { code: "P0001", message: "RESCHEDULE_TOO_LATE" }, "rescheduleTooLate"],
    ["time taken", { code: "23505", message: "BOOKING_CONFLICT" }, null],
    ["not allowed", { code: "P0001", message: "RESCHEDULE_NOT_ALLOWED" }, "rescheduleFailed"],
  ])("%s keeps its own message, the sheet stays open", async (_name, error, key) => {
    db.updateError = error;
    moveIt();
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    const shown = vi.mocked(toast.error).mock.calls[0][0];
    if (key) expect(shown).toBe(key);
    else expect(["rescheduleFailed", "rescheduleBookingChanged"]).not.toContain(shown);
    expect(confirmButton()).not.toBeNull();
    expect(db.invoke).not.toHaveBeenCalled();
  });

  it("a WhatsApp failure does not break the move", async () => {
    db.invoke.mockRejectedValue(new Error("down"));
    moveIt();
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("rescheduleSuccess"));
  });
});
