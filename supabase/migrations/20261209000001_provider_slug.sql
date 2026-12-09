-- provider_profiles.slug — short provider links, DATABASE ONLY (phase 2).
--
-- ORDER: VERIFY §0 → this file → §A → §B (DEV only), on DEV and then on PROD.
-- Nothing in the app reads or writes the column yet; applying this changes no
-- behaviour. No slug is backfilled: every row keeps slug NULL.
-- Safe to re-run: IF NOT EXISTS / CREATE OR REPLACE / DROP TRIGGER IF EXISTS,
-- REVOKE and GRANT are idempotent.
-- Rollback: VERIFY §E.
--
-- WHAT IT ADDS
--   provider_profiles.slug            text NULL, CHECK on the format, unique
--                                     index (many NULLs are allowed)
--   provider_slug_history             old slugs: slug PK, provider_id (FK,
--                                     ON DELETE CASCADE), retired_at. RLS on,
--                                     NO policies, nothing granted to anon or
--                                     authenticated — reached only through
--                                     the functions below.
--   provider_slug_reserved_words()    THE reserved list. The one place.
--   provider_slug_problem(text)       'invalid' | 'reserved' | NULL. The one
--                                     place the functions take the format from.
--   provider_slug_guard()             trigger function (below)
--   trg_provider_slug_guard           BEFORE INSERT OR UPDATE OF slug
--   resolve_provider_slug(text)       public lookup: anon + authenticated
--   check_provider_slug(uuid, text)   availability: authenticated, owner/admin
--
-- THE RULES, AND WHERE EACH IS ENFORCED
--   A provider can UPDATE their own row directly ("Providers can update own
--   profile"), so nothing here relies on the app or on a setter function.
--   Setting a slug IS a plain UPDATE of provider_profiles.slug.
--   * Format: a-z, 0-9, hyphens; 3–30 chars; starts and ends with a letter or
--     digit; no "--". Trigger → SLUG_INVALID. The CHECK constraint is the
--     backstop for any write that bypasses triggers.
--     Uppercase is REFUSED, not lowercased: what is stored is what was sent.
--   * Reserved words: trigger → SLUG_RESERVED.
--   * Unique among current slugs: trigger → SLUG_TAKEN. The unique index
--     provider_profiles_slug_unique is the backstop (it raises 23505).
--   * Not another provider's OLD slug: trigger → SLUG_TAKEN.
--   * A change (to another slug OR to NULL) moves the previous slug to
--     provider_slug_history. It keeps resolving to that provider.
--   * Taking back one's own old slug: allowed; the history row is removed.
--     "Own" means the same provider_profiles ROW. Another branch of the same
--     owner is another provider here and gets SLUG_TAKEN.
--   * Deleting a provider releases everything: the current slug goes with the
--     row, the old ones by ON DELETE CASCADE.
--   * No limit on changes. Renaming business_name never touches the slug
--     (nothing here reads business_name; the trigger fires on slug only).
--
-- ERRORS the client can map (SQLSTATE P0001, the message is the name, as with
-- RESCHEDULE_NOT_ALLOWED): SLUG_INVALID, SLUG_RESERVED, SLUG_TAKEN.
-- check_provider_slug refuses a stranger with SLUG_CHECK_FORBIDDEN (42501).
--
-- TWO TRANSACTIONS RACING FOR ONE SLUG
--   The trigger takes pg_advisory_xact_lock on the new slug (and on the one
--   being retired, both in sorted order so two swaps cannot deadlock) BEFORE
--   it looks. The second transaction waits for the first to finish, then
--   looks with a fresh snapshot (READ COMMITTED, which is what the API uses)
--   and sees the first one's row — in provider_profiles or in the history.
--   Current-vs-current is also covered by the unique index at any isolation
--   level. The lock is released at commit/rollback.
--
-- WHY SECURITY DEFINER, FUNCTION BY FUNCTION
--   provider_slug_guard    DEFINER. It runs inside the OWNER's update, as
--                          `authenticated`, and must read and write
--                          provider_slug_history, which that role cannot
--                          touch. It takes no input but the row being written;
--                          WHO may write the row is still decided by the
--                          existing policies, before/independently of it.
--   resolve_provider_slug  DEFINER. An anonymous visitor must be answered
--                          from the history table. Returns provider id,
--                          current slug, is_current — nothing else.
--   check_provider_slug    DEFINER. Reads the history table. Checks inside
--                          that the caller owns p_provider_id or is an admin;
--                          the grant is not the only guard.
--   provider_slug_reserved_words / provider_slug_problem
--                          INVOKER, IMMUTABLE, no table access, granted to
--                          nobody: only the three functions above call them,
--                          as their owner.
--   All five pin search_path = public, pg_temp.
--
-- WHAT A VISITOR CAN LEARN FROM resolve_provider_slug
--   That a slug (current or old) belongs to provider <uuid>, including a
--   provider with is_visible = false. The same row is already readable by
--   anyone through "Anyone can view provider profiles"; nothing new is exposed.
--
-- DELIBERATELY NOT TOUCHED: the existing policies, triggers, constraints and
-- grants of provider_profiles; every other table and function. service_role
-- keeps Supabase's default privileges on the new table and functions (it
-- bypasses RLS anyway); nothing here uses them.

BEGIN;

-- ── 1. The column, its CHECK, its unique index ─────────────────────────────

ALTER TABLE public.provider_profiles ADD COLUMN IF NOT EXISTS slug text;

DO $do$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint
                 WHERE conrelid = 'public.provider_profiles'::regclass
                   AND conname = 'provider_profiles_slug_format') THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT provider_profiles_slug_format
      CHECK (slug IS NULL
             OR (char_length(slug) BETWEEN 3 AND 30
                 AND slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'));
  END IF;
END;
$do$;

CREATE UNIQUE INDEX IF NOT EXISTS provider_profiles_slug_unique
  ON public.provider_profiles (slug);

COMMENT ON COLUMN public.provider_profiles.slug IS
  'Short link: ehjezly.co.il/{slug}. NULL = none. Written by a plain UPDATE; trg_provider_slug_guard enforces format, reserved words, uniqueness against current AND old slugs, and moves the previous value to provider_slug_history.';

-- ── 2. Old slugs ───────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS public.provider_slug_history (
  slug        text PRIMARY KEY,
  provider_id uuid NOT NULL REFERENCES public.provider_profiles(id) ON DELETE CASCADE,
  retired_at  timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS provider_slug_history_provider_id_idx
  ON public.provider_slug_history (provider_id);

ALTER TABLE public.provider_slug_history ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.provider_slug_history FROM PUBLIC, anon, authenticated;

COMMENT ON TABLE public.provider_slug_history IS
  'Slugs a provider used before. Each still resolves to that provider and cannot be taken by another. RLS on with no policies and no grants to anon/authenticated: written only by provider_slug_guard(), read only by resolve_provider_slug() and check_provider_slug().';

-- ── 3. The reserved list — the ONE place ───────────────────────────────────

CREATE OR REPLACE FUNCTION public.provider_slug_reserved_words()
RETURNS text[]
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT ARRAY[
    -- top-level routes of the app (src/App.tsx)
    'explore', 'nearby', 'provider', 'booking-confirmed', 'bookings',
    'favorites', 'profile', 'settings', 'auth', 'reset-password',
    'dashboard', 'calendar', 'reviews', 'qr-code', 'customers',
    'staff', 'instructors', 'notification-settings', 'statistics',
    'monthly-report', 'notifications', 'admin', 'install', 'privacy',
    -- the one folder at the site root
    'assets',
    -- kept free for later
    'api', 'app', 'www', 'index', 'home', 'login', 'signup', 'register',
    'logout', 'terms', 'legal', 'accessibility', 'about', 'contact', 'help',
    'support', 'book', 'booking', 'course', 'courses', 'academy',
    'providers', 'business', 'search', 'map', 'new', 'edit', 'static',
    'public', 'images', 'sitemap', 'robots', 'manifest', 'favicon',
    'ehjezly', 'dorak'
  ]::text[];
$fn$;

COMMENT ON FUNCTION public.provider_slug_reserved_words() IS
  'The reserved words no provider slug may be (61). The only copy in the database: provider_slug_problem() reads it. A new top-level route in the app must be added here FIRST, after checking no provider already holds it.';

CREATE OR REPLACE FUNCTION public.provider_slug_problem(p_slug text)
RETURNS text
LANGUAGE sql
IMMUTABLE
SECURITY INVOKER
SET search_path = public, pg_temp
AS $fn$
  SELECT CASE
    WHEN p_slug IS NULL
         OR char_length(p_slug) NOT BETWEEN 3 AND 30
         OR p_slug !~ '^[a-z0-9]+(-[a-z0-9]+)*$'              THEN 'invalid'
    WHEN p_slug = ANY (public.provider_slug_reserved_words()) THEN 'reserved'
    ELSE NULL
  END;
$fn$;

COMMENT ON FUNCTION public.provider_slug_problem(text) IS
  'invalid | reserved | NULL (fine) for a candidate slug, exactly as given (no lowercasing). Same format as the CHECK provider_profiles_slug_format.';

-- ── 4. The guard ───────────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.provider_slug_guard()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_old     text;
  v_problem text;
  v_key     text;
  v_holder  uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    v_old := OLD.slug;
  END IF;

  -- Nothing to do: the slug is not changing (an UPDATE that names the column
  -- but sends the same value), or a new row without one.
  IF NEW.slug IS NOT DISTINCT FROM v_old THEN
    RETURN NEW;
  END IF;

  IF NEW.slug IS NOT NULL THEN
    v_problem := public.provider_slug_problem(NEW.slug);
    IF v_problem = 'invalid' THEN
      RAISE EXCEPTION 'SLUG_INVALID' USING ERRCODE = 'P0001';
    ELSIF v_problem = 'reserved' THEN
      RAISE EXCEPTION 'SLUG_RESERVED' USING ERRCODE = 'P0001';
    END IF;
  END IF;

  -- One writer per slug at a time, for the slug taken and the slug retired.
  -- Sorted, so two providers swapping cannot deadlock on these locks.
  FOR v_key IN
    SELECT s FROM unnest(ARRAY[v_old, NEW.slug]) AS s WHERE s IS NOT NULL ORDER BY s
  LOOP
    PERFORM pg_advisory_xact_lock(hashtextextended('provider_slug:' || v_key, 0));
  END LOOP;

  IF NEW.slug IS NOT NULL THEN
    -- Another provider's CURRENT slug.
    IF EXISTS (SELECT 1 FROM public.provider_profiles pp
               WHERE pp.slug = NEW.slug AND pp.id <> NEW.id) THEN
      RAISE EXCEPTION 'SLUG_TAKEN' USING ERRCODE = 'P0001';
    END IF;

    -- An OLD slug: another provider's is refused, one's own is taken back.
    SELECT h.provider_id INTO v_holder
    FROM public.provider_slug_history h
    WHERE h.slug = NEW.slug;

    IF v_holder IS NOT NULL THEN
      IF v_holder <> NEW.id THEN
        RAISE EXCEPTION 'SLUG_TAKEN' USING ERRCODE = 'P0001';
      END IF;
      DELETE FROM public.provider_slug_history h WHERE h.slug = NEW.slug;
    END IF;
  END IF;

  -- The previous slug stays reserved for this provider.
  IF v_old IS NOT NULL THEN
    INSERT INTO public.provider_slug_history (slug, provider_id)
    VALUES (v_old, NEW.id);
  END IF;

  RETURN NEW;
END;
$fn$;

COMMENT ON FUNCTION public.provider_slug_guard() IS
  'Trigger on provider_profiles (INSERT, UPDATE OF slug). Raises SLUG_INVALID / SLUG_RESERVED / SLUG_TAKEN (P0001); moves the previous slug to provider_slug_history; removes the provider''s own history row when they take a slug back. Advisory lock per slug. SECURITY DEFINER because the writer (authenticated) has no access to provider_slug_history.';

DROP TRIGGER IF EXISTS trg_provider_slug_guard ON public.provider_profiles;
CREATE TRIGGER trg_provider_slug_guard
  BEFORE INSERT OR UPDATE OF slug ON public.provider_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.provider_slug_guard();

-- ── 5. Public lookup ───────────────────────────────────────────────────────

CREATE OR REPLACE FUNCTION public.resolve_provider_slug(p_slug text)
RETURNS TABLE (provider_id uuid, slug text, is_current boolean)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
  SELECT pp.id, pp.slug, true
  FROM public.provider_profiles pp
  WHERE pp.slug = lower(btrim(p_slug))
  UNION ALL
  SELECT pp.id, pp.slug, false
  FROM public.provider_slug_history h
  JOIN public.provider_profiles pp ON pp.id = h.provider_id
  WHERE h.slug = lower(btrim(p_slug));
$fn$;

COMMENT ON FUNCTION public.resolve_provider_slug(text) IS
  'Slug → provider, for the public /{slug} page. Input is trimmed and lowercased. One row: provider_id, the provider''s CURRENT slug (NULL if they removed it), is_current (true = the input is the current slug, false = an old one: redirect to the current). No row when unknown. SECURITY DEFINER to read provider_slug_history; returns nothing else.';

-- ── 6. Availability, for the settings field ────────────────────────────────

CREATE OR REPLACE FUNCTION public.check_provider_slug(p_provider_id uuid, p_slug text)
RETURNS text
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public, pg_temp
AS $fn$
DECLARE
  v_uid     uuid := auth.uid();
  v_owner   uuid;
  v_current text;
  v_problem text;
  v_holder  uuid;
BEGIN
  SELECT pp.user_id, pp.slug INTO v_owner, v_current
  FROM public.provider_profiles pp
  WHERE pp.id = p_provider_id;

  -- Only the owner of that row, or an admin. An unknown provider id is
  -- refused the same way, so the function cannot be used to probe ids.
  IF v_uid IS NULL
     OR NOT (v_owner IS NOT DISTINCT FROM v_uid
             OR EXISTS (SELECT 1 FROM public.user_roles r
                        WHERE r.user_id = v_uid AND r.role::text = 'admin')) THEN
    RAISE EXCEPTION 'SLUG_CHECK_FORBIDDEN' USING ERRCODE = '42501';
  END IF;
  IF v_owner IS NULL THEN
    RAISE EXCEPTION 'SLUG_CHECK_FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  IF p_slug IS NOT NULL AND p_slug = v_current THEN
    RETURN 'yours';
  END IF;

  v_problem := public.provider_slug_problem(p_slug);
  IF v_problem IS NOT NULL THEN
    RETURN v_problem;                       -- 'invalid' | 'reserved'
  END IF;

  IF EXISTS (SELECT 1 FROM public.provider_profiles pp
             WHERE pp.slug = p_slug AND pp.id <> p_provider_id) THEN
    RETURN 'taken';
  END IF;

  SELECT h.provider_id INTO v_holder
  FROM public.provider_slug_history h
  WHERE h.slug = p_slug;

  IF v_holder IS NOT NULL AND v_holder <> p_provider_id THEN
    RETURN 'taken';
  END IF;

  -- Free, or this provider's own old slug (which they may take back).
  RETURN 'available';
END;
$fn$;

COMMENT ON FUNCTION public.check_provider_slug(uuid, text) IS
  'What would happen if this provider''s slug were set to p_slug, exactly as given: available | yours (already the current one) | invalid | reserved | taken. The provider''s own OLD slug is "available". Owner of the row or admin only, else SLUG_CHECK_FORBIDDEN (42501). A hint for the UI — the trigger decides at write time. SECURITY DEFINER to read provider_slug_history.';

-- ── 7. Grants ──────────────────────────────────────────────────────────────

REVOKE ALL ON FUNCTION public.provider_slug_reserved_words()    FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.provider_slug_problem(text)       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.provider_slug_guard()             FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.resolve_provider_slug(text)       FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.check_provider_slug(uuid, text)   FROM PUBLIC, anon, authenticated;

-- The public /{slug} page is open while logged out.
GRANT EXECUTE ON FUNCTION public.resolve_provider_slug(text)     TO anon, authenticated;
-- The provider's settings screen.
GRANT EXECUTE ON FUNCTION public.check_provider_slug(uuid, text) TO authenticated;

COMMIT;
