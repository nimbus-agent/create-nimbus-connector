/** The whole filter file, under its own totality rule. */

import type { FieldEntry } from "../../spec.ts";
import { type AstNode, parseModule } from "../ast.ts";
import { blockerFor } from "../blockers.ts";
import { createClaimSet } from "../claims.ts";
import { matchOneFilter, matchTitleAlias } from "./filters.ts";
import { expectedFilterNames, matchImports } from "./imports.ts";
import { blocked, type FilterEntry, type SearchFilterDerivation } from "./result.ts";

/**
 * The inverse of `emitSearchFilter` (src/emit/search-filter.ts). `source` is `src/search-filter.ts`'s
 * own text — a SEPARATE file from `src/server.ts`, so this function carries its own totality
 * rule over its own statement list rather than assuming the preamble away: every statement here
 * must be claimed by SOMETHING or the derivation refuses, the identical discipline
 * `src/derive/index.ts`'s `deriveSpec` applies to the server file.
 *
 * The type alias is matched first (it is always the emitted file's second top-level construct,
 * after its import(s), and is found by scanning rather than assumed at a fixed index — see its
 * own docstring). Everything after it is walked positionally, recognizing one filter per
 * iteration; everything before it is checked LAST, against the import list the recognized
 * filters imply — the emitter's own ordering ("the recognizer reads the body first, computes
 * the import list the emitter would have written") rather than an assumption about the preamble.
 *
 * `titleFragment` (folded into `spec.title` by the caller — index.ts's `deriveSharedStyleSpec`)
 * is checked against only ONE of `spec.title`'s two consumers here — the type alias itself — the
 * same shape docs/ROADMAP-LIMITATIONS.md's "Known limitations" records as unsound for rest-kit's
 * `recognizeRestTitle`: that recovery verifies the registrar-name round trip and leaves
 * `src/emit/readme.ts`'s independent use of `spec.title` unchecked, and because
 * `registrarNameFor` (src/spec.ts) is a LOSSY `replaceAll(/[^A-Za-z0-9]/g, "")`, a title that
 * reproduces the sanitized registrar name is not guaranteed to reproduce `README.md`'s bytes —
 * bounded by the `all-identical` tier rather than silent, but still a real gap.
 *
 * That gap does NOT apply here, and the reason is `emitSearchFilter` itself: `` `export type
 * ${spec.title}SearchMatchOptions = SearchMatchOptions;` `` splices `spec.title` into the alias
 * name with NO sanitization — unlike `registrarNameFor`, nothing is stripped, so the extraction
 * (`aliasName.slice(0, -TITLE_SUFFIX.length)`) is an exact inverse for every string this
 * generator's own emitter can produce, not merely a round-trip check on a lossy formula. Since
 * `emitReadme`'s two templates (`src/emit/readme.ts`) also splice `spec.title` verbatim with no
 * sanitization of their own, a `titleFragment` that reproduces THIS alias reproduces `README.md`
 * byte-for-byte too.
 *
 * Scoped deliberately to what `generate()` actually emits — `src/emit/wiring.ts`'s
 * `titleIdentifier` applies the SAME lossy `replaceAll(/[^A-Za-z0-9]/g, "")` regex to
 * `spec.title` that `registrarNameFor` does, so a third, independently-lossy consumer of
 * `spec.title` does exist in this codebase. It does not undermine the argument above only
 * because `emitWiring`/`renderWiringInstructions` are not part of `generate()`'s output (see
 * `src/emit/index.ts`) and therefore outside both the round-trip test's file set and the
 * `all-identical` byte-diff tier — a claim about round-tripping every file `generate()` produces
 * has nothing to say about a file it does not produce.
 */
type TitleAlias = {
  readonly index: number;
  readonly statement: AstNode;
  readonly titleFragment: string;
};

/**
 * The `export type <Title>SearchMatchOptions` alias, with the index and fragment its caller needs.
 *
 * One pass, because `findIndex` followed by a re-read and a re-run of the same predicate needed two
 * further `undefined` guards that `findIndex` had already ruled out — `noUncheckedIndexedAccess`
 * forces the index one, and re-calling `matchTitleAlias` forces the other. Each returned its own
 * copy of the identical blocker, and both copies were unreachable, which is exactly how they read
 * in a coverage report. Returning the fragment from the pass that found it removes the question.
 */
function findTitleAlias(statements: readonly AstNode[]): TitleAlias | undefined {
  for (const [index, statement] of statements.entries()) {
    const titleFragment = matchTitleAlias(statement);
    if (titleFragment !== undefined) return { index, statement, titleFragment };
  }
  return undefined;
}

export function recognizeSearchFilter(source: string): SearchFilterDerivation {
  let statements: AstNode[];
  try {
    statements = parseModule(source);
  } catch (err) {
    return blocked("search-filter:parse-error", err instanceof Error ? err.message : String(err));
  }

  const claims = createClaimSet();

  const alias = findTitleAlias(statements);
  if (alias === undefined) {
    return blocked(
      "search-filter:no-type-alias",
      "no export type <Title>SearchMatchOptions alias was found",
    );
  }
  const titleFragment = alias.titleFragment;
  claims.claim(alias.statement, "type-alias");

  const preamble = statements.slice(0, alias.index);
  const rest = statements.slice(alias.index + 1);

  const filters: FilterEntry[] = [];
  const claimedFilterStatements: AstNode[] = [];
  let keyedCount = 0;
  const extractorEntriesList: FieldEntry[][] = [];
  let anyStub = false;

  let i = 0;
  while (i < rest.length) {
    const match = matchOneFilter(rest, i);
    if (match === undefined) break;
    filters.push(match.entry);
    claimedFilterStatements.push(...match.consumed);
    if (match.kind === "keyed") keyedCount++;
    else if (match.kind === "extractor" && match.entry.fields !== undefined) {
      extractorEntriesList.push(match.entry.fields);
    } else if (match.kind === "stub") anyStub = true;
    i += match.consumed.length;
  }
  claims.claim(claimedFilterStatements, "filter");

  const filterNames = expectedFilterNames(keyedCount, extractorEntriesList);
  const importStatements = matchImports(preamble, filterNames, anyStub);
  if (importStatements !== undefined) claims.claim(importStatements, "import");

  const unclaimed = claims.unclaimed(statements);
  if (unclaimed.length > 0) {
    return { ok: false, blockers: unclaimed.map((n) => blockerFor(n, source)) };
  }

  // Totality passing is vacuous for an empty file (nothing to leave unclaimed) — refuse
  // explicitly rather than deriving a filter-less result, the same reason recognizeTools
  // refuses zero reg() calls rather than deriving `{ tools: [] }`.
  if (filters.length === 0) {
    return blocked("search-filter:no-filters", "no export const <name> = ... filter was found");
  }

  return { ok: true, result: { titleFragment, filters } };
}
