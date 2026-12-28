// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

/**
 * The walk-in and reschedule time lists are built from the busy slots
 * (["provider-bookings-public", …]), not from the calendar's own query. Every
 * provider action that frees or changes a booking must refresh them, or the
 * list keeps showing what was true when the dashboard loaded.
 */

// Every query chain resolves to one row, no error (reject needs a changed row).
const chain = (): unknown =>
  new Proxy(function () {}, {
    get: (_t, prop) =>
      prop === "then"
        ? (resolve: (v: { data: { id: string }[]; error: null }) => unknown) => resolve({ data: [{ id: "b1" }], error: null })
        : chain,
    apply: () => chain(),
  });
vi.mock("@/integrations/supabase/client", () => ({ supabase: { from: () => chain() } }));
vi.mock("@/integrations/supabase/packageTypes", () => ({ pkgFrom: () => chain() }));
vi.mock("./useProviderProfile", () => ({ useProviderProfile: () => ({ profile: { id: "pp" } }) }));
vi.mock("@/lib/whatsappConfirm", () => ({
  notifyBookingConfirmed: vi.fn(),
  notifyBookingCancelled: vi.fn(),
  notifyBookingsCancelled: vi.fn(),
  notifyBookingDeclined: vi.fn(),
  notifyBookingRescheduled: vi.fn(),
}));

const hooks = await import("./useProviderBookings");

function setup() {
  const client = new QueryClient();
  const invalidated: unknown[] = [];
  const original = client.invalidateQueries.bind(client);
  client.invalidateQueries = ((filters: { queryKey?: unknown }) => {
    invalidated.push(filters?.queryKey);
    return original(filters as never);
  }) as typeof client.invalidateQueries;
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return { invalidated, wrapper };
}

describe("provider booking actions refresh the busy slots", () => {
  it.each([
    ["cancel", () => hooks.useCancelBooking(), "b1"],
    ["cancel a group class", () => hooks.useCancelGroupClass(), ["b1", "b2"]],
    ["delete", () => hooks.useDeleteBooking(), "b1"],
    ["approve", () => hooks.useApproveBooking(), "b1"],
    ["reject", () => hooks.useRejectBooking(), "b1"],
    ["reschedule", () => hooks.useRescheduleBooking(), { bookingId: "b1", newDate: "2026-12-20", newTime: "10:00" }],
  ] as const)("%s", async (_name, useHook, variables) => {
    const { invalidated, wrapper } = setup();
    const { result } = renderHook(() => useHook(), { wrapper });
    (result.current.mutate as (v: unknown) => void)(variables);
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(invalidated).toContainEqual(["provider-bookings-enriched"]);
    expect(invalidated).toContainEqual(["provider-bookings-public"]);
  });
});
