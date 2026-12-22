/** Every env accessor of a server file, tried shape by shape. */

import type { AstNode } from "../../ast.ts";
import type { ClaimSet } from "../../claims.ts";
import {
  conditional,
  functionBody,
  functionName,
  functionParams,
  isIdent,
  methodCallTo,
  numberLit,
  numericValue,
  returnArgument,
  stringLit,
} from "../../read.ts";
import { recognizeOne } from "./accessor.ts";
import { recognizeBasicAuth } from "./basic-auth.ts";
import { matchClientCredentials } from "./client-credentials.ts";
import type { EnvEntry } from "./entry.ts";
import { matchSplitBearerPair } from "./split-bearer.ts";

/**
 * Whether a statement is exactly src/emit/server/env.ts's `TRIM_TRAILING_SLASH_FN`, mirrored as
 * TEXT here rather than imported — `src/derive/` never imports from `src/emit/` (see read.ts's
 * own module header on why the boundary is deliberate). The body is
 * `s.endsWith("/") ? s.slice(0, -1) : s`, NOT `.replace(/\/$/, "")` (that is
 * `stripTrailingSlash`'s inlined shape, matched by `matchTransformExpr` in `plain-return.ts`) — a matcher
 * written against the regex form would match nothing this emitter actually produces for the
 * shared helper.
 */
function matchTrimTrailingSlashFn(node: AstNode): boolean {
  if (functionName(node) !== "trimTrailingSlash") return false;
  const params = functionParams(node);
  if (params?.length !== 1 || !isIdent(params[0], "s")) return false;

  const statements = functionBody(node);
  if (statements?.length !== 1) return false;
  const c = conditional(returnArgument(statements[0]!));
  if (c === undefined) return false;

  const endsWithArgs = methodCallTo(c.test, "s", "endsWith", 1);
  if (endsWithArgs === undefined || stringLit(endsWithArgs[0]) !== "/") return false;

  const sliceArgs = methodCallTo(c.consequent, "s", "slice", 2);
  if (sliceArgs === undefined) return false;
  if (numberLit(sliceArgs[0]) !== 0 || numericValue(sliceArgs[1]) !== -1) return false;

  return isIdent(c.alternate, "s");
}

/** What `recognizeEnv` hands back: the spec entries, and the one recovered fact that is not one. */
export type RecognizedEnv = {
  readonly entries: EnvEntry[];
  /**
   * The service each recognized `auth: "client-credentials"` token function names in its own two
   * error messages. Evidence, not an `EnvEntry` field: `spec.serviceLabel` is ONE top-level field,
   * recovered from the fetch helper (`serviceLabelFrom`, server/fetch-helper.ts), and
   * `renderTokenFunction` interpolates it — so a module whose token function names a different
   * service is one no spec regenerates. `deriveSharedStyleSpec` holds these against the helper's
   * own, the same caller-side cross-check `agreesWithReadHelper` and
   * `rest-fetch-helper-name-mismatch` apply, and for the same reason: two recognizers producing
   * one fact independently is how they drift.
   */
  readonly tokenServiceLabels: string[];
};

/**
 * The shared `trimTrailingSlash` helper, claimed only once an entry actually carries the transform
 * that calls it — gated on that, not on the function's name alone, so a same-named helper doing
 * something else is left unclaimed rather than silently absorbed.
 *
 * Not one of `recognizeEnv`'s three passes and not ordered against them: it reads the entries they
 * produced, never a statement they might still claim, and it is the only part of that function that
 * does not touch `consumed`, `indexed` or `tokenServiceLabels`. Split out for exactly that reason.
 */
function claimTrimTrailingSlashHelper(
  statements: readonly AstNode[],
  entries: readonly EnvEntry[],
  claims: ClaimSet,
): void {
  if (!entries.some((entry) => entry.transform === "trimTrailingSlashFn")) return;
  const helperIndex = statements.findIndex((s) => matchTrimTrailingSlashFn(s));
  if (helperIndex !== -1) claims.claim(statements[helperIndex]!, "env");
}

/**
 * Every env accessor in `statements`, in DECLARATION order — not "every group, then every plain
 * entry", which would scramble the array position `renderEnvAccessors` depends on to regenerate
 * byte-identical output (it emits `spec.env` in array order, unconditionally). A multi-statement
 * group sorts by its FIRST statement's index, since that is where its emitted text begins.
 *
 * Three sequential passes, and the ORDER of them is the point:
 *
 *   A.  the split-bearer PAIR, over the whole list;
 *   A′. the client-credentials GROUP of four, over the whole list;
 *   B.  the single-statement plain/basic accessors.
 *
 * Pass A is the fix for the hazard `matchSplitBearerReader`'s own docstring names: that shape is
 * byte-identical to a plain "required" accessor, so a walk that tried the plain branch first
 * would claim the reader alone — individually plausible, and wrong, because the wrapper right
 * after it would then be the ONLY thing standing between a wrong spec and the totality rule.
 *
 * Pass A′ is a separate pass rather than an extension of A, because the two share no structure at
 * all: A pairs two non-async functions found by shape, A′ matches a fixed four-statement run
 * beginning with two `let` bindings. It runs BEFORE B for the same reason A does — a wrapper
 * claimed as a standalone accessor is the wrong-claim class, and `matchClientCredentialsWrapper`
 * refusing the group must not leave B free to pick that function up. What actually closes that
 * today is task 1's pin: `recognizeOne` and `recognizeBasicAuth` both refuse an `async` function
 * outright, and both halves of this group are async. The ordering is defence in depth, and a
 * reader must not take it for the only thing standing there — nor the pin, which is why
 * test/derive/env/client-credentials.test.ts asserts all four statements stay unclaimed for every
 * refusal.
 *
 * A and A′ cannot compete for a statement: A's two halves are non-async `(): string` /
 * `(): Record<string, string>` functions, A′'s are two `let`s and two `async` functions. Nothing
 * satisfies both, so A′ needs no `consumed` check of its own.
 *
 * The three passes stay INLINE, and that is a decision rather than an omission. They share four
 * accumulators — `consumed`, `indexed`, `tokenServiceLabels` and `claims` — and the order in which
 * they write to them is the correctness property the paragraphs above spend their length on;
 * lifting a pass out would hand three mutable accumulators across a function boundary and put the
 * ordering contract on the caller, which is the coupling `matchFetchHelperBody` was rewritten to
 * remove. This is one decision expressed at length, so it is written at length.
 */
export function recognizeEnv(
  statements: readonly AstNode[],
  claims: ClaimSet,
  kit = false,
): RecognizedEnv {
  const consumed = new Set<number>();
  const indexed: { readonly index: number; readonly entry: EnvEntry }[] = [];
  const tokenServiceLabels: string[] = [];

  for (let i = 0; i < statements.length - 1; i++) {
    const entry = matchSplitBearerPair(statements, i, kit);
    if (entry === undefined) continue;

    claims.claim([statements[i]!, statements[i + 1]!], "env");
    consumed.add(i);
    consumed.add(i + 1);
    indexed.push({ index: i, entry });
  }

  for (let i = 0; i + 3 < statements.length; i++) {
    const group = matchClientCredentials(statements, i);
    if (group === undefined) continue;

    claims.claim(statements.slice(i, i + 4), "env");
    for (let k = 0; k < 4; k++) consumed.add(i + k);
    indexed.push({ index: i, entry: group.entry });
    tokenServiceLabels.push(group.serviceLabel);
  }

  for (let i = 0; i < statements.length; i++) {
    if (consumed.has(i)) continue;
    const s = statements[i]!;
    const entry = recognizeBasicAuth(s, kit) ?? recognizeOne(s, kit);
    if (entry === undefined) continue;
    claims.claim(s, "env");
    indexed.push({ index: i, entry });
  }

  const entries = indexed.toSorted((a, b) => a.index - b.index).map(({ entry }) => entry);
  claimTrimTrailingSlashHelper(statements, entries, claims);
  return { entries, tokenServiceLabels };
}
