import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import type { ResolvedSlug } from "@/lib/providerSlugRoute";

/**
 * Looks a short-link slug up in the database (resolve_provider_slug, callable
 * while logged out). `data` is the match, or null when the slug is unknown.
 *
 * The function trims and lowercases its input; the cache key does the same,
 * so "/B-Active" and the "/b-active" it is replaced with share one request.
 */
export function useResolveProviderSlug(param: string | undefined) {
  const slug = (param ?? "").trim().toLowerCase();

  return useQuery({
    queryKey: ["provider-slug", slug],
    staleTime: 5 * 60 * 1000,
    retry: 1,
    queryFn: async (): Promise<ResolvedSlug | null> => {
      if (!slug) return null;
      const { data, error } = await supabase.rpc("resolve_provider_slug", { p_slug: slug });
      if (error) throw error;
      return data?.[0] ?? null;
    },
  });
}

export type SlugCheck = "available" | "yours" | "invalid" | "reserved" | "taken";
const SLUG_CHECKS: readonly string[] = ["available", "yours", "invalid", "reserved", "taken"];

/**
 * Asks the database whether `slug` is free for this provider
 * (check_provider_slug: owner or admin only). The settings sheet calls it with
 * a name that already passed the local format check, after a pause in typing.
 *
 * Never served from cache as an answer: a name can be taken at any moment, so
 * callers treat `isFetching` as "checking". The database decides again on Save.
 */
export function useCheckProviderSlug(providerId: string | undefined, slug: string, enabled: boolean) {
  return useQuery({
    queryKey: ["provider-slug-check", providerId, slug],
    enabled: enabled && !!providerId && slug !== "",
    staleTime: 0,
    gcTime: 0,
    retry: 1,
    queryFn: async (): Promise<SlugCheck> => {
      const { data, error } = await supabase.rpc("check_provider_slug", {
        p_provider_id: providerId!,
        p_slug: slug,
      });
      if (error) throw error;
      if (typeof data !== "string" || !SLUG_CHECKS.includes(data)) throw new Error("Unexpected slug check answer");
      return data as SlugCheck;
    },
  });
}
