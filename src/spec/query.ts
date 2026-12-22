/** Query-string parameters and the rules for when one may be omitted. */

import { z } from "zod";
import type { ArgSchema } from "./args.ts";

/**
 * Whether a query entry's value can genuinely be `undefined` at the point
 * `renderQueryLines` (src/emit/server/query.ts) reads it — i.e. whether `omitWhen`'s guard
 * has anything to omit. Requires all three: `"optional": true` (a required arg's value
 * always exists by the time the handler runs), no `"default"` (the hoist emits
 * `p.x ?? <default>`, never `undefined`), and not type `"boolean"` (`isHoisted` in
 * `src/emit/server/args.ts` hoists every boolean regardless of `default`, and
 * `renderHoists` emits `p.x === true ? "true" : "false"`, also never `undefined`).
 *
 * One predicate governs both directions of "does `omitWhen` make sense on this entry", so
 * they cannot independently drift: `omitWhen` SET on an arg this returns `false` for is a
 * dead guard (can never omit); `omitWhen` ABSENT on an arg this returns `true` for is a
 * missing guard — `searchParams.set` receives a value that can be `undefined`, which is
 * `TS2345` for a string arg (the wrapped-in-`String()` cases compile, but send the literal
 * query value `"undefined"` on the wire, since `String(undefined) === "undefined"`).
 *
 * **Exported for a third consumer**, on the same reasoning `parsePathTemplate` and
 * `resolveKeyedShape` are: `src/openapi/operation.ts` decides whether a query parameter it maps
 * gets an `omitWhen`, and it must reach exactly this answer or emit a spec these very refines
 * reject. A private copy there would be a restatement that can drift, and the direction that
 * drifts silently is the one where the copy is too permissive.
 *
 * The parameter is structural rather than `z.infer<typeof ArgSchema>` so a caller holding a
 * partially-built argument can ask. `optional` is compared to `true` rather than used for its
 * truthiness, which is identical for the schema's own output (where `.default(false)` makes it a
 * boolean) and correct for a caller whose field is absent.
 */
export function canOmitQueryValue(arg: {
  readonly optional?: boolean;
  readonly default?: string | number | boolean;
  readonly type: "string" | "number" | "boolean";
}): boolean {
  return arg.optional === true && arg.default === undefined && arg.type !== "boolean";
}

/**
 * One query-string parameter. `name` is the key as the API spells it and is deliberately not
 * an identifier check — `page[size]` is a real corpus key.
 *
 * `omitWhen` is an enum rather than a boolean because the guard it selects is one of two
 * specific predicates, not a yes/no: `"absent"` tests only `!== undefined` (circleci's
 * `pageToken`, github-actions's `branch`/`event`/`status`, github's `page`), `"empty"` adds
 * `&& !== ""` (discord/google-meet/google-photos's `after`/`pageToken`/`filter`). Both are
 * genuine author variance in the corpus — three connectors each way — not one canonical form
 * with an optional second clause, so a guarded entry must say which predicate it means; there
 * is no default between them. `omitWhen` itself stays optional — undefined means the entry is
 * set unconditionally, which is the third real shape (`limit`).
 */
export const QueryParamSchema = z.strictObject({
  name: z.string().min(1),
  arg: z.string().min(1),
  omitWhen: z.enum(["absent", "empty"]).optional(),
  /**
   * Translates the argument's value before it is sent: each of the argument's `values` to what
   * the API expects in its place. Emitted as a lookup on an object literal,
   * `String({ "not-finished": 0, … }[p.status])`, so it declares no name. Its keys must be
   * exactly the argument's `values` — a missing key sends `"undefined"`, an extra one is dead.
   */
  map: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});

export type QueryParam = z.infer<typeof QueryParamSchema>;

/**
 * A `"custom"` issue as the query checks below raise it: where it points, and what it says.
 * Those checks are module-level functions rather than blocks inside the superRefine, so they
 * take a sink instead of zod's refinement context — the `code: "custom"` is supplied by the
 * single call site that owns the context, and nothing else here names a zod issue type.
 */
type QueryIssue = { path: (string | number)[]; message: string };
export type AddQueryIssue = (issue: QueryIssue) => void;

/**
 * Which array a query-shaped entry sits in, for the messages: a REST tool's `query`, or a `cli`
 * tool's `flags`, which takes the same entries — `name` is then the flag — under the same rules.
 */
type QueryField = "query" | "flags";

/**
 * renderPath (src/emit/server/path-template.ts) threads the query branch's prefix
 * (the fetch helper's base) straight into the template with no separator — it never
 * applies the leading-slash normalization renderFetchHelper's own `pathPart` guard
 * applies (src/emit/server/fetch-helper.ts). A path that already starts with "/" joins
 * cleanly; a path that does not silently fuses onto the base with nothing between them
 * (`https://x.testitems` instead of `https://x.test/items`) and the malformed URL is
 * only visible once the connector makes a request. Rejecting here, rather than teaching
 * renderPath the same normalization, keeps that guard in the one place
 * (fetch-helper.ts) that owns it.
 *
 * Guarded on t.path !== undefined: a "stub" tool has no "path" by construction (the
 * impl/path pairing refine above), and this check evaluated `""` as that stub's path
 * would fire alongside the "stub" + "query" rejection a few refines up — two issues for
 * one mistake, with the correct one buried under noise. The stub case is already
 * rejected there; this check has nothing to add for it.
 */
export function checkQueryPathPrefix(
  name: string,
  path: string | undefined,
  add: AddQueryIssue,
): void {
  if (path !== undefined && !path.startsWith("/")) {
    add({
      path: ["path"],
      message:
        `tool ${JSON.stringify(name)} declares "query", so "path" must begin with "/" ` +
        `— got ${JSON.stringify(path)}`,
    });
  }
}

/** Which of canOmitQueryValue's three clauses an arg fails, phrased for the message below. */
export function omitWhenViolations(arg: z.infer<typeof ArgSchema>): string[] {
  const violations: string[] = [];
  if (!arg.optional) violations.push('is not declared "optional": true');
  if (arg.default !== undefined) violations.push('declares a "default"');
  if (arg.type === "boolean") violations.push('is type "boolean"');
  return violations;
}

/**
 * The rules that read one query entry against the arg it names. `at` is where the entry sits —
 * `["query", i]` for the tool's own query, `["pathWhen", g, "query", i]` for a guard's — so one
 * set of rules serves both and every issue points at the entry it is about.
 */
function checkQueryEntryArg(
  q: QueryParam,
  arg: z.infer<typeof ArgSchema>,
  at: readonly (string | number)[],
  add: AddQueryIssue,
  field: QueryField = "query",
): void {
  checkQueryMap(q, arg, at, add, field);
  // Comparing a number or boolean to "" is TS2367 in the generated package, and passing
  // that comparison's operand to `set` is TS2345 — compiled to confirm, not assumed. The same
  // TS2367 holds for an enum whose `values` do not include "": the comparison has no overlap.
  if (q.omitWhen === "empty" && (arg.type !== "string" || arg.values !== undefined)) {
    add({
      path: [...at, "omitWhen"],
      message:
        `"${field}" entry ${JSON.stringify(q.name)} sets omitWhen: "empty", but arg ` +
        (arg.values === undefined
          ? `${JSON.stringify(q.arg)} declares type ${JSON.stringify(arg.type)} — comparing ` +
            `a ${arg.type} to "" does not typecheck`
          : `${JSON.stringify(q.arg)} declares "values", none of which is "" — the comparison ` +
            'does not typecheck. Use omitWhen: "absent"'),
    });
  }

  // omitWhen's guard only omits anything if the value it tests can genuinely be
  // undefined — canOmitQueryValue's exact predicate. Both directions of that question
  // are checked here, off the one predicate, so they cannot drift apart: no corpus
  // connector combines omitWhen with a dead guard (github writes
  // `String(parsed.perPage ?? 30)` unconditionally and guards `page`, which is optional
  // with no default and type number).
  if (q.omitWhen === undefined) {
    // A value that CAN be undefined and has no guard reaches searchParams.set
    // unconditionally: TS2345 for a string arg (set(key, value) rejects `string |
    // undefined`), and a literal "?<name>=undefined" on the wire for anything else,
    // since the non-string branch wraps in String(...) and String(undefined) ===
    // "undefined". Neither is visible to a spec author until the generated package is
    // built or the request is inspected — this rejection is what makes it visible here.
    if (canOmitQueryValue(arg)) {
      add({
        path: [...at, "omitWhen"],
        message:
          `"${field}" entry ${JSON.stringify(q.name)} names arg ${JSON.stringify(q.arg)}, ` +
          'which can be undefined ("optional": true, no "default", not type "boolean") ' +
          'but declares no "omitWhen" — set "omitWhen" to "absent" or "empty", or the ' +
          'parameter is sent as an unconditional (and possibly literal-"undefined") value',
      });
    }
  } else if (!canOmitQueryValue(arg)) {
    const violations = omitWhenViolations(arg).join(" and ");
    add({
      path: [...at, "omitWhen"],
      message:
        `"${field}" entry ${JSON.stringify(q.name)} sets omitWhen, but arg ` +
        `${JSON.stringify(q.arg)} ${violations} — its value can never be ` +
        "undefined, so the guard can never omit the parameter",
    });
  }
}

/**
 * A `map` translates exactly the argument's `values`: a key the argument cannot take is dead, and
 * a value with no key would index the literal to `undefined` and send `"undefined"` — which
 * compiles, since the lookup's type is the literal's.
 */
function checkQueryMap(
  q: QueryParam,
  arg: z.infer<typeof ArgSchema>,
  at: readonly (string | number)[],
  add: AddQueryIssue,
  field: QueryField = "query",
): void {
  if (q.map === undefined) return;
  if (arg.values === undefined) {
    add({
      path: [...at, "map"],
      message:
        `"${field}" entry ${JSON.stringify(q.name)} declares "map", but arg ${JSON.stringify(q.arg)} ` +
        'declares no "values" — a map translates a closed set, so the arg must declare it',
    });
    return;
  }
  const keys = Object.keys(q.map);
  const missing = arg.values.filter((v) => !Object.hasOwn(q.map!, v));
  const extra = keys.filter((k) => !arg.values!.includes(k));
  if (missing.length === 0 && extra.length === 0) return;
  const parts = [
    ...(missing.length === 0
      ? []
      : [`has no key for ${missing.map((v) => JSON.stringify(v)).join(", ")}`]),
    ...(extra.length === 0
      ? []
      : [`has keys the arg cannot take: ${extra.map((k) => JSON.stringify(k)).join(", ")}`]),
  ];
  add({
    path: [...at, "map"],
    message:
      `"${field}" entry ${JSON.stringify(q.name)}'s "map" ${parts.join(" and ")} — its keys must be ` +
      `exactly arg ${JSON.stringify(q.arg)}'s "values"`,
  });
}

/**
 * Every rule a `query` array is held to, wherever it sits. `at` is the array's own location;
 * `absent` is set for a guard's query, whose own tested argument is `undefined` in that branch by
 * construction and so cannot be sent.
 */
export function checkQueryEntries(
  query: readonly QueryParam[],
  args: Readonly<Record<string, z.infer<typeof ArgSchema>>>,
  at: readonly (string | number)[],
  add: AddQueryIssue,
  absent?: string,
  field: QueryField = "query",
): void {
  const seen = new Set<string>();
  for (const [i, q] of query.entries()) {
    // `q.arg in args` reaches inherited properties (`"toString"` would pass with an empty
    // `args: {}`), and the renderer would then emit a reference to `Object.prototype`'s
    // method instead of failing loudly. `Object.hasOwn` checks only args's own keys.
    const declared = Object.hasOwn(args, q.arg);
    if (!declared) {
      add({
        path: [...at, i, "arg"],
        message: `"${field}" entry ${JSON.stringify(q.name)} names arg ${JSON.stringify(q.arg)}, which the tool does not declare`,
      });
    }
    if (seen.has(q.name)) {
      add({
        path: [...at, i, "name"],
        message: `"${field}" declares ${JSON.stringify(q.name)} twice — the second would silently win`,
      });
    }
    seen.add(q.name);
    if (q.arg === absent) {
      add({
        path: [...at, i, "arg"],
        message:
          `"${field}" entry ${JSON.stringify(q.name)} sends ${JSON.stringify(q.arg)}, the arg this ` +
          "guard tests for absence — it is undefined on every request this guard makes",
      });
      continue;
    }

    // The checks in checkQueryEntryArg are skipped when the arg itself is undeclared — the
    // "does not declare" issue above already covers that case, and `arg.type`/`arg.default`
    // would have nothing real to report on.
    if (!declared) continue;
    checkQueryEntryArg(q, args[q.arg]!, [...at, i], add, field);
  }
}
