/**
 * How many days ahead a provider may open bookings (provider_profiles
 * .booking_window_days). The settings screen offers exactly these values.
 *
 * Lives here, not in the settings component, because the slot pipeline's fetch
 * window (lib/availabilityWindow) must cover the LARGEST of them: with the two
 * numbers kept apart, a 90-day window met a 60-day fetch and every time past
 * day 60 was offered as free.
 */
export const BOOKING_WINDOW_OPTIONS = [3, 7, 14, 30, 60, 90] as const;

/** The longest booking window a provider can choose. */
export const MAX_BOOKING_WINDOW_DAYS: number = Math.max(...BOOKING_WINDOW_OPTIONS);
