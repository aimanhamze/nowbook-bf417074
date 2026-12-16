// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import type { ProviderCustomer } from "@/hooks/useProviderCustomers";

/**
 * NewBookingSheet's two ways in.
 *
 *   THE CALENDAR (no new props) — must be exactly what it was: the sheet
 *   renders its own "new booking" button, opens from it, starts with NO
 *   customer, and closes itself after creating.
 *
 *   THE CLIENT CARD (open / onOpenChange / presetCustomer) — no button of its
 *   own, opened by the caller, the customer already set, and every close
 *   reported to the caller.
 *
 * Both must write the SAME booking for the same customer: a walk-in
 * (user_id NULL) carrying the name and phone as text. The last test walks
 * both flows end to end and compares the two inserts.
 */

// jsdom has no element scrolling; the sheet resets its step body's scroll.
Element.prototype.scrollTo = () => {};

const inserted: Record<string, unknown>[] = [];
const invalidated: unknown[] = [];
/** Errors the next inserts answer with, in order; empty = the insert succeeds. */
const insertErrors: { code: string; message: string }[] = [];
/** What get_provider_busy_slots answers with. The sheet's day is always today. */
let busyRows: Record<string, unknown>[] = [];
const publicServices = [{ id: "svc-1", duration: 30, service_type: "private", max_capacity: 1, latest_start_time: null, is_parallel: false }];
const todayKey = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};
const busy = (time: string, extra: Record<string, unknown> = {}) => ({
  booking_date: todayKey(), booking_time: time, service_ids: ["svc-1"], staff_id: null, duration_override: null, ...extra,
});

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    from: (table: string) => ({
      insert: (payload: Record<string, unknown>) => {
        inserted.push({ table, ...payload });
        const error = insertErrors.shift() ?? null;
        return {
          select: () => ({
            single: () => Promise.resolve(error ? { data: null, error } : { data: { id: "new-booking" }, error: null }),
          }),
        };
      },
      // provider_services, read by the typed-time check.
      select: () => ({ eq: () => Promise.resolve({ data: publicServices, error: null }) }),
    }),
    // get_provider_busy_slots, read by the typed-time check.
    rpc: () => ({ range: () => Promise.resolve({ data: busyRows, error: null }) }),
  },
}));
vi.mock("@/contexts/LangContext", () => ({ useLang: () => ({ lang: "he", t: (k: string) => k, isRtl: true }) }));
vi.mock("@/hooks/useProviderProfile", () => ({
  useProviderProfile: () => ({
    profile: {
      id: "pp", category: "barber", staff_enabled: false, booking_window_days: 14, whatsapp_confirm_enabled: false,
    },
  }),
}));
vi.mock("@/hooks/useProviderServices", () => ({
  useProviderServices: () => ({
    services: [
      { id: "svc-1", name: "Cut", price: 120, duration: 30, is_active: true, service_type: "private", max_capacity: 1 },
    ],
  }),
}));
vi.mock("@/hooks/useProviderStaff", () => ({
  useProviderActiveStaff: () => ({ activeStaff: [], isLoading: false }),
  useProviderStaffAssignments: () => ({ servicesByStaff: new Map(), isLoading: false }),
}));
vi.mock("@/hooks/useAllProviders", () => ({
  useRealAvailability: () => ({
    getAvailableSlots: () => ["10:00", "10:30"],
    getGroupSlotsWithCapacity: () => [],
    resolveDayWindows: () => null,
  }),
}));
const openWindow = { start: "09:00", end: "18:00", start_time: "09:00", end_time: "18:00" };
vi.mock("@/hooks/useResolvedDayWindow", () => ({
  useResolvedDayWindow: () => ({
    resolveShopWindow: () => openWindow,
    resolveWindow: () => openWindow,
    staffHasOwnHours: false,
  }),
}));
vi.mock("@/hooks/useRecurringSeries", () => ({
  useCreateRecurringSeries: () => ({ mutateAsync: vi.fn() }),
  useSeriesPreview: () => ({ availableKeys: [], preview: [], isLoading: false, isError: false }),
}));
vi.mock("@/hooks/useKeyboardOpen", () => ({ useVisualKeyboardUp: () => false, isTextEntry: () => false }));
vi.mock("@/lib/whatsappConfirm", () => ({ notifyBookingConfirmed: vi.fn() }));
vi.mock("@/components/branch/BranchSuffix", () => ({ BranchSuffix: () => null }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The real month grid is react-day-picker; what matters here is that a day
// gets chosen through the sheet's own onSelectDay.
vi.mock("@/components/booking/BookingMonthCalendar", () => ({
  BookingMonthCalendar: ({ onSelectDay, fromDate }: { onSelectDay: (d: Date) => void; fromDate: Date }) => (
    <button type="button" onClick={() => onSelectDay(fromDate)}>pick-day</button>
  ),
}));
// Steps swap inside AnimatePresence mode="wait"; without real animation frames
// the next step would never mount.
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

let customers: ProviderCustomer[] = [];
vi.mock("@/hooks/useProviderCustomers", () => ({
  useProviderCustomers: () => ({ data: customers, isLoading: false }),
}));

const { NewBookingSheet } = await import("./NewBookingSheet");

const DANA: ProviderCustomer = {
  key: "u:acc-1", name: "Dana Cohen", phone: "050-1234567", bookingCount: 3, lastVisit: "2026-11-02", registered: true,
  visits: 3, firstVisit: "2026-09-01", lastPastVisit: "2026-11-02", nextBooking: null, cancelled: 0, bookedValue: 300,
};

function renderSheet(ui: ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const original = client.invalidateQueries.bind(client);
  client.invalidateQueries = ((filters: { queryKey?: unknown }) => {
    invalidated.push(filters?.queryKey);
    return original(filters as never);
  }) as typeof client.invalidateQueries;
  return render(<QueryClientProvider client={client}>{ui}</QueryClientProvider>);
}

/** Service → day → time → the customer step. */
function walkToCustomerStep() {
  fireEvent.click(screen.getByText("Cut"));
  fireEvent.click(screen.getByRole("button", { name: "continue" }));
  fireEvent.click(screen.getByRole("button", { name: "pick-day" }));
  fireEvent.click(screen.getByRole("button", { name: "10:00" }));
  fireEvent.click(screen.getByRole("button", { name: "continue" }));
}

const createButton = () => screen.getByRole("button", { name: "walkInCreate" });

beforeEach(() => {
  inserted.length = 0;
  invalidated.length = 0;
  insertErrors.length = 0;
  busyRows = [];
  customers = [DANA];
});

describe("NewBookingSheet — from the calendar (no new props)", () => {
  it("renders its own button, closed; the button opens the sheet on step 1", () => {
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.getByText("Cut")).toBeTruthy();
  });

  it("the customer step starts EMPTY: the search, no customer, Create disabled", () => {
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
    walkToCustomerStep();
    expect(screen.getByRole("searchbox")).toBeTruthy();
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText("Dana Cohen")).toBeNull();
    expect((createButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it("creating closes the sheet by itself and refreshes the bookings", async () => {
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
    walkToCustomerStep();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dana" } });
    fireEvent.click(screen.getByText("Dana Cohen"));
    await act(async () => {
      fireEvent.click(createButton());
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(inserted).toHaveLength(1);
    expect(invalidated).toContainEqual(["provider-bookings-enriched", "pp"]);
    // Its button is still there for the next booking.
    expect(screen.getByRole("button", { name: "newBookingBtn" })).toBeTruthy();
  });

  it("reopening starts clean again — the last customer is not remembered", async () => {
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
    walkToCustomerStep();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dana" } });
    fireEvent.click(screen.getByText("Dana Cohen"));
    await act(async () => {
      fireEvent.click(createButton());
    });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
    walkToCustomerStep();
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("");
    expect(screen.queryByText("Dana Cohen")).toBeNull();
  });
});

describe("NewBookingSheet — controlled, with a preset customer (the client card)", () => {
  const preset = { name: "Dana Cohen", phone: "050-1234567" };

  it("renders no button of its own, and nothing while closed", () => {
    renderSheet(<NewBookingSheet selectedDate={new Date()} open={false} onOpenChange={() => {}} presetCustomer={preset} />);
    expect(screen.queryByRole("button", { name: "newBookingBtn" })).toBeNull();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("open → the same step 1, still no button; the customer step arrives with the customer set", () => {
    renderSheet(<NewBookingSheet selectedDate={new Date()} open onOpenChange={() => {}} presetCustomer={preset} />);
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "newBookingBtn" })).toBeNull();
    walkToCustomerStep();
    expect(screen.queryByRole("searchbox")).toBeNull();
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByText("Dana Cohen")).toBeTruthy();
    expect(within(dialog).getByText("050-1234567")).toBeTruthy();
    expect((createButton() as HTMLButtonElement).disabled).toBe(false);
  });

  it("the provider can still change the preset customer", () => {
    renderSheet(<NewBookingSheet selectedDate={new Date()} open onOpenChange={() => {}} presetCustomer={preset} />);
    walkToCustomerStep();
    fireEvent.click(screen.getByRole("button", { name: "nbChange" }));
    expect(screen.getByRole("searchbox")).toBeTruthy();
    expect((createButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it("a preset with a phone but no name arrives as the search text, not as a customer", () => {
    renderSheet(
      <NewBookingSheet selectedDate={new Date()} open onOpenChange={() => {}} presetCustomer={{ name: "", phone: "050-1234567" }} />,
    );
    walkToCustomerStep();
    expect((screen.getByRole("searchbox") as HTMLInputElement).value).toBe("050-1234567");
    expect((createButton() as HTMLButtonElement).disabled).toBe(true);
  });

  it("creating reports the close to the caller and refreshes the bookings (the card's own key is under it)", async () => {
    const onOpenChange = vi.fn();
    renderSheet(<NewBookingSheet selectedDate={new Date()} open onOpenChange={onOpenChange} presetCustomer={preset} />);
    walkToCustomerStep();
    await act(async () => {
      fireEvent.click(createButton());
    });
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(inserted).toHaveLength(1);
    expect(invalidated).toContainEqual(["provider-bookings-enriched", "pp"]);
  });

  it("each opening takes the preset afresh", () => {
    const { rerender } = renderSheet(
      <NewBookingSheet selectedDate={new Date()} open onOpenChange={() => {}} presetCustomer={preset} />,
    );
    walkToCustomerStep();
    fireEvent.click(screen.getByRole("button", { name: "nbChange" }));
    const client = new QueryClient();
    rerender(
      <QueryClientProvider client={client}>
        <NewBookingSheet selectedDate={new Date()} open={false} onOpenChange={() => {}} presetCustomer={preset} />
      </QueryClientProvider>,
    );
    rerender(
      <QueryClientProvider client={client}>
        <NewBookingSheet selectedDate={new Date()} open onOpenChange={() => {}} presetCustomer={preset} />
      </QueryClientProvider>,
    );
    walkToCustomerStep();
    expect(within(screen.getByRole("dialog")).getByText("Dana Cohen")).toBeTruthy();
  });
});

describe("NewBookingSheet — both ways in write the same booking", () => {
  it("a customer picked in the calendar flow and the same customer preset produce identical inserts", async () => {
    const first = renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
    walkToCustomerStep();
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dana" } });
    fireEvent.click(screen.getByText("Dana Cohen"));
    await act(async () => {
      fireEvent.click(createButton());
    });
    await waitFor(() => expect(inserted).toHaveLength(1));
    first.unmount();

    renderSheet(
      <NewBookingSheet
        selectedDate={new Date()}
        open
        onOpenChange={() => {}}
        presetCustomer={{ name: "Dana Cohen", phone: "050-1234567" }}
      />,
    );
    walkToCustomerStep();
    await act(async () => {
      fireEvent.click(createButton());
    });
    await waitFor(() => expect(inserted).toHaveLength(2));

    expect(inserted[1]).toEqual(inserted[0]);
    // And it is the walk-in it always was: no account on the row.
    expect(inserted[0]).toMatchObject({
      table: "bookings",
      user_id: null,
      provider_id: "pp",
      service_ids: ["svc-1"],
      booking_time: "10:00",
      total_price: 120,
      status: "confirmed",
      customer_name: "Dana Cohen",
      customer_phone: "050-1234567",
      guest_notes: null,
      whatsapp_consent: false,
      staff_id: null,
    });
  });
});

describe("NewBookingSheet — a refused save", () => {
  const pickDanaAndCreate = async () => {
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dana" } });
    fireEvent.click(screen.getByText("Dana Cohen"));
    await act(async () => {
      fireEvent.click(createButton());
    });
  };

  it.each([
    { code: "23505", message: "DUPLICATE_SERVICE_BOOKING" },
    { code: "23505", message: "BOOKING_CONFLICT" },
    { code: "P0001", message: "GROUP_CLASS_FULL" },
  ])("$message: back to the time step with no time chosen, everything else kept", async (error) => {
    insertErrors.push(error);
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
    walkToCustomerStep();
    await pickDanaAndCreate();

    // The time step again, the sheet still open, the busy slots re-read.
    await waitFor(() => expect(screen.getByRole("button", { name: "10:30" })).toBeTruthy());
    expect(screen.getByRole("dialog")).toBeTruthy();
    expect(invalidated).toContainEqual(["provider-bookings-public", "pp"]);
    // No Create here, and Continue waits for a new time.
    expect(screen.queryByRole("button", { name: "walkInCreate" })).toBeNull();
    expect((screen.getByRole("button", { name: "continue" }) as HTMLButtonElement).disabled).toBe(true);
    expect(inserted).toHaveLength(1);

    // A new time: the customer is still there, and the second save carries it.
    fireEvent.click(screen.getByRole("button", { name: "10:30" }));
    fireEvent.click(screen.getByRole("button", { name: "continue" }));
    expect(within(screen.getByRole("dialog")).getByText("Dana Cohen")).toBeTruthy();
    await act(async () => {
      fireEvent.click(createButton());
    });
    await waitFor(() => expect(inserted).toHaveLength(2));
    expect(inserted[0]).toMatchObject({ booking_time: "10:00" });
    expect(inserted[1]).toMatchObject({
      booking_time: "10:30",
      service_ids: ["svc-1"],
      booking_date: inserted[0].booking_date,
      customer_name: "Dana Cohen",
      customer_phone: "050-1234567",
    });
  });

  it("a typed \"other time\" is cleared too", async () => {
    insertErrors.push({ code: "23505", message: "BOOKING_CONFLICT" });
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
    fireEvent.click(screen.getByText("Cut"));
    fireEvent.click(screen.getByRole("button", { name: "continue" }));
    fireEvent.click(screen.getByRole("button", { name: "pick-day" }));
    fireEvent.click(screen.getByRole("button", { name: "walkInOtherTime" }));
    fireEvent.change(screen.getByLabelText("walkInManualTimeLabel"), { target: { value: "13:40" } });
    fireEvent.click(screen.getByRole("button", { name: "continue" }));
    await pickDanaAndCreate();

    await waitFor(() => expect(screen.getByLabelText("walkInManualTimeLabel")).toBeTruthy());
    expect(inserted[0]).toMatchObject({ booking_time: "13:40" });
    expect((screen.getByLabelText("walkInManualTimeLabel") as HTMLInputElement).value).toBe("");
    expect((screen.getByRole("button", { name: "continue" }) as HTMLButtonElement).disabled).toBe(true);
  });

  it("any other error: the sheet stays on the customer step, as before", async () => {
    insertErrors.push({ code: "42501", message: "new row violates row-level security policy" });
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
    walkToCustomerStep();
    await pickDanaAndCreate();

    await waitFor(() => expect(inserted).toHaveLength(1));
    expect(within(screen.getByRole("dialog")).getByText("Dana Cohen")).toBeTruthy();
    expect((createButton() as HTMLButtonElement).disabled).toBe(false);
  });
});

describe("NewBookingSheet — fresh times", () => {
  it("re-reads the busy slots every time it opens, not while closed", () => {
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    const busy = () => invalidated.filter((k) => JSON.stringify(k) === JSON.stringify(["provider-bookings-public", "pp"]));
    expect(busy()).toHaveLength(0);
    fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
    expect(busy()).toHaveLength(1);
    fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(busy()).toHaveLength(1);
    fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
    expect(busy()).toHaveLength(2);
  });
});

describe("NewBookingSheet — a typed time that overlaps a booking", () => {
  /** Service → day → the time step, with the "other time" field open. */
  const walkToTypedTime = () => {
    fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
    fireEvent.click(screen.getByText("Cut"));
    fireEvent.click(screen.getByRole("button", { name: "continue" }));
    fireEvent.click(screen.getByRole("button", { name: "pick-day" }));
    fireEvent.click(screen.getByRole("button", { name: "walkInOtherTime" }));
  };
  const field = () => screen.getByLabelText("walkInManualTimeLabel") as HTMLInputElement;
  const type = (value: string) => fireEvent.change(field(), { target: { value } });
  const continueButton = () => screen.getByRole("button", { name: "continue" }) as HTMLButtonElement;
  const note = () => document.getElementById("walkin-manual-time-overlap");

  it("says which booking is in the way and closes Continue until the time changes", async () => {
    busyRows = [busy("14:15")]; // 14:15–14:45
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    walkToTypedTime();
    type("14:30");

    await waitFor(() => expect(note()).toBeTruthy());
    // The sentence around the range (the mock t() returns the key), and the
    // range itself isolated left to right.
    expect(note()!.getAttribute("aria-live")).toBe("polite");
    const range = note()!.querySelector("bdi");
    expect(range?.getAttribute("dir")).toBe("ltr");
    expect(range?.textContent).toBe("14:15–14:45");
    expect(field().getAttribute("aria-invalid")).toBe("true");
    expect(field().getAttribute("aria-describedby")).toBe("walkin-manual-time-overlap");
    expect(continueButton().disabled).toBe(true);

    // A free time: the message goes, Continue opens.
    type("14:45");
    expect(note()).toBeNull();
    expect(field().getAttribute("aria-invalid")).toBeNull();
    expect(continueButton().disabled).toBe(false);
  });

  it("a half-typed time shows nothing", async () => {
    busyRows = [busy("14:15")];
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    walkToTypedTime();
    type("14:30");
    await waitFor(() => expect(note()).toBeTruthy());
    type("");
    expect(note()).toBeNull();
    expect(continueButton().disabled).toBe(true); // no time at all
  });

  it("off the grid and outside the hours stay allowed", async () => {
    busyRows = [busy("14:15")];
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    walkToTypedTime();
    type("14:30");
    await waitFor(() => expect(note()).toBeTruthy()); // the busy data is here
    for (const free of ["13:07", "23:40", "05:00"]) {
      type(free);
      expect(note()).toBeNull();
      expect(continueButton().disabled).toBe(false);
    }
  });

  it("a time picked from the list is not checked", async () => {
    busyRows = [busy("10:00"), busy("14:15")];
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    walkToTypedTime();
    type("14:30");
    await waitFor(() => expect(note()).toBeTruthy());
    // The (mocked) list offers 10:00 although a booking sits there.
    fireEvent.click(screen.getByRole("button", { name: "10:00" }));
    expect(note()).toBeNull();
    expect(continueButton().disabled).toBe(false);
  });

  it("another staff lane and a class booking do not block", async () => {
    busyRows = [busy("14:15", { staff_id: "staff-a" }), busy("16:00", { service_ids: [] })];
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    walkToTypedTime();
    type("14:30");
    // Give the busy data time to arrive, then: still nothing.
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(note()).toBeNull();
    type("16:10");
    expect(note()).toBeNull();
    expect(continueButton().disabled).toBe(false);
  });

  it("blocked later, on the customer step: Create goes back to the time step and sends nothing", async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <NewBookingSheet selectedDate={new Date()} />
      </QueryClientProvider>,
    );
    walkToTypedTime();
    type("14:30");
    fireEvent.click(continueButton());
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "dana" } });
    fireEvent.click(screen.getByText("Dana Cohen"));
    expect((createButton() as HTMLButtonElement).disabled).toBe(false);

    // The first read of the busy slots (nothing booked) has landed.
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });

    // Somebody books 14:15 meanwhile, and the busy slots are re-read.
    busyRows = [busy("14:15")];
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["provider-bookings-public", "pp"] });
      // React Query hands the new rows to the sheet on its next tick.
      await new Promise((r) => setTimeout(r, 20));
    });
    await act(async () => {
      fireEvent.click(createButton());
    });

    expect(inserted).toHaveLength(0);
    await waitFor(() => expect(note()).toBeTruthy());
    expect(field().value).toBe("14:30"); // kept, so the provider sees what clashed
    expect(note()!.querySelector("bdi")?.textContent).toBe("14:15–14:45");
    expect(continueButton().disabled).toBe(true);
  });
});

// Shared by the layout tests below (the same helpers as the block above).
const walkToTypedTime = () => {
  fireEvent.click(screen.getByRole("button", { name: "newBookingBtn" }));
  fireEvent.click(screen.getByText("Cut"));
  fireEvent.click(screen.getByRole("button", { name: "continue" }));
  fireEvent.click(screen.getByRole("button", { name: "pick-day" }));
  fireEvent.click(screen.getByRole("button", { name: "walkInOtherTime" }));
};
const field = () => screen.getByLabelText("walkInManualTimeLabel") as HTMLInputElement;
const type = (value: string) => fireEvent.change(field(), { target: { value } });
const note = () => document.getElementById("walkin-manual-time-overlap");

describe("NewBookingSheet — where the overlap message sits", () => {
  it("replaces the grey hint under the field, with a red border and an icon at the start of the line", async () => {
    busyRows = [busy("14:15"), busy("16:00"), busy("20:00")];
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    walkToTypedTime();
    expect(screen.getByText("walkInManualTimeHint")).toBeTruthy();
    expect(field().className).not.toContain("border-destructive");
    type("14:30");
    await waitFor(() => expect(note()).toBeTruthy());

    expect(screen.queryByText("walkInManualTimeHint")).toBeNull();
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
    expect(screen.getByText("walkInManualTimeHint")).toBeTruthy();
    expect(field().className).not.toContain("border-destructive");
  });

  it("scrolls into view when the message appears or names another booking, not on every keystroke", async () => {
    const scrollIntoView = vi.fn();
    Element.prototype.scrollIntoView = scrollIntoView;
    try {
      busyRows = [busy("14:15"), busy("16:00"), busy("20:00")];
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    walkToTypedTime();
      type("14:30");
      await waitFor(() => expect(note()).toBeTruthy());
      expect(scrollIntoView).toHaveBeenCalledTimes(1);
      expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest", inline: "nearest", behavior: "smooth" });
      expect(scrollIntoView.mock.instances[0]).toBe(note());

      type("14:20"); // still the same booking in the way
      expect(note()).toBeTruthy();
      expect(scrollIntoView).toHaveBeenCalledTimes(1);

      type("16:10"); // a different booking
      expect(note()!.querySelector("bdi")?.textContent).toBe("16:00–16:30");
      expect(scrollIntoView).toHaveBeenCalledTimes(2);

      type("15:00"); // gone …
      expect(note()).toBeNull();
      type("14:30"); // … and back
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
      busyRows = [busy("14:15"), busy("16:00"), busy("20:00")];
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    walkToTypedTime();
      type("14:30");
      await waitFor(() => expect(note()).toBeTruthy());
      expect(scrollIntoView).toHaveBeenLastCalledWith({ block: "nearest", inline: "nearest", behavior: "auto" });
    } finally {
      window.matchMedia = matchMedia;
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
  });

  it("with the out-of-hours note too: red first, directly under the field, amber below it", async () => {
    busyRows = [busy("20:00")];
    renderSheet(<NewBookingSheet selectedDate={new Date()} />);
    walkToTypedTime();
    type("20:10");
    await waitFor(() => expect(note()).toBeTruthy());
    const amber = screen.getByText("walkInManualOutOfHours");
    expect(field().nextElementSibling).toBe(note());
    expect(note()!.nextElementSibling).toBe(amber);
  });
});
