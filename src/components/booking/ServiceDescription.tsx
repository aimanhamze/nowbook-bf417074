import { useLayoutEffect, useRef, useState } from "react";
import { useLang } from "@/contexts/LangContext";
import { cn } from "@/lib/utils";

/**
 * The provider's optional text about a service: two lines, then "read more".
 * Renders nothing when there is no text. Shared by the provider page and the
 * booking flow's service step.
 *
 * The toggle is a real <button>, so never render this inside another button.
 * It keeps pointer events on and sits above its surroundings because the
 * service step lays a card-wide select button under the card's content.
 */
export function ServiceDescription({ text }: { text?: string | null }) {
  const { t } = useLang();
  const ref = useRef<HTMLParagraphElement>(null);
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);

  // Measured while clamped: only a text that is really cut gets the toggle.
  useLayoutEffect(() => {
    const el = ref.current;
    if (el && !expanded) setOverflows(el.scrollHeight > el.clientHeight + 1);
  }, [text, expanded]);

  if (!text) return null;

  return (
    <div className="mt-1">
      <p
        ref={ref}
        dir="auto"
        className={cn(
          "whitespace-pre-line break-words text-xs leading-relaxed text-muted-foreground ltr:text-left rtl:text-right",
          !expanded && "line-clamp-2",
        )}
      >
        {text}
      </p>
      {(overflows || expanded) && (
        // The ::before stretches the tap area to about 44px without adding height.
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          aria-expanded={expanded}
          className="pointer-events-auto relative z-10 block py-1 text-xs font-semibold text-accent before:absolute before:-inset-x-3 before:-inset-y-2.5 before:content-['']"
        >
          {t(expanded ? "showLess" : "readMore")}
        </button>
      )}
    </div>
  );
}
