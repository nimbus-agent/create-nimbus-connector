/** What recognizing `src/search-filter.ts` yields. */

import type { FieldEntry } from "../../spec.ts";
import type { Blocker } from "../blockers.ts";

/**
 * The inverse of src/emit/search-filter.ts's `emitSearchFilter`. This is the first file this
 * deriver reads that is not src/server.ts, so `recognizeSearchFilter` (`recognize.ts`) carries its OWN
 * totality rule over its own statement list — the same discipline server.ts's `deriveSpec`
 * applies, applied to the second file rather than assumed away.
 */

/** One tool's recovered filter — `fields` omitted means the throwing stub. */
export type FilterEntry = { readonly export: string; readonly fields?: FieldEntry[] };

export type SearchFilterResult = {
  /**
   * "Zzsearch" from "ZzsearchSearchMatchOptions" — the caller (index.ts) turns this into
   * `spec.title` when it differs from the schema's own default.
   */
  readonly titleFragment: string;
  /**
   * One entry per exported filter, in FILE order — the same order
   * `spec.tools.filter(t => t.impl === "search")` iterates, since both derive from the identical
   * `spec.tools` array.
   */
  readonly filters: readonly FilterEntry[];
};

export type SearchFilterDerivation =
  | { ok: true; result: SearchFilterResult }
  | { ok: false; blockers: Blocker[] };

export function blocked(kind: string, detail: string): SearchFilterDerivation {
  return { ok: false, blockers: [{ kind, detail, line: 0 }] };
}
