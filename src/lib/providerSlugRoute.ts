// Short provider links: /{slug} at the site root (e.g. /b-active).
//
// The slug route is the LAST resort for a one-segment path: every route the
// app defines wins over it (React Router ranks a static segment above a
// dynamic one). The database refuses those names as slugs — the reserved list
// in supabase/migrations/20261209000001_provider_slug.sql — so a provider can
// never hold a slug that a route would shadow.

/**
 * The first path segment of every route in src/App.tsx.
 *
 * Needed by code that sits OUTSIDE <Routes> and so cannot ask the router
 * which route matched (the BottomNav). providerSlugRoute.test.ts fails when
 * this list and App.tsx disagree, and when a name here is missing from the
 * database's reserved list. Adding a top-level route = add it here AND to the
 * reserved list (a new migration), after checking no provider holds the name.
 */
export const TOP_LEVEL_ROUTE_SEGMENTS = [
  "explore",
  "nearby",
  "provider",
  "booking-confirmed",
  "bookings",
  "favorites",
  "profile",
  "settings",
  "auth",
  "reset-password",
  "dashboard",
  "calendar",
  "reviews",
  "qr-code",
  "customers",
  "staff",
  "instructors",
  "notification-settings",
  "statistics",
  "monthly-report",
  "notifications",
  "admin",
  "install",
  "privacy",
] as const;

const ROUTE_SEGMENTS: ReadonlySet<string> = new Set(TOP_LEVEL_ROUTE_SEGMENTS);

function decode(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

/**
 * True when the "/:slug" route is the one that renders `pathname`: exactly one
 * segment (a trailing slash is fine) that is not one of the app's own routes.
 * Route matching ignores case, so the comparison does too.
 */
export function isProviderSlugPath(pathname: string): boolean {
  const segments = pathname.split("/").filter(Boolean);
  if (segments.length !== 1) return false;
  return !ROUTE_SEGMENTS.has(decode(segments[0]).toLowerCase());
}

/** What resolve_provider_slug() knows about a slug; null when it knows nothing. */
export interface ResolvedSlug {
  provider_id: string;
  /** The provider's CURRENT slug; null if they removed it. */
  slug: string | null;
  /** false = the slug asked for is one the provider used before. */
  is_current: boolean;
}

export type SlugRoute =
  /** Show this provider's page; the address bar stays as it is. */
  | { kind: "show"; providerId: string }
  /** Replace the address with this path (query and hash are kept by the page). */
  | { kind: "replace"; to: string }
  | { kind: "unknown" };

/**
 * Where a visit to /{param} goes, given what the database resolved it to.
 * `param` is the URL segment as the router decoded it — possibly uppercase or
 * padded with spaces; the database trims and lowercases before it looks.
 */
export function slugRoute(param: string | undefined, resolved: ResolvedSlug | null): SlugRoute {
  if (!resolved) return { kind: "unknown" };

  if (resolved.is_current && resolved.slug) {
    // "/B-Active" or "/ b-active " resolved: show the address in its real form.
    return param === resolved.slug
      ? { kind: "show", providerId: resolved.provider_id }
      : { kind: "replace", to: `/${resolved.slug}` };
  }

  // An old slug: on to the current one, or to the uuid page if there is none.
  return {
    kind: "replace",
    to: resolved.slug ? `/${resolved.slug}` : `/provider/${resolved.provider_id}`,
  };
}
