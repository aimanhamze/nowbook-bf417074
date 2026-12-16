import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { fetchByDateWindow, PAGE_SIZE } from "@/lib/fetchAll";
import { availabilityWindow } from "@/lib/availabilityWindow";
import {
  bookingsInTheWay,
  withoutOwnRow,
  type BookingInTheWay,
  type BusyBookingRow,
} from "@/lib/typedTimeOverlap";

/**
 * The data the typed-time check reads, and the check itself, for the two
 * provider sheets with an "other time" field.
 *
 * Both queries use the SAME keys and the SAME fetchers as useRealAvailability
 * (which every caller already mounts), so they share its cache entries: no
 * extra request, and the check always judges the same rows the offered list
 * was built from. They are repeated here, rather than exposed from that hook,
 * so the slot pipeline stays untouched.
 */
export function useTypedTimeCheck(providerId: string | undefined) {
  const { fromStr, toStr } = availabilityWindow();

  const bookingsQuery = useQuery({
    queryKey: ["provider-bookings-public", providerId, fromStr, toStr],
    queryFn: async () => {
      if (!providerId) return [];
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

  const rows = bookingsQuery.data as BusyBookingRow[] | undefined;
  const services = servicesQuery.data;

  /**
   * The earliest booking a TYPED time collides with, or null. Null too while
   * the data has not arrived: the check never blocks on a guess.
   * `own` is the booking being moved (reschedule), which must not block itself.
   */
  const blockerFor = (input: {
    dateStr: string;
    time: string;
    duration: number;
    serviceIds: readonly string[];
    staffId: string | null | undefined;
    own?: BusyBookingRow;
  }): BookingInTheWay | null => {
    if (!rows || !services || !input.time) return null;
    const judged = input.own ? withoutOwnRow(rows, input.own) : rows;
    return bookingsInTheWay({ ...input, rows: judged, services })[0] ?? null;
  };

  return { blockerFor };
}
