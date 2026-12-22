/** The whole client-credentials token function, matched part by part. */

import type { AstNode } from "../../ast.ts";
import {
  functionBody,
  functionName,
  functionParams,
  functionReturnType,
  isAsyncFunction,
  isIdent,
  returnArgument,
  stringLit,
  typeAnnotationName,
  typeArguments,
} from "../../read.ts";
import { isTextStatement } from "../fetch-helper.ts";
import { collectReadLines, type ReadLine, verifyGuard } from "./read-lines.ts";
import {
  commentsAre,
  isCacheAssignment,
  isCacheCheck,
  isExpiryAssignment,
  isMissingTokenGuard,
  isParsedDecl,
  isTtlDecl,
  TTL_COMMENT,
} from "./token-cache.ts";
import {
  bodySetValue,
  isTokenBodyInit,
  matchTokenFetch,
  tokenExchangeLabel,
} from "./token-request.ts";

/** Everything `matchTokenFunction` recovers — the spec fields, plus the serviceLabel evidence. */
type TokenExchange = {
  readonly reads: readonly ReadLine[];
  readonly tokenUrl: string;
  readonly credentialsIn: "basic" | "body";
  readonly scope: string | undefined;
  readonly defaultValue: string | undefined;
  readonly serviceLabel: string;
};

/**
 * `async function token(): Promise<string> { … }` — renderTokenFunction's whole body, walked
 * positionally so every statement is accounted for. `claims.claim` covers the function's entire
 * byte range, so a statement this walk does not reach rides along on the claim; that is the
 * defect `matchFetchHelperBody` (server/fetch-helper.ts) was rewritten to close, and this walk
 * follows it.
 *
 * The function's own name is pinned to `token` rather than recovered: `renderTokenFunction`
 * hard-codes it (which is why `token`, `cachedToken` and `tokenExpiresAt` are all in
 * `RESERVED_IDENTIFIERS`), so no spec field can vary it.
 */
/**
 * `async function token(): Promise<string>` — the declaration HEAD only, every part pinned.
 *
 * The name is pinned to `token` rather than recovered: `renderTokenFunction` hard-codes it (which
 * is why `token`, `cachedToken` and `tokenExpiresAt` are all in `RESERVED_IDENTIFIERS`), so no spec
 * field can vary it. Split from the body walk (`matchTokenFunction`) because it reads the function NODE and never a
 * statement — it holds no cursor and cannot affect one.
 */
function matchesTokenSignature(fn: AstNode): boolean {
  if (functionName(fn) !== "token" || !isAsyncFunction(fn)) return false;
  if (functionParams(fn)?.length !== 0) return false;
  const returnType = functionReturnType(fn);
  if (typeAnnotationName(returnType) !== "Promise") return false;
  const resolved = typeArguments(returnType);
  return resolved?.length === 1 && typeAnnotationName(resolved[0]) === "string";
}

/** What `collectBodyLines` recovered, and — the part the caller needs to keep walking — how many statements it accounted for. */
type TokenBodyLines = {
  readonly scope: string | undefined;
  readonly credentialsInBody: boolean;
  readonly consumed: number;
};

/**
 * `bodyLines`' run: the `scope` line, then the two credential lines, in that order. All three are
 * optional and their ABSENCE is the fact — `scope` is omitted when the spec sets none, the
 * credential lines when `credentialsIn` is `"basic"`.
 *
 * Takes a SLICE and reports how many statements of it it accounted for, which is the same contract
 * `collectReadLines` (`read-lines.ts`) already has and the reason this split does not weaken the walk:
 * the cursor stays in `matchTokenFunction`, this function never sees it, and `consumed` can only be
 * raised by a line that positively matched. Under-reporting cannot smuggle a statement past the
 * walk either — the caller's next guard would meet a `body.set(...)` line where it requires the
 * fetch, and refuse.
 */
function collectBodyLines(
  rest: readonly AstNode[],
  id: string,
  secret: string,
): TokenBodyLines | undefined {
  let consumed = 0;
  let scope: string | undefined;
  const scopeValue = bodySetValue(rest[consumed], "scope");
  if (scopeValue !== undefined) {
    // `scope` reaches the emitted line through JSON.stringify, so a non-literal here is a shape
    // no spec value produces.
    scope = stringLit(scopeValue);
    if (scope === undefined) return undefined;
    consumed++;
  }

  const idValue = bodySetValue(rest[consumed], "client_id");
  if (idValue === undefined) return { scope, credentialsInBody: false, consumed };
  if (!isIdent(idValue, id)) return undefined;
  const secretValue = bodySetValue(rest[consumed + 1], "client_secret");
  if (secretValue === undefined || !isIdent(secretValue, secret)) return undefined;
  return { scope, credentialsInBody: true, consumed: consumed + 2 };
}

/** The HTTP exchange's three statements, plus the `serviceLabel` only its error line carries. */
type TokenResponse = {
  readonly tokenUrl: string;
  readonly serviceLabel: string;
  readonly consumed: number;
};

/**
 * `const res = await fetch(...)`, the `text` read, and the non-2xx throw whose message names the
 * service — the exchange itself, three statements with no optionality.
 *
 * `credentialsInBody` comes in as a FACT rather than being re-derived, because the check it feeds
 * cannot be made from these statements alone: the credential lines and the `Authorization` header
 * are the two arms of ONE if/else on `credentialsIn` in `renderTokenFunction`, so exactly one must
 * be present. Both, or neither, is a shape the emitter cannot write, and reading either arm alone
 * would let the other contradict it silently.
 */
function matchTokenResponse(
  rest: readonly AstNode[],
  id: string,
  secret: string,
  credentialsInBody: boolean,
): TokenResponse | undefined {
  const fetched = matchTokenFetch(rest[0], id, secret);
  if (fetched === undefined) return undefined;
  if (credentialsInBody === fetched.basicHeader) return undefined;
  if (!isTextStatement(rest[1])) return undefined;
  const serviceLabel = tokenExchangeLabel(rest[2]);
  if (serviceLabel === undefined) return undefined;
  return { tokenUrl: fetched.tokenUrl, serviceLabel, consumed: 3 };
}

/**
 * The cache-write tail: `parsed`, the missing-token guard, the two cache assignments either side of
 * the `ttl` const, and `return cachedToken;`.
 *
 * Takes the slice that must be ALL that is left and requires exactly six statements — which is
 * where "every statement is accounted for" is enforced for the back half of the walk. Six exactly:
 * not five (a body cannot end before the return) and not seven (an extra statement here is exactly
 * the class of mutation this walk exists to catch). Reports where the `ttl` const sits, because
 * that is the one statement allowed to carry a comment and the caller checks that over the whole
 * body, not over this slice.
 */
function matchCacheEpilogue(
  rest: readonly AstNode[],
  serviceLabel: string,
): { readonly ttlOffset: number } | undefined {
  if (rest.length !== 6) return undefined;
  if (!isParsedDecl(rest[0])) return undefined;
  if (!isMissingTokenGuard(rest[1], serviceLabel)) return undefined;
  if (!isCacheAssignment(rest[2])) return undefined;
  if (!isTtlDecl(rest[3])) return undefined;
  if (!isExpiryAssignment(rest[4])) return undefined;
  if (!isIdent(returnArgument(rest[5]), "cachedToken")) return undefined;
  return { ttlOffset: 3 };
}

/**
 * The comment sweep — see the header in `token-cache.ts`. Checked over the WHOLE body rather than at the
 * `ttl` statement alone: the claim covers this function's entire byte range, so a comment above ANY
 * of these statements is claimed with it and vanishes on re-emission just the same.
 *
 * `ttlIndex` is the one position `renderTokenFunction` writes a comment at. It is a position in the
 * body, not a walk cursor — this function never advances it and never reads a statement relative to
 * it.
 */
function commentsClearExcept(body: readonly AstNode[], ttlIndex: number): boolean {
  return body.every((stmt, i) => commentsAre(stmt, i === ttlIndex ? TTL_COMMENT : []));
}

export function matchTokenFunction(fn: AstNode): TokenExchange | undefined {
  if (!matchesTokenSignature(fn)) return undefined;

  const body = functionBody(fn);
  // Past the end `body[idx]` is `undefined`, and every matcher this walk calls already refuses
  // that — so the bound is enforced once, by the type, instead of nine times by hand. The walk
  // itself is untouched: `idx` still advances one statement at a time and still never leaves this
  // function, which is the property `claims.claim` covering the whole byte range depends on.
  if (body === undefined || !isCacheCheck(body[0])) return undefined;
  let idx = 1;

  const section = collectReadLines(body.slice(idx));
  // EnvSchema: 'auth: "client-credentials" requires exactly two "vars"'.
  if (section?.reads.length !== 2) return undefined;
  idx += section.reads.length;
  const defaultValue = section.reads[0]!.default;

  // guardLines writes nothing once a `default` is present, whatever `required`/`auth` say; with
  // no default, `auth` alone forces the combined multi-var guard.
  if (defaultValue === undefined) {
    if (!verifyGuard(body[idx], section.reads)) return undefined;
    idx++;
  }

  if (!isTokenBodyInit(body[idx])) return undefined;
  idx++;

  const id = section.reads[0]!.binding;
  const secret = section.reads[1]!.binding;
  const bodyLines = collectBodyLines(body.slice(idx), id, secret);
  if (bodyLines === undefined) return undefined;
  const { scope, credentialsInBody } = bodyLines;
  idx += bodyLines.consumed;

  const response = matchTokenResponse(body.slice(idx), id, secret, credentialsInBody);
  if (response === undefined) return undefined;
  idx += response.consumed;

  const epilogue = matchCacheEpilogue(body.slice(idx), response.serviceLabel);
  if (epilogue === undefined) return undefined;
  if (!commentsClearExcept(body, idx + epilogue.ttlOffset)) return undefined;

  return {
    reads: section.reads,
    tokenUrl: response.tokenUrl,
    credentialsIn: credentialsInBody ? "body" : "basic",
    scope,
    defaultValue,
    serviceLabel: response.serviceLabel,
  };
}
