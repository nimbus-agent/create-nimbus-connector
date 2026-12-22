/** The `<local>Send` write helper. */

import type { AstNode } from "../../ast.ts";
import type { ClaimSet } from "../../claims.ts";
import {
  binary,
  callArgs,
  conditional,
  functionBody,
  functionName,
  functionParams,
  functionReturnType,
  identTypeAnnotation,
  isAsyncFunction,
  isComputedProperty,
  isIdent,
  isNullLiteral,
  isShorthandProperty,
  objectExpressionProperties,
  objectProperty,
  returnArgument,
  spreadArgument,
  stringLit,
  typeAnnotationName,
  typeArguments,
  unionTypes,
} from "../../read.ts";
import { reconstructBase } from "./base.ts";
import { accessorCall, headerFields, serviceLabelFrom } from "./headers.ts";
import type { FetchHelperFields, MatchedHeaders } from "./read.ts";
import { isJsonTryCatch, matchThrowingFetchTail } from "./tail.ts";
import { countFetchCalls } from "./tree-search.ts";
import { passthroughUrlTemplate } from "./url.ts";

// ---------------------------------------------------------------------------
// The write helper — renderWriteHelper (src/emit/server/fetch-helper.ts), emitted IFF some tool
// is non-GET and the style is not rest-kit. `read.ts`'s `recognizeFetchHelper` cannot see it: that one
// requires exactly one parameter named `path`, and this takes three.
//
// It carries no `fetchHelper` field of its OWN — every line is derived from `fetchHelper`,
// `serviceLabel` and the presence of a non-GET tool — so when the read helper is also present it
// is claimed-and-verified and recovers nothing new. But `renderReadHelper` emits nothing at all
// for a connector whose every tool is a write (see its own docstring: a read helper nothing calls
// is a TS6133 in the generated package), and `zzwriteonly` is exactly that shape. For those, this
// function is the module's ONLY source of `local`, `base`, `baseConst`, `serviceLabel` and the
// headers, so it recovers them — and `deriveSharedStyleSpec` cross-checks the two against each
// other whenever both exist rather than letting either quietly win.
//
// Two `FetchHelperSchema` fields are NOT recoverable here, and their absence is byte-safe rather
// than a gap: `normalizeLeadingSlash` and `jsonFallbackRaw` both change only the READ helper's
// text (`renderWriteHelper` never normalizes a leading slash, and always writes the `null`
// fallback), so a write-only connector re-emits identically whether they were set or not. They
// are unobservable in such a module, not lost from it.
// ---------------------------------------------------------------------------

/** The suffix `renderWriteHelper` appends to `fetchHelper.local` — the write helper's whole name. */
const WRITE_SUFFIX = "Send";

/**
 * `(path: string, method: string, body: string | undefined)`, and `): Promise<unknown>`.
 *
 * Pinned by TYPE as well as by name, unlike the read helper's single `path` parameter — this
 * function claims a whole FunctionDeclaration on the strength of its name and body, and a
 * `body: string` where the emitter writes `body: string | undefined` re-emits different bytes
 * while every recovered field stays identical. The return type is pinned all the way through its
 * ARGUMENT for the same reason: `Promise<void>` shares the head name `typeAnnotationName` reports,
 * and is a return type `renderWriteHelper` never writes.
 */
function hasWriteHelperSignature(fn: AstNode): boolean {
  const params = functionParams(fn);
  if (params?.length !== 3) return false;
  if (!isIdent(params[0], "path") || !isIdent(params[1], "method")) return false;
  if (!isIdent(params[2], "body")) return false;
  if (typeAnnotationName(identTypeAnnotation(params[0])) !== "string") return false;
  if (typeAnnotationName(identTypeAnnotation(params[1])) !== "string") return false;

  const bodyType = unionTypes(identTypeAnnotation(params[2]));
  if (bodyType?.length !== 2) return false;
  if (typeAnnotationName(bodyType[0]) !== "string") return false;
  if (typeAnnotationName(bodyType[1]) !== "undefined") return false;

  const returnType = functionReturnType(fn);
  if (typeAnnotationName(returnType) !== "Promise") return false;
  const resolved = typeArguments(returnType);
  return resolved?.length === 1 && typeAnnotationName(resolved[0]) === "unknown";
}

/**
 * `...(body === undefined ? {} : { body })` — the fetch options object's fixed trailing spread,
 * every part pinned. The alternate's `{ body }` is required to be SHORTHAND: the emitter writes
 * it that way literally, and `{ body: body }` is a different output no spec produces.
 */
function isConditionalBodySpread(node: AstNode): boolean {
  const c = conditional(spreadArgument(node));
  if (c === undefined) return false;

  const test = binary(c.test);
  if (test?.operator !== "===") return false;
  if (!isIdent(test.left, "body") || !isIdent(test.right, "undefined")) return false;

  if (objectExpressionProperties(c.consequent)?.length !== 0) return false;
  const alternate = objectExpressionProperties(c.alternate);
  const only = alternate?.length === 1 ? alternate[0] : undefined;
  if (only === undefined || isComputedProperty(only) || !isShorthandProperty(only)) return false;
  return isIdent(objectProperty(only)?.key, "body");
}

/**
 * `{ ...<headerExpr>, "Content-Type": "application/json" }` — the write helper's headers object,
 * and the header fields its spread carries.
 *
 * `headerExpr` is `headerOption(spec)` with the `headers: ` prefix stripped, so the spread's
 * argument is exactly one of the two forms the READ helper puts after `headers:` — an inline
 * object literal, or a (possibly awaited) zero-argument accessor call, read by the same
 * `accessorCall` the read side uses.
 *
 * The `await headers()` form used to be refused here, and that refusal was correct only because
 * `recognizeEnv` did not yet model the accessor that produces it: `auth: "client-credentials"`.
 * Task 8 landed that recognizer, which makes the shape reachable — so the check became a cross-
 * check rather than a refusal, and it moved to `deriveSharedStyleSpec`, the only place that can
 * see both this helper and the env entry `fetchHelper.headers` names.
 */
function matchWriteHelperHeaders(node: AstNode): MatchedHeaders | undefined {
  const properties = objectExpressionProperties(node);
  if (properties?.length !== 2) return undefined;

  const spread = spreadArgument(properties[0]!);
  if (spread === undefined) return undefined;

  const contentType = properties[1]!;
  if (isComputedProperty(contentType)) return undefined;
  const parts = objectProperty(contentType);
  if (parts === undefined) return undefined;
  if (stringLit(parts.key) !== "Content-Type") return undefined;
  if (stringLit(parts.value) !== "application/json") return undefined;

  // The inline form, through the same `headerFields` the read helper's own option value goes
  // through. Discriminated on the spread argument being an object AT ALL, rather than on
  // `headerFields` succeeding: an object literal this recognizer cannot read must refuse here,
  // not fall through to the accessor branch and be refused there for an unrelated reason.
  if (objectExpressionProperties(spread) !== undefined) {
    const inlineHeaders = headerFields(spread);
    return inlineHeaders === undefined
      ? undefined
      : { fields: { inlineHeaders }, awaitedHeaders: false };
  }

  const headers = accessorCall(spread);
  if (headers === undefined) return undefined;
  return { fields: { headers: headers.name }, awaitedHeaders: headers.awaited };
}

/**
 * `{ method, headers: { … }, ...(body === undefined ? {} : { body }) }` — exactly these three
 * entries, in this order. `method` is required to be SHORTHAND for the same reason `{ body }` is.
 */
function matchWriteHelperOptions(node: AstNode): MatchedHeaders | undefined {
  const properties = objectExpressionProperties(node);
  if (properties?.length !== 3) return undefined;

  const method = properties[0]!;
  if (isComputedProperty(method) || !isShorthandProperty(method)) return undefined;
  if (!isIdent(objectProperty(method)?.key, "method")) return undefined;

  const headers = properties[1]!;
  if (isComputedProperty(headers)) return undefined;
  const headerParts = objectProperty(headers);
  if (headerParts === undefined || !isIdent(headerParts.key, "headers")) return undefined;

  if (!isConditionalBodySpread(properties[2]!)) return undefined;
  return matchWriteHelperHeaders(headerParts.value);
}

/** What `matchWriteHelperBody` recovers from the write helper's statement sequence. */
type WriteHelperBody = {
  /** The template `reconstructBase` reads the base off — see `FetchHelperBody.baseTemplate`. */
  readonly baseTemplate: AstNode;
  readonly headers: MatchedHeaders;
  /** See `FetchHelperBody.passthrough`: evidence about the tools, not a `fetchHelper` field. */
  readonly passthrough: boolean;
};

/**
 * The write helper's body, walked positionally for the reason `matchFetchHelperBody` documents:
 * `claims.claim(s, …)` claims the function's whole byte range, so every statement inside it has
 * to be accounted for here or an inserted one is silently covered along with it.
 *
 * The optional passthrough const always guards `path` — `renderWriteHelper` has no `pathPart`
 * form, so unlike the read helper there is no `pathVar` to choose. It is `passthroughUrlTemplate`
 * that reads it, shared with the read helper and the rest-kit helper: Task 4 left this caller
 * unwritten and said so in that function's own docstring, which is why the parameter was already
 * there.
 */
function matchWriteHelperBody(body: readonly AstNode[]): WriteHelperBody | undefined {
  let idx = 0;

  const passthroughTemplate = passthroughUrlTemplate(body[idx], "path");
  const passthrough = passthroughTemplate !== undefined;
  if (passthrough) idx++;

  // The same four-statement run the read helper ends with, url pin included.
  const tail = matchThrowingFetchTail(body.slice(idx), passthrough);
  if (tail === undefined) return undefined;

  const options = callArgs(tail.fetchCall)?.[1];
  if (options === undefined) return undefined;
  const headers = matchWriteHelperOptions(options);
  if (headers === undefined) return undefined;

  // Only one shape the closing statement can be: renderWriteHelper's tail has no spec field to
  // vary it, unlike the read helper's jsonFallbackRaw pair.
  if (!isJsonTryCatch(tail.closing, (s) => isNullLiteral(returnArgument(s)))) return undefined;

  return { baseTemplate: passthroughTemplate ?? tail.fetchUrl, headers, passthrough };
}

/** `matchWriteHelperFunction`'s match, plus the hoisted base const's own statement (if any) for the caller to claim alongside the function. */
type MatchedWriteHelper = {
  readonly fields: FetchHelperFields;
  readonly constStatement?: AstNode;
  readonly passthrough: boolean;
  /** See `accessorCall` — evidence about the env, not a `fetchHelper` field. */
  readonly awaitedHeaders: boolean;
};

/**
 * One candidate statement, tested as the write helper. Claims nothing itself: a partial match
 * must leave the ClaimSet untouched.
 *
 * Recognized by NAME as well as shape, unlike the read helper — `renderWriteHelper` writes
 * `${fh.local}Send` and nothing else, and the suffix is what the local is recovered from when
 * there is no read helper to take it from.
 */
function matchWriteHelperFunction(
  s: AstNode,
  statements: readonly AstNode[],
): MatchedWriteHelper | undefined {
  if (s.type !== "FunctionDeclaration" || !isAsyncFunction(s)) return undefined;

  const name = functionName(s);
  if (!name?.endsWith(WRITE_SUFFIX)) return undefined;
  const local = name.slice(0, -WRITE_SUFFIX.length);
  // `FetchHelperSchema` keeps `local` non-empty, so a function named exactly "Send" is not a
  // write helper any spec produces.
  if (local === "") return undefined;

  if (!hasWriteHelperSignature(s)) return undefined;

  // The same guard the read helper carries, applied here for the same reason and against a real
  // hole rather than for symmetry: `matchWriteHelperHeaders`' accessor branch accepts any
  // zero-argument call, and `fetch()` is one — so `{ ...fetch(), "Content-Type": … }` would
  // otherwise recover `fetchHelper.headers: "fetch"`. That spec re-emits the identical bytes, so
  // no byte-diff could ever see it; it is the wrong-claim class, invisible to the totality rule
  // because the statement IS claimed, just claimed wrongly.
  if (countFetchCalls(s) !== 1) return undefined;

  const parsed = matchWriteHelperBody(functionBody(s) ?? []);
  if (parsed === undefined) return undefined;

  const reconstructed = reconstructBase(parsed.baseTemplate, statements, "path");
  const serviceLabel = serviceLabelFrom(s);
  if (reconstructed === undefined || serviceLabel === undefined) return undefined;

  return {
    fields: {
      local,
      base: reconstructed.base,
      ...(reconstructed.baseConst === undefined ? {} : { baseConst: reconstructed.baseConst }),
      serviceLabel,
      ...parsed.headers.fields,
    },
    constStatement: reconstructed.constStatement,
    passthrough: parsed.passthrough,
    awaitedHeaders: parsed.headers.awaitedHeaders,
  };
}

/**
 * Every field the two helpers must agree on, held against each other.
 *
 * `renderWriteHelper` and `renderFetchHelper` splice in the SAME `fetchHelper.local`, base,
 * `serviceLabel` and `headerOption(spec)`, so a module where the two disagree is one the emitter
 * cannot have written, and claiming it would derive a spec that regenerates neither. The read
 * helper is the authority — this compares rather than choosing — which is why
 * `deriveSharedStyleSpec` goes on to spread the READ helper's fields into the spec even when both
 * were recognized. Two recognizers producing one fact independently is how they drift, and this
 * branch has already found that exact defect twice (`rest-fetch-helper-name-mismatch`, and the
 * query base prefix).
 *
 * `inlineHeaders` is compared through `JSON.stringify` rather than key by key because ORDER is
 * part of the fact: both helpers render `headerOption(spec)`'s entries in one `Object.entries`
 * pass, so a reordering is a module neither of them wrote.
 *
 * `awaitedHeaders` is deliberately NOT compared here, and it is not a hole: it is evidence about
 * the ENV rather than a `fetchHelper` field (see `accessorCall`), and `deriveSharedStyleSpec`
 * holds EACH helper's flag against the env entry independently. Two helpers disagreeing means at
 * least one of them disagrees with the env, so that check already blocks the module — comparing
 * them here as well would name the same defect twice, and less precisely.
 */
function agreesWithReadHelper(write: FetchHelperFields, read: FetchHelperFields): boolean {
  return (
    write.local === read.local &&
    write.base === read.base &&
    write.baseConst === read.baseConst &&
    write.serviceLabel === read.serviceLabel &&
    write.headers === read.headers &&
    JSON.stringify(write.inlineHeaders) === JSON.stringify(read.inlineHeaders)
  );
}

/** What `recognizeWriteHelper` hands back — the same split `RecognizedFetchHelper` documents. */
export type RecognizedWriteHelper = {
  readonly fields: FetchHelperFields;
  readonly passthrough: boolean;
  readonly awaitedHeaders: boolean;
};

/**
 * The write helper, as src/emit/server/fetch-helper.ts writes it — see this section's header for
 * what it recovers and when.
 *
 * `readHelper` is whatever `recognizeFetchHelper` recovered from the same module, or undefined
 * when it recovered nothing. Present and disagreeing is a refusal rather than a preference: see
 * `agreesWithReadHelper`. Refusing leaves the function unclaimed, so the totality rule reports it
 * by name (`function:<local>Send`) instead of the module deriving a spec for a shape it cannot
 * reproduce.
 */
export function recognizeWriteHelper(
  statements: readonly AstNode[],
  claims: ClaimSet,
  readHelper: FetchHelperFields | undefined,
): RecognizedWriteHelper | undefined {
  for (const s of statements) {
    const matched = matchWriteHelperFunction(s, statements);
    if (matched === undefined) continue;
    if (readHelper !== undefined && !agreesWithReadHelper(matched.fields, readHelper)) {
      return undefined;
    }
    claims.claim(s, "write-helper");
    // Same reasoning as recognizeFetchHelper's: the hoisted base's own `const <name> = "…";` is a
    // separate top-level statement and must be claimed too, or the totality rule re-blocks the
    // connector on it. Claiming it twice when the read helper already did is harmless — claims
    // are byte ranges and coverage is containment (claims.ts), not a set of owners.
    if (matched.constStatement !== undefined) {
      claims.claim(matched.constStatement, "write-helper");
    }
    return {
      fields: matched.fields,
      passthrough: matched.passthrough,
      awaitedHeaders: matched.awaitedHeaders,
    };
  }
  return undefined;
}
