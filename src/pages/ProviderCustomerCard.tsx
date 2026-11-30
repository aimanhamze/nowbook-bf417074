import { useEffect, useMemo, useState } from "react";
import { Navigate, useLocation, useNavigate } from "react-router-dom";
import {
  CalendarCheck,
  CalendarClock,
  CalendarPlus,
  CalendarX,
  ChevronDown,
  History,
  Info,
  MessageCircle,
  Phone,
  Receipt,
  Sparkles,
  Star,
  User,
  Wallet,
} from "lucide-react";
import { useLang } from "@/contexts/LangContext";
import { useAuth } from "@/contexts/AuthContext";
import { useProviderProfile } from "@/hooks/useProviderProfile";
import { useProviderCustomerCard } from "@/hooks/useProviderCustomerCard";
import { useProviderServices } from "@/hooks/useProviderServices";
import { NewBookingSheet } from "@/components/dashboard/NewBookingSheet";
import { BackArrow } from "@/components/ui/directional-icon";
import { Button } from "@/components/ui/button";
import { SectionLabel } from "@/components/ui/SectionLabel";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { providerDesktopPage, providerDesktopColumn } from "@/components/layout/providerDesktop";
import { ProviderPageTitle } from "@/components/branch/ProviderPageTitle";
import { cn } from "@/lib/utils";
import { listName } from "@/lib/customerList";
import {
  bookingNotes,
  compactDate,
  formatPrice,
  formatShekels,
  fullDate,
  historyStatus,
  shortTime,
  summaryTiles,
  toAmount,
  type CardBooking,
  type HistoryStatus,
  type NoteKind,
  type SummaryTile,
} from "@/lib/customerCard";
import { packageStatusClass, packageStatusLabel } from "@/lib/packageStatus";
import type { PackageStatus } from "@/integrations/supabase/packageTypes";
import { toLocalDateStr } from "@/lib/providerStats";
import { waLinkFromPhone } from "@/lib/whatsapp";
import type { Lang, TranslationKey } from "@/lib/translations";

const STATUS_LABEL: Record<HistoryStatus, TranslationKey> = {
  done: "custStatusDone",
  upcoming: "custStatusUpcoming",
  pending: "custStatusPending",
  cancelled: "custStatusCancelled",
};

// Light fill + darker text of the same hue, as the calendar's chips.
const STATUS_CLASS: Record<HistoryStatus, string> = {
  done: "bg-emerald-500/10 text-emerald-700",
  upcoming: "bg-accent/10 text-orange-700",
  pending: "bg-amber-500/15 text-amber-800",
  cancelled: "bg-rose-500/10 text-rose-700",
};

const STATUS_DOT: Record<HistoryStatus, string> = {
  done: "bg-emerald-500",
  upcoming: "bg-accent",
  pending: "bg-amber-500",
  cancelled: "bg-rose-400",
};

const NOTE_LABEL: Record<NoteKind, TranslationKey> = {
  treatment: "custNoteTreatment",
  customer: "custNoteCustomer",
  provider: "custNoteProvider",
};

const LOCALE: Record<Lang, string> = { he: "he-IL", ar: "ar", en: "en-US" };

/** "יום שלישי" — the weekday of a "YYYY-MM-DD", in the page's language. */
function weekday(d: string, lang: Lang): string {
  const [y, m, day] = d.split("-").map(Number);
  return new Intl.DateTimeFormat(LOCALE[lang], { weekday: "long" }).format(new Date(y, m - 1, day));
}

/** What a booking was for: its services, else its class, else the generic word. */
const bookingTitle = (b: CardBooking, fallback: string) =>
  b.service_names.length > 0 ? b.service_names.join(" + ") : b.class_name || fallback;

// The client card ("כרטיס לקוח"). Opened from the customers list with the
// customer's key in NAVIGATION STATE — never in the URL, because a walk-in's
// key carries the digits of their phone number. Without that state (a hard
// refresh, a pasted link) there is nothing to show: back to the list.
export default function ProviderCustomerCard() {
  const { t, lang, isRtl } = useLang();
  const { user, isProvider } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const customerKey = (location.state as { customerKey?: string } | null)?.customerKey ?? null;
  const { profile, isLoading: profileLoading } = useProviderProfile();
  const { data, isLoading, isError, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } =
    useProviderCustomerCard(customerKey);

  // "Book for this customer" opens the calendar's own walk-in sheet with the
  // customer preset. Offered only when that sheet can do something: it books
  // SERVICES (a branch with none dead-ends on its first step — a class-only
  // studio, an academy) and needs a phone to create the booking.
  const { services } = useProviderServices();
  const hasBookableService = services.some((s) => s.is_active !== false);
  const [bookOpen, setBookOpen] = useState(false);
  // The sheet seeds its calendar from this day each time it opens.
  const today = useMemo(() => new Date(), []);

  useEffect(() => {
    if (user && !isProvider) navigate("/", { replace: true });
  }, [user, isProvider, navigate]);

  if (!user || !isProvider) return null;
  if (!customerKey) return <Navigate to="/customers" replace />;

  if (!profileLoading && !profile) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center px-5 gap-4">
        <p className="text-muted-foreground text-center">{t("profileNotSetup")}</p>
        <Button onClick={() => navigate("/")}>{t("home")}</Button>
      </div>
    );
  }

  const card = data?.pages[0] ?? null;
  // Loaded, and there is no such customer at this branch (the branch was
  // switched, or their last booking was deleted): back to the list.
  if (data && !card) return <Navigate to="/customers" replace />;

  const history = data ? data.pages.flatMap((p) => p?.history ?? []) : [];
  // Hebrew and Arabic take no letter-spacing and have no capitals.
  const label = cn("text-[13px]", isRtl && "tracking-normal");

  return (
    <div
      className={`relative min-h-screen overflow-x-clip pb-24 ${providerDesktopPage}`}
      style={{ background: "var(--bg-atmosphere)" }}
    >
      {/* Warm radial accent glows — the same as the customers list. */}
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
        <header className="px-5 pt-12 pb-4">
          <div className="flex items-center gap-3">
            <button
              onClick={() => navigate("/customers")}
              className="-m-2.5 flex h-11 w-11 items-center justify-center rounded-full active:scale-95"
              aria-label={t("myCustomers")}
            >
              <BackArrow className="h-5 w-5" />
            </button>
            <ProviderPageTitle className="text-xl font-bold flex-1">{t("custCardTitle")}</ProviderPageTitle>
          </div>
        </header>

        <div className="px-5">
          {isLoading || profileLoading ? (
            <div aria-busy="true">
              <div className="h-48 rounded-3xl bg-muted animate-pulse" />
              <div className="mt-5 grid grid-cols-2 gap-3">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="h-24 rounded-2xl bg-muted animate-pulse" />
                ))}
              </div>
            </div>
          ) : isError || !card ? (
            <div className="glass-card rounded-2xl p-8 flex flex-col items-center text-center gap-3">
              <p className="font-semibold text-foreground">{t("custCardError")}</p>
              <Button variant="outline" className="min-h-11" onClick={() => refetch()}>
                {t("custCardRetry")}
              </Button>
            </div>
          ) : (
            (() => {
              const name = listName(card.name, t("customerFallback"));
              const phone = card.phone?.trim() || null;
              const { stats } = card;
              const summary = summaryTiles(card.stats);
              const tile: Record<SummaryTile, React.ReactNode> = {
                visits: (
                  <Tile
                    tone="border-violet-500/20 bg-violet-500/10"
                    icon={<CalendarCheck className="h-3 w-3 text-violet-600" />}
                    label={t("custStatVisits")}
                    value={String(stats.visits)}
                  />
                ),
                lastVisit: (
                  <Tile
                    tone="border-blue-500/20 bg-blue-500/10"
                    icon={<History className="h-3 w-3 text-blue-600" />}
                    label={t("custStatLastVisit")}
                    value={stats.last_past_visit ? <bdi dir="ltr">{compactDate(stats.last_past_visit)}</bdi> : "—"}
                  />
                ),
                value: (
                  <Tile
                    tone="border-accent/20 bg-accent/10"
                    icon={<Wallet className="h-3 w-3 text-orange-700" />}
                    label={t("custStatBookedValue")}
                    value={<bdi dir="ltr">{formatShekels(summary.money?.total ?? 0)}</bdi>}
                    valueClass="text-orange-700"
                    info={{ label: t("custBookedValueInfo"), text: t("custStatBookedValueHint") }}
                  />
                ),
                since: (
                  <Tile
                    tone="border-emerald-500/20 bg-emerald-500/10"
                    icon={<Sparkles className="h-3 w-3 text-emerald-600" />}
                    label={t("custStatSince")}
                    value={stats.first_visit ? <bdi dir="ltr">{compactDate(stats.first_visit)}</bdi> : "—"}
                  />
                ),
                cancelled: (
                  <Tile
                    tone="border-border bg-white/50"
                    icon={<CalendarX className="h-3 w-3 text-foreground/60" />}
                    label={t("custStatCancelled")}
                    value={String(stats.cancelled)}
                  />
                ),
                average: (
                  <Tile
                    tone="border-amber-500/20 bg-amber-500/10"
                    icon={<Receipt className="h-3 w-3 text-amber-700" />}
                    label={t("custStatAverage")}
                    value={<bdi dir="ltr">{formatShekels(summary.money?.average ?? 0)}</bdi>}
                  />
                ),
              };
              return (
                <>
                  {/* ── Hero ─────────────────────────────────────────────── */}
                  <section className="glass-card rounded-3xl p-4">
                    <div className="flex items-center gap-3.5">
                      <span
                        aria-hidden
                        className="flex h-14 w-14 shrink-0 items-center justify-center rounded-full bg-accent/10 text-xl font-black text-orange-700"
                      >
                        {name.placeholder ? <User className="h-7 w-7" /> : name.text.charAt(0)}
                      </span>
                      <div className="min-w-0 flex-1">
                        {/* The name wraps rather than truncates; the flex line keeps a
                            Latin name at the start side of the card. */}
                        <div className="flex">
                          <h2 dir="auto" className="min-w-0 break-words text-xl font-bold leading-tight text-foreground">
                            {name.text}
                          </h2>
                        </div>
                        <p className="mt-1 truncate text-sm text-foreground/70">
                          {phone ? <bdi dir="ltr">{phone}</bdi> : t("custNoPhone")}
                        </p>
                      </div>
                    </div>

                    {/* Actions on their own row. */}
                    {phone && (
                      <div data-testid="customer-card-actions" className="mt-4 flex items-start justify-around border-t border-border/50 pt-4">
                        <HeroAction
                          href={`tel:${phone.replace(/\s/g, "")}`}
                          label={t("custCall")}
                          className="bg-accent/10 text-orange-700"
                          icon={<Phone className="h-5 w-5" />}
                        />
                        <HeroAction
                          href={waLinkFromPhone(phone)}
                          external
                          label={t("custWhatsapp")}
                          className="bg-emerald-500/10 text-emerald-700"
                          icon={<MessageCircle className="h-5 w-5" />}
                        />
                        {hasBookableService && (
                          <HeroAction
                            onClick={() => setBookOpen(true)}
                            label={t("custBook")}
                            className="bg-violet-500/10 text-violet-700"
                            icon={<CalendarPlus className="h-5 w-5" />}
                          />
                        )}
                      </div>
                    )}
                  </section>

                  {/* The walk-in sheet, opened by the action above. Creating a
                      booking invalidates the bookings key this card lives
                      under, so the next appointment and the history refresh
                      while the card stays open. An email is not a name: such a
                      customer arrives with the name still to fill. */}
                  {phone && hasBookableService && (
                    <NewBookingSheet
                      selectedDate={today}
                      open={bookOpen}
                      onOpenChange={setBookOpen}
                      presetCustomer={{ name: name.placeholder ? "" : name.text, phone }}
                    />
                  )}

                  {/* ── Next appointment ─────────────────────────────────── */}
                  {card.next && (
                    <section className="mt-6">
                      <SectionLabel className={label}>{t("custNextAppointment")}</SectionLabel>
                      <div className="mt-2.5 glass-card-md rounded-2xl p-4 flex items-center gap-3">
                        <span
                          aria-hidden
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-accent/10 text-orange-700"
                        >
                          <CalendarClock className="h-5 w-5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="font-semibold text-foreground">
                            {weekday(card.next.booking_date, lang)}{" "}
                            <bdi dir="ltr">{fullDate(card.next.booking_date)}</bdi>
                            {" · "}
                            <bdi dir="ltr">{shortTime(card.next.booking_time)}</bdi>
                          </p>
                          <p className="mt-0.5 text-[13px] text-foreground/70">
                            <bdi>{bookingTitle(card.next, t("service"))}</bdi>
                          </p>
                        </div>
                        <StatusChip status={historyStatus(card.next)} />
                      </div>
                    </section>
                  )}

                  {/* ── Summary ──────────────────────────────────────────── */}
                  <section className="mt-6">
                    <SectionLabel className={label}>{t("custSummary")}</SectionLabel>
                    <dl
                      data-testid="customer-card-summary"
                      className={cn("mt-2.5 grid gap-2", summary.columns === 3 ? "grid-cols-3" : "grid-cols-2")}
                    >
                      {summary.tiles.map((k) => (
                        <div key={k} className="min-w-0">{tile[k]}</div>
                      ))}
                    </dl>
                  </section>

                  {/* ── Favourite services ───────────────────────────────── */}
                  {card.services.length > 0 && (
                    <section className="mt-6">
                      <SectionLabel className={label}>{t("custFavourites")}</SectionLabel>
                      <ul className="mt-2.5 flex flex-wrap gap-2">
                        {card.services.slice(0, 3).map((s) => (
                          <li
                            key={s.name}
                            className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-border bg-card px-3 py-1.5 text-[13px] text-foreground"
                          >
                            <span dir="auto" className="min-w-0 truncate font-medium">{s.name}</span>
                            <bdi dir="ltr" className="shrink-0 font-semibold text-orange-700">×{s.visits}</bdi>
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}

                  {/* ── History ──────────────────────────────────────────── */}
                  <section className="mt-6">
                    <SectionLabel className={label}>{t("custHistory")}</SectionLabel>
                    <ol className="mt-2.5 glass-card-md rounded-2xl px-4 py-1">
                      {history.map((b) => (
                        <HistoryRow key={b.id} booking={b} />
                      ))}
                    </ol>
                    {hasNextPage && (
                      <button
                        type="button"
                        disabled={isFetchingNextPage}
                        onClick={() => fetchNextPage()}
                        className="mt-3 flex min-h-11 w-full items-center justify-center rounded-2xl bg-white/50 text-[13px] font-semibold text-orange-700 hover:bg-white/70 disabled:opacity-60"
                      >
                        {t("custShowMoreHistory")}
                      </button>
                    )}
                  </section>

                  {/* ── Packages ─────────────────────────────────────────── */}
                  {card.packages.length > 0 && (
                    <section className="mt-6">
                      <SectionLabel className={label}>{t("packages")}</SectionLabel>
                      <ul className="mt-2.5 glass-card-md rounded-2xl px-4">
                        {card.packages.map((p) => {
                          const fields = { ...p, status: p.status as PackageStatus };
                          return (
                            <li key={p.id} className="flex items-center gap-3 border-b border-border/50 py-3 last:border-0">
                              <div className="min-w-0 flex-1">
                                <p className="flex font-semibold text-foreground">
                                  <span dir="auto" className="min-w-0 truncate">{p.template_name || t("packages")}</span>
                                </p>
                                <p className="mt-0.5 text-[13px] text-foreground/70">
                                  <bdi dir="ltr">{p.entries_remaining}/{p.total_entries}</bdi> {t("entriesShort")}
                                </p>
                              </div>
                              <span
                                className={`shrink-0 whitespace-nowrap rounded-full border px-2 py-0.5 text-[13px] font-medium ${packageStatusClass(fields)}`}
                              >
                                {t(packageStatusLabel(fields) as TranslationKey)}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </section>
                  )}

                  {/* ── Reviews ──────────────────────────────────────────── */}
                  {card.reviews.length > 0 && (
                    <section className="mt-6">
                      <SectionLabel className={label}>{t("reviews")}</SectionLabel>
                      <ul className="mt-2.5 glass-card-md rounded-2xl px-4">
                        {card.reviews.map((r) => (
                          <li key={r.id} className="border-b border-border/50 py-3 last:border-0">
                            <div className="flex items-center justify-between gap-3">
                              <span
                                role="img"
                                aria-label={`${r.rating}/5`}
                                className="flex gap-0.5"
                              >
                                {[1, 2, 3, 4, 5].map((n) => (
                                  <Star
                                    key={n}
                                    aria-hidden
                                    className={cn(
                                      "h-4 w-4",
                                      n <= r.rating ? "fill-amber-400 text-amber-400" : "text-foreground/20",
                                    )}
                                  />
                                ))}
                              </span>
                              <bdi dir="ltr" className="text-[13px] text-foreground/70">
                                {fullDate(toLocalDateStr(new Date(r.created_at)))}
                              </bdi>
                            </div>
                            {r.comment && (
                              <p className="mt-1.5 break-words text-sm text-foreground">
                                <bdi>{r.comment}</bdi>
                              </p>
                            )}
                          </li>
                        ))}
                      </ul>
                    </section>
                  )}
                </>
              );
            })()
          )}
        </div>
      </div>
    </div>
  );
}

/**
 * A round tinted action with its word under it: a link (call, WhatsApp) or,
 * with `onClick`, a button (book). The 48px circle is the visible target.
 */
function HeroAction({
  href,
  onClick,
  label,
  icon,
  className,
  external,
}: {
  href?: string;
  onClick?: () => void;
  label: string;
  icon: React.ReactNode;
  className: string;
  external?: boolean;
}) {
  const shell = "group flex min-w-16 flex-col items-center gap-1.5 text-[13px] font-medium text-foreground/80 outline-none";
  const body = (
    <>
      <span
        className={cn(
          // Pressed: the app's usual scale, plus a darker tint that is all
          // that remains with reduced motion.
          "flex h-12 w-12 items-center justify-center rounded-full transition group-active:scale-95 group-active:brightness-90",
          "motion-reduce:group-active:scale-100",
          "group-focus-visible:ring-2 group-focus-visible:ring-accent/50",
          className,
        )}
      >
        {icon}
      </span>
      {label}
    </>
  );
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={shell}>
        {body}
      </button>
    );
  }
  return (
    <a href={href} {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})} className={shell}>
      {body}
    </a>
  );
}

/**
 * One compact summary tile — the Statistics page's tile, smaller.
 *
 * Every tile is the same fixed height, and every value the same size and
 * weight on ONE line: a small icon and the label on top, the value under it.
 * `info` adds an info button on the label line. Its 44px tap target is
 * positioned over the tile's corner, so it never changes the tile's height.
 */
function Tile({
  tone,
  icon,
  label,
  value,
  valueClass,
  info,
}: {
  tone: string;
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  valueClass?: string;
  info?: { label: string; text: string };
}) {
  return (
    <div className={cn("relative h-[4.25rem] rounded-2xl border px-2 py-2.5", tone)}>
      <dt className="flex h-5 items-center gap-1 whitespace-nowrap text-[13px] leading-5 text-foreground/70">
        <span aria-hidden className="shrink-0">{icon}</span>
        <span>{label}</span>
      </dt>
      <dd
        data-testid="customer-card-value"
        className={cn("mt-0.5 whitespace-nowrap text-[17px] font-bold leading-6 text-foreground", valueClass)}
      >
        {value}
      </dd>
      {info && (
        <Popover>
          <PopoverTrigger
            aria-label={info.label}
            className="absolute -top-0.5 end-[-0.4rem] flex h-11 w-11 items-center justify-center rounded-full text-foreground/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            <Info aria-hidden className="h-3.5 w-3.5" />
          </PopoverTrigger>
          <PopoverContent align="end" className="w-64 rounded-xl p-3 text-sm text-foreground">
            {info.text}
          </PopoverContent>
        </Popover>
      )}
    </div>
  );
}

function StatusChip({ status }: { status: HistoryStatus }) {
  const { t } = useLang();
  return (
    <span
      className={cn(
        "shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[13px] font-medium leading-tight",
        STATUS_CLASS[status],
      )}
    >
      {t(STATUS_LABEL[status])}
    </span>
  );
}

/**
 * One booking on the timeline: date and time, what it was for, the price, a
 * status chip — and its notes folded underneath, each with its own label.
 */
function HistoryRow({ booking: b }: { booking: CardBooking }) {
  const { t } = useLang();
  const [open, setOpen] = useState(false);
  const status = historyStatus(b);
  const notes = bookingNotes(b);
  const price = toAmount(b.total_price);

  return (
    <li className="relative border-b border-border/50 py-3 ps-5 last:border-0">
      <span aria-hidden className={cn("absolute start-0 top-[1.15rem] h-2 w-2 rounded-full", STATUS_DOT[status])} />
      <div className="flex items-center justify-between gap-3">
        <span className="text-sm font-semibold text-foreground">
          <bdi dir="ltr">{fullDate(b.booking_date)}</bdi>
          {" · "}
          <bdi dir="ltr">{shortTime(b.booking_time)}</bdi>
        </span>
        <StatusChip status={status} />
      </div>
      <div className="mt-1 flex items-baseline justify-between gap-3 text-[13px] text-foreground/70">
        <bdi className="min-w-0">{bookingTitle(b, t("service"))}</bdi>
        {price > 0 && (
          <bdi dir="ltr" className={cn("shrink-0", status === "cancelled" && "line-through")}>
            {formatPrice(b.total_price)}
          </bdi>
        )}
      </div>

      {notes.length > 0 && (
        <>
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="-ms-2 mt-1 flex min-h-11 items-center gap-1 rounded-xl px-2 text-[13px] font-medium text-orange-700 transition active:scale-95 active:bg-accent/10 motion-reduce:active:scale-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent/50"
          >
            {t("custNotes")} <bdi dir="ltr">({notes.length})</bdi>
            <ChevronDown
              aria-hidden
              className={cn("h-4 w-4 transition-transform motion-reduce:transition-none", open && "rotate-180")}
            />
          </button>
          {open && (
            <dl className="mb-1 space-y-2 rounded-xl bg-white/50 p-3">
              {notes.map((n) => (
                <div key={n.kind}>
                  <dt className="text-[13px] font-semibold text-foreground/70">{t(NOTE_LABEL[n.kind])}</dt>
                  <dd className="mt-0.5 whitespace-pre-wrap break-words text-sm text-foreground">
                    <bdi>{n.text}</bdi>
                  </dd>
                </div>
              ))}
            </dl>
          )}
        </>
      )}
    </li>
  );
}
