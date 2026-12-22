/** The `URLSearchParams` form: build, then append to the path when non-empty. */

import type { AstNode } from "../../ast.ts";
import {
  binary,
  conditional,
  constDecl,
  isIdent,
  memberName,
  memberObject,
  methodCallTo,
  newOf,
  returnArgument,
  stringLit,
  templateLiteral,
} from "../../read.ts";
import type { ArgFields } from "../args.ts";
import { type PathLocal, recognizePathParts } from "../path-template.ts";
import { PATH_LOCAL, type QueryBlock } from "./block-shapes.ts";
import { recognizeEntryLines, toQueryEntries } from "./query-lines.ts";

/**
 * The search run's two consts, pinned for the reason `URL_LOCAL` is: `renderSearchRun`
 * (src/emit/server/query.ts) writes `search` and `qs` literally, and `RESERVED_IDENTIFIERS`
 * reserves both because it does.
 */
const SEARCH_LOCAL = "search";
const QS_LOCAL = "qs";

/** `search.toString()`, no arguments. */
function isSearchToString(node: AstNode | undefined): boolean {
  return methodCallTo(node, SEARCH_LOCAL, "toString", 0) !== undefined;
}

/** `` qs === "" ? "" : `?${qs}` `` — the all-guarded suffix's one expression, whole. */
function isOptionalQuery(node: AstNode | undefined): boolean {
  const c = conditional(node);
  if (c === undefined || stringLit(c.consequent) !== "") return false;
  const test = binary(c.test);
  if (test?.operator !== "===" || !isIdent(test.left, QS_LOCAL) || stringLit(test.right) !== "") {
    return false;
  }
  const t = templateLiteral(c.alternate);
  return (
    t?.expressions.length === 1 &&
    t.quasis[0] === "?" &&
    t.quasis[1] === "" &&
    isIdent(t.expressions[0], QS_LOCAL)
  );
}

/**
 * The relative path a search run's `path` const carries, with `searchSuffix`'s text taken back off
 * the end: `` `<path>?${search.toString()}` `` when `mayBeEmpty` is false, and
 * `` `<path>${qs === "" ? "" : `?${qs}`}` `` when it is true. Which one is decided by the entries
 * and handed in, so a module writing the other is refused rather than read.
 */
function searchPath(
  node: AstNode | undefined,
  mayBeEmpty: boolean,
  locals: ReadonlyMap<string, PathLocal>,
): string | undefined {
  const t = templateLiteral(node);
  if (t?.quasis.at(-1) !== "" || t.expressions.length === 0) return undefined;
  const suffix = t.expressions.at(-1);
  const quasis = t.quasis.slice(0, -1);
  if (mayBeEmpty) {
    if (!isOptionalQuery(suffix)) return undefined;
  } else {
    const last = quasis.at(-1)!;
    if (!isSearchToString(suffix) || !last.endsWith("?")) return undefined;
    quasis[quasis.length - 1] = last.slice(0, -1);
  }
  return recognizePathParts(quasis, t.expressions.slice(0, -1), locals);
}

/**
 * The shared JSON client's query run — `renderSearchRun` (src/emit/server/query.ts), whole:
 *
 *   const search = new URLSearchParams();
 *   <search.set lines>
 *   const qs = search.toString();               (only when every entry is guarded)
 *   const path = `<relative path><suffix>`;
 *   return <jsonResult(await …(path))>;
 *
 * The `qs` const and the suffix's form are both held to the entries: an unguarded entry makes the
 * string non-empty and the emitter writes `?` outright, so `qs` beside one (or the `?` written
 * outright beside none) is a module it did not write. The path is relative, so there is no base
 * prefix to take off later. `param` is the handler's parameter, which every argument read in the
 * lines must name.
 */
export function readSearchRun(
  rest: readonly AstNode[],
  args: Readonly<Record<string, ArgFields>>,
  locals: ReadonlyMap<string, PathLocal>,
  param: string,
): Omit<QueryBlock, "hoistMeta"> | undefined {
  // The search const, at least one line, the path const and the return.
  if (rest.length < 4) return undefined;
  const searchDecl = constDecl(rest[0]!);
  if (searchDecl?.name !== SEARCH_LOCAL) return undefined;
  if (newOf(searchDecl.init, "URLSearchParams", 0) === undefined) return undefined;

  const ret = rest.at(-1)!;
  if (ret.type !== "ReturnStatement") return undefined;
  const returned = returnArgument(ret);
  if (returned === undefined) return undefined;
  const pathDecl = constDecl(rest.at(-2));
  if (pathDecl?.name !== PATH_LOCAL) return undefined;

  const qsDecl = constDecl(rest.at(-3));
  const hasQs = qsDecl?.name === QS_LOCAL;
  if (hasQs && !isSearchToString(qsDecl.init)) return undefined;

  const lines = recognizeEntryLines(
    rest.slice(1, hasQs ? -3 : -2),
    (callee) => memberName(callee) === "set" && isIdent(memberObject(callee), SEARCH_LOCAL),
    locals,
    // The handler's own parameter pins every value's and guard's receiver: the run declares
    // `search` in the same block, so a lax `<anything>.<name>` would read `search.size` as an
    // argument named `size` and re-emit `p.size`.
    param,
  );
  if (lines === undefined || lines.length === 0) return undefined;
  const mayBeEmpty = lines.every((l) => l.omitWhen !== undefined);
  if (hasQs !== mayBeEmpty) return undefined;

  const path = searchPath(pathDecl.init, mayBeEmpty, locals);
  if (path === undefined) return undefined;
  const query = toQueryEntries(lines, args);
  if (query === undefined) return undefined;
  return { path, query, returned };
}
