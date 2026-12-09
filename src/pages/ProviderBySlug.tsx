import { Navigate, useLocation, useParams } from "react-router-dom";
import { useResolveProviderSlug } from "@/hooks/useProviderSlug";
import { slugRoute } from "@/lib/providerSlugRoute";
import { ProviderDetail } from "./ProviderDetail";

/**
 * /{slug} — a provider's short link (e.g. /b-active).
 *
 * The slug is resolved to a provider id and the SAME page as /provider/{uuid}
 * is rendered with it; the address bar keeps the short URL. Everything the
 * page links to (booking, courses, the post-login return) stays on the uuid.
 *
 *   current slug            → the provider page
 *   old slug                → address replaced with the current slug, or with
 *                             /provider/{uuid} if the provider has none now
 *   uppercase / spaces      → resolved, address replaced with the real form
 *   unknown                 → the page's translated "not found" screen
 *   still resolving         → the page's own loading state
 *   the lookup itself fails → the page's "not available" screen
 */
export default function ProviderBySlug() {
  const { slug: param } = useParams();
  const location = useLocation();
  const { data, isPending, isError } = useResolveProviderSlug(param);

  // One mounted page per slug, from spinner to content: resolving must not
  // remount it. A different slug is a different provider and starts fresh.
  const key = (param ?? "").trim().toLowerCase();

  if (isPending) return <ProviderDetail key={key} slugState="resolving" />;
  if (isError) return <ProviderDetail key={key} slugState="failed" />;

  const route = slugRoute(param, data ?? null);

  if (route.kind === "replace") {
    return (
      <Navigate
        to={`${route.to}${location.search}${location.hash}`}
        state={location.state}
        replace
      />
    );
  }
  if (route.kind === "unknown") return <ProviderDetail key={key} slugState="unknown" />;

  return <ProviderDetail key={key} providerId={route.providerId} />;
}
