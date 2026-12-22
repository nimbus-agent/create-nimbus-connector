/** The rest-kit fetch helper. */

import type { AstNode } from "../../ast.ts";
import type { ClaimSet } from "../../claims.ts";
import {
  asExpression,
  assignment,
  awaited,
  bareKeyedProps,
  blockBody,
  callTo,
  catchClause,
  constDecl,
  expressionOf,
  functionBody,
  functionName,
  functionParams,
  IDENTIFIER_KEY_RE,
  identName,
  isAsyncFunction,
  isComputedProperty,
  isIdent,
  isNullLiteral,
  memberOn,
  objectExpressionProperties,
  objectProperty,
  optionalMemberName,
  optionalMemberObject,
  returnArgument,
  spreadArgument,
  stringLit,
  templateLiteral,
  tryStatement,
  uninitializedLet,
} from "../../read.ts";
import { resolveConstString } from "./base.ts";
import { isJsonParseTextAsUnknown, isTextStatement } from "./tail.ts";
import { passthroughUrlTemplate } from "./url.ts";

// ---------------------------------------------------------------------------
// The rest-kit fetch helper — renderRestKitFetchHelper, a different shape from the read
// helper in `read.ts`. `renderReadHelper` (src/emit/server/fetch-helper.ts) does NOT gate this on
// `isHandStyle`: rest-kit is unconditional, since makeRestToolRegistrar is handed the helper
// directly and has no seam to skip it, even for a spec with no tools at all. `read.ts`'s
// `recognizeFetchHelper` cannot see it — it requires exactly one parameter named `path`, and
// this helper takes three (`token`, `path`, `init?`) — so it needs its own recognizer, kept in
// this module rather than tools-rest.ts to preserve the one-recognizer-per-emitter-function
// mapping: a future change to renderRestKitFetchHelper with no matching change here is then a
// diff in the same file, not a silent gap in a different one.
// ---------------------------------------------------------------------------

export type RestFetchHelperFields = {
  local: string;
  base: string;
  /** Set only when `base` was hoisted to a module-scope const — see `matchRestUrlConst`. */
  baseConst?: string;
  inlineHeaders?: Record<string, string>;
};

/** `matchRestUrlConst`'s match, plus the hoisted base const's own statement (if any) for the caller to claim alongside the function. */
type MatchedRestUrlConst = {
  readonly base: string;
  readonly baseConst?: string;
  readonly constStatement?: AstNode;
};

/**
 * `const url = path.startsWith("http") ? path : \`<base>${path}\`;` — statement 1 of
 * renderRestKitFetchHelper's body. The ternary shell is read by `url.ts`'s `passthroughUrlTemplate`,
 * shared with the hand-style helper's own passthrough statement, which is byte-identical to this
 * one apart from the base expression it wraps; only that base is read here.
 *
 * Two template shapes, both `baseExpr` (src/emit/server/fetch-helper.ts) can write: the LITERAL
 * form (one expression, `path`) and, when `fetchHelper.baseConst` is set, the hoisted form
 * (`` `${baseConst}${path}` ``, two expressions) — discord's `DISCORD_API`, google-meet's
 * `MEET_BASE`. The hoisted identifier is resolved against a top-level
 * `const <name> = "<literal>";` the same way `base.ts`'s `reconstructBase` does (see its own comment
 * for why a name that does not resolve to exactly that shape is refused rather than guessed at);
 * `renderRestKitFetchHelper` can only ever produce ONE such identifier here, so anything with
 * more expressions than that is refused, not partially read.
 *
 * `reconstructBase` is deliberately NOT reused for it, unlike the hand-style caller: rest-kit's
 * base cannot carry `${env.X}` at all (ConnectorSpecSchema's rest-kit refine, src/spec.ts, since
 * rest-kit emits no env accessors), so accepting an env-accessor call here would recover a base
 * no rest-kit spec can declare.
 */
function matchRestUrlConst(
  stmt: AstNode,
  statements: readonly AstNode[],
): MatchedRestUrlConst | undefined {
  const alt = templateLiteral(passthroughUrlTemplate(stmt, "path"));
  if (alt === undefined) return undefined;

  // Literal form: `` `<base>${path}` `` — one expression, the path.
  if (alt.expressions.length === 1) {
    if (!isIdent(alt.expressions[0], "path")) return undefined;
    const base = alt.quasis[0];
    if (base === undefined || alt.quasis[1] !== "") return undefined;
    return { base };
  }

  // Hoisted form: `` `${baseConst}${path}` `` — two expressions, no literal text around either
  // (every quasi empty), the second being `path`. Anything else (more expressions, a non-empty
  // quasi) is a shape renderRestKitFetchHelper cannot write and is refused.
  if (alt.expressions.length === 2) {
    if (alt.quasis[0] !== "" || alt.quasis[1] !== "" || alt.quasis[2] !== "") return undefined;
    if (!isIdent(alt.expressions[1], "path")) return undefined;
    const name = identName(alt.expressions[0]);
    const resolved = name === undefined ? undefined : resolveConstString(name, statements);
    if (resolved === undefined) return undefined;
    return { base: resolved.text, baseConst: name, constStatement: resolved.statement };
  }

  return undefined;
}

/**
 * `Authorization: \`Bearer ${token}\`` — the headers object's fixed first entry.
 *
 * The caller guards `isComputedProperty` on the raw property node before this runs (same
 * placement as `restInlineHeaderEntries` and `matchRestFetchOptions` below) — `parts.key` for a
 * computed property (`{ [Authorization]: ... }`) is an Identifier naming the KEY VARIABLE, not
 * the literal "Authorization", and `identName` alone cannot tell the two apart.
 */
function isAuthorizationHeader(parts: { key: AstNode; value: AstNode }): boolean {
  if (identName(parts.key) !== "Authorization") return false;
  const t = templateLiteral(parts.value);
  if (t?.expressions.length !== 1) return false;
  return t.quasis[0] === "Bearer " && t.quasis[1] === "" && isIdent(t.expressions[0], "token");
}

/** `...(init?.headers as Record<string, string> | undefined)` — the headers object's fixed trailing spread. */
function isInitHeadersSpread(node: AstNode): boolean {
  const a = asExpression(spreadArgument(node));
  if (a?.typeAnnotationType !== "TSUnionType") return false;
  return (
    optionalMemberName(a.expression) === "headers" &&
    identName(optionalMemberObject(a.expression)) === "init"
  );
}

/**
 * The `headers:` object's inline entries — renderRestKitFetchHelper's `extra` block, each a
 * literal `<key>: "<value>",`. Rest-kit's `inlineHeaders` values never carry `${env.X}`: the
 * schema's own rest-kit refine already rejects that at parse time, since rest-kit emits no
 * accessor to call — so a plain string literal is the only value shape possible here, unlike
 * `headers.ts`'s `headerValue` (the hand-style helper's equivalent), which also accepts an env-accessor
 * call.
 *
 * The key spelling is `quoteMinimalProps`' rule (src/derive/read.ts) applied per key rather than
 * through that wrapper, because these properties arrive already sliced out of a list whose first
 * and last entries are the fixed `Authorization` header and the `...init?.headers` spread — a
 * spread `objectProps` refuses outright. `renderRestKitFetchHelper` writes each extra header as
 * `IDENTIFIER_RE.test(k) ? k : JSON.stringify(k)`, so `"X-Api-Version"` MUST arrive quoted and a
 * quoted `"Accept"` is a spelling it cannot produce — and, since the recovered `inlineHeaders`
 * record is identical either way, one that re-emits different bytes with no gate able to see it.
 */
function restInlineHeaderEntries(
  properties: readonly AstNode[],
): Record<string, string> | undefined {
  const out: Record<string, string> = {};
  for (const property of properties) {
    if (isComputedProperty(property)) return undefined;
    const parts = objectProperty(property);
    if (parts === undefined) return undefined;
    const bare = identName(parts.key);
    const key = bare ?? stringLit(parts.key);
    const value = stringLit(parts.value);
    if (key === undefined || value === undefined) return undefined;
    if ((bare !== undefined) !== IDENTIFIER_KEY_RE.test(key)) return undefined;
    out[key] = value;
  }
  return out;
}

/**
 * The `headers: {...}` object itself: the fixed `Authorization` entry, zero or more inline
 * extra headers, then the fixed trailing `...init?.headers` spread — in that order, exactly.
 * The outer (undefined | { inlineHeaders? }) distinguishes "this object does not match at
 * all" (outer undefined) from "it matches and declares no extra headers" (inner `{}`) — the
 * two would otherwise be indistinguishable now that middle.length === 0 is a valid match.
 */
function matchHeadersObject(node: AstNode): { inlineHeaders?: Record<string, string> } | undefined {
  const properties = objectExpressionProperties(node);
  if (properties === undefined || properties.length < 2) return undefined;

  const first = properties[0];
  const last = properties.at(-1);
  if (first === undefined || last === undefined) return undefined;
  if (isComputedProperty(first)) return undefined;

  const firstParts = objectProperty(first);
  if (firstParts === undefined || !isAuthorizationHeader(firstParts)) return undefined;
  if (!isInitHeadersSpread(last)) return undefined;

  const middle = properties.slice(1, -1);
  if (middle.length === 0) return {};

  const inlineHeaders = restInlineHeaderEntries(middle);
  return inlineHeaders === undefined ? undefined : { inlineHeaders };
}

/** The fetch() options object: `{ ...init, headers: {...} }` — exactly these two entries, in this order. */
function matchRestFetchOptions(
  node: AstNode,
): { inlineHeaders?: Record<string, string> } | undefined {
  const properties = objectExpressionProperties(node);
  if (properties?.length !== 2) return undefined;

  const initSpread = properties[0];
  const headersEntry = properties[1];
  if (initSpread === undefined || headersEntry === undefined) return undefined;
  if (!isIdent(spreadArgument(initSpread), "init")) return undefined;

  if (isComputedProperty(headersEntry)) return undefined;
  const headersParts = objectProperty(headersEntry);
  if (headersParts === undefined || identName(headersParts.key) !== "headers") return undefined;

  return matchHeadersObject(headersParts.value);
}

/** `const res = await fetch(url, { ...init, headers: {...} });` — statement 2, matched exactly. */
function matchRestFetchStatement(
  stmt: AstNode,
): { inlineHeaders?: Record<string, string> } | undefined {
  const decl = constDecl(stmt);
  if (decl?.name !== "res") return undefined;
  const call = awaited(decl.init);
  const args = callTo(call, "fetch", 2);
  if (args === undefined || !isIdent(args[0], "url")) return undefined;
  const options = args[1];
  return options === undefined ? undefined : matchRestFetchOptions(options);
}

/**
 * `json = <matches>;`, wrapped in the try/catch's fixed `json` target — `assignment` reads
 * the AssignmentExpression itself; this is the one check both try and catch arms share, only
 * `matches` differing (`JSON.parse(text) as unknown` vs `null`).
 */
function isJsonAssign(stmt: AstNode, matches: (right: AstNode | undefined) => boolean): boolean {
  const a = assignment(expressionOf(stmt));
  if (a?.operator !== "=" || !isIdent(a.left, "json")) return false;
  return matches(a.right);
}

/**
 * `try { json = JSON.parse(text) as unknown; } catch { json = null; }` — statement 5, matched
 * exactly: a bare `catch` (no binding), a one-statement try block, a one-statement catch
 * block, no finally. The ASSIGNING form of `tail.ts`'s `isJsonFallbackTry`, which instead RETURNS
 * from each arm — the one shape difference between the hand-style read helper and this one.
 */
function isRestJsonTryCatch(node: AstNode): boolean {
  const t = tryStatement(node);
  if (t === undefined || t.finalizer !== undefined) return false;

  const tryBody = blockBody(t.block);
  if (tryBody?.length !== 1 || !isJsonAssign(tryBody[0]!, isJsonParseTextAsUnknown)) {
    return false;
  }

  const c = catchClause(t.handler);
  if (c === undefined || c.param !== undefined) return false;
  const handlerBody = blockBody(c.body);
  return handlerBody?.length === 1 && isJsonAssign(handlerBody[0]!, isNullLiteral);
}

/**
 * `return { ok: res.ok, status: res.status, json, text };` — statement 6, matched exactly, in this
 * order, and with all four keys bare: `renderRestKitFetchHelper` hardcodes that line, so
 * `{ "ok": res.ok, … }` recovers the same nothing (this function returns a boolean; the envelope
 * carries no spec field at all) while re-emitting the bare form.
 */
function isRestReturnStatement(node: AstNode): boolean {
  const props = bareKeyedProps(returnArgument(node));
  if (props?.length !== 4) return false;
  const ok = props[0];
  const status = props[1];
  const json = props[2];
  const text = props[3];
  if (ok === undefined || status === undefined || json === undefined || text === undefined) {
    return false;
  }
  return (
    ok.key === "ok" &&
    memberOn(ok.value, "res") === "ok" &&
    status.key === "status" &&
    memberOn(status.value, "res") === "status" &&
    json.key === "json" &&
    isIdent(json.value, "json") &&
    text.key === "text" &&
    isIdent(text.value, "text")
  );
}

/**
 * `(token, path, init)` — the rest-kit helper's fixed parameter list, exactly and in this
 * order. This alone separates it from the hand-style read helper, which takes a single `path`
 * (see `recognizeFetchHelper`).
 */
function hasRestFetchHelperParams(fn: AstNode): boolean {
  const params = functionParams(fn);
  return (
    params?.length === 3 &&
    isIdent(params[0], "token") &&
    isIdent(params[1], "path") &&
    isIdent(params[2], "init")
  );
}

/** `matchRestFetchHelperFunction`'s match, plus the hoisted base const's own statement (if any) for the caller to claim alongside the function. */
type MatchedRestFetchHelper = {
  readonly fields: RestFetchHelperFields;
  readonly constStatement?: AstNode;
};

/**
 * One candidate statement, tested as the rest-kit helper: a fixed six-statement body, matched
 * positionally (the same reason `read.ts`'s `recognizeFetchHelper` walks its own body positionally
 * rather than `find()`/`walk()`-ing the tree: a claim covers the function's whole byte range, so
 * an extra or reordered statement anywhere inside it must be visible here, not silently
 * swallowed by a shape check that only samples part of the body). Refuses rather than partially
 * reads any step it does not recognize — a wrong `base` regenerates a connector that requests
 * the wrong host and byte-matches nothing, and the failure would look like a formatting problem
 * rather than what it is. Claims nothing itself: a partial match must leave the ClaimSet
 * untouched.
 *
 * `statements` is the module's top-level statement list, threaded through only so
 * `matchRestUrlConst` can resolve a hoisted base identifier against it.
 */
function matchRestFetchHelperFunction(
  s: AstNode,
  statements: readonly AstNode[],
): MatchedRestFetchHelper | undefined {
  if (s.type !== "FunctionDeclaration" || !isAsyncFunction(s)) return undefined;
  if (!hasRestFetchHelperParams(s)) return undefined;

  const body = functionBody(s);
  if (body?.length !== 6) return undefined;

  const url = matchRestUrlConst(body[0]!, statements);
  if (url === undefined) return undefined;

  const headers = matchRestFetchStatement(body[1]!);
  if (headers === undefined) return undefined;

  if (!isTextStatement(body[2]!)) return undefined;
  if (uninitializedLet(body[3]!) !== "json") return undefined;
  if (!isRestJsonTryCatch(body[4]!)) return undefined;
  if (!isRestReturnStatement(body[5]!)) return undefined;

  const local = functionName(s);
  if (local === undefined || local === "") return undefined;

  return {
    fields: {
      local,
      base: url.base,
      ...(url.baseConst === undefined ? {} : { baseConst: url.baseConst }),
      ...(headers.inlineHeaders !== undefined ? { inlineHeaders: headers.inlineHeaders } : {}),
    },
    constStatement: url.constStatement,
  };
}

/**
 * The inverse of renderRestKitFetchHelper. The shape test itself is
 * `matchRestFetchHelperFunction` above; this loop carries only the claim(s) of the first
 * statement that matches it.
 */
export function recognizeRestFetchHelper(
  statements: readonly AstNode[],
  claims: ClaimSet,
): RestFetchHelperFields | undefined {
  for (const s of statements) {
    const matched = matchRestFetchHelperFunction(s, statements);
    if (matched === undefined) continue;
    claims.claim(s, "rest-fetch-helper");
    // Same reasoning as recognizeFetchHelper above: the hoisted base's own
    // `const <name> = "…";` is a separate top-level statement and must be claimed too, or the
    // totality rule re-blocks the connector on it.
    if (matched.constStatement !== undefined) {
      claims.claim(matched.constStatement, "rest-fetch-helper");
    }
    return matched.fields;
  }
  return undefined;
}
