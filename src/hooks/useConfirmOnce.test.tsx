// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { FOLLOW_UP_CAP_MS, useConfirmOnce } from "./useConfirmOnce";

/**
 * Guards the double-tap fix on the booking confirm button. PROD showed a saved
 * booking followed 2.5s later by DUPLICATE_SERVICE_BOOKING from the same
 * customer: the button was released right after the insert, while the
 * notification awaits were still running, so a second tap sent a second insert.
 *
 * The harness is a button wired exactly like the confirm button in
 * BookAppointment (onClick → run, disabled={loading}), with the stages
 * supplied by each test. One handler serves both the standard and the fitness
 * flow there, so there is no second path to cover.
 */

type Deferred<T> = { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void };
function deferred<T>(): Deferred<T> {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

interface Stages {
  save: () => Promise<boolean>;
  afterSave: () => Promise<void>;
  finish: () => void;
}

function Harness({ stages }: { stages: Stages }) {
  const { loading, run } = useConfirmOnce();
  return (
    <button onClick={() => { void run(stages); }} disabled={loading}>
      confirm
    </button>
  );
}

const button = () => screen.getByRole("button") as HTMLButtonElement;

/** A second tap that beats the re-render: call the handler directly, the way a
 *  queued click event does, without going through the disabled attribute. */
function Racer({ stages, taps }: { stages: Stages; taps: number }) {
  const { run } = useConfirmOnce();
  return (
    <button
      onClick={() => {
        for (let i = 0; i < taps; i++) void run(stages);
      }}
    >
      confirm
    </button>
  );
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("useConfirmOnce", () => {
  it("a second call while the first is in flight sends no second insert", async () => {
    const insert = deferred<boolean>();
    const save = vi.fn(() => insert.promise);
    const finish = vi.fn();
    render(<Racer taps={3} stages={{ save, afterSave: async () => {}, finish }} />);

    fireEvent.click(button());
    fireEvent.click(button());
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => { insert.resolve(true); });
    await waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("stays locked after a successful insert, through the follow-ups, until navigation", async () => {
    const insert = deferred<boolean>();
    const followUps = deferred<void>();
    const save = vi.fn(() => insert.promise);
    const finish = vi.fn();
    render(<Harness stages={{ save, afterSave: () => followUps.promise, finish }} />);

    expect(button().disabled).toBe(false);
    fireEvent.click(button());
    await waitFor(() => expect(button().disabled).toBe(true));

    // Insert done, notifications still running: this is the window the bug lived in.
    await act(async () => { insert.resolve(true); });
    expect(button().disabled).toBe(true);
    expect(finish).not.toHaveBeenCalled();
    fireEvent.click(button());
    expect(save).toHaveBeenCalledTimes(1);

    await act(async () => { followUps.resolve(); });
    expect(finish).toHaveBeenCalledTimes(1);
    // Still locked: the page is on its way out, nothing may release it.
    expect(button().disabled).toBe(true);
  });

  it("after an insert error the button is enabled again and a new attempt works", async () => {
    const messages: string[] = [];
    let attempt = 0;
    // First attempt: the trigger refuses it, the stage shows its message and
    // reports "not saved". Second attempt (another time chosen): saved.
    const save = vi.fn(async () => {
      attempt += 1;
      if (attempt === 1) {
        messages.push("DUPLICATE_SERVICE_BOOKING");
        return false;
      }
      return true;
    });
    const afterSave = vi.fn(async () => {});
    const finish = vi.fn();
    render(<Harness stages={{ save, afterSave, finish }} />);

    fireEvent.click(button());
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(button().disabled).toBe(false));
    expect(messages).toEqual(["DUPLICATE_SERVICE_BOOKING"]);
    expect(afterSave).not.toHaveBeenCalled();
    expect(finish).not.toHaveBeenCalled();

    fireEvent.click(button());
    await waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
    expect(save).toHaveBeenCalledTimes(2);
    expect(afterSave).toHaveBeenCalledTimes(1);
  });

  it("a failure after the insert still navigates, and is logged", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const boom = new Error("send-push exploded");
    const finish = vi.fn();
    render(
      <Harness
        stages={{
          save: async () => true,
          afterSave: async () => { throw boom; },
          finish,
        }}
      />,
    );

    fireEvent.click(button());
    await waitFor(() => expect(finish).toHaveBeenCalledTimes(1));
    expect(logged).toHaveBeenCalledWith(expect.any(String), boom);
    expect(button().disabled).toBe(true);
  });

  describe("follow-up time cap", () => {
    afterEach(() => {
      vi.useRealTimers();
    });

    const tap = async () => {
      // Flushes the save stage's microtasks; no timers are advanced.
      await act(async () => { fireEvent.click(button()); });
    };

    it("follow-ups that resolve quickly navigate immediately, not at the cap", async () => {
      vi.useFakeTimers();
      const finish = vi.fn();
      render(<Harness stages={{ save: async () => true, afterSave: async () => {}, finish }} />);

      await tap();
      expect(finish).toHaveBeenCalledTimes(1);
      // The cap timer was cleared: nothing is left to fire a second finish.
      expect(vi.getTimerCount()).toBe(0);
      await act(async () => { await vi.advanceTimersByTimeAsync(FOLLOW_UP_CAP_MS * 2); });
      expect(finish).toHaveBeenCalledTimes(1);
    });

    it("follow-ups that never resolve navigate at 5 seconds", async () => {
      vi.useFakeTimers();
      const finish = vi.fn();
      const never = new Promise<void>(() => {});
      render(<Harness stages={{ save: async () => true, afterSave: () => never, finish }} />);

      await tap();
      await act(async () => { await vi.advanceTimersByTimeAsync(FOLLOW_UP_CAP_MS - 1); });
      expect(finish).not.toHaveBeenCalled();
      expect(button().disabled).toBe(true);

      await act(async () => { await vi.advanceTimersByTimeAsync(1); });
      expect(finish).toHaveBeenCalledTimes(1);
      expect(button().disabled).toBe(true);
    });

    it("follow-ups that reject after the cap are logged and do not navigate again", async () => {
      vi.useFakeTimers();
      const logged = vi.spyOn(console, "error").mockImplementation(() => {});
      const unhandled = vi.fn();
      process.on("unhandledRejection", unhandled);
      const followUps = deferred<void>();
      const finish = vi.fn();
      render(<Harness stages={{ save: async () => true, afterSave: () => followUps.promise, finish }} />);

      await tap();
      await act(async () => { await vi.advanceTimersByTimeAsync(FOLLOW_UP_CAP_MS); });
      expect(finish).toHaveBeenCalledTimes(1);
      expect(logged).not.toHaveBeenCalled();

      const late = new Error("send-push failed late");
      await act(async () => { followUps.reject(late); });
      await act(async () => { await vi.advanceTimersByTimeAsync(FOLLOW_UP_CAP_MS); });
      // Node reports unhandled rejections on a macrotask; give it one.
      vi.useRealTimers();
      await new Promise((r) => setTimeout(r, 0));
      process.off("unhandledRejection", unhandled);

      expect(logged).toHaveBeenCalledWith(expect.any(String), late);
      expect(unhandled).not.toHaveBeenCalled();
      expect(finish).toHaveBeenCalledTimes(1);
    });
  });

  it("a save stage that throws releases the button instead of leaving a spinner", async () => {
    const insert = deferred<boolean>();
    const finish = vi.fn();
    let caught: unknown;
    function Catching() {
      const { loading, run } = useConfirmOnce();
      return (
        <button
          disabled={loading}
          onClick={() => {
            run({ save: () => insert.promise, afterSave: async () => {}, finish }).catch((e) => { caught = e; });
          }}
        >
          confirm
        </button>
      );
    }
    render(<Catching />);

    fireEvent.click(button());
    await waitFor(() => expect(button().disabled).toBe(true));
    const netDown = new Error("network down");
    await act(async () => { insert.reject(netDown); });

    await waitFor(() => expect(button().disabled).toBe(false));
    expect(caught).toBe(netDown);
    expect(finish).not.toHaveBeenCalled();
  });
});
