import { describe, it, expect } from "vitest";
import { bookingRefusalMessageKey, classifyBookingWriteError } from "./bookingWriteError";

// A PostgREST error is a plain object, never an Error instance.
const pg = (message: string, code = "P0001") => ({ message, code, details: null, hint: null });

describe("classifyBookingWriteError", () => {
  it.each(["BOOKING_CONFLICT", "DUPLICATE_SERVICE_BOOKING"])("PROD's %s is slot-taken", (name) => {
    expect(classifyBookingWriteError(pg(name))).toBe("slot-taken");
  });

  it("the repo trigger's 23505 is slot-taken, whatever its text", () => {
    expect(classifyBookingWriteError(pg("duplicate key value", "23505"))).toBe("slot-taken");
  });

  it("'no longer available' is slot-taken without the code, in any case", () => {
    expect(classifyBookingWriteError(pg("The selected time is no longer available"))).toBe("slot-taken");
    expect(classifyBookingWriteError(pg("THE SELECTED TIME IS NO LONGER AVAILABLE"))).toBe("slot-taken");
  });

  it.each(["GROUP_CLASS_FULL", "GROUP_CAPACITY_EXCEEDED"])("%s is group-full", (name) => {
    expect(classifyBookingWriteError(pg(name))).toBe("group-full");
  });

  it("group-full wins over the 23505 code", () => {
    expect(classifyBookingWriteError(pg("GROUP_CAPACITY_EXCEEDED", "23505"))).toBe("group-full");
  });

  it.each(["LEAD_TIME_VIOLATION", "DUPLICATE_USER_BOOKING", "RESCHEDULE_TOO_LATE", "PACKAGE_EXHAUSTED", ""])(
    "%s is other",
    (name) => {
      expect(classifyBookingWriteError(pg(name))).toBe("other");
    },
  );

  it("reads Error instances and bare strings too", () => {
    expect(classifyBookingWriteError(new Error("BOOKING_CONFLICT"))).toBe("slot-taken");
    expect(classifyBookingWriteError("GROUP_CLASS_FULL")).toBe("group-full");
  });

  it("anything unreadable is other", () => {
    expect(classifyBookingWriteError(null)).toBe("other");
    expect(classifyBookingWriteError(undefined)).toBe("other");
    expect(classifyBookingWriteError({})).toBe("other");
    expect(classifyBookingWriteError({ code: "PGRST204", message: "schema cache" })).toBe("other");
  });
});

describe("bookingRefusalMessageKey", () => {
  it("maps each refusal to its existing translation key", () => {
    expect(bookingRefusalMessageKey("slot-taken")).toBe("walkInSlotTaken");
    expect(bookingRefusalMessageKey("group-full")).toBe("bookingCapacityFullError");
  });
});
