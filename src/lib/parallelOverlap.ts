/**
 * PARALLEL SERVICES — TEMPORARILY OFF IN THE SLOT LIST.
 *
 * A provider can mark services "parallel" (provider_services.is_parallel):
 * two bookings of two DIFFERENT parallel services may overlap. The slot list
 * honoured that, but the prevent_booking_conflicts() body live on PROD has no
 * parallel rule and refuses every such overlap with BOOKING_CONFLICT — so
 * customers were offered times the database then refused.
 *
 * While this is false the slot list treats a parallel overlap like any other
 * overlap, which is exactly what the trigger does. The provider's setting and
 * its screen are untouched and keep their saved values.
 *
 * SET BACK TO true when the trigger supports parallel services again (its
 * repair is a separate task) — in the same release as that trigger, not before.
 */
export const PARALLEL_OVERLAP_ENABLED: boolean = false;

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
