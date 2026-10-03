import { useState } from "react";
import { Plus, Pencil, Trash2, Ticket, History, PlusCircle, CheckCircle2, CalendarClock, UserPlus, Ban, ChevronDown, ChevronUp } from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { format, parseISO } from "date-fns";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/components/ui/alert-dialog";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { providerDesktopSheet } from "@/components/layout/providerDesktop";
import { useLang } from "@/contexts/LangContext";
import { usePackageTemplates, type PackageTemplateInput } from "@/hooks/usePackageTemplates";
import { useCustomerPackages, type EnrichedCustomerPackage } from "@/hooks/useCustomerPackages";
import { usePackageActions, packageErrorKey } from "@/hooks/usePackageActions";
import { PackageHistorySheet } from "@/components/dashboard/PackageHistorySheet";
import { SellPackageSheet } from "@/components/dashboard/SellPackageSheet";
import { groupPackagesByCustomerKey } from "@/lib/packageSelection";
import { packageStatusLabel, packageStatusClass } from "@/lib/packageStatus";
import { toast } from "sonner";
import { z } from "zod";

const templateSchema = z.object({
  name: z.string().min(1).max(100),
  total_entries: z.number().int().min(1).max(500),
  validity_days: z.number().int().min(1).max(3650),
  price: z.number().min(0).max(99999),
});

type EditState = PackageTemplateInput;

const BLANK: EditState = {
  name: "",
  description: "",
  total_entries: 10,
  validity_days: 90,
  price: 0,
  is_active: true,
};

/** Surface a DB-raised package error through the translated message. */
function usePackageErrorToast() {
  const { t } = useLang();
  return (err: unknown) => {
    const message = err instanceof Error ? err.message : String(err);
    const key = packageErrorKey(message);
    toast.error(key ? t(key as never) : message);
  };
}

export function PackagesTab() {
  const { t } = useLang();
  const { templates, isLoading, upsertTemplate, deleteTemplate, toggleActive } = usePackageTemplates();
  const { data: customerPackages = [], isLoading: pkgLoading } = useCustomerPackages();
  const { activatePackage, addEntries, sellPackage, cancelPackage } = usePackageActions();
  const showError = usePackageErrorToast();

  const [editing, setEditing] = useState<EditState | null>(null);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [historyFor, setHistoryFor] = useState<EnrichedCustomerPackage | null>(null);
  const [addingTo, setAddingTo] = useState<EnrichedCustomerPackage | null>(null);
  const [addForm, setAddForm] = useState({ entries: 0, days: 0, note: "" });
  const [selling, setSelling] = useState(false);
  const [expandedCustomer, setExpandedCustomer] = useState<string | null>(null);

  // One row per CUSTOMER, not per package. Someone who has bought, spent and
  // re-bought would otherwise fill the list with their own history. The rule
  // lives in lib/packageSelection so the customers page badge agrees with it.
  // A template can be deleted once nothing LIVE depends on it. Cancelled,
  // exhausted and expired packages keep their own snapshot of the name, so
  // removing the template costs them nothing.
  const templatesWithLivePackages = new Set(
    customerPackages
      .filter((p) => p.status === "active" || p.status === "pending_activation")
      .map((p) => p.template_id)
      .filter(Boolean) as string[],
  );

  const byCustomer = groupPackagesByCustomerKey(customerPackages);
  const customerRows = [...byCustomer.entries()].map(([key, all]) => ({
    key,
    primary: all[0],   // groupPackagesByCustomerKey pre-sorts by the shared rule
    older: all.slice(1),
  }));
  const [pendingCancel, setPendingCancel] = useState<EnrichedCustomerPackage | null>(null);


  const handleSaveTemplate = async () => {
    if (!editing) return;
    const parsed = templateSchema.safeParse({
      name: editing.name.trim(),
      total_entries: editing.total_entries,
      validity_days: editing.validity_days,
      price: editing.price,
    });
    if (!parsed.success) {
      toast.error(t("packageFormInvalid"));
      return;
    }
    try {
      await upsertTemplate.mutateAsync({ ...editing, name: editing.name.trim() });
      toast.success(t("packageSaved"));
      setEditing(null);
    } catch (err) {
      showError(err);
    }
  };

  const handleDelete = async () => {
    if (!pendingDeleteId) return;
    try {
      await deleteTemplate.mutateAsync(pendingDeleteId);
      toast.success(t("packageDeleted"));
    } catch (err) {
      showError(err);
    } finally {
      setPendingDeleteId(null);
    }
  };

  const handleCancelPackage = async () => {
    if (!pendingCancel) return;
    try {
      await cancelPackage.mutateAsync({ packageId: pendingCancel.id });
      toast.success(t("packageCancelled"));
    } catch (err) {
      showError(err);
    } finally {
      setPendingCancel(null);
    }
  };

  const handleAddEntries = async () => {
    if (!addingTo) return;
    try {
      await addEntries.mutateAsync({
        packageId: addingTo.id,
        entries: addForm.entries,
        extendDays: addForm.days,
        note: addForm.note,
      });
      toast.success(t("entriesAddedToast"));
      setAddingTo(null);
      setAddForm({ entries: 0, days: 0, note: "" });
    } catch (err) {
      showError(err);
    }
  };

  return (
    <div className="space-y-8 pb-8">
      {/* ── Package templates ─────────────────────────────────────────── */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-foreground">{t("packageTemplates")}</h2>
          <Button size="sm" className="h-8 gap-1.5 text-xs" onClick={() => setEditing({ ...BLANK })}>
            <Plus className="h-3.5 w-3.5" />
            {t("createPackage")}
          </Button>
        </div>

        {isLoading ? (
          <div className="h-20 animate-pulse rounded-2xl bg-secondary/60" />
        ) : templates.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border/70 p-6 text-center text-xs text-muted-foreground">
            {t("noPackageTemplates")}
          </p>
        ) : (
          <div className="space-y-2">
            {/* Column headers. Hidden on narrow screens where the cards stack
                and the labels would wrap into noise. */}
            <div className="hidden items-center gap-3 px-4 pb-1 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground sm:flex">
              <span className="flex-1">{t("packageName")}</span>
              <span className="w-16 text-center">{t("entriesShort")}</span>
              <span className="w-16 text-center">{t("daysUnit")}</span>
              <span className="w-16 text-center">₪</span>
              <span className="w-[5.5rem] text-center">{t("packageActive")}</span>
            </div>
            <AnimatePresence initial={false}>
              {templates.map((tpl, i) => (
                <motion.div
                  key={tpl.id}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -8 }}
                  transition={{ delay: i * 0.03, duration: 0.2 }}
                  className={`rounded-2xl border border-border bg-card p-4 ${tpl.is_active ? "" : "opacity-60"}`}
                >
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-base font-bold leading-tight">{tpl.name}</p>
                      {tpl.description && (
                        <p className="mt-0.5 truncate text-xs text-muted-foreground">{tpl.description}</p>
                      )}
                      {/* Narrow screens: the inline summary, since the column
                          headers above are hidden there. */}
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted-foreground sm:hidden">
                        <span className="flex items-center gap-1">
                          <Ticket className="h-3 w-3" />
                          {tpl.total_entries} {t("entriesShort")}
                        </span>
                        <span className="flex items-center gap-1">
                          <CalendarClock className="h-3 w-3" />
                          {tpl.validity_days} {t("daysUnit")}
                        </span>
                        <span className="font-medium text-foreground">₪{tpl.price}</span>
                      </div>
                    </div>
                    {/* Wide screens: values line up under their headers. */}
                    <div className="hidden w-16 shrink-0 text-center text-sm font-semibold tabular-nums sm:block">
                      {tpl.total_entries}
                    </div>
                    <div className="hidden w-16 shrink-0 text-center text-sm tabular-nums text-muted-foreground sm:block">
                      {tpl.validity_days}
                    </div>
                    <div className="hidden w-16 shrink-0 text-center text-sm font-semibold tabular-nums sm:block">
                      ₪{tpl.price}
                    </div>
                    <div className="flex w-[5.5rem] shrink-0 items-center justify-center gap-1">
                      <Switch
                        checked={tpl.is_active}
                        onCheckedChange={(v) =>
                          toggleActive.mutate(
                            { id: tpl.id, is_active: v },
                            { onError: showError },
                          )
                        }
                        aria-label={t("packageActive")}
                      />
                      <button
                        onClick={() =>
                          setEditing({
                            id: tpl.id,
                            name: tpl.name,
                            description: tpl.description ?? "",
                            total_entries: tpl.total_entries,
                            validity_days: tpl.validity_days,
                            price: tpl.price,
                            is_active: tpl.is_active,
                          })
                        }
                        className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-secondary hover:text-foreground"
                        aria-label={t("editPackage")}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        onClick={() => setPendingDeleteId(tpl.id)}
                        disabled={templatesWithLivePackages.has(tpl.id)}
                        title={
                          templatesWithLivePackages.has(tpl.id)
                            ? t("hasLivePackagesShort")
                            : t("deleteAction")
                        }
                        className="rounded-lg p-2 text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-muted-foreground"
                        aria-label={t("deleteAction")}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </section>

      {/* ── Customer packages ─────────────────────────────────────────── */}
      <section className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-sm font-bold text-foreground">{t("customerPackages")}</h2>
          <Button
            size="sm"
            className="h-9 gap-1.5 text-xs shadow-sm"
            onClick={() => {
              setSelling(true);
            }}
          >
            <UserPlus className="h-4 w-4" />
            {t("sellPackage")}
          </Button>
        </div>

        {pkgLoading ? (
          <div className="h-20 animate-pulse rounded-2xl bg-secondary/60" />
        ) : customerPackages.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-border/70 p-6 text-center text-xs text-muted-foreground">
            {t("noPackages")}
          </p>
        ) : (
          <div className="space-y-2">
            {customerRows.map(({ key: rowKey, primary: pkg, older }, i) => (
              <motion.div
                key={rowKey}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ delay: i * 0.03, duration: 0.2 }}
                className="space-y-3 rounded-2xl border border-border bg-card p-4"
              >
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold">
                      {pkg.customer_name || pkg.customer_phone || "—"}
                    </p>
                    {pkg.customer_phone && (
                      <a
                        href={`tel:${pkg.customer_phone}`}
                        className="text-xs text-muted-foreground transition-colors hover:text-foreground"
                      >
                        {pkg.customer_phone}
                      </a>
                    )}
                    <p className="mt-1 truncate text-xs text-muted-foreground">{pkg.template_name || "—"}</p>
                  </div>
                  <div className="flex shrink-0 flex-col items-end gap-1.5">
                    <Badge variant="outline" className={`text-[10px] ${packageStatusClass(pkg)}`}>
                      {t(packageStatusLabel(pkg) as never)}
                    </Badge>
                    <span className="text-base font-bold leading-none tabular-nums">
                      {pkg.entries_remaining}
                      <span className="text-xs font-medium text-muted-foreground">
                        /{pkg.total_entries}
                      </span>
                    </span>
                  </div>
                </div>

                {/* Balance at a glance. Clamped because the bar should never
                    overflow its track even if the data ever went out of range. */}
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-secondary">
                  <div
                    className="h-full rounded-full bg-accent transition-[width] duration-500"
                    style={{
                      width: `${pkg.total_entries > 0
                        ? Math.min(100, Math.round((pkg.entries_remaining / pkg.total_entries) * 100))
                        : 0}%`,
                    }}
                  />
                </div>

                {/* The badge already says "awaiting activation", so repeating
                    "not activated" underneath it is noise. Only show the line
                    when it adds something: a real expiry date, or the fact
                    that an ACTIVE package has not started its clock yet. */}
                {pkg.status !== "pending_activation" && (
                  <p className="text-[11px] text-muted-foreground">
                    {pkg.expires_at
                      ? `${t("expiresOn")} ${format(parseISO(pkg.expires_at), "dd/MM/yyyy")}`
                      : t("notActivated")}
                  </p>
                )}

                <div className="space-y-1.5">
                  {/* Primary action, and the only one that is time-critical:
                      until the provider activates, the customer cannot spend
                      a single entry (enforce_class_requires_package). Full
                      width and solid green so it cannot be missed. */}
                  {pkg.status === "pending_activation" && (
                    <Button
                      size="sm"
                      className="h-8 w-full gap-1.5 bg-emerald-600 text-[11px] text-white hover:bg-emerald-700"
                      disabled={activatePackage.isPending}
                      onClick={() =>
                        activatePackage.mutate(pkg.id, {
                          onSuccess: () => toast.success(t("packageActivatedToast")),
                          onError: showError,
                        })
                      }
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      {t("activatePackage")}
                    </Button>
                  )}

                  {/* Secondary row — equal-width so it reads as one control
                      strip rather than three loose buttons. */}
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 flex-1 gap-1 px-1 text-[11px]"
                      onClick={() => {
                        setAddForm({ entries: 0, days: 0, note: "" });
                        setAddingTo(pkg);
                      }}
                    >
                      <PlusCircle className="h-3 w-3 shrink-0" />
                      <span className="truncate">{t("addEntries")}</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      className="h-7 flex-1 gap-1 px-1 text-[11px]"
                      onClick={() => setHistoryFor(pkg)}
                    >
                      <History className="h-3 w-3 shrink-0" />
                      <span className="truncate">{t("packageHistory")}</span>
                    </Button>
                    {/* Cancelling a dead package would be a no-op the RPC
                        rejects, so only offer it while the package is live. */}
                    {pkg.status !== "cancelled" && pkg.status !== "expired" && (
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-7 flex-1 gap-1 border-rose-300 px-1 text-[11px] text-rose-700 hover:bg-rose-50"
                        onClick={() => setPendingCancel(pkg)}
                      >
                        <Ban className="h-3 w-3 shrink-0" />
                        <span className="truncate">{t("cancelPackage")}</span>
                      </Button>
                    )}
                  </div>
                </div>

                {/* Earlier packages for this same customer, collapsed by
                    default. Only offered when there is genuinely something
                    behind the representative row. */}
                {older.length > 0 && (
                  <div className="border-t border-border/60 pt-2">
                    <button
                      onClick={() =>
                        setExpandedCustomer(expandedCustomer === rowKey ? null : rowKey)
                      }
                      className="inline-flex items-center gap-1 text-[11px] font-medium text-muted-foreground transition-colors hover:text-foreground"
                    >
                      {expandedCustomer === rowKey ? (
                        <ChevronUp className="h-3 w-3" />
                      ) : (
                        <ChevronDown className="h-3 w-3" />
                      )}
                      {t("showPackageHistory")} ({older.length})
                    </button>

                    {expandedCustomer === rowKey && (
                      <div className="mt-2 space-y-1.5">
                        {older.map((prev) => (
                          <div
                            key={prev.id}
                            className="flex items-center gap-2 rounded-lg bg-secondary/40 px-2.5 py-1.5"
                          >
                            <Badge
                              variant="outline"
                              className={`shrink-0 text-[9px] ${packageStatusClass(prev)}`}
                            >
                              {t(packageStatusLabel(prev) as never)}
                            </Badge>
                            <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
                              {prev.template_name || "—"}
                            </span>
                            <span className="shrink-0 text-[11px] tabular-nums text-muted-foreground">
                              {prev.entries_remaining}/{prev.total_entries}
                            </span>
                            <button
                              onClick={() => setHistoryFor(prev)}
                              className="shrink-0 rounded p-1 text-muted-foreground transition-colors hover:text-foreground"
                              aria-label={t("packageHistory")}
                            >
                              <History className="h-3 w-3" />
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            ))}
          </div>
        )}
      </section>

      {/* ── Create / edit template ────────────────────────────────────── */}
      <Sheet open={!!editing} onOpenChange={(open) => !open && setEditing(null)}>
        <SheetContent side="bottom" className={`max-h-[92vh] overflow-y-auto rounded-t-3xl ${providerDesktopSheet}`}>
          <SheetHeader>
            <SheetTitle>{editing?.id ? t("editPackage") : t("createPackage")}</SheetTitle>
          </SheetHeader>
          {editing && (
            <div className="space-y-4 py-4">
              <div className="space-y-1.5">
                <Label className="text-xs">{t("packageName")}</Label>
                <Input
                  value={editing.name}
                  onChange={(e) => setEditing({ ...editing, name: e.target.value })}
                  maxLength={100}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t("packageDescription")}</Label>
                <Input
                  value={editing.description ?? ""}
                  onChange={(e) => setEditing({ ...editing, description: e.target.value })}
                  maxLength={200}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">{t("totalEntries")}</Label>
                  <Input
                    type="number"
                    min={1}
                    value={editing.total_entries}
                    onChange={(e) => setEditing({ ...editing, total_entries: Number(e.target.value) })}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">{t("validityDays")}</Label>
                  <Input
                    type="number"
                    min={1}
                    value={editing.validity_days}
                    onChange={(e) => setEditing({ ...editing, validity_days: Number(e.target.value) })}
                  />
                </div>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t("packagePrice")} ₪</Label>
                <Input
                  type="number"
                  min={0}
                  value={editing.price}
                  onChange={(e) => setEditing({ ...editing, price: Number(e.target.value) })}
                />
              </div>
              <div className="flex items-center justify-between rounded-xl border border-border bg-secondary/40 p-3">
                <Label className="text-xs">{t("packageActive")}</Label>
                <Switch
                  checked={editing.is_active}
                  onCheckedChange={(v) => setEditing({ ...editing, is_active: v })}
                />
              </div>
              <Button className="w-full" onClick={handleSaveTemplate} disabled={upsertTemplate.isPending}>
                {upsertTemplate.isPending ? "..." : t("save")}
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>

      {/* ── Add entries / extend ─────────────────────────────────────── */}
      <Sheet open={!!addingTo} onOpenChange={(open) => !open && setAddingTo(null)}>
        <SheetContent side="bottom" className={`rounded-t-3xl ${providerDesktopSheet}`}>
          <SheetHeader>
            <SheetTitle>{t("adjustEntries")}</SheetTitle>
          </SheetHeader>
          {addingTo && (
            <div className="space-y-4 py-4">
              <p className="text-xs text-muted-foreground">
                {addingTo.customer_name || addingTo.customer_phone} · {addingTo.template_name}
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label className="text-xs">{t("entriesChange")}</Label>
                  {/* Signed: positive grants, negative removes. Steppers because
                      typing a minus sign on a phone number pad is awkward. */}
                  <div className="flex items-center gap-1">
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-9 w-9 shrink-0 p-0 text-base"
                      onClick={() => setAddForm({ ...addForm, entries: addForm.entries - 1 })}
                      aria-label={t("removeEntries")}
                    >
                      −
                    </Button>
                    <Input
                      type="number"
                      value={addForm.entries}
                      onChange={(e) => setAddForm({ ...addForm, entries: Number(e.target.value) })}
                      className="h-9 text-center"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-9 w-9 shrink-0 p-0 text-base"
                      onClick={() => setAddForm({ ...addForm, entries: addForm.entries + 1 })}
                      aria-label={t("addEntries")}
                    >
                      +
                    </Button>
                  </div>
                </div>
                <div className="space-y-1.5">
                  <Label className="text-xs">{t("daysToExtend")}</Label>
                  <Input
                    type="number"
                    min={0}
                    value={addForm.days}
                    onChange={(e) => setAddForm({ ...addForm, days: Number(e.target.value) })}
                  />
                </div>
              </div>
              {addForm.entries !== 0 && (
                <p className={`text-[11px] ${
                  addingTo.entries_remaining + addForm.entries < 0 ||
                  addingTo.total_entries + addForm.entries <= 0
                    ? "font-medium text-rose-600"
                    : "text-muted-foreground"
                }`}>
                  {addingTo.entries_remaining + addForm.entries < 0
                    ? t("notEnoughEntries")
                    : addingTo.total_entries + addForm.entries <= 0
                      ? t("cannotEmptyPackage")
                      : `${addingTo.entries_remaining}/${addingTo.total_entries} → ${
                          addingTo.entries_remaining + addForm.entries}/${
                          addingTo.total_entries + addForm.entries}`}
                </p>
              )}

              <div className="space-y-1.5">
                <Label className="text-xs">{t("noteOptional")}</Label>
                <Input
                  value={addForm.note}
                  onChange={(e) => setAddForm({ ...addForm, note: e.target.value })}
                  maxLength={200}
                />
              </div>
              <Button
                className="w-full"
                onClick={handleAddEntries}
                disabled={
                  addEntries.isPending ||
                  (addForm.entries === 0 && addForm.days <= 0) ||
                  addingTo.entries_remaining + addForm.entries < 0 ||
                  addingTo.total_entries + addForm.entries <= 0
                }
              >
                {addEntries.isPending ? "..." : t("save")}
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>

      <SellPackageSheet open={selling} onOpenChange={setSelling} />

      <PackageHistorySheet pkg={historyFor} onClose={() => setHistoryFor(null)} />

      <AlertDialog open={!!pendingCancel} onOpenChange={(open) => !open && setPendingCancel(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("cancelPackageTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("cancelPackageDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleCancelPackage}>
              {t("cancelPackage")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog open={!!pendingDeleteId} onOpenChange={(open) => !open && setPendingDeleteId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t("deletePackageTitle")}</AlertDialogTitle>
            <AlertDialogDescription>{t("deletePackageDescV2")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={handleDelete}>{t("deleteAction")}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
