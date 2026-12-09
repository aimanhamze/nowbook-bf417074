// ── Automatic short-link name for a NEW provider ─────────────────────────────
//
// Used by the create-provider and create-branch edge functions, which import
// the COPY at supabase/functions/_shared/providerSlugGenerator.ts (edge
// functions cannot import from src/). The two files must stay byte-identical;
// providerSlugGenerator.parity.test.ts fails when they differ. After editing:
//   cp src/lib/providerSlugGenerator.ts supabase/functions/_shared/providerSlugGenerator.ts
//
// No imports, on purpose: this file must run unchanged in Vite/Vitest and Deno.
//
// The database is the judge of every slug (trg_provider_slug_guard, migration
// 20261209000001): this only proposes names. Reserved words and names already
// taken are NOT known here; the insert is retried with -2, -3, … when the
// database refuses one.

export const SLUG_MIN_LENGTH = 3;
export const SLUG_MAX_LENGTH = 30;
/** The base name, then -2 … -5. */
export const SLUG_MAX_ATTEMPTS = 5;

/**
 * A slug proposed from the business name, or null when the name gives none
 * (shorter than 3 characters, or no Latin letter at all — a Hebrew or Arabic
 * name; the provider then sets one in settings).
 *
 *   1. lowercase, accents stripped (LAVOÚ → lavou)
 *   2. every character that is not a-z or 0-9 becomes a hyphen
 *   3. repeated hyphens collapse; hyphens at both ends are trimmed
 *   4. longer than 30 → cut at the last full word that fits (a single word
 *      longer than 30 is cut at 30)
 */
export function slugFromBusinessName(businessName: unknown): string | null {
  if (typeof businessName !== "string") return null;
  let slug = businessName
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");

  if (slug.length > SLUG_MAX_LENGTH) {
    const head = slug.slice(0, SLUG_MAX_LENGTH);
    const wordEndsAtCut = slug[SLUG_MAX_LENGTH] === "-";
    const lastHyphen = head.lastIndexOf("-");
    slug = (wordEndsAtCut || lastHyphen === -1 ? head : head.slice(0, lastHyphen)).replace(/-+$/g, "");
  }

  if (slug.length < SLUG_MIN_LENGTH) return null;
  if (!/[a-z]/.test(slug)) return null;
  return slug;
}

/** Attempt 1 is the base; attempt n ≥ 2 is the base with "-n", shortened so
 *  the whole name stays within 30 characters. */
export function slugCandidate(base: string, attempt: number): string {
  if (attempt <= 1) return base;
  const suffix = `-${attempt}`;
  return base.slice(0, SLUG_MAX_LENGTH - suffix.length).replace(/-+$/g, "") + suffix;
}

export interface SlugInsertError {
  code?: string | null;
  message?: string | null;
  details?: string | null;
}

function errorText(error: SlugInsertError): string {
  return `${error.message ?? ""} ${error.details ?? ""}`;
}

/** The database refused THIS name but another may pass: reserved, or taken
 *  (the trigger's SLUG_TAKEN, or the unique index losing a race). */
export function isSlugRetryable(error: SlugInsertError): boolean {
  const text = errorText(error);
  if (text.includes("SLUG_TAKEN") || text.includes("SLUG_RESERVED")) return true;
  return error.code === "23505" && text.includes("provider_profiles_slug_unique");
}

/** The error is about the slug at all (so the row itself is not the problem). */
export function isSlugError(error: SlugInsertError): boolean {
  return /slug/i.test(errorText(error));
}

/**
 * Runs `insert` with a proposed slug, moving to the next suffix while the
 * database refuses the name. Creating the provider must never fail because of
 * the slug:
 *   - the name gives no slug            → insert(null), as before this existed
 *   - refused as taken / reserved       → next suffix, SLUG_MAX_ATTEMPTS at most
 *   - any other error naming the slug,
 *     or every attempt refused          → insert(null)
 *   - an error that is NOT about the slug is returned untouched, for the
 *     caller to handle exactly as it always did.
 * `insert(null)` must send the row without a slug key.
 */
export async function insertWithAutoSlug<R extends { error: SlugInsertError | null }>(
  businessName: unknown,
  insert: (slug: string | null) => PromiseLike<R>,
  log: (message: string) => void = () => {},
): Promise<R> {
  let base: string | null = null;
  try {
    base = slugFromBusinessName(businessName);
  } catch (err) {
    log(`auto-slug: generator failed: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!base) return await insert(null);

  for (let attempt = 1; attempt <= SLUG_MAX_ATTEMPTS; attempt++) {
    const slug = slugCandidate(base, attempt);
    const result = await insert(slug);
    if (!result.error) return result;
    if (!isSlugError(result.error)) return result;
    if (!isSlugRetryable(result.error)) {
      log(`auto-slug: "${slug}" refused (${result.error.message ?? result.error.code}); creating without a slug`);
      return await insert(null);
    }
  }
  log(`auto-slug: every name from "${base}" was refused; creating without a slug`);
  return await insert(null);
}
