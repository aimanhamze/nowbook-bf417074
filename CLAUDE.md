# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm run dev          # Start dev server (localhost:8080)
npm run build        # Production build
npm run build:dev    # Dev-mode build
npm run lint         # ESLint
npm run test         # Run Vitest tests once
npm run test:watch   # Vitest in watch mode
npm run preview      # Preview production build
```

Playwright is installed and `playwright.config.ts` exists (via `lovable-agent-playwright-config`),
but there is **no npm script** for it — run `npx playwright test` directly.

**Frontend env vars** (`.env`):
```
VITE_SUPABASE_URL=
VITE_SUPABASE_ANON_KEY=
VITE_DEV_TEST_EMAIL=     # optional; pre-fills the hidden dev-login panel
```

**Edge Function secrets**: `ALLOWED_ORIGIN`, `VAPID_KEYS`, `CRON_SECRET`,
`SENDPULSE_BOT_ID`, `SENDPULSE_CLIENT_ID`, `SENDPULSE_CLIENT_SECRET`,
`WHATSAPP_CONFIRM_PHONES`, `WHATSAPP_REMINDER_PHONES`, `WHATSAPP_REMINDER_BATCH_LIMIT`.

## Architecture

**Ehjezly** is a mobile-first appointment booking PWA for the Israeli/Arab market (barbers,
salons, clinics, fitness studios). Stack: React 18 + TypeScript + Vite + Supabase +
Tailwind CSS + Radix UI (shadcn/ui). Currency is ₪; payment is always "at the venue" —
there is no payment processing in the app.

### Routing & Auth (`src/App.tsx`)
All pages are `React.lazy()`-loaded with `<Suspense>` + `<ErrorBoundary>` wrappers.
Guards: `<ProtectedRoute>` (session required), `<AdminRoute>` (admin role required).

`<NameGate>` wraps the entire route tree: an authenticated **customer** with no
`profiles.display_name` cannot reach any route until they set one. It deliberately never
engages for providers or admins, and waits for `roleLoading === false`.

Routes are flat, not nested — provider pages live at top-level paths (`/dashboard`,
`/calendar`, `/statistics`, `/customers`, `/reviews`, `/qr-code`, `/monthly-report`,
`/notification-settings`), gated only by `<ProtectedRoute>` plus in-page role checks.

⚠ `/notifications` is the **customer** notification feed. `/notification-settings` is the
**provider** WhatsApp settings page. Easy to confuse.

### Auth (`src/pages/Auth.tsx`, `src/contexts/AuthContext.tsx`)
- **Phone + OTP is the primary path** (`signInWithOtp`, Israeli numbers, 6-digit code,
  60s resend countdown). Backed by the `otp_*` DB functions and the `otp_requests` table.
- Email + password still exists; **Google OAuth is currently disabled behind a flag**
  (the redirect 404s).
- Tapping the logo 5x reveals a dev-login panel.
- After login, `link_my_walkins()` retroactively attaches walk-in bookings made for the
  user's phone number to their new account.
- `AuthContext` exposes `roleLoading` — gate role-dependent UI on it, never on `loading`
  alone, or you will flash the wrong nav.
- `src/lib/sessionHealth.ts` classifies "session is definitively dead" errors. A Supabase
  token can be signature-valid while its session is gone: PostgREST keeps working while
  every Edge Function `getUser(token)` call fails. Read that file before touching auth
  error handling.

### Role System
Three roles in `user_roles` (enum `app_role`), read by `AuthContext`:
- `user` — customer; books, reviews, favorites
- `provider` — business owner; cannot book
- `admin` — admin panel only

`BottomNav` renders three entirely different nav sets by role (admin wins over provider
wins over customer). Providers cannot self-register — an admin creates them via the
`create-provider` Edge Function.

### Data Layer (`src/hooks/`)
All async data goes through **TanStack Query v5**. DB to UI conversion happens in
`dbProviderToProvider()`-style transformers inside the hooks.

Customer-facing: `useAllProviders` (plus `useRealAvailability`, `useProviderById`,
`usePublicProviderSchedule`), `useFavorites`, `useReviews`, `useUserLocation`,
`useUserReviewEligibility`.

Provider-facing: `useProviderProfile`, `useProviderServices`, `useProviderAvailability`,
`useProviderBookings`, `useProviderClassSchedule`, `useProviderStaff`,
`useProviderLocations`, `useProviderPhotos`, `useProviderSessions`,
`useProviderCustomers`, `useProviderStats`, `useMonthlyReport`.

Admin: `useAdminDashboard` (backed by `admin_*` SQL views and RPCs).

### Pure logic lives in `src/lib/` — read it before changing behavior
These modules are heavily commented, and several exist specifically to **kill duplicate
implementations**. Extend them; do not add a parallel copy.

- `availabilityResolver.ts` — **single source of truth** for "what hours is this provider
  open on date X". Both slot generators and the profile hours display call it. Blocked
  dates always win, checked first, in both weekly and monthly modes.
- `customerKey.ts` — **the** canonical "are these two bookings the same customer?"
  answer. Two divergent versions once produced different unique-customer counts.
- `providerStats.ts` — pure aggregation over an arbitrary date range; no `new Date()`,
  no I/O, so it serves both the Statistics page and month-over-month reports.
- `monthlyReport.ts` — calendar-month shaping only; contains **no metric** of its own.
- `bookingTime.ts` — `booking_time` is TEXT `"HH:MM"`. Postgres accepts `"9:30"`
  happily; the client breaks on it silently. Normalize hand-entered times.
- `weeklyOverlap.ts` — side-by-side sub-column layout for overlapping calendar blocks.
- `serviceColors.ts`, `socialLinks.ts`, `geo.ts`, `mapCache.ts`, `redirectAfterLogin.ts`,
  `providerStatus.ts`, `whatsappConfirm.ts`, `translations.ts`, `categoryIcons.ts`.

Unit tests sit next to their module (`*.test.ts`) and cover the pure logic above.

### Supabase (`src/integrations/supabase/`)
- `client.ts` — singleton client (localStorage persistence)
- `types.ts` — **auto-generated, do not hand-edit**; regenerate with `supabase gen types`
- ~92 migrations in `supabase/migrations/`. Several ship a paired `.VERIFY.sql`.

**Tables**: `profiles`, `user_roles`, `provider_profiles`, `provider_services`,
`provider_availability`, `provider_blocked_dates`, `provider_date_overrides`,
`provider_class_schedule`, `provider_sessions`, `provider_staff`,
`provider_staff_services`, `provider_photos`, `bookings`, `reviews`, `favorites`,
`notifications`, `push_subscriptions`, `otp_requests`, `sendpulse_token_cache`,
`whatsapp_send_log`.

**Views**: `admin_dashboard_counts`, `admin_recent_bookings`, `admin_today_bookings`,
`admin_pending_bookings`, `admin_bookings_over_time`, `admin_provider_booking_counts`,
`admin_provider_last_logins`.

**RPCs**: `get_slot_capacity`, `get_provider_busy_slots`, `get_class_booking_counts`,
`get_due_whatsapp_reminders`, `get_display_name`, `has_role`, `booking_time_to_minutes`,
`link_my_walkins`, `otp_*`.

**Edge Functions** (`supabase/functions/`): `send-push`, `notify-user`,
`booking-reminder`, `create-provider`, `delete-provider`, `change-provider-email`,
`reset-provider-password`, `whatsapp-booking-confirm`, `whatsapp-booking-reminder`.

### Contexts (`src/contexts/`)
- `AuthContext` — session, user, `isProvider` / `isAdmin` / `roleLoading`, `signOut`
- `LangContext` — `he` / `ar` / `en`, RTL/LTR direction, `t()` lookup. **Hebrew is the
  default and is RTL.** Provider and service names are single strings, not per-language.

### Booking Flow (`src/pages/BookAppointment.tsx`, ~1600 lines)
Two distinct flows, and the step count is **derived, not fixed**:

- **Standard flow**: services → [staff] → day (month calendar) → time → [notes] → confirm.
  Base is 4 steps; grows to 5 with customer notes, 6 with the staff step. `calendarStep`,
  `timeStep`, and `notesStep` are computed so non-staff providers keep the original
  numbering.
- **Fitness-studio flow**: 3 steps, driven by `provider_class_schedule` recurring weekly
  classes rather than the availability grid.

The staff step renders only when *all* hold: standard flow, `provider.staffEnabled`,
the service is not group/session-based, and there is at least one active staff member.
Zero active staff → the step is skipped and `staff_id` inserts NULL rather than
dead-ending the customer.

**Slot availability** (`useRealAvailability`): resolves the day window via
`availabilityResolver`, steps by `provider_profiles.slot_interval_minutes`, then filters
by overlap, mid-day break, `min_lead_time_minutes`, `booking_window_days`,
`latest_start_time`, and staff. Group services surface `spotsLeft` / `isFull` from
`get_slot_capacity()`.

Booking conflicts are enforced **in the database by trigger**, not only in the UI — see
the `fix_booking_race_conditions`, `staff_aware_conflicts`, `private_service_capacity`,
and `same_user_one_spot_per_slot` migrations. Client-side filtering is a UX nicety; the
trigger is the guarantee.

### Provider surface
- `/dashboard` — tabs: profile, booking settings, availability, services, gallery
- `/calendar` — tabs: calendar, pending approvals, weekly schedule; plus walk-in creation
  (`NewBookingSheet`), reschedule, parallel services
- `/statistics`, `/monthly-report` (printable document via `html-to-image`)
- `/customers`, `/reviews`, `/qr-code` (branded 1080px shareable card)
- `/settings` — availability mode (weekly vs monthly), staff, password change

`provider_profiles` carries a large pile of per-business feature switches:
`staff_enabled`, `requires_booking_approval`, `service_colors_enabled`,
`treatment_notes_enabled`, `deposit_request_enabled`, `show_prices`, `is_visible`,
`availability_mode`, `slot_interval_minutes`, `min_lead_time_minutes`,
`booking_window_days`, `cancellation_notice_hours`, and the `whatsapp_*` group. Check the
relevant flag before assuming a feature is on.

### WhatsApp (SendPulse)
Two Edge Functions send Meta-approved templates: `whatsapp-booking-confirm` (confirmation
**and** provider-initiated cancellation — the slug is a deliberate misnomer, see its
header comment) and `whatsapp-booking-reminder` (cron-driven).

Non-negotiable design rules, documented at length in
`supabase/functions/whatsapp-booking-confirm/index.ts`:
- The request body carries **only** `booking_id` and an optional `kind`. Every value in
  the message is re-read from the DB with the service role. Accepting message text or a
  phone number from the client would let any authenticated user send arbitrary WhatsApp
  messages from the business number — a Meta-ban-level risk.
- Five independent gates must all pass: caller authorized for that kind → booking status
  matches → `whatsapp_confirm_enabled` → recipient on the phone allowlist → the UNIQUE
  index on `whatsapp_send_log (booking_id, message_kind)` is unclaimed.
- `bookings` has no `cancelled_by` column, so a provider cancellation is byte-identical
  to a customer one. **Caller identity is the only signal** — which is why a customer may
  trigger their own confirmation but never a cancellation.
- Sending is best-effort and fire-and-forget; it must never block or fail a booking.
- The SendPulse OAuth logic is duplicated across the two functions **on purpose**.

### UI Conventions
- **Styling**: Tailwind + HSL CSS variables; dark mode via `next-themes`
- **Animations**: Framer Motion (shared `layoutId` pills for tab and nav indicators)
- **Forms**: React Hook Form + Zod, validated at schema level
- **Toasts**: Sonner (`toast.success/error`) — not the legacy `use-toast`
- **Icons**: Lucide React exclusively
- **Charts**: Recharts. **Maps**: Leaflet + react-leaflet(-cluster)
- Everything in `src/components/ui/` is a shadcn/ui primitive — extend, don't replace
- Use `<BackArrow>` / `directional-icon` rather than hardcoding a chevron; direction
  flips with RTL

### Build
Vite splits four manual chunks: `vendor-react`, `vendor-ui`, `vendor-supabase`,
`vendor-map`. PWA via `vite-plugin-pwa` (autoUpdate) importing `/sw-push.js` for Web Push.

## Known Issues — Follow-up

⚠ **This app is in production with real customers.** Treat every change accordingly:
one concern per branch, no opportunistic refactors bundled with a fix, and no
migrations or deploys without explicit approval.

The three issues below all live in `src/lib/providerStatus.ts` and are **display-only** —
they drive the "Open now / Closed" pill. Booking goes through `resolveDayHours` plus the
DB conflict triggers, so none of these can produce an invalid or double booking.

- **`getProviderStatus` ignores monthly availability mode.** It takes only the weekly
  `provider_availability` rows, so a provider on `availability_mode = 'monthly'` gets a
  pill computed from backfilled weekly defaults (migration `20260529000001`) rather than
  their real hours. `ProviderDetail.tsx` shows this most clearly: line 136 computes
  `isMonthly` and renders `MonthlyHoursTable` via `resolveDayHours`, while the pill above
  it (lines 139–148) uses the weekly rows — the two can contradict each other on the same
  screen. Same flaw in `Index.tsx:145` (the "open now" filter) and
  `ProviderCardGrid.tsx:41`. Impact scales with how many providers are actually in
  monthly mode.
- **`getProviderStatus` ignores mid-day breaks.** `provider_availability` *does* have
  `break_start` / `break_end` columns (migration `20260605000001`), and the slot logic
  honors them — but `src/lib/providerStatus.ts` declares an `AvailabilityRow` without
  those fields, so the Home and Provider Detail status pills report "open" straight
  through a provider's break. This is now a helper-only fix, not a schema change.
- **`getProviderStatus` does not handle past-midnight closing times.** With an `end_time`
  of e.g. `02:00`, `nowMins < 120` reports closed all day. Needs an
  `end_time < start_time` cross-midnight branch.
- **`PROJECT_SUMMARY.md` is stale.** It predates staff, monthly availability, class
  schedules, walk-ins, OTP login, statistics, and WhatsApp. Treat this file as
  authoritative and that one as historical.
