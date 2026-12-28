/** Attaching a search tool's filter to its tool. */

import { capitalize } from "../../spec.ts";
import { blocked } from "../blockers.ts";
import { recognizeSearchFilter } from "../search-filter.ts";
import type { SearchToolFields } from "../server/search.ts";
import type { ToolFields } from "../server/tools-hand.ts";
import { type Derivation, isSearchTool, optional } from "./derivation.ts";

/**
 * The search half of the shared-style assembly: the filter file resolved against the search tools
 * that were recognized, folded back into the tool list, plus `spec.title`.
 *
 * Returns a `Derivation` when it refuses — the caller returns it unchanged — and `{ tools, title }`
 * otherwise. Split out because it is the one part of `deriveSharedStyleSpec` that reads a SECOND
 * FILE: `filterSource` reaches nothing else in that function, and none of the env, helper or claim
 * state reaches this. A connector with no search tool never enters it.
 *
 * A search tool whose filter file cannot be read must not derive a spec that regenerates a
 * connector with a different filter — an absent file alongside a recognized search tool is a
 * blocker, not a silent omission. `title` is folded in here too: the type alias
 * (`export type <Title>SearchMatchOptions = SearchMatchOptions;`) is the only place this style's
 * `spec.title` is recoverable at all (rest-kit recovers it from the registrar name instead, in
 * `deriveRestKitSpec` in `rest-kit.ts`) — so it stays unset for every connector with no search tool.
 */
export function resolveSearchFilter(
  searchTools: readonly SearchToolFields[],
  rebasedTools: (ToolFields | SearchToolFields)[],
  filterSource: string | undefined,
  connectorName: string,
): Derivation | { readonly tools: (ToolFields | SearchToolFields)[]; readonly title?: string } {
  if (filterSource === undefined) {
    return blocked(
      "missing-file:src/search-filter.ts",
      "a search tool was recognized but no filter file was supplied",
    );
  }
  const filterDerivation = recognizeSearchFilter(filterSource);
  if (!filterDerivation.ok) return { ok: false, blockers: filterDerivation.blockers };

  const wanted = new Set(searchTools.map((t) => t.filter.export));
  const available = new Set(filterDerivation.result.filters.map((f) => f.export));
  const sameSet = wanted.size === available.size && [...wanted].every((e) => available.has(e));
  if (!sameSet) {
    return blocked(
      "search-filter:mismatch",
      `search tools declare filter exports ${JSON.stringify([...wanted])}, but ` +
        `src/search-filter.ts declares ${JSON.stringify([...available])}`,
    );
  }

  const filterByExport = new Map(filterDerivation.result.filters.map((f) => [f.export, f]));
  const tools = rebasedTools.map((t) => {
    if (!isSearchTool(t)) return t;
    const recovered = filterByExport.get(t.filter.export);
    return {
      ...t,
      filter: {
        export: t.filter.export,
        ...optional("fields", recovered?.fields),
      },
    };
  });

  // Omitted when it reproduces ConnectorSpecSchema's own default (`capitalize(name)`), so a
  // connector whose author never set a custom `title` stays byte-comparable with the
  // hand-written fixtures — same reasoning as recognizeRestTitle's Step 1 below.
  const defaultTitle = capitalize(connectorName);
  const fragment = filterDerivation.result.titleFragment;
  return { tools, ...(fragment === defaultTitle ? {} : { title: fragment }) };
}
