/** The client-credentials cache declarations and header wrapper. */

import type { AstNode } from "../../ast.ts";
import {
  awaited,
  bareKeyedProps,
  callTo,
  functionBody,
  functionName,
  functionParams,
  functionReturnType,
  isAsyncFunction,
  returnArgument,
  stringLit,
  templateLiteral,
  typeAnnotationName,
  typeArguments,
} from "../../read.ts";
import { type EnvEntry, isStringRecord } from "./entry.ts";
import { commentsAre, isCachedTokenBinding, isTokenExpiresAtBinding } from "./token-cache.ts";
import { matchTokenFunction } from "./token-function.ts";

/**
 * `async function <local>(): Promise<Record<string, string>> { return { Authorization: \`Bearer
 * ${await token()}\`, Accept: "application/json" }; }` -> that local.
 *
 * Structurally the split-bearer wrapper with an `await` in it, but NOT shared with
 * `matchSplitBearerWrapper`: that one is pinned non-async and `(): Record<string, string>` (task
 * 1), which is exactly what stops the plain-accessor pass from claiming THIS function, and
 * widening it to accept both would give that pin away.
 *
 * The return type is pinned two levels deep — `Promise`'s single argument, and that argument's own
 * two — because both levels are constants of `renderClientCredentials` and neither carries a spec
 * field. `Promise<Record<string, number>>` is the shape the outer pin alone let through.
 */
function matchClientCredentialsWrapper(fn: AstNode): string | undefined {
  if (!isAsyncFunction(fn)) return undefined;
  const returnType = functionReturnType(fn);
  if (typeAnnotationName(returnType) !== "Promise") return undefined;
  const resolved = typeArguments(returnType);
  if (resolved?.length !== 1 || !isStringRecord(resolved[0])) return undefined;
  if (functionParams(fn)?.length !== 0) return undefined;

  const statements = functionBody(fn);
  if (statements?.length !== 1) return undefined;
  // renderClientCredentials writes no comment in the wrapper — see the header in `token-cache.ts`.
  if (!commentsAre(statements[0]!, [])) return undefined;
  // Both keys hardcoded and bare — unlike `auth-return.ts`'s synchronous header objects, which read
  // through `headerObjectProps`/`splitExtraHeaders` to admit `extraHeaders`. `auth:
  // "client-credentials"` never carries that field (EnvSchema's own refine), so this pair stays
  // pinned to exactly two bare keys with no static-header run to admit.
  const properties = bareKeyedProps(returnArgument(statements[0]!));
  if (properties?.length !== 2) return undefined;
  const [authProp, acceptProp] = properties;
  if (authProp === undefined || acceptProp === undefined) return undefined;
  if (authProp.key !== "Authorization" || acceptProp.key !== "Accept") return undefined;
  if (stringLit(acceptProp.value) !== "application/json") return undefined;

  const t = templateLiteral(authProp.value);
  if (t?.expressions.length !== 1 || t.quasis[0] !== "Bearer " || t.quasis[1] !== "") {
    return undefined;
  }
  // `await token()`, not `token()`: the un-awaited form interpolates a Promise and is bytes
  // renderClientCredentials cannot write.
  if (callTo(awaited(t.expressions[0]), "token", 0) === undefined) return undefined;

  return functionName(fn);
}

/** What `matchClientCredentials` recovers: the entry, and the serviceLabel that is not one. */
type ClientCredentials = { readonly entry: EnvEntry; readonly serviceLabel: string };

/**
 * The four-statement group starting at `statements[i]`, or undefined.
 *
 * All four are required to be ADJACENT and in this order, which is not a convenience: emitted
 * accessors are joined in `spec.env` array order by `renderEnvAccessors`, and
 * `renderClientCredentials` builds these four as ONE string, so no spec can produce a layout with
 * anything between them — the same adjacency argument `matchSplitBearerWrapper` makes.
 *
 * The four `=== undefined` checks below are redundant with the loop bound `recognizeEnv` (`recognize.ts`) calls
 * this under (`i + 3 < statements.length`) and exist only to narrow the destructured type; they
 * are not a boundary condition any caller can reach.
 */
export function matchClientCredentials(
  statements: readonly AstNode[],
  i: number,
): ClientCredentials | undefined {
  const group = statements.slice(i, i + 4);
  const [cached, expiry, tokenFn, wrapper] = group;
  if (cached === undefined || expiry === undefined) return undefined;
  if (tokenFn === undefined || wrapper === undefined) return undefined;
  if (!isCachedTokenBinding(cached) || !isTokenExpiresAtBinding(expiry)) return undefined;
  // None of the four carries a comment of its own — see `token-cache.ts`'s header. The `ttl` statement
  // INSIDE the token function is the only place in this whole construct that does.
  if (!group.every((stmt) => commentsAre(stmt, []))) return undefined;

  const exchange = matchTokenFunction(tokenFn);
  if (exchange === undefined) return undefined;
  const local = matchClientCredentialsWrapper(wrapper);
  if (local === undefined) return undefined;

  return {
    entry: {
      vars: exchange.reads.map((r) => r.var),
      local,
      bindings: exchange.reads.map((r) => r.binding),
      // Unobservable, exactly as in buildAuthEntry: `needsGuard` is true for any entry carrying
      // `auth`, so both values of `required` regenerate identical bytes. The schema default keeps
      // the derived spec minimal.
      required: false,
      auth: "client-credentials",
      tokenUrl: exchange.tokenUrl,
      credentialsIn: exchange.credentialsIn,
      ...(exchange.scope === undefined ? {} : { scope: exchange.scope }),
      ...(exchange.defaultValue === undefined ? {} : { default: exchange.defaultValue }),
    },
    serviceLabel: exchange.serviceLabel,
  };
}
