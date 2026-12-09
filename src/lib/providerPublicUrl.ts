// A provider's PUBLIC link — the one that is shared, copied, printed on the
// QR card and written into calendar events. This is the only place that
// builds it.
//
//   provider has a slug  → https://ehjezly.co.il/{slug}
//   provider has no slug → exactly what the call site built before short
//                          links existed (see `fallback` below)
//
// The short link's host is FIXED: it does not follow the origin the app is
// being served from (www, dorak.co.il, a preview deployment). ehjezly.co.il
// redirects once to www and lands on the same page.
//
// NOT for navigation inside the app, bell/push URLs or WhatsApp buttons:
// those stay on /provider/{uuid}.

/** The host every short link is printed with. */
export const PUBLIC_SITE_ORIGIN = "https://ehjezly.co.il";

/**
 * PUBLIC_SITE_ORIGIN, unless VITE_PUBLIC_SITE_ORIGIN overrides it (for
 * testing short links against localhost or a preview — e.g.
 * VITE_PUBLIC_SITE_ORIGIN=http://localhost:8080 in .env.development.local).
 * Unset or blank = the real one. Trailing slashes are dropped.
 */
export function publicSiteOrigin(): string {
  const override = (import.meta.env.VITE_PUBLIC_SITE_ORIGIN as string | undefined)?.trim();
  return (override || PUBLIC_SITE_ORIGIN).replace(/\/+$/, "");
}

/**
 * @param provider its id and slug (null/undefined/blank = no slug)
 * @param fallback the link for a provider WITHOUT a slug. Defaults to the
 *   current origin + /provider/{id}; the share button passes the current
 *   address instead, which is what it shared before.
 */
export function providerPublicUrl(
  provider: { id: string; slug?: string | null },
  fallback?: string,
): string {
  const slug = provider.slug?.trim();
  if (slug) return `${publicSiteOrigin()}/${slug}`;
  return fallback ?? `${window.location.origin}/provider/${provider.id}`;
}
