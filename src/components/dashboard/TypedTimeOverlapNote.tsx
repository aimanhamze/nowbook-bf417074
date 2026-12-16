import { useEffect, useRef } from "react";
import { AlertCircle } from "lucide-react";
import { useLang } from "@/contexts/LangContext";
import { formatTimeRange, type BookingInTheWay } from "@/lib/typedTimeOverlap";

/**
 * "This time overlaps a booking at 14:15–14:45." — directly under the "other
 * time" field of the walk-in and reschedule sheets, in place of the grey hint.
 *
 * The range sits in <bdi dir="ltr">: inside a Hebrew or Arabic sentence it
 * would otherwise be laid out right to left and read 14:45–14:15.
 *
 * The icon is the first flex item, so it sits at the START of the line in
 * every direction (right in Hebrew and Arabic, left in English).
 */
export function TypedTimeOverlapNote({ id, blocker }: { id: string; blocker: BookingInTheWay }) {
  const { t } = useLang();
  const ref = useRef<HTMLParagraphElement>(null);
  const range = formatTimeRange(blocker);
  const [before, after = ""] = t("typedTimeOverlap").split("{range}");

  // Bring the message into view when it APPEARS or names a different booking —
  // never on a keystroke that leaves it as it is. "nearest" moves nothing when
  // the message is already fully visible, and otherwise scrolls only as far as
  // the nearer edge. No animation for people who asked for less motion.
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof el.scrollIntoView !== "function") return;
    const reduce =
      typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollIntoView({ block: "nearest", inline: "nearest", behavior: reduce ? "auto" : "smooth" });
  }, [range]);

  return (
    <p
      ref={ref}
      id={id}
      aria-live="polite"
      className="flex items-start gap-1.5 text-[11px] font-medium leading-relaxed text-destructive"
    >
      <AlertCircle aria-hidden="true" className="mt-[3px] h-3.5 w-3.5 shrink-0" />
      <span className="min-w-0">
        {before}
        <bdi dir="ltr" className="tabular-nums">{range}</bdi>
        {after}
      </span>
    </p>
  );
}
