/** Guarded alternative paths: `pathWhen`. */

import { z } from "zod";
import type { ArgSchema } from "./args.ts";
import { parsePathTemplate } from "./path-template.ts";
import {
  type AddQueryIssue,
  canOmitQueryValue,
  checkQueryEntries,
  omitWhenViolations,
  QueryParamSchema,
} from "./query.ts";
import { rawSplicedString } from "./raw-splice.ts";

/**
 * One rung of a conditional-endpoint ladder: the path to use when `absent` names an argument
 * that is `undefined`.
 *
 * `absent` reuses the word `QueryParamSchema.omitWhen` already uses for the identical test. A
 * second spelling for "this argument was not supplied" is the drift this repo removes.
 *
 * Deliberately NOT a general condition object. Every one of the twelve corpus connectors that
 * branches on an optional argument tests `=== undefined` and nothing else, and the single
 * compound guard (`semgrep`) means something a ladder cannot say — see docs/ROADMAP.md.
 */
export const PathWhenSchema = z.strictObject({
  absent: z.string().min(1),
  /**
   * Note the missing fourth argument, and that it is deliberate. `tools[].path` passes
   * `emptyIsMeaningful = true` because an empty `path` is already rejected by the checks that
   * read it, so adding a `.min(1)` there would move where an existing rejection comes from. No
   * such downstream check exists for a guard's path: `{ "absent": "x", "path": "" }` would emit a
   * guard returning the base URL alone. Defaulting to `false` gives it the `.min(1)`.
   */
  path: rawSplicedString(
    "tools[].pathWhen[].path",
    "the fetch helper's path argument template literal",
    "path-template",
  ),
  /**
   * This guard's own query string, with the same rules as the tool's `query`. The tool's `query`
   * belongs to the fallthrough `path` alone and is never added to a guard: `bitrise_list` sends
   * `status` to the builds endpoint and not to `/me/apps`, and a shared query would send it to
   * both. GET tools only — a write's default body excludes query args, and which ones would then
   * depend on the branch taken.
   */
  query: z
    .array(QueryParamSchema)
    .min(1, "a guard's query must declare at least one parameter")
    .optional(),
});

export type PathWhen = z.infer<typeof PathWhenSchema>;

/** The fields of a tool its `pathWhen` rules read. */
interface GuardedTool {
  impl: string;
  method: string;
  args: Readonly<Record<string, z.infer<typeof ArgSchema>>>;
  pathWhen?: PathWhen[] | undefined;
}

/**
 * The structural rejections for `pathWhen`, checked ahead of the per-guard loop: a tool that may
 * not carry `pathWhen` at all should not ALSO be told its individual guards are malformed — the
 * guards are meaningless in a shape that cannot have them, so the caller skips the loop entirely
 * once this returns `true`. Same one-mistake-one-rejection convention the duplicate/self-reference
 * checks follow.
 *
 * Lifted out of `superRefine` to bring that refinement back under the
 * cognitive-complexity gate (Sonar `S3776`). Typed structurally rather than against the
 * inferred zod output so it does not have to name a type zod builds; every field it
 * reads is listed.
 */
function checkPathWhenShape(t: { pathWhen?: unknown; impl: string }, add: AddQueryIssue): boolean {
  if (t.pathWhen === undefined) return false;
  let invalid = false;
  if (t.impl === "stub" || t.impl === "search") {
    invalid = true;
    add({
      path: ["pathWhen"],
      message:
        t.impl === "stub"
          ? '"pathWhen" is not valid on a "stub" tool — a stub issues no request to select a path for'
          : '"pathWhen" is not valid on a "search" tool — its path is the endpoint its rows come from',
    });
  }
  return invalid;
}

/**
 * A guard's own `query`: the rules the tool's `query` is held to, plus the two its `path` must
 * meet for any query (no `"?"`, a leading `"/"`), and GET only.
 */
function checkGuardQuery(
  t: { method: string; args: Readonly<Record<string, z.infer<typeof ArgSchema>>> },
  g: PathWhen,
  i: number,
  add: AddQueryIssue,
): void {
  if (g.query === undefined) return;
  if (t.method !== "GET") {
    add({
      path: ["pathWhen", i, "query"],
      message:
        'a "pathWhen" guard may declare "query" only on a GET tool — a write\'s default body ' +
        "leaves out its query args, and which ones would then depend on the branch taken",
    });
    return;
  }
  if (g.path.includes("?")) {
    add({
      path: ["pathWhen", i, "path"],
      message:
        `"pathWhen" guard ${String(i)} declares "query" and a "?" inside its "path" — both write ` +
        'the query string; move the whole query string into its "query"',
    });
  }
  if (!g.path.startsWith("/")) {
    add({
      path: ["pathWhen", i, "path"],
      message:
        `"pathWhen" guard ${String(i)} declares "query", so its "path" must begin with "/" ` +
        `— got ${JSON.stringify(g.path)}`,
    });
  }
  checkQueryEntries(g.query, t.args, ["pathWhen", i, "query"], add, g.absent);
}

/**
 * Every `pathWhen` rule of one tool: its shape first, then each guard in order. A guard is judged
 * knowing which arguments the guards before it already tested.
 */
export function checkPathWhen(t: GuardedTool, add: AddQueryIssue): void {
  if (checkPathWhenShape(t, add)) return;
  const guarded = new Set<string>();
  (t.pathWhen ?? []).forEach((g, i) => {
    checkPathGuard(t, g, i, guarded, add);
  });
}

/** One guard. It records the argument it tests in `guarded`, once that test is a legal one. */
function checkPathGuard(
  t: GuardedTool,
  g: PathWhen,
  i: number,
  guarded: Set<string>,
  add: AddQueryIssue,
): void {
  // `t.args[g.absent]` reaches inherited properties (`"toString"` would find
  // Object.prototype's method rather than nothing), the same hazard the query checks
  // guard with the same fix — Object.hasOwn checks only t.args's own keys.
  const arg = Object.hasOwn(t.args, g.absent) ? t.args[g.absent] : undefined;
  if (arg === undefined) {
    add({
      path: ["pathWhen", i, "absent"],
      message:
        `"pathWhen" guard ${String(i)} names arg ${JSON.stringify(g.absent)}, but the tool ` +
        "declares no such arg",
    });
    return;
  }
  // The same predicate query's omitWhen uses, called rather than restated: a guard on a value
  // that can never be undefined is dead code, and the two rules must not drift apart.
  if (!canOmitQueryValue(arg)) {
    add({
      path: ["pathWhen", i, "absent"],
      message:
        `"pathWhen" guard ${String(i)} tests arg ${JSON.stringify(g.absent)}, but that arg ` +
        `${omitWhenViolations(arg).join(" and ")} — its value can never be undefined, so the ` +
        "guard can never select its path",
    });
    return;
  }
  if (guarded.has(g.absent)) {
    add({
      path: ["pathWhen", i, "absent"],
      message:
        `"pathWhen" tests arg ${JSON.stringify(g.absent)} more than once — the second guard ` +
        "is unreachable, since the first returns whenever it is absent",
    });
    // One mistake, one issue — mirrors the two checks above, which also return after
    // adding. Without this, a guard that is both a duplicate and self-referencing (below)
    // would report twice for a single bad guard.
    return;
  }
  guarded.add(g.absent);
  checkGuardQuery(t, g, i, add);

  // POSITIONAL, not global. Guard i may reference any arg EXCEPT the one it tests: reaching
  // guard i means every earlier guard's test was false, so those args are non-undefined here.
  // The naive version — collect every guarded arg and reject any reference to any of them —
  // rejects athena_list, the shape this feature exists to reach.
  for (const seg of parsePathTemplate(g.path)) {
    if (seg.kind === "arg" && seg.name === g.absent) {
      add({
        path: ["pathWhen", i, "path"],
        message:
          `"pathWhen" guard ${String(i)}'s path interpolates ${JSON.stringify(g.absent)}, ` +
          'the arg it tests for absence — it would render "undefined" into the URL. A ' +
          "template literal accepts `string | undefined`, so the generated package compiles " +
          "and the wrong request is sent silently.",
      });
    }
  }
}
