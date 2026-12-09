import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";

// supabase/functions/_shared/providerSlugGenerator.ts is a COPY of
// src/lib/providerSlugGenerator.ts, imported by the create-provider and
// create-branch Edge Functions (which cannot import from src/). The two MUST
// stay byte-identical, so the unit tests here describe what the server runs.
//
// To fix a failure: make the change in src/lib/providerSlugGenerator.ts, then
//   cp src/lib/providerSlugGenerator.ts supabase/functions/_shared/providerSlugGenerator.ts
// and redeploy create-provider and create-branch.

const repoRoot = path.resolve(__dirname, "../..");
const read = (p: string) => readFileSync(path.join(repoRoot, p));

describe("providerSlugGenerator server copy", () => {
  it("is byte-identical to src/lib/providerSlugGenerator.ts", () => {
    expect(read("supabase/functions/_shared/providerSlugGenerator.ts").equals(read("src/lib/providerSlugGenerator.ts"))).toBe(true);
  });

  it("has no imports, so the same file runs in Vite and in Deno", () => {
    expect(read("src/lib/providerSlugGenerator.ts").toString()).not.toMatch(/^\s*import\s/m);
  });

  it.each(["create-provider", "create-branch"])("%s inserts through insertWithAutoSlug from the shared copy", (fn) => {
    const source = read(`supabase/functions/${fn}/index.ts`).toString();
    expect(source).toContain('import { insertWithAutoSlug } from "../_shared/providerSlugGenerator.ts";');
    expect(source.match(/insertWithAutoSlug\(/g)).toHaveLength(1);
    // The slug is only ever ADDED to the row; without one the row is today's.
    expect(source).toContain("...(slug ? { slug } : {})");
  });
});
