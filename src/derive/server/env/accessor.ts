/** One accessor function read back to one env entry. */

import type { AstNode } from "../../ast.ts";
import {
  functionName,
  functionReturnType,
  isAsyncFunction,
  returnArgument,
  typeAnnotationName,
} from "../../read.ts";
import { classifyAuthReturn } from "./auth-return.ts";
import { type EnvEntry, isStringRecord } from "./entry.ts";
import { classifyPlainReturn } from "./plain-return.ts";
import {
  collectReadLines,
  type ReadLine,
  returningBody,
  splitBodyTail,
  verifyGuard,
} from "./read-lines.ts";

/** Everything recovered from the accessor before its `return` is classified. */
type EntryContext = {
  readonly reads: readonly ReadLine[];
  readonly vars: string[];
  readonly bindings: string[];
  readonly local: string;
  /** Whether a verified guard statement was present — the emitter's `needsGuard`. */
  readonly guarded: boolean;
  readonly defaultValue: string | undefined;
};

/** The `arg.type === "ObjectExpression"` branch of `recognizeOne` — see its docstring. */
function buildAuthEntry(arg: AstNode, ctx: EntryContext): EnvEntry | undefined {
  // needsGuard = required || auth !== undefined, so a guard is mandatory here unless a
  // default suppressed it — an auth-shaped return with neither is not producible and must
  // not be accepted as though it were.
  if (!ctx.guarded && ctx.defaultValue === undefined) return undefined;
  const authShape = classifyAuthReturn(arg, ctx.reads);
  if (authShape === undefined) return undefined;
  // `required` cannot be recovered here: needsGuard is true for any auth entry regardless of
  // the spec's `required`, so both values regenerate identical bytes. `false` is the schema
  // default and keeps the derived spec minimal.
  return {
    vars: ctx.vars,
    local: ctx.local,
    bindings: ctx.bindings,
    required: false,
    auth: authShape.auth,
    ...(authShape.auth === "headers" ? { headerNames: authShape.headerNames } : {}),
    ...(authShape.auth === "bearer" && authShape.authScheme !== undefined
      ? { authScheme: authShape.authScheme }
      : {}),
    ...(authShape.extraHeaders !== undefined ? { extraHeaders: authShape.extraHeaders } : {}),
    ...(ctx.defaultValue !== undefined ? { default: ctx.defaultValue } : {}),
  };
}

/** The non-auth branch of `recognizeOne` — see its docstring. */
function buildPlainEntry(arg: AstNode, ctx: EntryContext): EnvEntry | undefined {
  // Every non-auth return uses only bindings[0] (transformed/wrapped) — a multi-var entry
  // without auth is not a shape the schema (or the emitter) can produce.
  if (ctx.reads.length !== 1) return undefined;
  const plainShape = classifyPlainReturn(arg, ctx.reads[0]!.binding);
  if (plainShape === undefined) return undefined;

  return {
    vars: ctx.vars,
    local: ctx.local,
    bindings: ctx.bindings,
    required: ctx.guarded,
    ...(ctx.defaultValue !== undefined ? { default: ctx.defaultValue } : {}),
    ...(plainShape.transform !== undefined ? { transform: plainShape.transform } : {}),
    ...(plainShape.prefix !== undefined ? { prefix: plainShape.prefix } : {}),
    ...(plainShape.suffix !== undefined ? { suffix: plainShape.suffix } : {}),
  };
}

/**
 * One env accessor, as src/emit/server/env.ts's plain-accessor branch of `renderEnvAccessor`
 * writes it. The `auth: "basic"`, `auth: "client-credentials"` and `tokenLocal` shapes are each a
 * different function shape entirely and are not modeled here — `recognizeBasicAuth`,
 * `matchClientCredentials` and `matchSplitBearerReader`/`-Wrapper` read those, and `recognizeEnv`
 * offers this function only what none of them claimed:
 *
 *   function <local>(): <string|Record<string,string>> {
 *     const <binding> = process.env["<VAR>"]?.trim() [|| "<default>"];   // once per var
 *     [if (<guard>) { throw … }]                       // present iff required || auth is set,
 *                                                       // and never together with a default
 *     return <shape>;
 *   }
 *
 * `return` is classified structurally against every shape src/emit/server/env.ts can produce
 * (see classifyPlainReturn and classifyAuthReturn). Anything the return does not exactly match
 * is left unclaimed — approximating it would silently drop the field that shape encodes, which
 * is the defect this rewrite exists to close.
 */
/**
 * Whether an entry's reads are in the form `kitReads` (src/emit/server/env.ts) writes for it, and
 * whether the entry is guarded: a kit `requiredEnv` read carries its guard, so it stands alone and
 * counts as guarded. On the kit (`kit`), a defaulted read must be `optionalEnv` and a read guarded on
 * its own must be `requiredEnv`; only a guard over several vars at once keeps the inline form. Off
 * it, a kit read is never written. `undefined` refuses.
 */
function kitGuarded(
  reads: readonly ReadLine[],
  guardNode: AstNode | undefined,
  kit: boolean,
): { guarded: boolean } | undefined {
  const isKit = reads[0]!.kit === true;
  if (isKit !== (kit && (reads[0]!.default !== undefined || isKitRequired(reads, guardNode)))) {
    return undefined;
  }
  if (isKit && reads[0]!.default === undefined) return { guarded: true };
  return { guarded: guardNode !== undefined };
}

/** A required read `kitReads` writes as `requiredEnv`: one var, its guard (or its kit form). */
function isKitRequired(reads: readonly ReadLine[], guardNode: AstNode | undefined): boolean {
  if (reads.length !== 1 || reads[0]!.default !== undefined) return false;
  return reads[0]!.kit === true ? guardNode === undefined : guardNode !== undefined;
}

export function recognizeOne(fn: AstNode, kit = false): EnvEntry | undefined {
  // renderEnvAccessor's tail is never async.
  if (isAsyncFunction(fn)) return undefined;

  const statements = returningBody(fn);
  if (statements === undefined) return undefined;

  const section = collectReadLines(statements);
  if (section === undefined) return undefined;
  const { reads, rest } = section;
  const defaultValue = reads[0]!.default;

  const tail = splitBodyTail(rest);
  if (tail === undefined) return undefined;
  const guardNode = tail.guardNode;

  // guardLines never emits a guard once a default is present, regardless of required/auth.
  if (defaultValue !== undefined && guardNode !== undefined) return undefined;
  if (guardNode !== undefined && !verifyGuard(guardNode, reads)) return undefined;
  const form = kitGuarded(reads, guardNode, kit);
  if (form === undefined) return undefined;

  const arg = returnArgument(tail.returnStmt);
  if (arg === undefined) return undefined;

  // renderEnvAccessor writes `(): string` for the plain branch and `(): Record<string, string>`
  // for the auth (bearer/headers) branch — the identical `arg.type === "ObjectExpression"` split
  // made just below, so the two checks must agree or this shape is not one the emitter can write.
  // `Record` goes through `isStringRecord`, not `typeAnnotationName`: the head name alone accepts
  // instantiations this branch re-emits differently. See that function.
  const returnType = functionReturnType(fn);
  const returnTypeMatches =
    arg.type === "ObjectExpression"
      ? isStringRecord(returnType)
      : typeAnnotationName(returnType) === "string";
  if (!returnTypeMatches) return undefined;

  const local = functionName(fn);
  if (local === undefined) return undefined;

  const ctx: EntryContext = {
    reads,
    vars: reads.map((r) => r.var),
    bindings: reads.map((r) => r.binding),
    local,
    guarded: form.guarded,
    defaultValue,
  };
  return arg.type === "ObjectExpression" ? buildAuthEntry(arg, ctx) : buildPlainEntry(arg, ctx);
}
