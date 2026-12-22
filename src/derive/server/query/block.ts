/** Recognizing a whole query block in its URL or path-const form. */

import type { AstNode } from "../../ast.ts";
import {
  blockBody,
  constDecl,
  identName,
  isIdent,
  newOf,
  returnArgument,
  templateLiteral,
} from "../../read.ts";
import type { ArgFields } from "../args.ts";
import { splitHoists } from "../hoists.ts";
import { type PathLocal, recognizePathParts } from "../path-template.ts";
import { type BasePrefix, PATH_LOCAL, type QueryBlock, type QueryTail } from "./block-shapes.ts";
import { recognizeQueryLines, toQueryEntries } from "./query-lines.ts";
import { readSearchRun } from "./search-run.ts";

/**
 * The URL const's name, pinned rather than recovered. `renderTool` writes `const u = new URL(...)`
 * literally, and `RESERVED_IDENTIFIERS` (src/validate.ts) reserves "u" unconditionally BECAUSE it
 * does — so a module binding this URL to any other name is one this generator cannot reproduce,
 * and reading it anyway would derive a spec that re-emits `u` and byte-matches nothing.
 */
const URL_LOCAL = "u";

/** The `new URL(...)` argument: its base prefix, and the path template behind it. */
function prefixedPath(
  node: AstNode,
  locals: ReadonlyMap<string, PathLocal>,
): { path: string; basePrefix: BasePrefix } | undefined {
  // Always a template literal: `renderPath`'s quoted-string fast path requires `prefix === ""`,
  // and a query tool's prefix is `baseExpr(spec)`, which FetchHelperSchema keeps non-empty
  // (`base: z.string().min(1)`).
  const t = templateLiteral(node);
  const head = t?.quasis[0];
  if (t === undefined || head === undefined) return undefined;

  // The hoisted-base form, `` `${BASE}<path>` ``: `baseExpr` writes the expression as the very
  // first thing in the template, so the leading quasi is empty.
  //
  // An empty leading quasi does NOT prove the hoisted form on its own, and the check that
  // actually decides it is `identName` below. For rest-kit a literal base cannot produce one —
  // `base` is non-empty and the schema's rest-kit refine forbids `${env.X}` in it, so `baseExpr`
  // returns that literal text verbatim. Hand-rolled has no such refine: `baseExpr` runs
  // `resolveEnvRefs(base)` there, so a base of `"${env.HOST}/api"` renders `` `${HOST()}/api…` ``
  // — an empty leading quasi with a literal base behind it.
  //
  // An env-ref base is REFUSED, deliberately, not merely unhandled. It is refused here because
  // the first expression is a CallExpression, so `identName` returns undefined and no base const
  // is invented; the form with text ahead of the accessor (`"https://${env.HOST}/api"`) takes the
  // literal branch below instead and is refused by `rebaseQueryTools` (src/derive/assembly/rebase.ts),
  // whose docstring carries the proof that the two halves cover every UNESCAPED env-ref base
  // between them — and names the escaped form as the pre-existing hole neither of them closes.
  // Supporting it would mean a third `BasePrefix` variant spanning a quasi AND an expression,
  // splittable only against a base whose own value is decided per request — and the whole point
  // of `BasePrefix` is that this recognizer cannot pick the split, only the caller's fetch helper
  // can. Nothing in the corpus writes it (the hand-rolled query shape appears zero times across
  // 94 connectors, measured 2026-08-06), so the cost of the refusal is a named blocker on a spec
  // someone would have to write on purpose.
  //
  // An identifier already in `locals` is a path placeholder, not a base const, and is refused for
  // the same reason.
  if (head === "") {
    const name = identName(t.expressions[0]);
    if (name === undefined || locals.has(name)) return undefined;
    const path = recognizePathParts(t.quasis.slice(1), t.expressions.slice(1), locals);
    return path === undefined ? undefined : { path, basePrefix: { kind: "const", name } };
  }

  const path = recognizePathParts(t.quasis, t.expressions, locals);
  return path === undefined
    ? undefined
    : { path, basePrefix: { kind: "literal", leadingQuasi: head } };
}

/**
 * `` `${u}` `` — one expression, two empty quasis: the absolute URL both tails are built from.
 *
 * The template form is pinned, not `u` in any stringifying position. Ten corpus connectors write
 * `new URL(...)` in a buildPath callback and every one of them reaches for
 * `` `${u.pathname}${u.search}` `` or `u.toString()` instead — measured 2026-08-06 — so a lax
 * reader would claim ten modules this generator cannot reproduce.
 */
function isUrlTemplate(node: AstNode | undefined, urlVar: string): boolean {
  const t = templateLiteral(node);
  if (t?.expressions.length !== 1) return false;
  return t.quasis[0] === "" && t.quasis[1] === "" && isIdent(t.expressions[0], urlVar);
}

/** `` return `${u}`; `` — the rest-kit tail, whole. */
function isUrlReturn(statement: AstNode, urlVar: string): boolean {
  return isUrlTemplate(returnArgument(statement), urlVar);
}

/** `` const path = `${u}`; `` — the hand-rolled tail's first statement. See `PATH_LOCAL`. */
function isPathConst(statement: AstNode, urlVar: string): boolean {
  const decl = constDecl(statement);
  return decl?.name === PATH_LOCAL && isUrlTemplate(decl.init, urlVar);
}

/**
 * The hand-rolled tail: `` const path = `${u}`; `` then a `return`, whose argument is handed
 * back unread (see `QueryBlock.returned`). A `return` with no argument is refused — `renderTool`
 * always returns the fetch call — rather than recorded as a tool that returns nothing.
 */
function readPathConstTail(statements: readonly AstNode[], urlVar: string): AstNode | undefined {
  const [bind, ret] = statements;
  if (bind === undefined || ret === undefined) return undefined;
  if (!isPathConst(bind, urlVar) || ret.type !== "ReturnStatement") return undefined;
  return returnArgument(ret);
}

export function recognizeQueryBlock(
  body: AstNode,
  args: Readonly<Record<string, ArgFields>>,
  tail: QueryTail,
  param?: string,
): QueryBlock | undefined {
  const statements = blockBody(body);
  if (statements === undefined) return undefined;

  const section = splitHoists(statements);
  const run = recognizeQueryRun(section.rest, args, tail, section.locals, param);
  return run === undefined ? undefined : { ...run, hoistMeta: section.hoistMeta };
}

/** The run's tail: `return \`${u}\`;`, or the `path` const and the call's returned expression. */
function readRunTail(
  tail: QueryTail,
  tailStatements: readonly AstNode[],
): { returned?: AstNode } | undefined {
  if (tail === "returns-url") {
    return isUrlReturn(tailStatements[0]!, URL_LOCAL) ? {} : undefined;
  }
  const returned = readPathConstTail(tailStatements, URL_LOCAL);
  return returned === undefined ? undefined : { returned };
}

/**
 * The query run with no hoists in front of it: the URL const, the query lines and the tail.
 * `recognizeQueryBlock` reads one after `splitHoists`; a `pathWhen` guard with its own query
 * writes one inside its `if` block (`renderTool`'s guard ladder), where the hoists — `locals` —
 * are the enclosing handler's, declared above the ladder.
 */
export function recognizeQueryRun(
  rest: readonly AstNode[],
  args: Readonly<Record<string, ArgFields>>,
  tail: QueryTail,
  locals: ReadonlyMap<string, PathLocal>,
  param?: string,
): Omit<QueryBlock, "hoistMeta"> | undefined {
  if (tail === "search") {
    return param === undefined ? undefined : readSearchRun(rest, args, locals, param);
  }
  const tailLength = tail === "binds-path" ? 2 : 1;
  // The URL const, at least one query line, and the tail. Fewer means either a missing tail or an
  // empty query, and `renderTool` writes the trio only for a non-empty one.
  if (rest.length < 2 + tailLength) return undefined;

  const urlDecl = constDecl(rest[0]!);
  if (urlDecl?.name !== URL_LOCAL) return undefined;
  const urlArgs = newOf(urlDecl.init, "URL", 1);
  if (urlArgs === undefined) return undefined;

  const prefixed = prefixedPath(urlArgs[0]!, locals);
  if (prefixed === undefined) return undefined;

  const tailRead = readRunTail(tail, rest.slice(-tailLength));
  if (tailRead === undefined) return undefined;
  const { returned } = tailRead;

  const lines = recognizeQueryLines(rest.slice(1, -tailLength), URL_LOCAL, locals);
  if (lines === undefined) return undefined;

  const query = toQueryEntries(lines, args);
  if (query === undefined) return undefined;

  return {
    path: prefixed.path,
    query,
    basePrefix: prefixed.basePrefix,
    ...(returned === undefined ? {} : { returned }),
  };
}
