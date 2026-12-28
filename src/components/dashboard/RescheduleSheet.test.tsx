// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { BookingChangedError } from "@/lib/bookingWriteError";
import type { EnrichedBooking } from "@/hooks/useProviderBookings";

/**
 * RescheduleSheet's "other time" field: a typed time that overlaps ANOTHER
 * booking is said under the field and closes Confirm; the booking being moved
 * never blocks itself; and the busy slots are re-read on every open.
 */

Element.prototype.scrollTo = () => {};

const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const busy = (time: string, extra: Record<string, unknown> = {}) => ({
  booking_date: todayKey(), booking_time: time, service_ids: ["svc-1"], staff_id: null, duration_override: null, ...extra,
});
let busyRows: Record<string, unknown>[] = [];
const publicServices = [{ id: "svc-1", duration: 30, service_type: "private", max_capacity: 1, latest_start_time: null, is_parallel: false }];
const invalidated: unknown[] = [];
const mutate = vi.fn();

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: () => ({ select: () => ({ eq: () => Promise.resolve({ data: publicServices, error: null }) }) }),
    rpc: () => ({ range: () => Promise.resolve({ data: busyRows, error: null }) }),
  },
}));
vi.mock("@/contexts/LangContext", () => ({ useLang: () => ({ lang: "he", t: (k: string) => k, isRtl: true }) }));
vi.mock("@/hooks/useProviderProfile", () => ({
  useProviderProfile: () => ({ profile: { id: "pp", booking_window_days: 14 } }),
}));
vi.mock("@/hooks/useProviderServices", () => ({
  useProviderServices: () => ({
    services: [{ id: "svc-1", name: "Cut", price: 120, duration: 30, is_active: true, service_type: "private", max_capacity: 1 }],
  }),
}));
vi.mock("@/hooks/useAllProviders", () => ({
  useRealAvailability: () => ({
    // The real list would hide the booking's own slot; so does this one.
    getAvailableSlots: () => ["10:00", "10:30"],
    getGroupSlotsWithCapacity: () => [],
    isLoading: false,
  }),
}));
const openWindow = { start_time: "09:00", end_time: "18:00" };
vi.mock("@/hooks/useResolvedDayWindow", () => ({
  useResolvedDayWindow: () => ({
    resolveShopWindow: () => openWindow,
    resolveWindow: () => openWindow,
    staffHasOwnHours: false,
    isLoading: false,
  }),
}));
vi.mock("@/hooks/useProviderBookings", () => ({
  useRescheduleBooking: () => ({ mutate, isPending: false }),
}));
vi.mock("@/components/branch/BranchSuffix", () => ({ BranchSuffix: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/components/booking/BookingMonthCalendar", () => ({
  BookingMonthCalendar: ({ onSelectDay, fromDate }: { onSelectDay: (d: Date) => void; fromDate: Date }) => (
    <button type="button" onClick={() => onSelectDay(fromDate)}>pick-day</button>
  ),
}));
vi.mock("framer-motion", () => {
  // ONE stand-in component, the same on every render: a new one per render
  // would remount everything inside a motion element on each keystroke, which
  // the real library never does.
  const Plain = ({ children, className, onClick }: { children?: ReactNode; className?: string; onClick?: () => void }) => (
    <div className={className} onClick={onClick}>{children}</div>
  );
  return {
    AnimatePresence: ({ children }: { children: ReactNode }) => <>{children}</>,
    motion: new Proxy({}, { get: () => Plain }),
  };
});

const { toast } = await import("sonner");
const { RescheduleSheet } = await import("./RescheduleSheet");

/** The booking being moved: today 14:15–14:45, no staff member. */
const booking = (over: Partial<EnrichedBooking> = {}): EnrichedBooking =>
  ({
    id: "b1", user_id: null, provider_id: "pp", service_ids: ["svc-1"], booking_date: todayKey(), booking_time: "14:15",
    total_price: 120, status: "confirmed", customer_name: "Dana Cohen", customer_phone: "050-1234567",
    service_names: ["Cut"], staff_id: null, staff_name: null, duration_override: null, ...over,
  }) as EnrichedBooking;

function openSheet(b: EnrichedBooking = booking()) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const original = client.invalidateQueries.bind(client);
  client.invalidateQueries = ((filters: { queryKey?: unknown }) => {
    invalidated.push(filters?.queryKey);
    return original(filters as never);
  }) as typeof client.invalidateQueries;
  render(
    <QueryClientProvider client={client}>
      <RescheduleSheet booking={b} trigger={<button type="button">open-reschedule</button>} />
    </QueryClientProvider>,
  );
  fireEvent.click(screen.getByRole("button", { name: "open-reschedule" }));
}
const toTypedTime = () => {
  fireEvent.click(screen.getByRole("button", { name: "pick-day" }));
  fireEvent.click(screen.getByRole("button", { name: "rescheduleOtherTime" }));
};
const field = () => screen.getByLabelText("rescheduleManualTimeLabel") as HTMLInputElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const confirmButton = () => screen.getByRole("button", { name: "confirmReschedule" }) as HTMLButtonElement;
const note = () => document.getElementById("reschedule-manual-time-overlap");

beforeEach(() => {
  busyRows = [busy("14:15"), busy("16:00")]; // the booking itself + another one
  invalidated.length = 0;
  mutate.mockClear();
});

describe("RescheduleSheet — a typed time that overlaps a booking", () => {
  it("another booking in the way: the message, and Confirm closed until the time changes", async () => {
    openSheet();
    toTypedTime();
    type("16:10");

    await waitFor(() => expect(note()).toBeTruthy());
    expect(note()!.getAttribute("aria-live")).toBe("polite");
    const range = note()!.querySelector("bdi");
    expect(range?.getAttribute("dir")).toBe("ltr");
    expect(range?.textContent).toBe("16:00–16:30");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(confirmButton().disabled).toBe(true);
    fireEvent.click(confirmButton());
    expect(mutate).not.toHaveBeenCalled();

    type("16:30");
    expect(note()).toBeNull();
    expect(confirmButton().disabled).toBe(false);
    fireEvent.click(confirmButton());
    expect(mutate).toHaveBeenCalledWith(
      { bookingId: "b1", newDate: todayKey(), newTime: "16:30" },
      expect.anything(),
    );
  });

  it("the booking can be shifted inside its own slot", async () => {
    openSheet();
    toTypedTime();
    type("16:10");
    await waitFor(() => expect(note()).toBeTruthy()); // the busy data is here
    type("14:30");
    expect(note()).toBeNull();
    expect(confirmButton().disabled).toBe(false);
  });

  it("a second, identical booking at the same time still blocks", async () => {
    busyRows = [busy("14:15"), busy("14:15")];
    openSheet();
    toTypedTime();
    type("14:30");
    await waitFor(() => expect(note()).toBeTruthy());
    expect(note()!.querySelector("bdi")?.textContent).toBe("14:15–14:45");
  });

  it("a custom length moves with the booking", async () => {
    busyRows = [busy("14:15", { duration_override: 60 }), busy("16:00")];
    openSheet(booking({ duration_override: 60 }));
    toTypedTime();
    type("15:10"); // 15:10–16:10 runs into 16:00
    await waitFor(() => expect(note()).toBeTruthy());
    expect(note()!.querySelector("bdi")?.textContent).toBe("16:00–16:30");
    type("15:00"); // 15:00–16:00 only touches it
    expect(note()).toBeNull();
  });

  it("off the grid and outside the hours stay allowed; a listed time is not checked", async () => {
    busyRows = [busy("14:15"), busy("16:00"), busy("10:00")];
    openSheet();
    toTypedTime();
    type("16:10");
    await waitFor(() => expect(note()).toBeTruthy());
    for (const free of ["13:07", "23:40"]) {
      type(free);
      expect(note()).toBeNull();
      expect(confirmButton().disabled).toBe(false);
    }
    type("16:10");
    expect(note()).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "10:00" }));
    expect(note()).toBeNull();
    expect(confirmButton().disabled).toBe(false);
  });

  it("only the booking's own staff lane counts", async () => {
    busyRows = [busy("14:15", { staff_id: "staff-a" }), busy("16:00"), busy("17:00", { staff_id: "staff-a" })];
    openSheet(booking({ staff_id: "staff-a", staff_name: "Avi" }));
    toTypedTime();
    type("17:10");
    await waitFor(() => expect(note()).toBeTruthy());
    type("16:10"); // a booking with no staff member: another lane
    expect(note()).toBeNull();
  });
});

describe("RescheduleSheet — a refused move", () => {
  it.each([
    ["changed elsewhere", new BookingChangedError(), "rescheduleBookingChanged", true],
    ["time taken", { code: "23505", message: "BOOKING_CONFLICT" }, null, false],
    ["anything else", new Error("boom"), "walkInFailed", false],
  ])("%s: its own message", async (_name, err, key, closes) => {
    vi.mocked(toast.error).mockClear();
    openSheet();
    toTypedTime();
    type("11:00");
    fireEvent.click(confirmButton());
    act(() => mutate.mock.calls[0][1].onError(err));
    const shown = vi.mocked(toast.error).mock.calls.map((c) => c[0]);
    expect(shown).toHaveLength(1);
    if (key) expect(shown[0]).toBe(key);
    else expect(["walkInFailed", "rescheduleBookingChanged"]).not.toContain(shown[0]);
    await waitFor(() => expect(screen.queryByRole("button", { name: "confirmReschedule" }) === null).toBe(closes));
  });
});

describe("RescheduleSheet — fresh times", () => {
  it("re-reads the busy slots when it opens, not before", async () => {
    const before = invalidated.length;
    openSheet();
    expect(invalidated.slice(before)).toContainEqual(["provider-bookings-public", "pp"]);
    await act(async () => { await new Promise((r) => setTimeout(r, 0)); });
  });
});

describe("RescheduleSheet — where the overlap message sits", () => {
  it("replaces the grey hint under the field, with a red border and an icon at the start of the line", async () => {
    busyRows = [busy("14:15"), busy("16:00"), busy("17:00"), busy("20:00")];
    openSheet();
    toTypedTime();
    expect(screen.getByText("rescheduleManualTimeHint")).toBeTruthy();
    expect(field().className).not.toContain("border-destructive");
    type("16:10");
    await waitFor(() => expect(note()).toBeTruthy());

    expect(screen.queryByText("rescheduleManualTimeHint")).toBeNull();
    // Directly under the field: the very next element.
    expect(field().nextElementSibling).toBe(note());
    expect(field().className).toContain("border-destructive");
    expect(field().className).toContain("focus-visible:ring-destructive");
    expect(field().className).not.toContain("focus-visible:ring-ring");
    // The icon is the first thing in the line, so it leads in every direction.
    expect(note()!.firstElementChild?.tagName.toLowerCase()).toBe("svg");
    expect(note()!.firstElementChild?.getAttribute("aria-hidden")).toBe("true");
    expect(note()!.getAttribute("aria-live")).toBe("polite");
    expect(field().getAttribute("aria-invalid")).toBe("true");

    type("15:00");
    expect(note()).toBeNull();
    expect(screen.getByText("rescheduleManualTimeHint")).toBeTruthy();
    expect(field().className).not.toContain("border-destructive");
  });

  it("scrolls into view when the message appears or names another booking, not on every keystroke", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      busyRows = [busy("14:15"), busy("16:00"), busy("17:00"), busy("20:00")];
    openSheet();
    toTypedTime();
      type("16:10");
      await waitFor(() => expect(note()).toBeTruthy());
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest", inline: "nearest", behavior: "smooth" });
      expect(scrollIntoView.mock.instances[0]).toBe(note());

      type("16:20"); // still the same booking in the way
      expect(note()).toBeTruthy();
      expect(scrollIntoView).toHaveBeenCalledTimes(1);

      type("17:10"); // a different booking
      expect(note()!.querySelector("bdi")?.textContent).toBe("17:00–17:30");
      expect(scrollIntoView).toHaveBeenCalledTimes(2);

      type("15:00"); // gone …
      expect(note()).toBeNull();
      type("16:10"); // … and back
      expect(scrollIntoView).toHaveBeenCalledTimes(3);
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("no animation when the user prefers reduced motion", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    const matchMedia = window.matchMedia;
    window.matchMedia = ((query: string) => ({ ...matchMedia(query), matches: query.includes("prefers-reduced-motion") })) as typeof window.matchMedia;
    try {
      busyRows = [busy("14:15"), busy("16:00"), busy("17:00"), busy("20:00")];
    openSheet();
    toTypedTime();
      type("16:10");
      await waitFor(() => expect(note()).toBeTruthy());
      expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest", inline: "nearest", behavior: "auto" });
    } finally {
      window.matchMedia = matchMedia;
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("with the out-of-hours note too: red first, directly under the field, amber below it", async () => {
    busyRows = [busy("14:15"), busy("20:00")];
    openSheet();
    toTypedTime();
    type("20:10");
    await waitFor(() => expect(note()).toBeTruthy());
    const amber = screen.getByText("rescheduleManualOutOfHours");
    expect(field().nextElementSibling).toBe(note());
    expect(note()!.nextElementSibling).toBe(amber);
  });
});
