/** The `tokenLocal` pair: a reader function and the header wrapper that calls it. */

import type { AstNode } from "../../ast.ts";
import {
  callArgs,
  calleeOf,
  callTo,
  functionBody,
  functionName,
  functionReturnType,
  isAsyncFunction,
  isIdent,
  type Prop,
  returnArgument,
  stringLit,
  typeAnnotationName,
} from "../../read.ts";
import {
  extrasField,
  headerObjectProps,
  matchSchemeTemplate,
  schemeField,
  splitExtraHeaders,
} from "./auth-return.ts";
import { type EnvEntry, isStringRecord } from "./entry.ts";
import { collectReadLines, returningBody, splitBodyTail, verifyGuard } from "./read-lines.ts";

/**
 * The reader half of a split-bearer pair — renderSplitAccessor's first function: `readLines` +
 * `guardLines` for exactly one var, then a bare `return <binding>;`. Mirrors criterion 5 of
 * renderSplitAccessor's own docstring (src/emit/server/env.ts): the field only ever carries ONE
 * var (EnvSchema's multi-var refine admits only auth "basic"/"headers"/"client-credentials",
 * none of which coexist with `tokenLocal`), and the guard is always present — `tokenLocal`
 * requires an `auth` mode (EnvSchema's own refine), which forces `guardLines`' `needsGuard`
 * regardless of `required`, and no split-bearer entry in the corpus sets a `default` (which
 * would suppress the guard entirely).
 *
 * This shape is BYTE-IDENTICAL to a plain "required" accessor (recognizeOne's REQUIRED case in
 * the test file) — from this function alone the two are indistinguishable. What tells them
 * apart is whether a matching WRAPPER (matchSplitBearerWrapper) immediately follows, and
 * `recognizeEnv` checks that BEFORE ever offering this statement to the plain-accessor branch —
 * see its own docstring for why the ordering is load-bearing.
 */
function matchSplitBearerReader(
  fn: AstNode,
  kit = false,
): { readonly var: string; readonly binding: string; readonly local: string } | undefined {
  // renderSplitAccessor's reader half is never async and always returns exactly `string`.
  if (isAsyncFunction(fn) || typeAnnotationName(functionReturnType(fn)) !== "string") {
    return undefined;
  }

  const statements = returningBody(fn);
  if (statements === undefined) return undefined;

  const section = collectReadLines(statements);
  if (section?.reads.length !== 1) return undefined;
  const read = section.reads[0]!;
  if (read.default !== undefined) return undefined;

  // The reader's one var is always guarded: `requiredEnv` alone on the kit, the read and its guard
  // off it.
  const tail = splitBodyTail(section.rest);
  if (tail === undefined || (read.kit === true) !== kit) return undefined;
  if (kit ? tail.guardNode !== undefined : tail.guardNode === undefined) return undefined;
  if (tail.guardNode !== undefined && !verifyGuard(tail.guardNode, section.reads)) {
    return undefined;
  }
  if (!isIdent(returnArgument(tail.returnStmt), read.binding)) return undefined;

  const local = functionName(fn);
  return local === undefined ? undefined : { var: read.var, binding: read.binding, local };
}

type SplitWrapperShape =
  | ({ readonly auth: "bearer" } & Pick<EnvEntry, "authScheme">)
  | { readonly auth: "headers"; readonly headerNames: [string] }
  | { readonly auth: "basic" };

/**
 * Whether `authProp.value` is a bare, zero-argument call to `readerLocal` — the one value shape
 * `authProps` ever writes for the split path, whichever auth mode wraps it: `<tokenLocal>()`
 * with no arguments and no prefix/suffix. A prefix/suffix-decorated split username (`wrapped()`
 * around the call, `auth: "basic"` only) is not modeled here and is left unclaimed rather than
 * guessed — no corpus connector or brief fixture exercises that combination, and `matchBasicUserExpr`
 * stays fused-only (identifier bindings only) for exactly that reason.
 */
function callsReader(expr: AstNode, readerLocal: string): boolean {
  return callTo(expr, readerLocal, 0) !== undefined;
}

/**
 * The three shapes `authProps` can write around a SINGLE value — `<tokenLocal>()` — reporting
 * which one `authProp` is. Mirrors `classifyAuthReturn`'s bearer/headers split for the fused
 * case, plus a third arm `classifyAuthReturn` never needs: `auth: "basic"` never reaches
 * `classifyAuthReturn` (its interleaved read/guard/read/guard body shape is refused by
 * `collectReadLines` before any return is even classified — `recognizeBasicAuth`'s own docstring
 * says so), but the split wrapper has no such body of its own to disqualify it, so this function
 * tries it directly.
 *
 * Order matters only in that bearer and basic both require `authProp.key === "Authorization"`
 * and a specific wrapping of the call (a template, or an `encodeBasicAuthHeader(...)` argument);
 * headers requires the BARE call and accepts any key. The three are structurally disjoint — a
 * bare call satisfies only the headers arm, a template only the bearer arm, an
 * `encodeBasicAuthHeader` call only the basic arm — so trying them in sequence never mis-selects.
 */
function matchSplitWrapperShape(
  authProp: Prop,
  readerLocal: string,
): SplitWrapperShape | undefined {
  const bareCall = (expr: AstNode) => callsReader(expr, readerLocal);

  if (authProp.key === "Authorization") {
    const scheme = matchSchemeTemplate(authProp.value, bareCall);
    if (scheme !== undefined) return { auth: "bearer", ...schemeField(scheme) };

    const callArguments = callArgs(authProp.value);
    if (
      callArguments?.length === 2 &&
      isIdent(calleeOf(authProp.value), "encodeBasicAuthHeader") &&
      bareCall(callArguments[0]!) &&
      stringLit(callArguments[1]) === ""
    ) {
      return { auth: "basic" };
    }
  }

  return bareCall(authProp.value) ? { auth: "headers", headerNames: [authProp.key] } : undefined;
}

/**
 * The wrapper half — renderSplitAccessor's second function: one statement, `return { ... };`,
 * built by `authProps` from a single value (`<tokenLocal>()`) exactly as it is for the fused
 * accessors — see `matchSplitWrapperShape` for the three shapes that value can sit inside.
 * `readerLocal` is the reader's own function name, matched here rather than assumed: a wrapper
 * calling any OTHER function is not this pair (mendeley's inline `` `Bearer ${accessToken()}` ``
 * has no wrapper at all — criterion 1 of renderSplitAccessor's docstring, OUT). Shape is not the
 * only membership test: `recognizeEnv` only ever offers this function the statement immediately
 * following a matched reader, so figma/salesforce/stackoverflow/vercel — whose reader and wrapper
 * each satisfy every shape criterion above but have a third accessor (`teamId`/`instanceUrl`/
 * `teamSlug`) sitting between the two — are refused on adjacency instead, correctly rather than
 * conservatively: `renderSplitAccessor` emits both functions as one joined string and
 * `renderEnvAccessors` joins `spec.env` in array order, so no spec can produce a layout with a
 * statement between them.
 */
function matchSplitBearerWrapper(
  fn: AstNode,
  readerLocal: string,
): ({ local: string } & SplitWrapperShape & Pick<EnvEntry, "extraHeaders">) | undefined {
  // renderSplitAccessor's wrapper half is never async and always returns `Record<string, string>`
  // — both type arguments pinned, not just the head name; see `isStringRecord`.
  if (isAsyncFunction(fn) || !isStringRecord(functionReturnType(fn))) {
    return undefined;
  }

  const statements = functionBody(fn);
  if (statements?.length !== 1) return undefined;

  // Read through `headerObjectProps`, whose docstring is why the keys are quote-minimal: an extra
  // static header's key ("Intercom-Version") and, for `auth: "headers"`, the auth property's OWN
  // key both come from spec fields.
  const properties = headerObjectProps(returnArgument(statements[0]!));
  if (properties === undefined) return undefined;
  const split = splitExtraHeaders(properties, 1);
  const authProp = split?.auth[0];
  if (split === undefined || authProp === undefined) return undefined;

  const shape = matchSplitWrapperShape(authProp, readerLocal);
  if (shape === undefined) return undefined;

  const local = functionName(fn);
  return local === undefined ? undefined : { local, ...shape, ...extrasField(split.extras) };
}

/**
 * Group A at `statements[i]`: the split reader and the wrapper that names it, as one entry — the
 * `auth` mode and every field the wrapper reports (`headerNames`, `authScheme`, `extraHeaders`)
 * come from `wrapper` itself, not from an assumption made here. "SplitBearer" in this and the
 * sibling functions' names is history, not a scope limit: bearer was the only mode `tokenLocal`
 * reached when they were written, and `matchSplitWrapperShape` is what widened past it.
 *
 * Shaped to match `matchClientCredentials`, which the next loop in `recognizeEnv` already calls the
 * same way — the two loops were asymmetric only because this one built its entry inline, which is
 * also what put every guard in it a level deep. Claiming stays with the caller, as it does there.
 */
export function matchSplitBearerPair(
  statements: readonly AstNode[],
  i: number,
  kit = false,
): EnvEntry | undefined {
  const reader = matchSplitBearerReader(statements[i]!, kit);
  if (reader === undefined) return undefined;
  const wrapper = matchSplitBearerWrapper(statements[i + 1]!, reader.local);
  if (wrapper === undefined) return undefined;

  return {
    vars: [reader.var],
    local: wrapper.local,
    tokenLocal: reader.local,
    bindings: [reader.binding],
    required: false,
    auth: wrapper.auth,
    ...(wrapper.auth === "headers" ? { headerNames: wrapper.headerNames } : {}),
    ...(wrapper.auth === "bearer" && wrapper.authScheme !== undefined
      ? { authScheme: wrapper.authScheme }
      : {}),
    ...(wrapper.extraHeaders !== undefined ? { extraHeaders: wrapper.extraHeaders } : {}),
  };
}
