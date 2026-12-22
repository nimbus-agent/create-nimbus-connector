/** The hand-rolled and read-only-kit GET helper. */

import type { AstNode } from "../../ast.ts";
import type { ClaimSet } from "../../claims.ts";
import {
  callArgs,
  functionBody,
  functionName,
  functionParams,
  isAsyncFunction,
  isIdent,
  objectExpressionProperties,
} from "../../read.ts";
import { reconstructBase } from "./base.ts";
import { headersAccessor, inlineHeadersObject, serviceLabelFrom } from "./headers.ts";
import { classifyLastStatement, hasUnexpectedFetchOption, matchThrowingFetchTail } from "./tail.ts";
import { countFetchCalls } from "./tree-search.ts";
import { matchPathPartConst, passthroughUrlTemplate } from "./url.ts";

export type FetchHelperFields = {
  local: string;
  base: string;
  /** Set only when `base` was hoisted to a module-scope const — see `reconstructBase`. */
  baseConst?: string;
  serviceLabel: string;
  inlineHeaders?: Record<string, string>;
  headers?: string;
  normalizeLeadingSlash?: true;
  jsonFallbackRaw?: true;
  /** Set by the assembly, never by a recognizer: see `fetchHelper.handWritten`. */
  handWritten?: true;
};

/** What `matchFetchHelperBody` recovers from the read helper's statement sequence. */
type FetchHelperBody = {
  /** The `fetch(<url>, <options>)` CallExpression itself, for the caller's url/options reads. */
  readonly fetchCall: AstNode;
  /**
   * The template `reconstructBase` reads the base off: the fetch call's own url argument, or —
   * when the passthrough const stands in front of it — that const's alternate, since the fetch
   * call then receives only the `url` binding.
   */
  readonly baseTemplate: AstNode;
  readonly normalizeLeadingSlash: boolean;
  readonly jsonFallbackRaw: boolean;
  /**
   * `` const url = <pathVar>.startsWith("http") ? <pathVar> : `<base>${<pathVar>}`; `` — the
   * statement `renderFetchHelper` emits IFF the spec declares a query tool (`hasQueryTool`,
   * src/emit/server/fetch-helper.ts), so a query tool's absolute-URL return is used as-is rather
   * than having the base prepended a second time.
   *
   * Its presence is EVIDENCE, not a spec field: it appears exactly when some tool carries a
   * `query` array, so the caller cross-checks it against the recognized tools rather than
   * recording it. See `deriveSharedStyleSpec`'s `fetch-helper:query-passthrough-mismatch`.
   */
  readonly passthrough: boolean;
};

/**
 * The read helper's body, walked positionally: an optional pathPart const, an optional
 * passthrough url const, the fetch call, the text() read, the !res.ok guard, then exactly one
 * closing statement (the plain return or the jsonFallbackRaw try/catch) — nothing more, nothing
 * reordered.
 *
 * Final fix wave: this used to `find()`/`walk()` the whole function tree for the fetch call and
 * classify only the LAST statement, leaving everything between the top of the body and that
 * last statement unverified — claims.claim(s, "fetch-helper") claims the function's whole byte
 * range at the top level, so an extra statement inserted anywhere in the middle (a stray
 * `const retries = 3;`, an `if (res.status === 429) { … }` retry branch) was silently accepted
 * along with it. Walking every statement here is what closes that.
 */
function matchFetchHelperBody(body: readonly AstNode[]): FetchHelperBody | undefined {
  let idx = 0;

  // `body[idx]` is `AstNode | undefined` past the end, and both matchers below already refuse an
  // absent node — `constDecl` (read.ts) takes `AstNode | undefined` and begins by testing
  // `node?.type`. So the bound is enforced by the type rather than by hand; the run from the
  // fetch statement on is `matchThrowingFetchTail`'s, which is handed a slice and counts it
  // exactly. The WALK is unchanged, and `idx` still never leaves this function.
  const pathPart = matchPathPartConst(body[idx]);
  const normalizeLeadingSlash = pathPart !== undefined;
  if (normalizeLeadingSlash) idx++;

  // `renderFetchHelper` writes the passthrough over `pathPart` when it wrote that const, and over
  // `path` otherwise — one `pathVar` local in the emitter, one here.
  const pathVar = normalizeLeadingSlash ? "pathPart" : "path";
  const passthroughTemplate = passthroughUrlTemplate(body[idx], pathVar);
  const passthrough = passthroughTemplate !== undefined;
  if (passthrough) idx++;

  // When the pathPart const IS present, its guard and the passthrough const come from the same
  // `hasQueryTool(spec)` call, so a helper carrying one and not the other is a shape
  // `renderFetchHelper` cannot write. Checked only in that case: with no pathPart const there is
  // no guard to widen, and demanding `httpArm` of an absent statement would refuse every
  // passthrough helper that does not also normalize its leading slash — which is every one of
  // them apart from the `normalizeLeadingSlash: true` shape `grafana` is the only fixture to set.
  if (pathPart !== undefined && pathPart.httpArm !== passthrough) return undefined;

  const tail = matchThrowingFetchTail(body.slice(idx), passthrough);
  if (tail === undefined) return undefined;
  // The closing statement — the plain return or the jsonFallbackRaw try/catch.
  const jsonFallbackRaw = classifyLastStatement(tail.closing);
  if (jsonFallbackRaw === undefined) return undefined;

  return {
    fetchCall: tail.fetchCall,
    baseTemplate: passthroughTemplate ?? tail.fetchUrl,
    normalizeLeadingSlash,
    jsonFallbackRaw,
    passthrough,
  };
}

/**
 * The fetch options object, accepted only when it is an ObjectExpression carrying nothing this
 * recognizer cannot name — see `hasUnexpectedFetchOption` for what "unexpected" covers and why a
 * computed key counts as unexpected. A missing or non-ObjectExpression options argument is
 * refused here rather than read as "no unexpected options".
 */
function hasExpectedFetchOptions(fetchCall: AstNode): boolean {
  const options = callArgs(fetchCall)?.[1];
  const optionProps = objectExpressionProperties(options);
  return optionProps !== undefined && !hasUnexpectedFetchOption(optionProps);
}

/** Either inline headers or an accessor — never both, never neither. */
type FetchHelperHeaders = Pick<FetchHelperFields, "inlineHeaders" | "headers">;

/**
 * The recovered headers, split the way `RecognizedFetchHelper` splits its own result: the spec
 * fields, and the one recovered fact that is NOT one. See `accessorCall` for what `awaitedHeaders`
 * means and why it cannot be resolved here.
 */
export type MatchedHeaders = {
  readonly fields: FetchHelperHeaders;
  readonly awaitedHeaders: boolean;
};

/**
 * The headers half of the fetch options object. `renderFetchHelper` writes exactly one of the
 * two forms, so both present at once (or neither) is refused rather than resolved in favour of
 * one of them. The inline form is never awaited — `headerOption`'s inline branch writes each
 * value as a literal or a bare `${env.X}` accessor call, with no `await` anywhere.
 */
function matchFetchHelperHeaders(fetchCall: AstNode): MatchedHeaders | undefined {
  const inlineHeaders = inlineHeadersObject(fetchCall);
  const headers = headersAccessor(fetchCall);
  if (inlineHeaders !== undefined && headers !== undefined) return undefined;
  if (inlineHeaders !== undefined) return { fields: { inlineHeaders }, awaitedHeaders: false };
  if (headers === undefined) return undefined;
  return { fields: { headers: headers.name }, awaitedHeaders: headers.awaited };
}

/** `matchFetchHelperFunction`'s match, plus the hoisted base const's own statement (if any) for the caller to claim alongside the function. */
type MatchedFetchHelper = {
  readonly fields: FetchHelperFields;
  readonly constStatement?: AstNode;
  /** See `FetchHelperBody.passthrough` — evidence about the tools, not a `fetchHelper` field. */
  readonly passthrough: boolean;
  /** See `accessorCall` — evidence about the env, not a `fetchHelper` field. */
  readonly awaitedHeaders: boolean;
};

/**
 * What `recognizeFetchHelper` hands back: the spec fields, and the two pieces of recovered
 * evidence that are NOT fields. Kept beside `fields` rather than folded into `FetchHelperFields`
 * for the same reason tools-hand.ts's `ToolShape` keeps `staticStyle`/`schemaShape` beside its own
 * `fields` — `FetchHelperSchema` is a `strictObject` that would reject a `passthrough` key, and
 * `deriveSharedStyleSpec` spreads these fields straight into the derived spec.
 */
export type RecognizedFetchHelper = {
  readonly fields: FetchHelperFields;
  readonly passthrough: boolean;
  readonly awaitedHeaders: boolean;
};

/**
 * One candidate statement, tested as the read helper — the whole of `recognizeFetchHelper`'s
 * per-statement work, so the loop below carries only the claim(s). Claims nothing itself: a
 * partial match must leave the ClaimSet untouched.
 *
 * `statements` is the module's top-level statement list, threaded through only so
 * `reconstructBase` can resolve a hoisted base identifier against it — this function does not
 * otherwise search outside `s`.
 */
function matchFetchHelperFunction(
  s: AstNode,
  statements: readonly AstNode[],
): MatchedFetchHelper | undefined {
  if (s.type !== "FunctionDeclaration" || !isAsyncFunction(s)) return undefined;

  // The read helper always takes a single `path` parameter — the write helper (`<local>Send`)
  // takes three, so this alone keeps the two from being confused before the body shapes
  // (which already disambiguate them, via the catch's fallback value) are even considered.
  const params = functionParams(s);
  if (params?.length !== 1 || !isIdent(params[0], "path")) return undefined;

  // Fix for correlation defect: count fetch() calls. If != 1, reject.
  if (countFetchCalls(s) !== 1) return undefined;

  const parsed = matchFetchHelperBody(functionBody(s) ?? []);
  if (parsed === undefined) return undefined;
  if (!hasExpectedFetchOptions(parsed.fetchCall)) return undefined;

  const headers = matchFetchHelperHeaders(parsed.fetchCall);
  if (headers === undefined) return undefined;

  const pathVar = parsed.normalizeLeadingSlash ? "pathPart" : "path";
  const reconstructed = reconstructBase(parsed.baseTemplate, statements, pathVar);
  const serviceLabel = serviceLabelFrom(s);
  const local = functionName(s) ?? "";
  if (reconstructed === undefined || serviceLabel === undefined || local === "") return undefined;

  return {
    fields: {
      local,
      base: reconstructed.base,
      ...(reconstructed.baseConst === undefined ? {} : { baseConst: reconstructed.baseConst }),
      serviceLabel,
      ...headers.fields,
      ...(parsed.normalizeLeadingSlash && { normalizeLeadingSlash: true as const }),
      ...(parsed.jsonFallbackRaw && { jsonFallbackRaw: true as const }),
    },
    constStatement: reconstructed.constStatement,
    passthrough: parsed.passthrough,
    awaitedHeaders: headers.awaitedHeaders,
  };
}

/**
 * The read helper, as src/emit/server/fetch-helper.ts writes it. Recognized by shape rather
 * than by name: the local is derived from the spec by formula, so matching on a name would
 * only recognize the connectors whose author happened to agree with the formula.
 *
 * The shape test itself is `matchFetchHelperFunction` above, whose body walk is positional —
 * see `matchFetchHelperBody` for why the whole body is accounted for statement by statement
 * rather than probed for known shapes.
 */
export function recognizeFetchHelper(
  statements: readonly AstNode[],
  claims: ClaimSet,
): RecognizedFetchHelper | undefined {
  for (const s of statements) {
    const matched = matchFetchHelperFunction(s, statements);
    if (matched === undefined) continue;
    claims.claim(s, "fetch-helper");
    // The hoisted base's own `const <name> = "…";` is a separate top-level statement (see
    // renderBaseConst) — claim it too, or the totality rule re-blocks the very connector this
    // resolution was meant to unblock, on an unclaimed statement:VariableDeclaration.
    if (matched.constStatement !== undefined) {
      claims.claim(matched.constStatement, "fetch-helper");
    }
    return {
      fields: matched.fields,
      passthrough: matched.passthrough,
      awaitedHeaders: matched.awaitedHeaders,
    };
  }
  return undefined;
}
