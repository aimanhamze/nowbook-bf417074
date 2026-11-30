import { useInfiniteQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useProviderProfile } from "./useProviderProfile";
import { BOOKINGS_KEY, BOOKINGS_STALE_MS } from "@/lib/providerBookingsKey";
import type { CustomerCard } from "@/lib/customerCard";

// provider_customer_card is not in the generated types.ts yet (repo
// convention: cast until types are regenerated).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const db = supabase as any;

/**
 * One customer's card for the active branch — provider_customer_card()
 * (migration 20261130000002), ONE request per page of history.
 *
 * Like useProviderCustomers this is a deliberate, isolated read of customer
 * PII: the page does no profiles/bookings reads of its own. The function
 * answers only the owner of the branch (anyone else gets null) and reads
 * under the caller's row-level security.
 *
 * Each page is the WHOLE card with 50 bookings of history from an offset;
 * everything but the history comes from the first page. A page of `null`
 * means there is no such customer at this branch (the key is stale, or the
 * branch was switched).
 *
 * Under the bookings key, so any booking mutation refreshes an open card.
 */
export function useProviderCustomerCard(customerKey: string | null) {
  const { profile } = useProviderProfile();

  return useInfiniteQuery({
    queryKey: [BOOKINGS_KEY, profile?.id, "customer-card", customerKey],
    enabled: !!profile && !!customerKey,
    staleTime: BOOKINGS_STALE_MS,
    initialPageParam: 0,
    queryFn: async ({ pageParam }): Promise<CustomerCard | null> => {
      const { data, error } = await db.rpc("provider_customer_card", {
        p_provider_id: profile!.id,
        p_key: customerKey,
        p_history_offset: pageParam,
      });
      if (error) throw error;
      return (data ?? null) as CustomerCard | null;
    },
    getNextPageParam: (_last, pages) => {
      const first = pages[0];
      if (!first) return undefined;
      const loaded = pages.reduce((n, p) => n + (p?.history.length ?? 0), 0);
      // An empty last page ends the paging even if the total says otherwise
      // (a booking was deleted in between).
      const lastLen = pages[pages.length - 1]?.history.length ?? 0;
      return loaded < first.history_total && lastLen > 0 ? loaded : undefined;
    },
  });
}
