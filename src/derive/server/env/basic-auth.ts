/** The two-variable `auth: "basic"` accessor. */

import type { AstNode } from "../../ast.ts";
import {
  callArgs,
  calleeOf,
  functionName,
  functionReturnType,
  isAsyncFunction,
  isIdent,
  returnArgument,
  stringLit,
  templateLiteral,
} from "../../read.ts";
import { extrasField, headerObjectProps, splitExtraHeaders } from "./auth-return.ts";
import { type EnvEntry, isStringRecord } from "./entry.ts";
import { parseReadLine, type ReadLine, returningBody, verifyGuard } from "./read-lines.ts";

type BasicUser = { readonly prefix?: string; readonly suffix?: string } & Pick<
  EnvEntry,
  "extraHeaders"
>;

/**
 * The username expression `renderBasic` passes to `encodeBasicAuthHeader`: the bare binding, or
 * `wrapped()`'s template form when a prefix/suffix decorates it (zendesk's
 * `` `${email}/token` ``) — `auth: "basic"` is the one auth mode EnvSchema still lets carry
 * `prefix`/`suffix`, since they decorate the USERNAME rather than the value the auth wrapper
 * itself replaces.
 */
function matchBasicUserExpr(node: AstNode, binding: string): BasicUser | undefined {
  if (isIdent(node, binding)) return {};
  const t = templateLiteral(node);
  if (t?.expressions.length !== 1 || !isIdent(t.expressions[0], binding)) return undefined;
  const prefix = t.quasis[0];
  const suffix = t.quasis[1];
  return prefix === undefined || suffix === undefined ? undefined : { prefix, suffix };
}

type BasicSection = { readonly reads: readonly ReadLine[]; readonly rest: readonly AstNode[] };

/**
 * The leading run of `renderBasic`'s read+guard PAIRS — one read statement immediately followed
 * by ITS OWN single-var guard (never the combined `a === "" || b === ""` form `guardLines` writes
 * for `auth: "headers"`/`"bearer"`) — and whatever follows. Stops at the first pair it cannot
 * verify, the same "stop rather than skip" rule `collectReadLines` documents: a non-pair
 * statement between two pairs is not a shape `renderBasic` writes, and skipping past it would
 * splice two halves of a different function into one entry.
 */
function collectBasicPairs(statements: readonly AstNode[], kit = false): BasicSection | undefined {
  const reads: ReadLine[] = [];
  let i = 0;
  while (i + 1 < statements.length) {
    const read = parseReadLine(statements[i]!);
    if (read === undefined) break;
    // renderBasic's readAndGuard has no defaulted form — a default suppresses the guard
    // entirely (guardLines), and renderBasic always guards every credential.
    if (read.default !== undefined) break;
    // On the kit each credential is one `requiredEnv`, which carries its own guard.
    if ((read.kit === true) !== kit) break;
    if (kit) {
      reads.push(read);
      i += 1;
      continue;
    }
    if (!verifyGuard(statements[i + 1]!, [read])) break;
    reads.push(read);
    i += 2;
  }
  return reads.length === 0 ? undefined : { reads, rest: statements.slice(i) };
}

/**
 * `auth: "basic"` — the airflow/zendesk/lever shape `renderBasic` writes: `collectBasicPairs`'
 * read+guard pairs (EnvSchema pins this to one or two — a username alone, with a literal `""`
 * password, or a username and a password) followed by one `return { Authorization:
 * encodeBasicAuthHeader(<user>, <password>), Accept: "application/json" };`. Structurally
 * distinct from every shape `recognizeOne` models — its `collectReadLines` requires ALL reads
 * before the first guard, which `renderBasic`'s interleaved read/guard/read/guard never
 * satisfies — so the two never compete for the same statement.
 */
/**
 * `renderBasic`'s returned header object — `{ Authorization: encodeBasicAuthHeader(<user>, <pass>),
 * Accept: "application/json" }` — recovering only what varies: the username's prefix/suffix.
 *
 * Split from `recognizeBasicAuth` because the two ask different questions of different nodes. That
 * function asks whether the FUNCTION has renderBasic's shape (not async, `Record<string, string>`,
 * two reads, a trailing return); this asks whether the RETURNED VALUE has it. Every guard here
 * reads the return argument and the two binding names, and nothing else — no statement list, no
 * claim, no function node — which is what makes the seam a seam rather than a cut.
 *
 * `Authorization` and the trailing `Accept` are hardcoded and bare — `renderBasic` always writes
 * them in that order, verbatim, so a module writing the two in the other order is refused rather
 * than normalized. Between them `renderBasic` can also write `extraProps`' run of static headers
 * (Task 3's `extraHeaders`), so this reads through `headerObjectProps`/`splitExtraHeaders` rather
 * than pinning exactly two bare keys — the reader `matchSplitBearerWrapper` and
 * `classifyAuthReturn` share for their own trailing runs: an extra key's name comes from a spec
 * field and is quoted exactly when `IDENTIFIER_RE` requires it, so a quoted one (a name shaped
 * like intercom's `"Intercom-Version"`) is accepted, not refused.
 */
function matchBasicHeaderObject(
  returnStatement: AstNode,
  userBinding: string,
  passBinding: string | undefined,
): BasicUser | undefined {
  const properties = headerObjectProps(returnArgument(returnStatement));
  if (properties === undefined) return undefined;
  const split = splitExtraHeaders(properties, 1);
  const authProp = split?.auth[0];
  if (split === undefined || authProp?.key !== "Authorization") return undefined;

  const callArguments = callArgs(authProp.value);
  if (callArguments?.length !== 2) return undefined;
  if (!isIdent(calleeOf(authProp.value), "encodeBasicAuthHeader")) return undefined;
  // `passBinding` is undefined for a one-var entry: authProps' emitter side then has no second
  // BINDING to pass and writes the literal `""` instead — the absent second value IS the fact,
  // mirrored here rather than re-derived from a var count that this function never sees.
  const passOk =
    passBinding === undefined
      ? stringLit(callArguments[1]) === ""
      : isIdent(callArguments[1], passBinding);
  if (!passOk) return undefined;

  const user = matchBasicUserExpr(callArguments[0]!, userBinding);
  return user === undefined ? undefined : { ...user, ...extrasField(split.extras) };
}

export function recognizeBasicAuth(fn: AstNode, kit = false): EnvEntry | undefined {
  // renderBasic is never async and always returns `Record<string, string>` — both type arguments
  // pinned, not just the head name; see `isStringRecord`.
  if (isAsyncFunction(fn) || !isStringRecord(functionReturnType(fn))) {
    return undefined;
  }

  const statements = returningBody(fn);
  if (statements === undefined) return undefined;

  const section = collectBasicPairs(statements, kit);
  if (section === undefined) return undefined;
  // "auth: basic takes one or two vars" — src/spec.ts's EnvSchema refine.
  if (section.reads.length < 1 || section.reads.length > 2 || section.rest.length !== 1) {
    return undefined;
  }

  const local = functionName(fn);
  if (local === undefined) return undefined;

  const user = matchBasicHeaderObject(
    section.rest[0]!,
    section.reads[0]!.binding,
    section.reads[1]?.binding,
  );
  if (user === undefined) return undefined;

  return {
    vars: section.reads.map((r) => r.var),
    local,
    bindings: section.reads.map((r) => r.binding),
    // needsGuard is unconditional for auth: "basic" — renderBasic never checks it — so, like
    // buildAuthEntry's own `required: false`, the schema default is recorded rather than a
    // value the bytes cannot distinguish.
    required: false,
    auth: "basic",
    ...(user.prefix !== undefined ? { prefix: user.prefix } : {}),
    ...(user.suffix !== undefined ? { suffix: user.suffix } : {}),
    ...(user.extraHeaders !== undefined ? { extraHeaders: user.extraHeaders } : {}),
  };
}
