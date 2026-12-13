import { describe, it, expect } from "vitest";
import { PARALLEL_OVERLAP_ENABLED, parallelOverlapAllowed } from "./parallelOverlap";

describe("parallelOverlapAllowed", () => {
  it("rule ON: only two parallel services may overlap", () => {
    expect(parallelOverlapAllowed(true, true, true)).toBe(true);
    expect(parallelOverlapAllowed(true, false, true)).toBe(false);
    expect(parallelOverlapAllowed(false, true, true)).toBe(false);
    expect(parallelOverlapAllowed(false, false, true)).toBe(false);
  });

  it("rule OFF: nothing may overlap, parallel or not", () => {
    expect(parallelOverlapAllowed(true, true, false)).toBe(false);
    expect(parallelOverlapAllowed(true, false, false)).toBe(false);
    expect(parallelOverlapAllowed(false, true, false)).toBe(false);
    expect(parallelOverlapAllowed(false, false, false)).toBe(false);
  });

  it("defaults to the constant", () => {
    expect(parallelOverlapAllowed(true, true)).toBe(PARALLEL_OVERLAP_ENABLED);
  });

  // prevent_booking_conflicts has the parallel exemption since migration
  // 20261212000001. Set this to false only together with a rollback of it.
  it("is ON: the live trigger allows two parallel services to overlap", () => {
    expect(PARALLEL_OVERLAP_ENABLED).toBe(true);
  });
});
