/** The statements after the request: the status guard and how the response body is parsed. */

import type { AstNode } from "../../ast.ts";
import {
  asExpression,
  awaited,
  blockBody,
  callArgs,
  callTo,
  catchClause,
  constDecl,
  identName,
  ifStatement,
  isComputedProperty,
  isIdent,
  memberOn,
  methodCallTo,
  objectExpressionProperties,
  objectProperty,
  returnArgument,
  stringLit,
  tryStatement,
  unary,
} from "../../read.ts";

/**
 * `const res = await fetch(<url>, <options>);` — the fetch call statement itself, matched
 * positionally. Returns the CallExpression so the caller can read its url/options arguments.
 *
 * `constDecl` carries the `kind === "const"` guard this used to check by hand — without it,
 * `let res = await fetch(...)` passed every check below and was claimed as the documented
 * `const` line, same gap as server/index.ts's isRegistrarConst.
 */
function matchFetchStatement(stmt: AstNode | undefined): AstNode | undefined {
  const decl = constDecl(stmt);
  if (decl?.name !== "res") return undefined;
  const call = awaited(decl.init);
  return callTo(call, "fetch", 2) === undefined ? undefined : call;
}

/**
 * `const text = await res.text();` — matched positionally, exactly.
 *
 * `constDecl` carries the `kind === "const"` guard this used to check by hand — without it,
 * `let text = await res.text();` passed every check below and was claimed as the documented
 * `const` line, same gap as server/index.ts's isRegistrarConst.
 *
 * Exported for `server/env.ts`'s client-credentials token exchange, which writes the identical
 * line: `renderTokenFunction` (src/emit/server/env.ts) performs its own fetch, and this is the
 * fourth emitter function to write this statement. Shared rather than copied, the rule
 * `hoists.ts`'s module docstring states — a copy is a place for one side to be tightened while
 * the other keeps accepting what its twin just learned to reject.
 */
export function isTextStatement(stmt: AstNode | undefined): boolean {
  const decl = constDecl(stmt);
  if (decl?.name !== "text") return false;
  const call = awaited(decl.init);
  return methodCallTo(call, "res", "text", 0) !== undefined;
}

/**
 * `if (!res.ok) { throw new Error(...); }` — matched positionally. The throw's message
 * (serviceLabel) is read separately, by serviceLabelFrom against the whole function: with the
 * body now fully accounted for statement by statement, this is the only throw left in it.
 *
 * Exported for the same reason `isTextStatement` above is: `renderTokenFunction`
 * (src/emit/server/env.ts) writes this identical guard around its own response. That caller reads
 * the message rather than ignoring it — its token function throws TWO messages, and they have to
 * name the same service — so it checks the SHELL here and digs the template out itself, which is
 * why this still returns a bare boolean.
 */
export function isThrowGuard(stmt: AstNode | undefined): boolean {
  const s = ifStatement(stmt);
  if (s === undefined || s.alternate !== undefined) return false;

  const u = unary(s.test);
  if (u?.operator !== "!") return false;
  if (memberOn(u.argument, "res") !== "ok") return false;

  const body = blockBody(s.consequent);
  return body?.length === 1 && body[0]?.type === "ThrowStatement";
}

/**
 * Every ObjectProperty in the fetch options object other than `headers` — `signal: …`, `cache:
 * …`, or any other literal property a mutation might add. A SpreadElement is deliberately
 * tolerated here, unchanged from before this rewrite: it carries no readable properties, so it
 * cannot smuggle in a header a real corpus fetch call this recognizer already accepts (a spread
 * options object is a shape this recognizer already lived with, not a new gap this rewrite
 * opens). `objectProperty` returns undefined for a SpreadElement, which this treats the same as
 * `p.type !== "ObjectProperty"` did before: tolerated, not "headers", skipped.
 *
 * A computed key (`{ [headers]: … }`) is treated as unexpected — the safe direction — rather
 * than resolved: `identName(parts.key)` on a computed property's key names the KEY VARIABLE, not
 * a property, and `{ [headers]: … }` reading as though it declared a property literally named
 * "headers" is the exact hazard `headers.ts`'s `findObjectProperty` guards against; a mutation this
 * recognizer cannot name honestly should block the fetch helper, not be waved through as "not
 * headers, therefore fine".
 */
export function hasUnexpectedFetchOption(properties: readonly AstNode[]): boolean {
  return properties.some((p) => {
    const parts = objectProperty(p);
    if (parts === undefined) return false;
    if (isComputedProperty(p)) return true;
    const name = identName(parts.key) ?? stringLit(parts.key);
    return name !== "headers";
  });
}

/** `JSON.parse(text) as unknown` — the argument both of renderFetchHelper's return forms share. */
export function isJsonParseTextAsUnknown(node: AstNode | undefined): boolean {
  const a = asExpression(node);
  if (a?.typeAnnotationType !== "TSUnknownKeyword") return false;
  const args = methodCallTo(a.expression, "JSON", "parse", 1);
  return args !== undefined && isIdent(args[0], "text");
}

/** `return JSON.parse(text) as unknown;` — the plain (jsonFallbackRaw: false) return form. */
function isPlainJsonReturn(node: AstNode): boolean {
  return isJsonParseTextAsUnknown(returnArgument(node));
}

/**
 * `return { raw: text };` — the catch arm's fallback, exactly.
 *
 * A computed key (`{ [raw]: text }`) is rejected before `objectProperty` is even consulted: its
 * `key` node for a computed property is an Identifier naming the KEY VARIABLE, not the literal
 * "raw", the same hazard `headers.ts`'s `findObjectProperty` guards against.
 */
function isRawFallbackReturn(node: AstNode): boolean {
  const properties = objectExpressionProperties(returnArgument(node));
  if (properties?.length !== 1) return false;
  const property = properties[0];
  if (property === undefined || isComputedProperty(property)) return false;
  const parts = objectProperty(property);
  return parts !== undefined && isIdent(parts.key, "raw") && isIdent(parts.value, "text");
}

/**
 * `try { return JSON.parse(text) as unknown; } catch { <fallback> }` — the closing try/catch
 * shell, pinned exactly: a bare `catch` (no binding), a one-statement try block, a one-statement
 * catch block, no finally. Anything else with a TryStatement in this position (a caught binding,
 * extra statements) is not this shape and is refused rather than approximated.
 *
 * `fallback` is the one clause that differs between the two emitters that write this shell:
 * `return { raw: text };` for `renderFetchHelper`'s jsonFallbackRaw form, `return null;` for
 * `renderWriteHelper`'s (which has no spec field and always writes it). Shared rather than
 * copied — a copy is a place for one side to be tightened while the other keeps accepting what
 * its twin just learned to reject, the rule hoists.ts's module docstring states.
 */
export function isJsonTryCatch(node: AstNode, fallback: (statement: AstNode) => boolean): boolean {
  const t = tryStatement(node);
  if (t === undefined || t.finalizer !== undefined) return false;

  const tryBody = blockBody(t.block);
  if (tryBody?.length !== 1 || !isPlainJsonReturn(tryBody[0]!)) {
    return false;
  }

  const c = catchClause(t.handler);
  if (c === undefined || c.param !== undefined) return false;
  const handlerBody = blockBody(c.body);
  return handlerBody?.length === 1 && fallback(handlerBody[0]!);
}

/** The jsonFallbackRaw: true form — `renderFetchHelper`'s only alternative ending. */
function isJsonFallbackTry(node: AstNode): boolean {
  return isJsonTryCatch(node, isRawFallbackReturn);
}

/**
 * The read helper's final statement, classified against the only two shapes
 * `renderFetchHelper` can end with: `true` for the jsonFallbackRaw try/catch, `false` for the
 * plain return, `undefined` for anything else (reject the whole helper — Gap C).
 */
export function classifyLastStatement(node: AstNode): boolean | undefined {
  if (isPlainJsonReturn(node)) return false;
  if (isJsonFallbackTry(node)) return true;
  return undefined;
}

/** What `matchThrowingFetchTail` recovers: the fetch call, its url argument, the closing line. */
type ThrowingFetchTail = {
  readonly fetchCall: AstNode;
  readonly fetchUrl: AstNode;
  readonly closing: AstNode;
};

/**
 * The four statements both THROWING helpers end with — `renderFetchHelper` and `renderWriteHelper`
 * write them line for line alike: the fetch call, `const text = await res.text();`, the `!res.ok`
 * guard, then exactly ONE closing statement. Not zero (a helper cannot end at the guard), not two
 * or more (an extra statement there is exactly the class of mutation `matchFetchHelperBody`'s
 * positional walk exists to close). What the closing statement may be differs by helper — the
 * read helper's two `jsonFallbackRaw` forms, the write helper's single try/catch — so it is handed
 * back for each caller to classify.
 *
 * The fetch url is pinned here because both helpers pin it identically: with the passthrough const
 * in front of the fetch, the emitter passes that const's own binding, so the base has already been
 * consumed; pinned to the identifier `url` rather than accepted as "some expression", or a helper
 * fetching something else entirely would be recorded with a base it never actually requests.
 *
 * `tail` is the body from the fetch statement on — a SLICE, so the caller's walk cursor still
 * never leaves the caller. The two walks carried this run as two copies, which is the drift
 * `isJsonTryCatch`'s docstring names: one side tightened while its twin keeps accepting.
 */
export function matchThrowingFetchTail(
  tail: readonly AstNode[],
  passthrough: boolean,
): ThrowingFetchTail | undefined {
  if (tail.length !== 4) return undefined;
  const fetchCall = matchFetchStatement(tail[0]);
  if (fetchCall === undefined) return undefined;
  const fetchUrl = callArgs(fetchCall)?.[0];
  if (fetchUrl === undefined) return undefined;
  if (passthrough && !isIdent(fetchUrl, "url")) return undefined;
  if (!isTextStatement(tail[1]) || !isThrowGuard(tail[2])) return undefined;
  return { fetchCall, fetchUrl, closing: tail[3]! };
}
