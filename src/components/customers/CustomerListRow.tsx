import type { ReactNode } from "react";
import { User } from "lucide-react";
import { useLang } from "@/contexts/LangContext";
import { ForwardArrow } from "@/components/ui/directional-icon";
import { cn } from "@/lib/utils";
import { daysBetween, listName, rowBadge, type CustomerFacts, type CustomerSort } from "@/lib/customerList";
import { daysAgoLabel, visitsLabel } from "@/lib/customerWording";

/** "4.12" — day and month of a "YYYY-MM-DD", for a date that is still ahead. */
const shortDate = (d: string) => `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}`;

/**
 * One row of the customers list.
 *
 * LAYOUT (the rule this component exists to keep):
 *   line 1  the NAME, alone, across the whole middle column;
 *   line 2  phone, then the badge, then `extra` (the studio's package chip) —
 *           a wrapping line: what does not fit drops below, nothing in it is
 *           ever truncated.
 * The name is dir="auto" inside a flex line: a Latin name on the RTL page is
 * cut at its END ("custom…") and still sits at the start side of the row,
 * because the flex line — not the text's own direction — places it.
 *
 * The whole row opens the card: the name is the button and its ::after covers
 * the row. `extra` may hold a button of its own (sell package); it is lifted
 * above that cover, so the two never nest.
 *
 * PRESSED FEEDBACK — the same as the app's other list rows (the profile menu,
 * the dashboard lists): a slight scale and a lighter tint, on the WHOLE row.
 * It is tied to the open-button being pressed (:has), not to the row, so a
 * tap on a button inside `extra` does not light the row up. With reduced
 * motion the scale is dropped and the tint alone answers the tap.
 * There is still no entrance animation: rows appear as they are.
 */
export const ROW_PRESSED =
  "transition-[transform,background-color] duration-150 " +
  "[&:has([data-row-open]:active)]:scale-[0.99] [&:has([data-row-open]:active)]:bg-white/60 " +
  "motion-reduce:transition-colors motion-reduce:[&:has([data-row-open]:active)]:scale-100";

export function CustomerListRow({
  customer: c,
  todayStr,
  sort,
  onOpen,
  extra,
}: {
  customer: CustomerFacts;
  todayStr: string;
  sort: CustomerSort;
  onOpen: () => void;
  extra?: ReactNode;
}) {
  const { t, lang } = useLang();
  const name = listName(c.name, t("customerFallback"));
  const badge = rowBadge(c, todayStr);

  return (
    <li
      className={cn(
        "relative flex min-h-16 items-center gap-3 border-b border-border/50 px-3.5 py-2.5 last:border-0 hover:bg-white/40",
        ROW_PRESSED,
      )}
    >
      <span
        aria-hidden
        className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent/10 text-base font-black text-orange-700"
      >
        {name.placeholder ? <User className="h-5 w-5" /> : name.text.charAt(0)}
      </span>

      <div className="min-w-0 flex-1">
        <div data-testid="customer-row-name" className="flex">
          <button
            type="button"
            data-row-open=""
            onClick={onOpen}
            className={cn(
              "flex min-w-0 max-w-full text-base font-bold leading-tight text-foreground outline-none",
              "after:absolute after:inset-0 after:content-['']",
              "focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-accent/50",
            )}
          >
            <span dir="auto" className="min-w-0 truncate">
              {name.text}
            </span>
          </button>
        </div>

        <div
          data-testid="customer-row-details"
          className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-foreground/70"
        >
          <span className="whitespace-nowrap">
            {c.phone?.trim() ? <bdi dir="ltr">{c.phone}</bdi> : t("custNoPhone")}
          </span>
          {badge && (
            <span
              data-testid="customer-row-badge"
              className={cn(
                "whitespace-nowrap rounded-full px-2 py-0.5 font-medium leading-tight",
                badge.kind === "next" ? "bg-accent/10 text-orange-700" : "bg-emerald-500/10 text-emerald-700",
              )}
            >
              {badge.kind === "next"
                ? t("custBadgeNext").replace("{date}", shortDate(badge.date))
                : t("custBadgeNew")}
            </span>
          )}
          {extra && <span className="relative z-10 inline-flex">{extra}</span>}
        </div>
      </div>

      <div className="flex shrink-0 flex-col items-end gap-1 text-[13px] text-foreground/70">
        {sort === "value" && c.bookedValue > 0 ? (
          <bdi dir="ltr">₪{c.bookedValue.toLocaleString("en-US")}</bdi>
        ) : c.visits > 0 ? (
          <span>{visitsLabel(c.visits, lang)}</span>
        ) : null}
        <span>
          {c.lastPastVisit ? daysAgoLabel(daysBetween(c.lastPastVisit, todayStr), lang) : t("custNoVisitsYet")}
        </span>
      </div>

      <ForwardArrow className="h-4 w-4 shrink-0 text-foreground/40" />
    </li>
  );
}
