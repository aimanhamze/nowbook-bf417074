import { useCallback, useRef, useState } from "react";

/** How long a saved booking waits for its follow-ups before the customer is
 *  taken to the success screen regardless. */
export const FOLLOW_UP_CAP_MS = 5000;

export interface ConfirmStages {
  /** Everything up to and including the write. Resolves true when the row was
   *  saved, false when it was not (the stage has already told the customer
   *  why). Only a false or a throw here makes the button usable again. */
  save: () => Promise<boolean>;
  /** Follow-ups to a saved row (notifications, push…). A failure here is
   *  logged and otherwise ignored: the row exists, so the customer still gets
   *  the success screen. May still be running after `finish` — when it is
   *  slower than FOLLOW_UP_CAP_MS — so it must not set component state or
   *  show anything to the customer. */
  afterSave: () => Promise<void>;
  /** Leave for the success screen. Runs after every successful save. */
  finish: () => void;
}

/**
 * One confirm at a time, locked until the page is left.
 *
 * `loading` drives the button; the ref is the real guard, because a second tap
 * can arrive before React has re-rendered the button as disabled. Both are set
 * on the tap and are released ONLY when the save did not happen. After a
 * successful save they stay set on purpose: the next thing that happens is the
 * navigation, and a released button in between is what let a second tap send a
 * second insert.
 */
export function useConfirmOnce() {
  const inFlightRef = useRef(false);
  const [loading, setLoading] = useState(false);

  const run = useCallback(async ({ save, afterSave, finish }: ConfirmStages) => {
    if (inFlightRef.current) return;
    inFlightRef.current = true;
    setLoading(true);

    const release = () => {
      inFlightRef.current = false;
      setLoading(false);
    };

    let saved: boolean;
    try {
      saved = await save();
    } catch (err) {
      release();
      throw err;
    }
    if (!saved) {
      release();
      return;
    }

    // The follow-ups get FOLLOW_UP_CAP_MS to finish; after that the customer
    // goes to the success screen anyway. They are never cancelled — they keep
    // running in the background — and the catch is attached here, before the
    // race, so a rejection that arrives after the cap is still logged rather
    // than surfacing as an unhandled rejection. The async wrapper turns a
    // synchronous throw into a rejection too.
    const followUps = (async () => afterSave())().catch((err) => {
      console.error("Booking saved, but a follow-up step failed:", err);
    });
    let capTimer: ReturnType<typeof setTimeout> | undefined;
    const cap = new Promise<void>((resolve) => {
      capTimer = setTimeout(resolve, FOLLOW_UP_CAP_MS);
    });
    await Promise.race([followUps, cap]);
    clearTimeout(capTimer);
    finish();
  }, []);

  return { loading, run };
}
