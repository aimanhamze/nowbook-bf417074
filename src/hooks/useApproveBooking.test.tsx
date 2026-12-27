// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

/**
 * Approving a request: the booking changes only while it is still pending, and
 * the customer is told (bell + WhatsApp confirmation) only when it did change.
 * The real whatsappConfirm helper runs; the database and the function call are
 * faked.
 */

const db = vi.hoisted(() => ({
  status: "pending",
  updateError: null as null | { message: string },
  notifications: [] as unknown[],
  invoke: vi.fn(),
}));

vi.mock("@/integrations/supabase/client", () => {
  const from = (table: string) => {
    const filters: Record<string, unknown> = {};
    let patch: { status: string } | null = null;
    const run = () => {
      if (table === "bookings" && patch) {
        if ("status" in filters && filters.status !== db.status) return { data: [], error: null };
        // Like the conflict trigger: runs only for a row the update matched.
        if (db.updateError) return { data: null, error: db.updateError };
        db.status = patch.status;
        return { data: [{ id: filters.id }], error: null };
      }
      if (table === "bookings") {
        return { data: { user_id: "cust", booking_date: "2026-12-30", booking_time: "10:30", provider_id: "pp" }, error: null };
      }
      return { data: { business_name: "Studio" }, error: null };
    };
    const query = {
      select: () => query,
      eq: (column: string, value: unknown) => { filters[column] = value; return query; },
      update: (value: { status: string }) => { patch = value; return query; },
      single: () => Promise.resolve(run()),
      insert: (row: unknown) => { db.notifications.push(row); return Promise.resolve({ error: null }); },
      then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
    };
    return query;
  };
  return { supabase: { from, functions: { invoke: db.invoke } } };
});
vi.mock("./useProviderProfile", () => ({ useProviderProfile: () => ({ profile: { id: "pp" } }) }));

const { useApproveBooking, BookingAlreadyHandledError } = await import("./useProviderBookings");

function setup() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useApproveBooking(), { wrapper });
  return { result, invalidate };
}

beforeEach(() => {
  db.status = "pending";
  db.updateError = null;
  db.notifications = [];
  db.invoke.mockReset().mockResolvedValue({ error: null });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const CONFIRM_CALL = ["whatsapp-booking-confirm", { body: { booking_id: "b1", kind: "booking_confirm" } }];

describe("useApproveBooking", () => {
  it("a pending booking: confirmed, one bell row, one WhatsApp confirmation, lists refreshed", async () => {
    const { result, invalidate } = setup();
    act(() => result.current.mutate("b1"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(db.status).toBe("confirmed");
    expect(db.notifications).toEqual([expect.objectContaining({ user_id: "cust", type: "booking_confirmed" })]);
    expect(db.invoke.mock.calls).toEqual([CONFIRM_CALL]);
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["provider-bookings-enriched"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["provider-bookings-public"] });
  });

  it("the customer cancelled first: stays cancelled, nothing sent, lists refreshed", async () => {
    db.status = "cancelled";
    const { result, invalidate } = setup();
    act(() => result.current.mutate("b1"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(BookingAlreadyHandledError);
    expect(db.status).toBe("cancelled");
    expect(db.notifications).toHaveLength(0);
    expect(db.invoke).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["provider-bookings-enriched"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["provider-bookings-public"] });
  });

  it("two devices approve the same booking: the customer is told once", async () => {
    const one = setup();
    const two = setup();
    act(() => {
      one.result.current.mutate("b1");
      two.result.current.mutate("b1");
    });
    await waitFor(() => {
      expect(one.result.current.isIdle || one.result.current.isPending).toBe(false);
      expect(two.result.current.isIdle || two.result.current.isPending).toBe(false);
    });
    expect([one.result.current.isSuccess, two.result.current.isSuccess].filter(Boolean)).toHaveLength(1);
    expect(one.result.current.error ?? two.result.current.error).toBeInstanceOf(BookingAlreadyHandledError);
    expect(db.status).toBe("confirmed");
    expect(db.notifications).toHaveLength(1);
    expect(db.invoke.mock.calls).toEqual([CONFIRM_CALL]);
  });

  it("the time is already taken: refused as before, still pending, nothing sent", async () => {
    db.updateError = { message: "The selected time is no longer available" };
    const { result, invalidate } = setup();
    act(() => result.current.mutate("b1"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBe(db.updateError);
    expect(db.status).toBe("pending");
    expect(db.notifications).toHaveLength(0);
    expect(db.invoke).not.toHaveBeenCalled();
    expect(invalidate).not.toHaveBeenCalled();
  });
});
