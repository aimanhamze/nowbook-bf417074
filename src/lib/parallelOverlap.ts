/**
 * PARALLEL SERVICES IN THE SLOT LIST.
 *
 * A provider can mark services "parallel" (provider_services.is_parallel):
 * two bookings of two DIFFERENT parallel services may overlap. The database
 * decides: prevent_booking_conflicts() exempts such an overlap from
 * BOOKING_CONFLICT since migration 20261212000001 (the body PROD ran before it
 * had no parallel rule and refused every overlap).
 *
 * This constant must agree with the trigger that is LIVE:
 *   true   the trigger has the parallel exemption (20261212000001 applied)
 *   false  it does not — the slot list then treats a parallel overlap like any
 *          other, so customers are never offered a time the database refuses
 *
 * RELEASE ORDER: the migration goes live on PROD first, this value second.
 * If the migration is ever rolled back (its VERIFY §E), set this to false in
 * the same release.
 */
export const PARALLEL_OVERLAP_ENABLED: boolean = true;

/**
 * May a new booking overlap an existing booking of a DIFFERENT service?
 * Only when the rule is on and BOTH services are parallel.
 */
export function parallelOverlapAllowed(
  newIsParallel: boolean,
  existingIsParallel: boolean,
  enabled: boolean = PARALLEL_OVERLAP_ENABLED,
): boolean {
  return enabled && newIsParallel && existingIsParallel;
}
