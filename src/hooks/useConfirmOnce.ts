import { useCallback, useRef, useState } from "react";

export interface ConfirmStages {
  /** Everything up to and including the write. Resolves true when the row was
   *  saved, false when it was not (the stage has already told the customer
   *  why). Only a false or a throw here makes the button usable again. */
  save: () => Promise<boolean>;
  /** Follow-ups to a saved row (notifications, push…). A failure here is
   *  logged and otherwise ignored: the row exists, so the customer still gets
   *  the success screen. */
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

    try {
      await afterSave();
    } catch (err) {
      console.error("Booking saved, but a follow-up step failed:", err);
    }
    finish();
  }, []);

  return { loading, run };
}
