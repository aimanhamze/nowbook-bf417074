import { useEffect, useState } from "react";
import { Check, Copy, Link2, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useLang } from "@/contexts/LangContext";
import { useProviderProfile } from "@/hooks/useProviderProfile";
import { useCheckProviderSlug } from "@/hooks/useProviderSlug";
import { providerPublicUrl, publicSiteOrigin } from "@/lib/providerPublicUrl";
import {
  sanitizeSlugInput, slugFormatProblem, slugRefusal, SLUG_MAX, type SlugRefusal,
} from "@/lib/providerSlugInput";
import type { TranslationKey } from "@/lib/translations";
import { cn } from "@/lib/utils";
import { EditSheet } from "./SettingsRows";

/** "ehjezly.co.il/" — the public origin without its scheme (so the local test
 *  override shows its own host), as printed before the editable name. */
export function bookingLinkPrefix(): string {
  return `${publicSiteOrigin().replace(/^https?:\/\//, "")}/`;
}

// The pause after the last keystroke before the name is checked — and before
// "must start and end with a letter or digit" may show, so a hyphen typed
// between two words does not flash red.
export const SLUG_CHECK_DELAY_MS = 400;

type Status =
  | "empty" | "yours" | "tooShort" | "doubleHyphen" | "edges" | "typing"
  | "checking" | "available" | "taken" | "reserved" | "invalid" | "checkFailed";

const STATUS_TEXT: Partial<Record<Status, TranslationKey>> = {
  yours: "pfLinkYours",
  tooShort: "pfLinkTooShort",
  doubleHyphen: "pfLinkDoubleHyphen",
  edges: "pfLinkEdges",
  checking: "pfLinkChecking",
  available: "pfLinkAvailable",
  taken: "pfLinkTaken",
  reserved: "pfLinkReserved",
  invalid: "pfLinkInvalid",
  checkFailed: "pfLinkCheckFailed",
};
const BAD: readonly Status[] = ["tooShort", "doubleHyphen", "edges", "taken", "reserved", "invalid", "checkFailed"];

/**
 * The "booking link" sheet: the provider's short-link name, with format
 * feedback while typing and a live availability check. Saves through
 * updateSlug (one column, the active branch's row); the database is the guard.
 * Save is enabled only for a fresh "available" answer for exactly what is in
 * the field.
 */
export function BookingLinkSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useLang();
  const { profile, updateSlug } = useProviderProfile();
  const current = profile?.slug ?? "";

  const [draft, setDraft] = useState(current);
  // What the field held when typing last paused for SLUG_CHECK_DELAY_MS.
  const [settled, setSettled] = useState(current);
  // A refusal the database gave on Save, for the name it refused.
  const [refused, setRefused] = useState<{ slug: string; why: SlugRefusal } | null>(null);

  useEffect(() => {
    if (!open) return;
    setDraft(current);
    setSettled(current);
    setRefused(null);
    // Only when the sheet opens: a refetch of the profile must not wipe typing.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    if (draft === settled) return;
    const timer = setTimeout(() => setSettled(draft), SLUG_CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [draft, settled]);

  const paused = draft === settled;
  const problem = slugFormatProblem(draft);
  const unchanged = draft === current;
  const refusedNow = refused && refused.slug === draft ? refused.why : null;
  const check = useCheckProviderSlug(
    profile?.id, settled,
    open && paused && !unchanged && problem === null && refusedNow === null,
  );

  let status: Status;
  if (draft === "") status = "empty";
  else if (unchanged) status = "yours";
  else if (problem === "tooShort" || problem === "doubleHyphen") status = problem;
  else if (problem === "edges") status = paused ? "edges" : "typing";
  else if (refusedNow) status = refusedNow;
  else if (!paused || check.isFetching || check.isPending) status = "checking";
  else if (check.isError) status = "checkFailed";
  else status = check.data === "yours" ? "yours" : check.data;

  const save = async () => {
    if (status !== "available" || updateSlug.isPending) return;
    const slug = draft;
    try {
      await updateSlug.mutateAsync(slug);
      toast.success(t("pfLinkSaved"));
      onClose();
    } catch (err) {
      // Someone was faster (or the rules changed under us): say which, and
      // keep the sheet open on the same name.
      const why = slugRefusal(err);
      if (why) setRefused({ slug, why });
      else toast.error(t("bsSaveError"));
    }
  };

  const savedUrl = profile ? providerPublicUrl(profile) : "";
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(savedUrl);
      toast.success(t("shareLinkCopied"));
    } catch {
      toast.error(savedUrl);
    }
  };

  const statusText = STATUS_TEXT[status];
  const bad = BAD.includes(status);

  return (
    <EditSheet
      open={open}
      onClose={() => { if (!updateSlug.isPending) onClose(); }}
      icon={Link2}
      title={t("pfLinkTitle")}
      description={t("pfLinkSheetHelp")}
      onSave={save}
      saving={updateSlug.isPending}
      saveDisabled={status !== "available"}
    >
      <div className="space-y-1.5">
        <label htmlFor="pf-link" className="block text-sm font-medium">{t("pfLinkFieldLabel")}</label>
        {/* Always left-to-right: a web address, also inside he/ar. */}
        <div
          dir="ltr"
          className={cn(
            "flex h-12 items-center rounded-xl border border-input bg-background px-3 text-base ring-offset-background focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 md:text-sm",
            bad && "border-red-600",
          )}
        >
          <span className="shrink-0 select-none text-foreground/50" aria-hidden>{bookingLinkPrefix()}</span>
          <input
            id="pf-link"
            dir="ltr"
            value={draft}
            maxLength={SLUG_MAX}
            autoCapitalize="none"
            autoCorrect="off"
            autoComplete="off"
            spellCheck={false}
            aria-describedby="pf-link-status pf-link-rules"
            aria-invalid={bad || undefined}
            onChange={(e) => setDraft(sanitizeSlugInput(e.target.value))}
            className="h-full min-w-0 flex-1 bg-transparent text-left outline-none"
          />
        </div>
        <p
          id="pf-link-status"
          role={bad ? "alert" : "status"}
          data-status={status}
          className={cn(
            "flex min-h-4 items-center gap-1.5 text-xs font-medium",
            bad ? "text-red-600" : status === "available" ? "text-emerald-700" : "text-foreground/60",
          )}
        >
          {status === "checking" && <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />}
          {status === "available" && <Check className="h-3.5 w-3.5 shrink-0" strokeWidth={3} />}
          {statusText && <span>{t(statusText)}</span>}
        </p>
        <p id="pf-link-rules" className="text-xs leading-snug text-foreground/60">{t("pfLinkRules")}</p>
      </div>

      <p className="text-xs leading-snug text-foreground/60">{t("pfLinkKeepsWorking")}</p>

      <div className="space-y-1.5">
        <p className="text-sm font-medium">{t("pfLinkCurrent")}</p>
        <div dir="ltr" className="flex items-center gap-2 rounded-xl bg-foreground/[0.04] py-1.5 pe-1.5 ps-3">
          <span className="min-w-0 flex-1 break-all text-left text-xs leading-snug text-foreground/80">{savedUrl}</span>
          <button
            type="button"
            onClick={copy}
            aria-label={t("qrCopyLink")}
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-accent transition-colors active:bg-accent/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <Copy className="h-4 w-4" />
          </button>
        </div>
      </div>
    </EditSheet>
  );
}
