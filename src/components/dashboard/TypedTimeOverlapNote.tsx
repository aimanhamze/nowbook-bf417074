import { useLang } from "@/contexts/LangContext";
import { formatTimeRange, type BookingInTheWay } from "@/lib/typedTimeOverlap";

/**
 * "This time overlaps a booking at 14:15–14:45." — under the "other time"
 * field of the walk-in and reschedule sheets.
 *
 * The range sits in <bdi dir="ltr">: inside a Hebrew or Arabic sentence it
 * would otherwise be laid out right to left and read 14:45–14:15.
 */
export function TypedTimeOverlapNote({ id, blocker }: { id: string; blocker: BookingInTheWay }) {
  const { t } = useLang();
  const [before, after = ""] = t("typedTimeOverlap").split("{range}");
  return (
    <p id={id} aria-live="polite" className="text-[11px] font-medium leading-relaxed text-destructive">
      {before}
      <bdi dir="ltr" className="tabular-nums">{formatTimeRange(blocker)}</bdi>
      {after}
    </p>
  );
}
