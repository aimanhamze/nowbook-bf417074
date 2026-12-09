import { supabaseErrorCode, supabaseErrorMessage } from "@/lib/supabaseError";

// Client-side mirror of the slug FORMAT, for feedback while typing. The
// database is the guard (CHECK provider_profiles_slug_format + the
// trg_provider_slug_guard trigger, migration 20261209000001); this only saves
// a network call for names it would refuse anyway. Reserved words and
// uniqueness are NOT mirrored here: check_provider_slug answers those.

export const SLUG_MIN = 3;
export const SLUG_MAX = 30;

/** What the provider typed → what the field holds: lowercase, spaces become
 *  hyphens, anything else outside a-z, 0-9 and "-" is dropped, 30 at most. */
export function sanitizeSlugInput(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\s/g, "-")
    .replace(/[^a-z0-9-]/g, "")
    .slice(0, SLUG_MAX);
}

export type SlugFormatProblem = "tooShort" | "edges" | "doubleHyphen";

/** Why a sanitized name is not a valid slug yet, or null when it is. */
export function slugFormatProblem(slug: string): SlugFormatProblem | null {
  if (slug.length < SLUG_MIN) return "tooShort";
  if (slug.includes("--")) return "doubleHyphen";
  if (slug.startsWith("-") || slug.endsWith("-")) return "edges";
  return null;
}

export type SlugRefusal = "taken" | "reserved" | "invalid";

/** A refused slug write → why. The trigger raises SLUG_TAKEN / SLUG_RESERVED /
 *  SLUG_INVALID; the unique index (the race backstop) raises 23505 and the
 *  format CHECK 23514. Null for any other error. */
export function slugRefusal(err: unknown): SlugRefusal | null {
  const message = supabaseErrorMessage(err, "");
  if (message.includes("SLUG_TAKEN")) return "taken";
  if (message.includes("SLUG_RESERVED")) return "reserved";
  if (message.includes("SLUG_INVALID")) return "invalid";
  const code = supabaseErrorCode(err);
  if (code === "23505") return "taken";
  if (code === "23514" && message.includes("provider_profiles_slug_format")) return "invalid";
  return null;
}
