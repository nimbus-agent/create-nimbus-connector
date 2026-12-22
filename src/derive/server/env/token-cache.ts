/** The token cache's own statements: the freshness check before the request and the expiry bookkeeping after it. */

import type { AstNode } from "../../ast.ts";
import {
  asExpression,
  assignment,
  binary,
  blockBody,
  conditional,
  constDecl,
  expressionOf,
  ifStatement,
  isIdent,
  isNullLiteral,
  leadingCommentTexts,
  letDecl,
  logical,
  memberOn,
  methodCallTo,
  newOf,
  numberLit,
  propertySignature,
  returnArgument,
  stringLit,
  throwArgument,
  typeAnnotationName,
  typeLiteralMembers,
  unary,
  unionTypes,
} from "../../read.ts";

// ---------------------------------------------------------------------------
// auth: "client-credentials" — renderClientCredentials (src/emit/server/env.ts).
//
// The one emitted accessor that is FOUR module-scope statements rather than one or two:
//
//   let cachedToken: string | null = null;
//   let tokenExpiresAt = 0;
//   async function token(): Promise<string> { …the exchange… }
//   async function <local>(): Promise<Record<string, string>> { …the Bearer wrapper… }
//
// They are claimed as ONE entry, the way the split-bearer PAIR is, and for the same reason: a
// matcher that claimed any of them alone would leave the rest to the totality rule while having
// already derived a spec that regenerates all four.
//
// Only six things in those ~30 lines carry a spec field — the two reads (and the guard's own var
// names), the token URL, the `scope` line, WHERE the credentials go, and the wrapper's name.
// Everything else is a constant of this emitter, and each is pinned below rather than skipped: a
// module differing in the skew arithmetic, the cache comparison or an error message derives a
// spec that regenerates DIFFERENT bytes, and the totality rule cannot see it, because the
// statement was claimed.
//
// **Including the COMMENT.** `renderTokenFunction` writes three `//` lines above `const ttl`, and
// that is the ONLY comment any emitter in src/emit/ puts into src/server.ts — so before this
// recognizer existed, no module this deriver could claim contained one, and nothing here looked.
// A claim is a byte range, so a comment inside it is claimed along with the statements and simply
// vanishes on re-emission: `deriveSpec` returns `ok: true` for a module it provably cannot
// regenerate, which is the one thing its contract forbids. Neither the since-retired `diff:golden`
// nor the round trip could see it, since both emit the comment on the way in and out.
//
// `search-filter.ts` is the precedent and this is its mirror image: there `emitSearchFilter`
// writes NO comment, so `hasLeadingComment` refusing any is the whole check. Here the emitter
// DOES write one, so the TEXT is the fact (`leadingCommentTexts`) — presence alone would accept a
// reworded comment and re-emit the original. `commentsAre` below checks both the expected comment
// and the expected ABSENCE of one on every other statement in the construct.
//
// What stays unchecked, deliberately and deriver-wide: a comment attached to a NON-statement node
// inside a claimed range (inside the fetch options object, say). The reason is structural, not
// empirical — every claim is a byte range and `leadingCommentTexts` reads statements, so any
// recognizer in this deriver drops such a comment. It is not something this construct introduces;
// what IS new here is an emitter that writes a comment at all.
//
// NO CORPUS INSTANCE IS KNOWN, and the citation that used to stand here was false: `newrelic`'s
// fetch helper does not drop a comment, because `newrelic/src/server.ts` contains no comments at
// all — nor do `datadog`, `grafana` or `sentry`, nor in fact any of the six connectors this
// deriver currently claims anything in. The SHAPE does occur in the corpus (`apple` writes three
// comments on object-literal properties, `protonmail` one), but both are `frame:no-registrar`
// connectors, so no range in either is ever claimed. Scoping this as pre-existing rests on the
// structural argument above; it never rested on an instance, and should not be written as though
// it did.
// ---------------------------------------------------------------------------

/**
 * `renderTokenFunction`'s own three comment lines, as `leadingCommentTexts` reports them — the
 * text after `//`, so each begins with the single space the emitter writes.
 */
export const TTL_COMMENT: readonly string[] = [
  " Renew a little early so a token cannot expire mid-flight between this check and the",
  " request that uses it. The skew is halved for short-lived tokens, which would",
  " otherwise be treated as already expired and re-exchanged on every call.",
];

/**
 * Whether a statement's leading comments are exactly `expected` — `[]` asserting it carries none.
 * Length first, so a comment added to or removed from the block is refused rather than matched on
 * its surviving lines.
 */
export function commentsAre(stmt: AstNode, expected: readonly string[]): boolean {
  const texts = leadingCommentTexts(stmt);
  if (texts?.length !== expected.length) return false;
  return texts.every((text, i) => text === expected[i]);
}

/**
 * `let cachedToken: string | null = null;` — the first of renderTokenFunction's two bindings.
 *
 * The annotation is pinned, not merely the name and the initializer: `let cachedToken: null |
 * string = null;` typechecks identically and is bytes this emitter never writes, so reading only
 * the two would claim it and re-emit `string | null` — a different file, invisible to the
 * totality rule.
 */
export function isCachedTokenBinding(stmt: AstNode): boolean {
  const decl = letDecl(stmt);
  if (decl?.name !== "cachedToken" || !isNullLiteral(decl.init)) return false;
  const types = unionTypes(decl.typeAnnotation);
  if (types?.length !== 2) return false;
  return typeAnnotationName(types[0]) === "string" && typeAnnotationName(types[1]) === "null";
}

/**
 * `let tokenExpiresAt = 0;` — the second binding, deliberately UNANNOTATED. Its absence of a type
 * is as load-bearing as `cachedToken`'s presence of one: `let tokenExpiresAt: number = 0;`
 * typechecks and is a line renderTokenFunction cannot write.
 */
export function isTokenExpiresAtBinding(stmt: AstNode): boolean {
  const decl = letDecl(stmt);
  if (decl?.name !== "tokenExpiresAt") return false;
  return decl.typeAnnotation === undefined && numberLit(decl.init) === 0;
}

/**
 * `if (cachedToken !== null && Date.now() < tokenExpiresAt) return cachedToken;` — the cache
 * check, whose comparison operators are the whole of the caching policy and carry no spec field.
 * The consequent is a bare `return`, not a block: the emitter writes the statement on one line
 * and Biome preserves that.
 */
export function isCacheCheck(stmt: AstNode | undefined): boolean {
  const s = ifStatement(stmt);
  if (s === undefined || s.alternate !== undefined) return false;

  const and = logical(s.test);
  if (and?.operator !== "&&") return false;

  const cached = binary(and.left);
  if (cached?.operator !== "!==") return false;
  if (!isIdent(cached.left, "cachedToken") || !isNullLiteral(cached.right)) return false;

  const unexpired = binary(and.right);
  if (unexpired?.operator !== "<") return false;
  if (methodCallTo(unexpired.left, "Date", "now", 0) === undefined) return false;
  if (!isIdent(unexpired.right, "tokenExpiresAt")) return false;

  return isIdent(returnArgument(s.consequent), "cachedToken");
}

/** `parsed.<field>` — the one member expression the second half of the exchange reads. */
function isParsedField(node: AstNode | undefined, field: string): boolean {
  return memberOn(node, "parsed") === field;
}

/**
 * `const parsed = JSON.parse(text) as { access_token?: unknown; expires_in?: unknown };` — the
 * cast's two optional members pinned by name and order, because the statements below read both.
 */
export function isParsedDecl(stmt: AstNode | undefined): boolean {
  const decl = constDecl(stmt);
  if (decl?.name !== "parsed") return false;
  const cast = asExpression(decl.init);
  if (cast === undefined) return false;
  const args = methodCallTo(cast.expression, "JSON", "parse", 1);
  if (args === undefined || !isIdent(args[0], "text")) return false;

  const members = typeLiteralMembers(cast.typeAnnotation);
  if (members?.length !== 2) return false;
  return ["access_token", "expires_in"].every((name, i) => {
    const member = propertySignature(members[i]);
    return (
      member?.key === name && member.optional && typeAnnotationName(member.valueType) === "unknown"
    );
  });
}

/**
 * `if (typeof parsed.access_token !== "string" || parsed.access_token === "") { throw new
 * Error("<serviceLabel> token response missing access_token"); }` — the second of the token
 * function's two throws, whose message must name the SAME service as the first. One
 * `spec.serviceLabel` writes both, so a module where they disagree is one no spec regenerates.
 */
export function isMissingTokenGuard(stmt: AstNode | undefined, serviceLabel: string): boolean {
  const s = ifStatement(stmt);
  if (s === undefined || s.alternate !== undefined) return false;

  const or = logical(s.test);
  if (or?.operator !== "||") return false;
  const typeCheck = binary(or.left);
  if (typeCheck?.operator !== "!==" || stringLit(typeCheck.right) !== "string") return false;
  const typeOf = unary(typeCheck.left);
  if (typeOf?.operator !== "typeof" || !isParsedField(typeOf.argument, "access_token"))
    return false;
  const emptyCheck = binary(or.right);
  if (emptyCheck?.operator !== "===" || stringLit(emptyCheck.right) !== "") return false;
  if (!isParsedField(emptyCheck.left, "access_token")) return false;

  const body = blockBody(s.consequent);
  if (body?.length !== 1) return false;
  const args = newOf(throwArgument(body[0]!), "Error", 1);
  return stringLit(args?.[0]) === `${serviceLabel} token response missing access_token`;
}

/**
 * `const ttl = typeof parsed.expires_in === "number" && parsed.expires_in > 0 ? parsed.expires_in
 * - Math.min(60, Math.floor(parsed.expires_in / 2)) : undefined;`
 *
 * Every literal in it — the 60-second skew ceiling, the halving divisor, the `> 0` floor — is a
 * constant of this emitter with no spec field behind it, so each is pinned. This is the statement
 * the section header names: a module differing here re-emits with 60 and 2 restored.
 */
export function isTtlDecl(stmt: AstNode | undefined): boolean {
  const decl = constDecl(stmt);
  if (decl?.name !== "ttl") return false;
  const c = conditional(decl.init);
  if (c === undefined) return false;

  const and = logical(c.test);
  if (and?.operator !== "&&") return false;
  const typeCheck = binary(and.left);
  if (typeCheck?.operator !== "===" || stringLit(typeCheck.right) !== "number") return false;
  const typeOf = unary(typeCheck.left);
  if (typeOf?.operator !== "typeof" || !isParsedField(typeOf.argument, "expires_in")) return false;
  const positive = binary(and.right);
  if (positive?.operator !== ">" || numberLit(positive.right) !== 0) return false;
  if (!isParsedField(positive.left, "expires_in")) return false;

  const minus = binary(c.consequent);
  if (minus?.operator !== "-" || !isParsedField(minus.left, "expires_in")) return false;
  const min = methodCallTo(minus.right, "Math", "min", 2);
  if (min === undefined || numberLit(min[0]) !== 60) return false;
  const floor = methodCallTo(min[1], "Math", "floor", 1);
  const halved = floor === undefined ? undefined : binary(floor[0]);
  if (halved?.operator !== "/" || numberLit(halved.right) !== 2) return false;
  if (!isParsedField(halved.left, "expires_in")) return false;

  return isIdent(c.alternate, "undefined");
}

/**
 * `tokenExpiresAt = ttl === undefined ? Number.POSITIVE_INFINITY : Date.now() + ttl * 1000;` —
 * the seconds-to-milliseconds factor and the unbounded-TTL sentinel are constants too.
 */
export function isExpiryAssignment(stmt: AstNode | undefined): boolean {
  const a = assignment(expressionOf(stmt));
  if (a?.operator !== "=" || !isIdent(a.left, "tokenExpiresAt")) return false;
  const c = conditional(a.right);
  if (c === undefined) return false;

  const test = binary(c.test);
  if (test?.operator !== "===" || !isIdent(test.left, "ttl")) return false;
  if (!isIdent(test.right, "undefined")) return false;
  if (memberOn(c.consequent, "Number") !== "POSITIVE_INFINITY") return false;

  const sum = binary(c.alternate);
  if (sum?.operator !== "+" || methodCallTo(sum.left, "Date", "now", 0) === undefined) return false;
  const millis = binary(sum.right);
  return (
    millis?.operator === "*" && isIdent(millis.left, "ttl") && numberLit(millis.right) === 1000
  );
}

/** `cachedToken = parsed.access_token;` */
export function isCacheAssignment(stmt: AstNode | undefined): boolean {
  const a = assignment(expressionOf(stmt));
  if (a?.operator !== "=" || !isIdent(a.left, "cachedToken")) return false;
  return isParsedField(a.right, "access_token");
}
