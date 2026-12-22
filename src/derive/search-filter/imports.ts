/** The import preamble the emitter would have written for the recognized filters. */

import { type FieldEntry, isPathEntry } from "../../spec.ts";
import type { AstNode } from "../ast.ts";
import { importNames, importSource, isTypeOnlyImport } from "../read.ts";

/** Mirrors `src/emit/search-filter.ts`'s `byBareName` — sort key ignoring the `type ` prefix. */
function byBareName(a: string, b: string): number {
  return a.replace("type ", "").localeCompare(b.replace("type ", ""));
}

/** Mirrors `primitivesFor` — the shared primitives one extractor's entries name. */
function primitivesForEntries(entries: readonly FieldEntry[]): string[] {
  const names = new Set<string>(["asObjectish"]);
  for (const e of entries) {
    if (typeof e === "string") names.add("stringField");
    else if (isPathEntry(e)) names.add("nestedString");
    else names.add(e.tags === "objects" ? "tagNamesFromObjects" : "tagText");
  }
  return [...names];
}

/**
 * Mirrors `filterImportNames` — the import list the emitter would have written for this
 * recognized set of filters. Computed from the BODY (this function's caller has already
 * recognized every filter statement) rather than read off the preamble, so the preamble becomes
 * a cross-check on the body instead of an obstacle to it.
 */
export function expectedFilterNames(
  keyedCount: number,
  extractorEntriesList: readonly (readonly FieldEntry[])[],
): string[] {
  const names: string[] = [];
  if (keyedCount > 0) names.push("fieldsFromKeys");
  if (keyedCount > 0 || extractorEntriesList.length > 0) names.push("makeQueryFilter");
  for (const entries of extractorEntriesList) {
    for (const n of primitivesForEntries(entries)) {
      if (!names.includes(n)) names.push(n);
    }
  }
  names.push("type SearchMatchOptions");
  return names.sort(byBareName);
}

const SHARED = "../../../shared/search-filter.ts";
const SEARCH_TOOL = "../../../shared/mcp-search-tool.ts";
const KIT = "@nimbus-dev/sdk/connector-kit";

/**
 * One plain named-import clause: every specifier a value import bound to its own name (the
 * emitter never aliases one of these), or a `type` import — matched against `expected`'s exact
 * name SET and ORDER, not merely its members. `renderBlockImport`'s one-line-vs-wrapped choice
 * is pure formatting and carries no AST distinction, so it is not (and need not be) checked here.
 *
 * Its clause-level choice is: when every expected name is a type, the emitter writes
 * `import type { X }` (Biome's `useImportType`), and only that spelling matches — the inline
 * `import { type X }` it used to write is refused, so a hand edit to the other form is not
 * recovered as this generator's output. A mixed set keeps the inline per-name `type`.
 */
function matchPlainNamedImport(stmt: AstNode, from: string, expected: readonly string[]): boolean {
  if (importSource(stmt) !== from) return false;
  const names = importNames(stmt);
  if (names === undefined || names.some((n) => n.imported !== n.local)) return false;
  const allTypes = expected.length > 0 && expected.every((n) => n.startsWith("type "));
  const clauseType = isTypeOnlyImport(stmt);
  if (clauseType !== allTypes || (clauseType && names.some((n) => n.isType))) return false;
  const actual = names.map((n) => (n.isType || clauseType ? `type ${n.imported}` : n.imported));
  return actual.length === expected.length && actual.every((n, i) => n === expected[i]);
}

/**
 * The servers-target import shape: one statement from `../../../shared/search-filter.ts` naming every
 * primitive the body uses, preceded — only when at least one filter is a throwing stub — by a
 * second statement importing `type SearchFilter` from `../../../shared/mcp-search-tool.ts` (the
 * ONLY place that type is declared; emitting it from `search-filter.ts` would be an unresolved
 * import in the generated package's own `tsc`, per `renderImportLines`'s own comment).
 */
function matchServersImports(
  preamble: readonly AstNode[],
  filterNames: readonly string[],
  anyStub: boolean,
): AstNode[] | undefined {
  if (anyStub) {
    if (preamble.length !== 2) return undefined;
    const [stubStmt, mainStmt] = preamble as [AstNode, AstNode];
    if (!matchPlainNamedImport(stubStmt, SEARCH_TOOL, ["type SearchFilter"])) return undefined;
    if (!matchPlainNamedImport(mainStmt, SHARED, filterNames)) return undefined;
    return [stubStmt, mainStmt];
  }
  if (preamble.length !== 1) return undefined;
  const [mainStmt] = preamble as [AstNode];
  return matchPlainNamedImport(mainStmt, SHARED, filterNames) ? [mainStmt] : undefined;
}

/** The standalone import shape: one barrel import naming every primitive plus, when any filter is a stub, `type SearchFilter` too — both sorted together by `byBareName`, as `renderImportLines`'s standalone branch writes them. */
function matchStandaloneImports(
  preamble: readonly AstNode[],
  filterNames: readonly string[],
  anyStub: boolean,
): AstNode[] | undefined {
  if (preamble.length !== 1) return undefined;
  const expected = (anyStub ? [...filterNames, "type SearchFilter"] : [...filterNames]).sort(
    byBareName,
  );
  const [stmt] = preamble as [AstNode];
  return matchPlainNamedImport(stmt, KIT, expected) ? [stmt] : undefined;
}

export function matchImports(
  preamble: readonly AstNode[],
  filterNames: readonly string[],
  anyStub: boolean,
): AstNode[] | undefined {
  return (
    matchServersImports(preamble, filterNames, anyStub) ??
    matchStandaloneImports(preamble, filterNames, anyStub)
  );
}
