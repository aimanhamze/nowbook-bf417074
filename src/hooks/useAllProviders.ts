import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { Database } from "@/integrations/supabase/types";
import type { Provider, Service } from "@/lib/mock-data";
import type { Lang } from "@/lib/translations";
import type { SocialLinks } from "@/lib/socialLinks";
import type { AvailabilityRow, StatusOverrideRow } from "@/lib/providerStatus";
import { bookingDuration } from "@/lib/bookingDuration";
// Shared date→hours resolver + types. ONE source of truth for "hours for date X",
// reused by the slot logic below AND the customer profile's hours display.
import {
  resolveDayHours,
  narrowToStaff,
  staffDayWindow,
  NO_BLOCKED_DATES,
  toLocalDateStr,
  type MonthlySettings,
  type DateOverrideRow,
  type DayWindow,
} from "@/lib/availabilityResolver";
import { usePublicStaffHours } from "./useProviderStaffHours";
import { usePublicStaffTimeOff } from "./useProviderStaffTimeOff";
import { availabilityWindow } from "@/lib/availabilityWindow";
import { parallelOverlapAllowed } from "@/lib/parallelOverlap";
import { fetchByDateWindow, PAGE_SIZE } from "@/lib/fetchAll";
import {
  fetchAllProvidersBlockedDates,
  fetchAllProvidersDateOverrides,
  fetchPublicBlockedDates,
  fetchPublicDateOverrides,
  scheduleFromDate,
} from "@/lib/scheduleFetch";

export interface DbProvider {
  id: string;
  user_id: string;
  business_name: string;
  category: string;
  address: string;
  about: string | null;
  phone: string | null;
  cover_image: string | null;
  avatar_image: string | null;
  average_rating: number | null;
  min_lead_time_minutes: number;
  booking_window_days?: number;
  social_links: SocialLinks | null;
  requires_booking_approval?: boolean;
  show_prices?: boolean;
  is_visible?: boolean;
  // Customer self-cancel cutoff in hours (added by 20260622000001 migration;
  // typed here so it's available before types.ts is regenerated).
  cancellation_notice_hours?: number;
  // Multi-staff opt-in flag (added by 20260724000001 migration; same
  // typed-here-before-regen convention as cancellation_notice_hours).
  staff_enabled?: boolean;
  // Customer self-reschedule opt-in (added by 20261003000001 migration; same
  // typed-here-before-regen convention).
  allow_customer_reschedule?: boolean;
  // Waiting-list opt-in (20261017000001 migration; same typed-here-before-regen
  // convention).
  waitlist_enabled?: boolean;
  // Short link (20261209000001). Arrives with the select("*") below.
  slug?: string | null;
}

export interface DbService {
  id: string;
  provider_id: string;
  name: string;
  duration: number;
  price: number;
  is_active: boolean;
  sort_order: number;
  service_type: string;
  max_capacity: number;
  scheduled_time: string | null;
  latest_start_time: string | null;
  customer_notes_enabled?: boolean;
  customer_notes_placeholder?: string | null;
  // Optional service image (added by 20261106000001 migration; same
  // typed-here-before-regen convention as cancellation_notice_hours).
  image_url?: string | null;
  // Optional text about the service (20261227000001 migration).
  description?: string | null;
}

export interface SlotCapacity {
  time: string;
  bookedCount: number;
  maxCapacity: number;
  spotsLeft: number;
  isFull: boolean;
}

export function dbProviderToProvider(dbp: DbProvider, services: DbService[], reviewCount = 0): Provider {
  const name = { he: dbp.business_name, ar: dbp.business_name, en: dbp.business_name };
  const address = { he: dbp.address, ar: dbp.address, en: dbp.address };
  const about = { he: dbp.about, ar: dbp.about, en: dbp.about };

  return {
    id: dbp.id,
    // DEPENDENCY: "Other branches" on the provider page groups branches by this
    // value, read from the public select("*") above. The open ticket to stop
    // exposing provider_profiles.user_id publicly would make every page's
    // section silently vanish — keep an owner-group key (an opaque one is
    // fine) or derive siblings server-side when that ticket lands.
    ownerId: dbp.user_id,
    slug: dbp.slug ?? null,
    name,
    category: dbp.category || "barber",
    rating: dbp.average_rating ?? 0,
    reviewCount,
    image: dbp.avatar_image ?? "https://images.unsplash.com/photo-1621605815971-fbc98d665033?w=400&h=400&fit=crop",
    coverImage: dbp.cover_image ?? "",
    address,
    about,
    minLeadTimeMinutes: dbp.min_lead_time_minutes ?? 15,
    bookingWindowDays: dbp.booking_window_days ?? 14,
    socialLinks: dbp.social_links ?? null,
    requiresBookingApproval: dbp.requires_booking_approval ?? false,
    showPrices: dbp.show_prices ?? true,
    cancellationNoticeHours: dbp.cancellation_notice_hours ?? 5,
    phone: dbp.phone ?? null,
    staffEnabled: dbp.staff_enabled ?? false,
    allowCustomerReschedule: dbp.allow_customer_reschedule ?? false,
    waitlistEnabled: dbp.waitlist_enabled ?? false,
    services: services.filter(s => s.is_active).map(s => ({
      id: s.id,
      name: { he: s.name, ar: s.name, en: s.name },
      duration: s.duration,
      price: s.price,
      service_type: (s.service_type as 'private' | 'group') || 'private',
      max_capacity: s.max_capacity ?? 1,
      scheduled_time: s.scheduled_time ?? null,
      latest_start_time: s.latest_start_time ?? null,
      customer_notes_enabled: s.customer_notes_enabled ?? false,
      customer_notes_placeholder: s.customer_notes_placeholder ?? null,
      // Blank string treated as "no image" so the UI never renders an empty <img>.
      image_url: s.image_url?.trim() || null,
      description: s.description?.trim() || null,
    })),
  };
}

export function useAllProviders() {
  const dbQuery = useQuery({
    queryKey: ["all-providers"],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data: profiles, error: pErr } = await supabase
        .from("provider_profiles")
        .select("*")
        .eq("is_visible", true);
      if (pErr) throw pErr;

      const { data: services, error: sErr } = await supabase
        .from("provider_services")
        .select("*")
        .eq("is_active", true)
        .order("sort_order");
      if (sErr) throw sErr;

      // Single anon-readable round-trip: pull every review's provider_id and tally
      // counts in JS (no per-provider N+1). average_rating already gives the score;
      // this fills in the count for "4.8 (98)"-style displays.
      const { data: reviewRows, error: rErr } = await supabase
        .from("reviews")
        .select("provider_id");
      if (rErr) throw rErr;
      const reviewCounts = new Map<string, number>();
      for (const r of reviewRows || []) {
        reviewCounts.set(r.provider_id, (reviewCounts.get(r.provider_id) ?? 0) + 1);
      }

      return (profiles || []).map(p => dbProviderToProvider(
        p as DbProvider,
        (services || []).filter(s => s.provider_id === p.id) as DbService[],
        reviewCounts.get(p.id) ?? 0
      ));
    },
  });

  return {
    providers: dbQuery.data || [],
    isLoading: dbQuery.isLoading,
    error: dbQuery.error,
  };
}

export function useProviderById(id: string | undefined) {
  const { providers, isLoading } = useAllProviders();
  const provider = providers.find(p => p.id === id);
  return { provider, isLoading };
}

/**
 * Fetch a provider's weekly availability rows + blocked dates for public/read-only use
 * (e.g. status pills on the provider detail page). Reuses the same query keys as
 * useRealAvailability so React Query dedupes the network calls when both are mounted.
 */
export function usePublicProviderSchedule(providerId: string | undefined) {
  const availabilityQuery = useQuery({
    queryKey: ["provider-availability-public", providerId],
    queryFn: async () => {
      if (!providerId) return [];
      const { data, error } = await supabase
        .from("provider_availability")
        .select("*")
        .eq("provider_id", providerId)
        .order("day_of_week");
      if (error) throw error;
      return data || [];
    },
    enabled: !!providerId,
  });

  // Same key AND same fetcher as useRealAvailability (they share one cache entry):
  // from yesterday onward, paged — see lib/scheduleFetch for why.
  const blockedDatesQuery = useQuery({
    queryKey: ["provider-blocked-dates-public", providerId],
    queryFn: async () => {
      if (!providerId) return [];
      return fetchPublicBlockedDates(providerId, scheduleFromDate());
    },
    enabled: !!providerId,
  });

  // ── Monthly-mode settings + per-date overrides ──────────────────────────────
  // Same query keys / casts / retry:false as useRealAvailability (booking flow),
  // so React Query dedupes the round-trips when both are mounted and a
  // pre-migration DB can never break the weekly path. For weekly providers this
  // the monthly settings are inert (mode resolves to 'weekly'); overrides are
  // read in BOTH modes (special opening days, see resolveDayHours).
  const monthlySettingsQuery = useQuery({
    queryKey: ["provider-monthly-settings", providerId],
    staleTime: 5 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      if (!providerId) return null;
      const { data, error } = await supabase
        .from("provider_profiles" as any)
        .select("availability_mode, monthly_default_available, monthly_default_start, monthly_default_end")
        .eq("id", providerId)
        .maybeSingle();
      if (error) throw error;
      return data as MonthlySettings | null;
    },
    enabled: !!providerId,
  });

  // Same key AND same fetcher as useRealAvailability: from yesterday onward, paged.
  const overridesQuery = useQuery({
    queryKey: ["provider-date-overrides", providerId],
    retry: false,
    queryFn: async () => {
      if (!providerId) return [];
      return fetchPublicDateOverrides(providerId, scheduleFromDate());
    },
    enabled: !!providerId,
  });

  // Concrete settings, DEFAULTING TO WEEKLY when the row/columns are absent, so
  // the weekly display is chosen for every existing provider and any
  // pre-migration state. Mirrors useRealAvailability's defaulting exactly.
  const monthlySettings: MonthlySettings = {
    availability_mode:
      monthlySettingsQuery.data?.availability_mode === "monthly" ? "monthly" : "weekly",
    monthly_default_available: monthlySettingsQuery.data?.monthly_default_available ?? true,
    monthly_default_start: monthlySettingsQuery.data?.monthly_default_start ?? "09:00",
    monthly_default_end: monthlySettingsQuery.data?.monthly_default_end ?? "17:00",
  };

  return {
    availability: availabilityQuery.data || [],
    blockedDates: blockedDatesQuery.data || [],
    monthlySettings,
    overrides: overridesQuery.data || [],
    isLoading: availabilityQuery.isLoading || blockedDatesQuery.isLoading,
  };
}

export interface ProviderSchedule {
  availability: AvailabilityRow[];
  blockedDates: string[];
  overrides: StatusOverrideRow[];
}

/**
 * Batched schedule fetch for ALL providers — used by the Home page to render
 * open/closed status pills without an N+1 per-provider query. Three round-trips
 * total (availability + future blocked dates + future date overrides), grouped
 * by provider_id in JS.
 */
export function useAllProviderSchedules() {
  const availabilityQuery = useQuery({
    queryKey: ["all-provider-availability"],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("provider_availability")
        .select("provider_id, day_of_week, start_time, end_time, is_available, repeat_every_weeks, repeat_anchor_date");
      if (error) throw error;
      return data || [];
    },
  });

  // Every provider's rows in ONE query — the read most likely to pass the
  // 1000-row cap, so it is paged. The lower bound moves from today's UTC date to
  // the shared local "yesterday": for the pill (which only reads today) that is
  // a superset, never a loss — the old UTC bound already reached back a day
  // around Israeli midnight.
  const blockedDatesQuery = useQuery({
    queryKey: ["all-provider-blocked-dates"],
    staleTime: 5 * 60 * 1000,
    queryFn: () => fetchAllProvidersBlockedDates(scheduleFromDate()),
  });

  // Same lower bound and paging as the blocked dates above. An override for
  // today (special opening, or a monthly day's own hours) drives the pill.
  const overridesQuery = useQuery({
    queryKey: ["all-provider-date-overrides"],
    staleTime: 5 * 60 * 1000,
    queryFn: () => fetchAllProvidersDateOverrides(scheduleFromDate()),
  });

  const schedulesByProviderId = useMemo(() => {
    const map = new Map<string, ProviderSchedule>();
    const ensure = (id: string): ProviderSchedule => {
      let entry = map.get(id);
      if (!entry) {
        entry = { availability: [], blockedDates: [], overrides: [] };
        map.set(id, entry);
      }
      return entry;
    };

    for (const row of availabilityQuery.data || []) {
      ensure(row.provider_id).availability.push({
        day_of_week: row.day_of_week,
        start_time: row.start_time,
        end_time: row.end_time,
        is_available: row.is_available,
      });
    }
    for (const row of blockedDatesQuery.data || []) {
      ensure(row.provider_id).blockedDates.push(row.blocked_date);
    }
    for (const row of overridesQuery.data || []) {
      ensure(row.provider_id).overrides.push({
        override_date: row.override_date,
        is_available: row.is_available,
        start_time: row.start_time,
        end_time: row.end_time,
      });
    }
    return map;
  }, [availabilityQuery.data, blockedDatesQuery.data, overridesQuery.data]);

  return {
    schedulesByProviderId,
    isLoading: availabilityQuery.isLoading || blockedDatesQuery.isLoading || overridesQuery.isLoading,
  };
}

/** One row of get_provider_busy_slots — what the slot pipeline overlaps against. */
export type BusySlotRow = Database["public"]["Functions"]["get_provider_busy_slots"]["Returns"][number];

/** Per-call options for getAvailableSlots. Every field omitted = today's behaviour. */
export interface SlotOptions {
  /** Pretend the day has no bookings (waiting list: "could this day offer anything?"). Wins over `bookings`. */
  ignoreBookings?: boolean;
  /** Overlap against these rows instead of the hook's own fetch window (recurring series range). */
  bookings?: readonly BusySlotRow[];
  /** The selected member's days off, instead of the hook's own fetch window. */
  staffTimeOff?: ReadonlySet<string>;
}

/** Fetch real availability for a provider */
// AVAILABILITY_WINDOW_DAYS and the [fromStr, toStr] derivation now live in
// lib/availabilityWindow, because usePublicStaffTimeOff needs the SAME window to
// build the SAME query key — two independent derivations could split one cache
// into two. The value and the resulting strings are unchanged.

// selectedStaffId (multi-staff Phase 3): OPTIONAL staff filter for the private
// slot builder. Omitted / null → NO filtering, byte-identical to the pre-staff
// behavior — every existing caller passes one argument and is unaffected. The
// customer staff picker (Phase 4) will thread the chosen provider_staff.id.
export function useRealAvailability(providerId: string | undefined, selectedStaffId?: string | null) {
  // Local date window [today, today + AVAILABILITY_WINDOW_DAYS], from the shared
  // helper. LOCAL date strings (never toISOString) so the window matches how
  // booking_date is stored/compared and the queryKey stays stable within a day.
  const { fromStr, toStr } = availabilityWindow();

  const availabilityQuery = useQuery({
    queryKey: ["provider-availability-public", providerId],
    queryFn: async () => {
      if (!providerId) return [];
      const { data, error } = await supabase
        .from("provider_availability")
        .select("*")
        .eq("provider_id", providerId)
        .order("day_of_week");
      if (error) throw error;
      return data || [];
    },
    enabled: !!providerId,
  });

  // Same key AND same fetcher as usePublicProviderSchedule (one shared cache
  // entry): from yesterday onward, paged. Every flow on this hook starts its
  // calendar at today — see lib/scheduleFetch.
  const blockedDatesQuery = useQuery({
    queryKey: ["provider-blocked-dates-public", providerId],
    queryFn: async () => {
      if (!providerId) return [];
      return fetchPublicBlockedDates(providerId, scheduleFromDate());
    },
    enabled: !!providerId,
  });

  const bookingsQuery = useQuery({
    queryKey: ["provider-bookings-public", providerId, fromStr, toStr],
    queryFn: async () => {
      if (!providerId) return [];
      // RPC (SECURITY DEFINER) instead of a direct select: RLS hides other
      // customers' and walk-in (user_id NULL) bookings from a customer, so a
      // direct select returned an incomplete set and offered taken slots. The
      // RPC returns only non-PII timing columns (booking_date, booking_time,
      // service_ids) for the provider's active bookings in the window.
      //
      // Fetched through fetchByDateWindow: the RPC's rows have no unique column
      // to page on, and an unpaged call is silently capped at 1000 rows — past
      // that, customers were offered slots that are already taken. A window
      // that comes back full is split by date and re-fetched; a normal window
      // is still exactly one request.
      return fetchByDateWindow(fromStr, toStr, (from, to) =>
        supabase
          .rpc("get_provider_busy_slots", {
            p_provider_id: providerId,
            p_from_date: from,
            p_to_date: to,
          })
          .range(0, PAGE_SIZE - 1),
      );
    },
    enabled: !!providerId,
  });

  const servicesQuery = useQuery({
    queryKey: ["provider-services-public", providerId],
    queryFn: async () => {
      if (!providerId) return [];
      const { data, error } = await supabase
        .from("provider_services")
        .select("id, duration, service_type, max_capacity, latest_start_time, is_parallel")
        .eq("provider_id", providerId);
      if (error) throw error;
      return data || [];
    },
    enabled: !!providerId,
  });

  // Per-provider DISPLAY granularity for the slot grid. provider_profiles is
  // anon-readable (same channel useAllProviders uses), so this works for the
  // customer booking view AND the provider walk-in sheet. Display-only: it sets
  // the spacing of candidate start-times, never any booking/overlap logic.
  const slotIntervalQuery = useQuery({
    queryKey: ["provider-slot-interval", providerId],
    staleTime: 5 * 60 * 1000,
    queryFn: async () => {
      if (!providerId) return null;
      const { data, error } = await supabase
        .from("provider_profiles")
        // Cast: column added by 20260630000001 migration; types.ts regenerated
        // after apply (matches cancellation_notice_hours / booking_window_days).
        .select("slot_interval_minutes")
        .eq("id", providerId)
        .maybeSingle();
      if (error) throw error;
      return data as { slot_interval_minutes?: number } | null;
    },
    enabled: !!providerId,
  });

  // Defensive fallback to 15 when the column/value is missing (matches the
  // migration default → zero change for providers who never set it).
  const slotStep = slotIntervalQuery.data?.slot_interval_minutes || 15;

  // ── Opt-in MONTHLY availability (added by 20260712000001 migration) ─────────
  // Kept as SEPARATE queries (not folded into slotIntervalQuery) so that on a
  // pre-migration DB — where these columns/table don't exist yet — this query
  // erroring can NEVER break slotInterval or the weekly path. retry:false keeps
  // that transient state quiet. supabase is cast to any because types.ts is
  // regenerated only AFTER apply (same pattern the slot_interval column used).
  // For every existing provider availability_mode is 'weekly', so this data is
  // inert: resolveDayHours takes the weekly branch and ignores the defaults.
  const monthlySettingsQuery = useQuery({
    queryKey: ["provider-monthly-settings", providerId],
    staleTime: 5 * 60 * 1000,
    retry: false,
    queryFn: async () => {
      if (!providerId) return null;
      // Cast the table ref (convention here for columns not yet in the generated
      // types.ts — see useProviderPhotos). Regenerating types after apply removes it.
      const { data, error } = await supabase
        .from("provider_profiles" as any)
        .select("availability_mode, monthly_default_available, monthly_default_start, monthly_default_end")
        .eq("id", providerId)
        .maybeSingle();
      if (error) throw error;
      return data as MonthlySettings | null;
    },
    enabled: !!providerId,
  });

  // Concrete settings, DEFAULTING TO WEEKLY when the row/columns are absent, so
  // the weekly branch (today's behavior) is chosen for every existing provider
  // and any pre-migration state. Defaults mirror the migration column defaults.
  const monthlySettings: MonthlySettings = {
    availability_mode:
      monthlySettingsQuery.data?.availability_mode === "monthly" ? "monthly" : "weekly",
    monthly_default_available: monthlySettingsQuery.data?.monthly_default_available ?? true,
    monthly_default_start: monthlySettingsQuery.data?.monthly_default_start ?? "09:00",
    monthly_default_end: monthlySettingsQuery.data?.monthly_default_end ?? "17:00",
  };

  // ── PER-STAFF HOURS (Phase 3) ───────────────────────────────────────────────
  // ONE query for EVERY member's rows, keyed by providerId only, indexed into a
  // Map once. `getAvailableSlots` closes over that Map, so resolving a day costs
  // a Map.get and never a round trip — which matters because dayHasAvailability
  // calls it once per rendered calendar cell.
  //
  // Gated on a member actually being SELECTED: with no selection there is
  // nothing to narrow, so a provider who does not use staff — and a customer who
  // has not reached the staff step — fires no request at all.
  const { hoursByStaff: staffHoursByStaff, isLoading: staffHoursLoading } = usePublicStaffHours(
    providerId,
    !!selectedStaffId
  );

  // The selected member's week, resolved ONCE per render rather than per day.
  // `undefined` here means "no member selected, or this member has no rows" —
  // both of which staffDayWindow turns into the identity path. Substituting an
  // empty Map would read as "configured and off every day"; the absence must
  // travel all the way to the resolver intact.
  const selectedStaffDays = selectedStaffId ? staffHoursByStaff.get(selectedStaffId) : undefined;

  // ── PER-STAFF TIME OFF (Phase 5c) ───────────────────────────────────────────
  // Same shape and the same three constraints as the hours query above: ONE
  // request for EVERY member, indexed into a Map once, gated on a member being
  // selected. Windowed to [fromStr, toStr] via the shared availabilityWindow, so
  // this key and the walk-in sheet's are identical strings.
  const { timeOffByStaff: staffTimeOffByStaff, isLoading: staffTimeOffLoading } =
    usePublicStaffTimeOff(providerId, !!selectedStaffId);

  // NO_BLOCKED_DATES rather than a fresh Set: with nobody selected, or a member
  // with no days off in the window, there is nothing to close and staffDayWindow
  // falls straight through to the hours check.
  const selectedStaffTimeOff =
    (selectedStaffId ? staffTimeOffByStaff.get(selectedStaffId) : undefined) ?? NO_BLOCKED_DATES;

  // Per-date overrides for monthly mode (mirrors blockedDatesQuery). Only
  // consulted in BOTH modes: blocked -> override -> normal hours (resolveDayHours).
  // Same key AND same fetcher as usePublicProviderSchedule: from yesterday onward, paged.
  const overridesQuery = useQuery({
    queryKey: ["provider-date-overrides", providerId],
    retry: false,
    queryFn: async () => {
      if (!providerId) return [];
      return fetchPublicDateOverrides(providerId, scheduleFromDate());
    },
    enabled: !!providerId,
  });

  /**
   * Returns available time slots for private services.
   *
   * Capacity model — "same-service pool, cross-service exclusive" — applied
   * identically here and in the prevent_booking_conflicts trigger's private
   * branch. For an incoming booking of service `primaryServiceId` with capacity
   * `capacity` over a candidate interval, among the bookings that overlap it:
   *   CLAUSE 1 (cross-service = exclusive): if ANY overlap is for a DIFFERENT
   *     primary service, hide the slot (provider is otherwise occupied).
   *   CLAUSE 2 (same-service pool): if same-service overlaps >= capacity, hide.
   *   else show.
   * `primaryServiceId` is the incoming service id; each existing booking's
   * primary service is service_ids[0] (= the trigger's service_ids[1]).
   *
   * With capacity 1 this reduces to "any overlap blocks" — a different-service
   * overlap trips clause 1, a same-service overlap trips clause 2 (count >= 1) —
   * exactly the pre-capacity behavior, so normal services are unaffected.
   *
   * The overlap test (t < bi.end && bi.start < t + neededDuration) is the same
   * half-open interval intersection the trigger uses
   * (new_start < b.end && b.start < new_start + new_duration), so the client
   * never offers a slot the trigger would reject, nor hides one it would allow.
   */
  // `options.bookings` / `options.staffTimeOff` (recurring series): the same
  // pipeline over data fetched for a range BEYOND the hook's own fetch window
  // (a weekly series reaches 77 days). They REPLACE the hook's own bookings /
  // the selected member's time off for this one call; omitted = untouched.
  //
  // `options.ignoreBookings` (waiting list): run the SAME pipeline as if the day
  // had no bookings at all — same hours, staff narrowing, break, grid, duration
  // and latest_start_time. It answers "could this day offer anything?", which
  // tells a genuinely full day apart from one that lead time, latest_start_time
  // or a too-short window leaves empty. Omitted = byte-identical to before.
  const getAvailableSlots = (
    date: Date,
    requestedDuration?: number,
    capacity = 1,
    primaryServiceId?: string,
    latestStartTime?: string | null,
    options?: SlotOptions,
  ): string[] => {
    if (!providerId) return [];

    const dateStr = toLocalDateStr(date);

    // Resolve this provider's open window for `date` via the SINGLE shared helper
    // (blocked-check → mode branch → weekday lookup). For weekly providers this
    // returns exactly what the old inline code did. null === closed.
    const shopWindow = resolveDayHours(
      date,
      monthlySettings,
      availabilityQuery.data || [],
      blockedDatesQuery.data || [],
      overridesQuery.data || [],
    );

    // PER-STAFF NARROWING (Phase 3). resolveDayHours is untouched — this
    // composes over its output. With no member selected, or a member who has no
    // hours rows, narrowToStaff returns `shopWindow` ITSELF and this line is the
    // identity, so every existing provider gets byte-identical behaviour.
    // Deliberately NOT applied in getGroupSlotsWithCapacity below: group
    // capacity is pooled shop-wide and the trigger's group branch is staff-blind.
    const dayWindow = narrowToStaff(
      shopWindow,
      staffDayWindow(date, selectedStaffDays, options?.staffTimeOff ?? selectedStaffTimeOff),
    );
    if (!dayWindow) return [];

    // A member is selected but their hours or days off have not arrived yet.
    // Fail CLOSED rather than offering the un-narrowed shop window and retracting
    // it a moment later: this is an offering rule, and briefly showing nothing is
    // the same thing the page already does while the weekly rows load. Time off
    // is included for the same reason — offering a day the member is away and
    // then withdrawing it is the worst of the available behaviours.
    if (selectedStaffId && (staffHoursLoading || staffTimeOffLoading)) return [];

    const services = servicesQuery.data || [];

    // Build list of booked intervals [start, end) in minutes, keeping each
    // booking's primary service id (service_ids[0], = the trigger's
    // service_ids[1]) so the same-service / cross-service rule can be applied.
    const bookedIntervals: { start: number; end: number; serviceId: string | undefined }[] = [];
    (options?.ignoreBookings ? [] : options?.bookings ?? bookingsQuery.data ?? [])
      .filter(b => b.booking_date === dateStr)
      // STAFF LANES (mirrors the trigger's `b.staff_id IS NOT DISTINCT FROM
      // NEW.staff_id` in clauses 5+7, added in the same PR — 20260724000002):
      // with a staff member selected, drop only bookings assigned to a
      // DIFFERENT staff member; keep same-staff bookings AND NULL-staff
      // bookings. Keeping NULL-staff rows is DELIBERATELY STRICTER than the
      // trigger (which puts NULL in its own lane, so a NULL-staff booking and
      // a staff-A booking may coexist): a NULL-staff booking predates staff
      // assignment and must block EVERY staff member's display — treating it
      // as "its own lane" would show every barber free at a genuinely booked
      // time. Over-blocking is the safe direction: the client may hide a slot
      // the trigger would accept, never offer one it would reject. With no
      // staff selected (undefined/null) nothing is filtered — identical to
      // today for non-staff providers and for staff providers pre-selection.
      // Cast: the RPC's staff_id column lands in generated types only after
      // the 20260724000002 migration is applied + types regen (repo
      // convention for pre-regen columns, see slot_interval_minutes above).
      .filter(b => {
        if (!selectedStaffId) return true;
        const bookingStaffId = (b as { staff_id?: string | null }).staff_id;
        return bookingStaffId == null || bookingStaffId === selectedStaffId;
      })
      .forEach(b => {
        const bookingStart = parseTime(b.booking_time);
        // Shared with both CalendarTab views and RescheduleSheet, and mirrors
        // the conflict trigger's own COALESCE(duration_override, SUM(duration)).
        const totalDuration = bookingDuration(b, services);
        bookedIntervals.push({
          start: bookingStart,
          end: bookingStart + totalDuration,
          serviceId: (b.service_ids || [])[0],
        });
      });

    // SLOT_STEP = display granularity (provider's slot_interval_minutes). It only
    // controls the SPACING of offered start-times; it is decoupled from
    // neededDuration (which keeps its own 15-min fallback) so changing the
    // interval never changes how long a booking is or the overlap math below.
    const SLOT_STEP = slotStep;
    const start = parseTime(dayWindow.start_time);
    const end = parseTime(dayWindow.end_time);
    const neededDuration = requestedDuration || 15;

    const breakStart = dayWindow.break_start ? parseTime(dayWindow.break_start) : null;
    const breakEnd = dayWindow.break_end ? parseTime(dayWindow.break_end) : null;

    const slotCapacity = capacity > 0 ? capacity : 1;
    // PARALLEL EXCEPTION (mirrors prevent_booking_conflicts Clause 1): a
    // cross-service overlap is NOT a conflict when BOTH the incoming primary
    // service and the existing booking's primary service have is_parallel=true.
    // Missing service / flag → treated non-parallel (still blocks), matching the
    // trigger's COALESCE(..., false) fail-safe. This only relaxes the
    // cross-service mirror; same-service capacity (Clause 2) and group logic are
    // untouched, so a parallel service never bypasses its own capacity.
    //
    // TEMPORARILY OFF (lib/parallelOverlap, PARALLEL_OVERLAP_ENABLED): the
    // trigger live on PROD has no parallel rule and refuses these overlaps, so
    // while the constant is false this exception never applies and a parallel
    // overlap blocks like any other. Every caller of getAvailableSlots (the
    // customer flow, both reschedule sheets, the walk-in sheet and the series
    // preview) goes through this one line.
    const isParallel = (sid: string | undefined): boolean =>
      !!services.find(s => s.id === sid)?.is_parallel;
    const newIsParallel = isParallel(primaryServiceId);
    const latestStartMins = latestStartTime ? parseTime(latestStartTime) : null;
    const slots: string[] = [];
    for (let t = start; t + neededDuration <= end; t += SLOT_STEP) {
      if (latestStartMins !== null && t > latestStartMins) continue;
      const overlapping = bookedIntervals.filter(
        bi => t < bi.end && bi.start < t + neededDuration
      );
      // CLAUSE 1 (cross-service exclusive): an overlap for a DIFFERENT primary
      // service blocks the slot — UNLESS both services are parallel (exception
      // above). CLAUSE 2 (same-service pool): same-service overlaps may share up
      // to slotCapacity. Mirrors the trigger's clauses exactly; with capacity 1
      // and no parallel flag this is "any overlap blocks".
      const hasDifferentService = overlapping.some(
        bi => bi.serviceId !== primaryServiceId
          && !parallelOverlapAllowed(newIsParallel, isParallel(bi.serviceId))
      );
      const sameServiceCount = overlapping.filter(bi => bi.serviceId === primaryServiceId).length;
      const inBreak = breakStart !== null && breakEnd !== null
        && t >= breakStart && t < breakEnd;
      if (!hasDifferentService && sameServiceCount < slotCapacity && !inBreak) {
        const h = Math.floor(t / 60);
        const m = t % 60;
        slots.push(`${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`);
      }
    }
    return slots;
  };

  /** Returns ALL time slots with capacity info for group services */
  // DELIBERATELY STAFF-FREE (multi-staff v1): group capacity is a pooled shop
  // resource — the trigger's group branch has no staff predicate and group
  // services are excluded from staff selection, so selectedStaffId is ignored
  // here on purpose. Do not add a staff filter without changing the trigger.
  const getGroupSlotsWithCapacity = (date: Date, maxCapacity: number): SlotCapacity[] => {
    if (!providerId) return [];

    const dateStr = toLocalDateStr(date);

    // SAME shared helper as getAvailableSlots — one source of truth for "what are
    // this provider's hours for date X" across both private and group flows.
    const dayWindow = resolveDayHours(
      date,
      monthlySettings,
      availabilityQuery.data || [],
      blockedDatesQuery.data || [],
      overridesQuery.data || [],
    );
    if (!dayWindow) return [];

    // Same display granularity as private slots (provider's slot_interval_minutes,
    // 15 fallback). The `+ 30` minimum-window check below is unchanged.
    const SLOT_STEP = slotStep;
    const start = parseTime(dayWindow.start_time);
    const end = parseTime(dayWindow.end_time);

    const breakStart = dayWindow.break_start ? parseTime(dayWindow.break_start) : null;
    const breakEnd = dayWindow.break_end ? parseTime(dayWindow.break_end) : null;

    const bookingsForDate = (bookingsQuery.data || []).filter(b => b.booking_date === dateStr);

    const result: SlotCapacity[] = [];
    for (let t = start; t + 30 <= end; t += SLOT_STEP) {
      const inBreak = breakStart !== null && breakEnd !== null
        && t >= breakStart && t < breakEnd;
      if (inBreak) continue;
      const h = Math.floor(t / 60);
      const m = t % 60;
      const time = `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
      const bookedCount = bookingsForDate.filter(b => b.booking_time === time).length;
      const spotsLeft = Math.max(0, maxCapacity - bookedCount);
      result.push({ time, bookedCount, maxCapacity, spotsLeft, isFull: bookedCount >= maxCapacity });
    }
    return result;
  };

  /**
   * COPY ONLY — never gates a slot, never hides a day.
   *
   * "No times on this day" has three different causes and the customer deserves
   * to be told which: the shop is closed, the chosen member is not working, or
   * everything is booked. The slot pipeline collapses all three into an empty
   * array, so this answers the middle one: the SHOP is open on `date` but the
   * selected member's narrowed window is null.
   *
   * Returns false with no member selected, and false when the shop itself is
   * closed — that case already has its own message.
   */
  const staffOffOnDate = (date: Date): boolean => {
    if (!selectedStaffId) return false;
    const shopWindow = resolveDayHours(
      date,
      monthlySettings,
      availabilityQuery.data || [],
      blockedDatesQuery.data || [],
      overridesQuery.data || [],
    );
    if (!shopWindow) return false;
    return (
      narrowToStaff(shopWindow, staffDayWindow(date, selectedStaffDays, selectedStaffTimeOff)) ===
      null
    );
  };

  /**
   * The two windows classifyDay needs, for the CUSTOMER flow: the shop's own
   * hours for `date`, and those hours narrowed to the selected member — the
   * same resolveDayHours → narrowToStaff composition getAvailableSlots runs, so
   * the verdict can never disagree with the slots. (useResolvedDayWindow is the
   * provider-side equivalent and resolves only the signed-in provider.)
   * Read-only; nothing calls it unless the provider has the waiting list on.
   */
  // `staffTimeOff` replaces the selected member's time off for this call (see
  // SlotOptions); omitted = the hook's own fetch window, as before.
  const resolveDayWindows = (
    date: Date,
    staffTimeOff?: ReadonlySet<string>,
  ): { shop: DayWindow | null; narrowed: DayWindow | null } => {
    const shop = resolveDayHours(
      date,
      monthlySettings,
      availabilityQuery.data || [],
      blockedDatesQuery.data || [],
      overridesQuery.data || [],
    );
    return {
      shop,
      narrowed: narrowToStaff(shop, staffDayWindow(date, selectedStaffDays, staffTimeOff ?? selectedStaffTimeOff)),
    };
  };

  /**
   * Fetch the busy slots again NOW and return the fresh rows (undefined when
   * the request failed). For a caller about to write a booking: pass the rows
   * to getAvailableSlots as `options.bookings` to ask "is this time still
   * free?" against the database as it is this second, without waiting for a
   * re-render. Also refreshes the hook's own cache entry.
   */
  const refetchBusySlots = async (): Promise<BusySlotRow[] | undefined> => {
    const result = await bookingsQuery.refetch();
    return result.isError ? undefined : result.data;
  };

  return {
    getAvailableSlots,
    getGroupSlotsWithCapacity,
    refetchBusySlots,
    staffOffOnDate,
    resolveDayWindows,
    isLoading: availabilityQuery.isLoading,
    // True until EVERY input to the slot calculation has arrived. Rendering can
    // ignore it; a caller that DECIDES something from the slots (e.g. "is the
    // restored slot still free?") must wait on it, or it reads a partial
    // answer as "no slots".
    slotsLoading:
      availabilityQuery.isLoading ||
      blockedDatesQuery.isLoading ||
      bookingsQuery.isLoading ||
      servicesQuery.isLoading ||
      slotIntervalQuery.isLoading ||
      monthlySettingsQuery.isLoading ||
      overridesQuery.isLoading ||
      staffHoursLoading ||
      staffTimeOffLoading,
  };
}

function parseTime(timeStr: string): number {
  const [h, m] = timeStr.split(":").map(Number);
  return h * 60 + (m || 0);
}
