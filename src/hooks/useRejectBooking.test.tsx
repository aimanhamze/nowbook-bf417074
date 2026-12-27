// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

/**
 * Rejecting a request: the booking changes only while it is still pending, and
 * the customer is told (bell + "declined" WhatsApp) only when it did change.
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
        if (db.updateError) return { data: null, error: db.updateError };
        if ("status" in filters && filters.status !== db.status) return { data: [], error: null };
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

const { useRejectBooking, BookingAlreadyHandledError } = await import("./useProviderBookings");

function setup() {
  const client = new QueryClient();
  const invalidate = vi.spyOn(client, "invalidateQueries");
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  const { result } = renderHook(() => useRejectBooking(), { wrapper });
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

describe("useRejectBooking", () => {
  it("a pending booking: cancelled, one bell row, one declined WhatsApp", async () => {
    const { result } = setup();
    act(() => result.current.mutate("b1"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(db.status).toBe("cancelled");
    expect(db.notifications).toHaveLength(1);
    expect(db.invoke.mock.calls).toEqual([
      ["whatsapp-booking-confirm", { body: { booking_id: "b1", kind: "booking_declined" } }],
    ]);
  });

  it.each(["confirmed", "cancelled"])("already %s: unchanged, nothing sent, lists refreshed", async (status) => {
    db.status = status;
    const { result, invalidate } = setup();
    act(() => result.current.mutate("b1"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).toBeInstanceOf(BookingAlreadyHandledError);
    expect(db.status).toBe(status);
    expect(db.notifications).toHaveLength(0);
    expect(db.invoke).not.toHaveBeenCalled();
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["provider-bookings-enriched"] });
    expect(invalidate).toHaveBeenCalledWith({ queryKey: ["provider-bookings-public"] });
  });

  it("a database error is not reported as already handled, and sends nothing", async () => {
    db.updateError = { message: "boom" };
    const { result } = setup();
    act(() => result.current.mutate("b1"));
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(result.current.error).not.toBeInstanceOf(BookingAlreadyHandledError);
    expect(db.notifications).toHaveLength(0);
    expect(db.invoke).not.toHaveBeenCalled();
  });

  it.each([
    ["returns an error", () => Promise.resolve({ error: { message: "down" } })],
    ["throws", () => Promise.reject(new Error("down"))],
    ["never answers", () => new Promise(() => {})],
  ])("WhatsApp %s: the rejection still succeeds", async (_name, invoke) => {
    db.invoke.mockImplementation(invoke);
    const { result } = setup();
    act(() => result.current.mutate("b1"));
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(db.status).toBe("cancelled");
    expect(db.notifications).toHaveLength(1);
  });
});
