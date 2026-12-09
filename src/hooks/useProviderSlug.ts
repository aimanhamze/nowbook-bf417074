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
