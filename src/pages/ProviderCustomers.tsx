import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { motion } from "framer-motion";
import { Search, X, User, Users, UserPlus, ChevronDown } from "lucide-react";
import { useLang } from "@/contexts/LangContext";
import { useAuth } from "@/contexts/AuthContext";
import { useProviderProfile } from "@/hooks/useProviderProfile";
import { useProviderCustomers, type ProviderCustomer } from "@/hooks/useProviderCustomers";
import { BackArrow, ForwardArrow } from "@/components/ui/directional-icon";
import { Button } from "@/components/ui/button";
import { providerDesktopPage, providerDesktopColumn } from "@/components/layout/providerDesktop";
import { useCustomerPackages } from "@/hooks/useCustomerPackages";
import { groupPackagesByCustomerKey } from "@/lib/packageSelection";
import { packageStatusLabel, packageStatusClass } from "@/lib/packageStatus";
import { SellPackageSheet } from "@/components/dashboard/SellPackageSheet";
import { ProviderPageTitle } from "@/components/branch/ProviderPageTitle";
import { cn } from "@/lib/utils";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { filterCustomers } from "@/lib/customerSearch";
import {
  CUSTOMER_FILTERS,
  CUSTOMER_SORTS,
  daysBetween,
  listName,
  matchesFilter,
  rowBadge,
  sortCustomers,
  type CustomerFilter,
  type CustomerSort,
} from "@/lib/customerList";
import { daysAgoLabel, visitsLabel } from "@/lib/customerWording";
import { toLocalDateStr } from "@/lib/providerStats";
import type { TranslationKey } from "@/lib/translations";

/** Rows on screen at first, and added each time the end of the list is reached. */
const PAGE_SIZE = 50;

const FILTER_LABEL: Record<CustomerFilter, TranslationKey> = {
  all: "custFilterAll",
  new: "custFilterNew",
  regular: "custFilterRegular",
  lapsed: "custFilterLapsed",
};

const SORT_LABEL: Record<CustomerSort, TranslationKey> = {
  lastVisit: "custSortLastVisit",
  visits: "custSortVisits",
  value: "custSortValue",
};

/** "4.12" — day and month of a "YYYY-MM-DD", for a date that is still ahead. */
const shortDate = (d: string) => `${Number(d.slice(8, 10))}.${Number(d.slice(5, 7))}`;

// Standalone provider "Customers" page. ALL customer PII comes from the single
// isolated hook useProviderCustomers() — this page does no profiles/bookings
// reads of its own, only client-side search, filter, sort and presentation
// (the rules live in lib/customerList).
export default function ProviderCustomers() {
  const { t, lang, isRtl } = useLang();
  const { user, isProvider } = useAuth();
  const navigate = useNavigate();
  const { profile, isLoading: profileLoading } = useProviderProfile();
  const { data: customers = [], isLoading } = useProviderCustomers();
  // Package status per customer, fitness studios only -- no other provider
  // type can sell one, so the query is not even fired for them.
  const isFitnessStudio = profile?.category === "fitness_studio";
  const { data: allPackages = [] } = useCustomerPackages();
  const packagesByCustomer = groupPackagesByCustomerKey(
    isFitnessStudio ? allPackages : [],
  );
  const [sellTo, setSellTo] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<CustomerFilter>("all");
  const [sort, setSort] = useState<CustomerSort>("lastVisit");
  const [shown, setShown] = useState(PAGE_SIZE);
  const moreRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (user && !isProvider) {
      navigate("/", { replace: true });
    }
  }, [user, isProvider, navigate]);

  const todayStr = toLocalDateStr(new Date());

  // Search, filter and sort always run over the WHOLE list; only the rows put
  // on screen are limited.
  const matching = useMemo(
    () =>
      sortCustomers(
        filterCustomers(customers, query).filter((c) => matchesFilter(c, filter, todayStr)),
        sort,
      ),
    [customers, query, filter, sort, todayStr],
  );

  // A new search / filter / sort starts from the top again.
  useEffect(() => {
    setShown(PAGE_SIZE);
  }, [query, filter, sort]);

  const visible = matching.slice(0, shown);
  const hasMore = matching.length > shown;

  // Reaching the end of the list shows the next rows. The button it watches
  // stays a real button, so the list also works without IntersectionObserver.
  useEffect(() => {
    const el = moreRef.current;
    if (!el || !hasMore || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setShown((n) => n + PAGE_SIZE);
      },
      { rootMargin: "400px" },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasMore, shown]);

  if (!user || !isProvider) return null;

  // No provider profile yet — mirror the other provider pages' graceful guard.
  if (!profileLoading && !profile) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-5 gap-4">
        <p className="text-muted-foreground text-center">{t("profileNotSetup")}</p>
        <Button onClick={() => navigate("/")}>{t("home")}</Button>
      </div>
    );
  }

  // The key travels in navigation state, never in the URL: a walk-in's key
  // carries the digits of their phone number.
  const openCard = (c: ProviderCustomer) => navigate("/customers/card", { state: { customerKey: c.key } });

  return (
    <div
      className={`relative min-h-screen overflow-x-clip pb-24 ${providerDesktopPage}`}
      style={{ background: "var(--bg-atmosphere)" }}
    >
      {/* Warm radial accent glows — matched to Profile/Home for identity continuity. */}
      <div
        aria-hidden
        className="pointer-events-none absolute top-[-4rem] [inset-inline-end:-5rem] h-[24rem] w-[24rem] rounded-full blur-3xl opacity-55"
        style={{ background: "radial-gradient(circle, hsl(24 95% 78% / 0.5) 0%, transparent 65%)" }}
      />
      <div
        aria-hidden
        className="pointer-events-none absolute top-[22rem] [inset-inline-start:-6rem] h-[28rem] w-[28rem] rounded-full blur-3xl opacity-45"
        style={{ background: "radial-gradient(circle, hsl(265 60% 80% / 0.4) 0%, transparent 65%)" }}
      />

      <div className={`relative ${providerDesktopColumn}`}>
        <header className="px-5 pt-12 pb-3">
          <div className="flex items-center gap-3 mb-4">
            <button
              onClick={() => navigate("/profile")}
              className="-m-2.5 flex h-11 w-11 items-center justify-center rounded-full active:scale-95"
              aria-label={t("profile")}
            >
              <BackArrow className="h-5 w-5" />
            </button>
            <ProviderPageTitle className="text-xl font-bold flex-1">{t("myCustomers")}</ProviderPageTitle>
            {customers.length > 0 && (
              <span className="text-[13px] font-semibold text-orange-700 bg-accent/10 px-2.5 py-1 rounded-full">
                {customers.length}
              </span>
            )}
          </div>

          {/* Search — name or phone, with clear button. */}
          <div className="flex items-center gap-3 glass-card rounded-2xl px-4 transition-shadow focus-within:ring-1 focus-within:ring-accent/30">
            <Search className="h-4 w-4 text-foreground/60 shrink-0" />
            <input
              type="text"
              inputMode="search"
              placeholder={t("searchCustomers")}
              aria-label={t("searchCustomers")}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              className="h-12 flex-1 min-w-0 bg-transparent text-sm outline-none placeholder:text-foreground/60"
            />
            {query && (
              <button
                onClick={() => setQuery("")}
                aria-label={t("clear")}
                className="-me-2.5 flex h-11 w-11 shrink-0 items-center justify-center text-foreground/60 hover:text-foreground active:scale-90 transition"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          {customers.length > 0 && (
            <>
              {/* Filters — the calendar's staff-filter chips. */}
              <div
                role="group"
                aria-label={t("custFilterLabel")}
                className="-mx-5 mt-3 flex gap-2 overflow-x-auto px-5 pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
              >
                {CUSTOMER_FILTERS.map((f) => (
                  <button
                    key={f}
                    type="button"
                    aria-pressed={filter === f}
                    onClick={() => setFilter(f)}
                    className={cn(
                      "flex min-h-11 shrink-0 items-center rounded-full border px-4 text-[13px] font-semibold transition-colors active:scale-95",
                      "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
                      filter === f
                        ? "border-transparent bg-accent text-accent-foreground shadow-sm"
                        : "border-border bg-card text-foreground/70 hover:border-accent/40",
                    )}
                  >
                    {t(FILTER_LABEL[f])}
                  </button>
                ))}
              </div>

              {/* Sort — one quiet control; the filter chips are the only
                  orange "selected" row on the page. */}
              <div className="mt-1 flex justify-end">
                <DropdownMenu dir={isRtl ? "rtl" : "ltr"}>
                  <DropdownMenuTrigger
                    className={cn(
                      "-me-2 flex min-h-11 items-center gap-1 rounded-xl px-2 text-[13px] text-foreground/70",
                      "hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50",
                    )}
                  >
                    <span>{t("custSortLabel")}:</span>
                    <span className="font-semibold text-foreground">{t(SORT_LABEL[sort])}</span>
                    <ChevronDown aria-hidden className="h-4 w-4" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end" className="min-w-[11rem] rounded-xl">
                    <DropdownMenuRadioGroup value={sort} onValueChange={(v) => setSort(v as CustomerSort)}>
                      {CUSTOMER_SORTS.map((s) => (
                        <DropdownMenuRadioItem key={s} value={s} className="min-h-11 text-sm">
                          {t(SORT_LABEL[s])}
                        </DropdownMenuRadioItem>
                      ))}
                    </DropdownMenuRadioGroup>
                  </DropdownMenuContent>
                </DropdownMenu>
              </div>
            </>
          )}
        </header>

        <div className="px-5">
          {isLoading ? (
            // Skeleton rows
            <div className="glass-card-md rounded-2xl overflow-hidden">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="flex min-h-16 items-center gap-3 px-3.5 py-3 border-b border-border/50 last:border-0">
                  <div className="h-10 w-10 rounded-full bg-muted animate-pulse shrink-0" />
                  <div className="flex-1 space-y-2">
                    <div className="h-4 w-32 rounded bg-muted animate-pulse" />
                    <div className="h-3 w-24 rounded bg-muted animate-pulse" />
                  </div>
                </div>
              ))}
            </div>
          ) : customers.length === 0 ? (
            // Empty state — no customers yet at all.
            <EmptyState
              icon={<Users className="h-7 w-7 text-accent" />}
              title={t("noCustomersYet")}
              help={t("noCustomersYetHelp")}
            />
          ) : matching.length === 0 ? (
            query.trim() ? (
              // Empty state — search matched nothing.
              <EmptyState
                icon={<Search className="h-7 w-7 text-accent" />}
                title={t("noCustomersFound")}
                help={t("noCustomersFoundHelp")}
              />
            ) : (
              // Empty state — nobody in this filter.
              <EmptyState
                icon={<Users className="h-7 w-7 text-accent" />}
                title={t("custFilterEmpty")}
                help={t("custFilterEmptyHelp")}
              />
            )
          ) : (
            <>
              {/* A plain list — no entrance animation: it can hold hundreds of rows. */}
              <ul className="glass-card-md rounded-2xl overflow-hidden">
                {visible.map((c) => {
                  const name = listName(c.name, t("customerFallback"));
                  const badge = rowBadge(c, todayStr);
                  return (
                    <li key={c.key} className="flex items-stretch border-b border-border/50 last:border-0">
                      <button
                        type="button"
                        onClick={() => openCard(c)}
                        className={cn(
                          "flex min-h-16 min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-start transition-colors",
                          "hover:bg-white/40 active:bg-white/60",
                          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent/50",
                        )}
                      >
                        <span
                          aria-hidden
                          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-accent/10 text-base font-black text-orange-700"
                        >
                          {name.placeholder ? <User className="h-5 w-5" /> : name.text.charAt(0)}
                        </span>

                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-2">
                            <span className="min-w-0 truncate text-base font-bold leading-tight text-foreground">
                              {name.text}
                            </span>
                            {badge && (
                              <span
                                className={cn(
                                  "shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[13px] font-medium leading-tight",
                                  badge.kind === "next"
                                    ? "bg-accent/10 text-orange-700"
                                    : "bg-emerald-500/10 text-emerald-700",
                                )}
                              >
                                {badge.kind === "next"
                                  ? t("custBadgeNext").replace("{date}", shortDate(badge.date))
                                  : t("custBadgeNew")}
                              </span>
                            )}
                          </span>
                          <span className="mt-1 block truncate text-[13px] text-foreground/70">
                            {c.phone?.trim() ? <bdi dir="ltr">{c.phone}</bdi> : t("custNoPhone")}
                          </span>
                        </span>

                        <span className="flex shrink-0 flex-col items-end gap-1">
                          {sort === "value" && c.bookedValue > 0 ? (
                            <bdi dir="ltr" className="text-[13px] text-foreground/70">
                              ₪{c.bookedValue.toLocaleString("en-US")}
                            </bdi>
                          ) : c.visits > 0 ? (
                            <span className="text-[13px] text-foreground/70">
                              {visitsLabel(c.visits, lang)}
                            </span>
                          ) : null}
                          <span className="text-[13px] text-foreground/70">
                            {c.lastPastVisit
                              ? daysAgoLabel(daysBetween(c.lastPastVisit, todayStr), lang)
                              : t("custNoVisitsYet")}
                          </span>
                        </span>

                        <ForwardArrow className="h-4 w-4 shrink-0 text-foreground/40" />
                      </button>

                      {isFitnessStudio && (() => {
                        // One representative package per customer, chosen by the
                        // same rule the packages tab uses (lib/packageSelection),
                        // so the two screens can never disagree.
                        const pkg = packagesByCustomer.get(c.key)?.[0];
                        if (!pkg) {
                          return (
                            <button
                              onClick={() => setSellTo(c.key)}
                              className="my-auto me-3 inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full bg-accent px-3 text-[13px] font-semibold text-accent-foreground transition-transform active:scale-95"
                            >
                              <UserPlus className="h-3.5 w-3.5" />
                              {t("sellPackage")}
                            </button>
                          );
                        }
                        const label = packageStatusLabel(pkg);
                        return (
                          <span
                            className={`my-auto me-3 shrink-0 rounded-full border px-2 py-0.5 text-[13px] font-medium whitespace-nowrap ${packageStatusClass(pkg)}`}
                          >
                            {t(label as never)}
                            {label === "packageActive" &&
                              ` · ${pkg.entries_remaining} ${t("entriesShort")}`}
                          </span>
                        );
                      })()}
                    </li>
                  );
                })}
              </ul>

              {hasMore && (
                <button
                  ref={moreRef}
                  type="button"
                  onClick={() => setShown((n) => n + PAGE_SIZE)}
                  className="mt-3 flex min-h-11 w-full items-center justify-center rounded-2xl bg-white/50 text-[13px] font-semibold text-orange-700 hover:bg-white/70"
                >
                  {t("custShowMore")}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <SellPackageSheet
        open={!!sellTo}
        onOpenChange={(open) => !open && setSellTo(null)}
        presetCustomerKey={sellTo}
      />
    </div>
  );
}

function EmptyState({ icon, title, help }: { icon: React.ReactNode; title: string; help: string }) {
  return (
    <motion.div
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.5, ease: [0.16, 1, 0.3, 1] }}
      className="glass-card rounded-2xl p-8 flex flex-col items-center text-center gap-3 mt-2"
    >
      <span className="flex items-center justify-center h-14 w-14 rounded-2xl bg-accent/10">{icon}</span>
      <p className="font-semibold text-foreground">{title}</p>
      <p className="text-sm text-foreground/70 max-w-[16rem]">{help}</p>
    </motion.div>
  );
}
