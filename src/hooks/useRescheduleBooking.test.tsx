// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { BookingChangedError } from "@/lib/bookingWriteError";

/**
 * The provider moves a booking: only while it is still confirmed, and the
 * customer is told (bell + WhatsApp) only when it did move. The real
 * whatsappConfirm helper runs; the database and the function call are faked.
 */

const db = vi.hoisted(() => ({
  row: { status: "confirmed", booking_date: "2026-12-30", booking_time: "10:30" },
  updateError: null as null | { code: string; message: string },
  notifications: [] as unknown[],
  invoke: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    let patch: Partial<typeof db.row> | null = null;
    const run = () => {
      if (table !== "bookings") return { data: { business_name: "Studio" }, error: null };
      if (!patch) return { data: { user_id: "cust", provider_id: "pp", ...db.row }, error: null };
      if ("status" in filters && filters.status !== db.row.status) return { data: [], error: null };
      // Like the conflict trigger: runs only for a row the update matched.
      if (db.updateError) return { data: null, error: db.updateError };
      Object.assign(db.row, patch);
      return { data: [{ id: filters.id }], error: null };
    };
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters[column] = value; return query; },
      update: (value: Partial<typeof db.row>) => { patch = value; return query; },
      single: () => Promise.resolve(run()),
      insert: (row: unknown) => { db.notifications.push(row); return Promise.resolve({ error: null }); },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return query;
  };
  return { supabase: { from, functions: { invoke: db.invoke } } };
});
vi.mock("./useProviderProfile", () => ({ useProviderProfile: () => ({ profile: { id: "pp" } }) }));

const { useRescheduleBooking } = await import("./useProviderBookings");

function move(newTime = "12:00") {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useRescheduleBooking(), { wrapper });
  act(() => result.current.mutate({ bookingId: "b1", newDate: "2026-12-30", newTime }));
  return { result, invalidate };
}

beforeEach(() => {
  db.row = { status: "confirmed", booking_date: "2026-12-30", booking_time: "10:30" };
  db.updateError = null;
  db.notifications = [];
  db.invoke.mockReset().mockResolvedValue({ error: null });
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("useRescheduleBooking", () => {
  it("a confirmed booking: moved, one bell row, one WhatsApp event with only the id", async () => {
    const { result } = move();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(db.row).toEqual({ status: "confirmed", booking_date: "2026-12-30", booking_time: "12:00" });
    expect(db.notifications).toHaveLength(1);
    expect(db.invoke.mock.calls).toEqual([
      ["whatsapp-booking-confirm", { body: { booking_id: "b1", kind: "booking_rescheduled" } }],
    ]);
  });

  it.each(["cancelled", "pending"])("old screen, the booking is now %s: nothing moves or is sent, lists refreshed", async (status) => {
    db.row.status = status;
    const { result, invalidate } = move();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(BookingChangedError);
    expect(db.row.booking_time).toBe("10:30");
    expect(db.notifications).toHaveLength(0);
    expect(db.invoke).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["provider-bookings-enriched"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["provider-bookings-public"] });
  });

  it("time taken: the database's own error reaches the sheet, nothing sent", async () => {
    db.updateError = { code: "23505", message: "BOOKING_CONFLICT" };
    const { result } = move();
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBe(db.updateError);
    expect(db.invoke).not.toHaveBeenCalled();
  });

  it("the same time: no WhatsApp", async () => {
    const { result } = move("10:30");
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(db.invoke).not.toHaveBeenCalled();
  });

  it("a WhatsApp failure does not break the move", async () => {
    db.invoke.mockRejectedValue(new Error("down"));
    const { result } = move();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(db.row.booking_time).toBe("12:00");
    expect(db.notifications).toHaveLength(1);
  });
});
