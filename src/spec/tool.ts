/** One entry of `tools`, and the rules that depend on its kind. */

import { z } from "zod";
import { ArgSchema } from "./args.ts";
import { CliCommandSchema, checkCliTool } from "./cli.ts";
import { identifierField } from "./identifiers.ts";
import { checkPathWhen, PathWhenSchema } from "./path-when.ts";
import {
  type AddQueryIssue,
  checkQueryEntries,
  checkQueryPathPrefix,
  QueryParamSchema,
} from "./query.ts";
import { rawSplicedString } from "./raw-splice.ts";
import { SearchFilterSchema } from "./search-filter.ts";
import { checkWriteSafety, MUTATION_ID, SCOPE_KIND, SCOPE_KIND_MESSAGE } from "./write-safety.ts";

export const ToolSchema = z
  .strictObject({
    /**
     * Quoted almost everywhere it is emitted — and raw in one place, which is the whole reason
     * it is guarded: `renderMapping` (src/emit/wiring.ts) writes it into the `/** … *\/`
     * docstring of the generated `<name>-mapping.ts`, where a name ending in `_list` and
     * containing a block-comment terminator closes the docstring early and everything after it
     * is emitted as statements.
     */
    name: rawSplicedString(
      "tools[].name",
      "the Gateway wiring mapping stub's block comment",
      undefined,
    ),
    description: z.string().min(1),
    /**
     * An argument key reaches a declaration position only when the argument is HOISTED —
     * `claimHoistedArgs` (src/validate.ts) resolves the hoisted name as `arg.local ?? argName`,
     * so a key with a `default` or of type `"boolean"` becomes `const <key> = …`. Measured:
     * `{ "class": { "type": "string" } }` emits clean, `{ "class": { "type": "boolean" } }` is a
     * Biome parse error.
     *
     * The rule is applied FLAT anyway, which over-rejects the non-hoisted case on purpose. A
     * conditional rule would mean adding `"default": 1` to an argument that already validated
     * flips the whole spec to invalid — the argument `RESERVED_IDENTIFIERS` (src/validate.ts)
     * makes for itself three separate times, and it is stronger here, because the field that
     * would decide validity sits inside the same object as the name being judged.
     */
    args: z
      .record(
        identifierField(
          "argument name must be a valid JS identifier",
          "Rename the argument. Where the API spells the parameter this way, the wire spelling " +
            'is carried separately — by a "query" entry\'s "name", or by "body", which maps an ' +
            "argument key to the field name the request actually sends.",
        ),
        ArgSchema,
      )
      .default({}),
    /**
     * `renderPath` (src/emit/server/path-template.ts) splices every literal segment into a
     * template literal, escaping a backslash and a backtick as it goes — so those two are
     * neutralised at the splice site and this guard is the second line rather than the only
     * one. It is applied anyway, on `RAW_SPLICE_TERMINATORS`'s stated rule: the terminator set
     * belongs to the field, and the block-comment terminator is neutralised nowhere. A path is
     * the one carrier whose `${…}` is a documented DSL, so `parsePathTemplate` keeps that half
     * — see `SpliceInterpolation`.
     *
     * No `.min(1)` here, deliberately: `path` was `z.string().optional()` and an empty path is
     * already rejected by the checks that read it (a query tool's leading-`/` rule), so adding
     * one would move where an existing rejection comes from without changing what is accepted.
     */
    path: rawSplicedString(
      "tools[].path",
      "the fetch helper's path argument template literal",
      "path-template",
      true,
    ).optional(),
    query: z
      .array(QueryParamSchema)
      .min(1, "a query must declare at least one parameter")
      .optional(),
    /**
     * Guards evaluated in order before `path`, each selecting a different endpoint when its
     * named argument is absent. `path` remains the final unguarded return, so a spec without
     * `pathWhen` is unchanged in meaning and in emitted bytes.
     */
    pathWhen: z
      .array(PathWhenSchema)
      .min(1, "a pathWhen must declare at least one guard")
      .optional(),
    // "get" is the Stage A spelling. It became wrong the moment `method` existed, but
    // 0.2.2 is published, so it is normalised rather than rejected.
    impl: z
      .enum(["rest", "get", "stub", "search", "cli"])
      .default("rest")
      .transform((v) => (v === "get" ? "rest" : v)),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
    /**
     * The author's declaration of intent, deliberately NOT derived from `method`.
     * Measured against the 94 connectors, method-derived HITL matches only 62 — dagster
     * POSTs GraphQL queries, ramp and wiz POST to exchange tokens.
     */
    effect: z.enum(["read", "write", "delete"]).default("read"),
    /**
     * The mutation this tool performs, as a dotted `<kind>.<verb>` id (`item.create`). Required
     * on a write or delete tool and refused on a read tool — see `checkWriteSafety`. The pattern
     * is the one the Nimbus gateway's write rows use for their mutation ids, so an id written
     * here needs no translation when the connector is registered.
     */
    mutates: z
      .string()
      .regex(
        MUTATION_ID,
        '"mutates" must be a dotted lowercase id such as "item.create" — at least two ' +
          "segments, each starting with a letter and using only a-z, 0-9 and _",
      )
      .optional(),
    /**
     * Whether the mutation can be undone from a captured before-state. `false` means it cannot,
     * and then `preState` is required: an unrecoverable write must say how its prior state is
     * read, or the owner is asked to approve a change nothing can restore.
     */
    recoverable: z.boolean().optional(),
    /** Which declared scope kind the write touches, and the string argument that names it. */
    scopeTarget: z
      .strictObject({
        kind: z.string().regex(SCOPE_KIND, SCOPE_KIND_MESSAGE),
        arg: z.string().min(1),
      })
      .optional(),
    /**
     * How the tool's prior state is read before it runs: a GET path, in the same template
     * language as `path`. Required when `recoverable` is `false`, refused when it is `true` —
     * a recoverable write has no use for one, and an accepted field nothing reads is the
     * "accepted then discarded" failure this schema refuses elsewhere.
     */
    preState: z
      .strictObject({
        path: rawSplicedString(
          "tools[].preState.path",
          "the before-state read's path template literal",
          "path-template",
        ).optional(),
        /**
         * A `cli` tool's before-state read: a command run through the connector's JSON runner,
         * in the same element language as `command`. Exactly one of `path` and `command`.
         */
        command: CliCommandSchema.optional(),
      })
      .refine((p) => (p.path === undefined) !== (p.command === undefined), {
        message: '"preState" declares exactly one of "path" (a GET) and "command" (a "cli" read)',
      })
      .optional(),
    /**
     * A `cli` tool's argv after the connector's `cli.command`: literal words, and whole
     * `${arg.X}` elements for positional arguments. See `cliArgRef`.
     */
    command: CliCommandSchema.optional(),
    /**
     * A `cli` tool's optional arguments, each passed as `<name> <value>` — the entry shape and
     * every rule of `query`, with the flag as `name`.
     */
    flags: z.array(QueryParamSchema).min(1, "flags must declare at least one entry").optional(),
    /** arg name -> API field name. Omitted means "the args object is the body". */
    body: z.record(z.string().min(1), z.string().min(1)).optional(),
    /**
     * Property plucked from the response envelope. Omitted means the response IS the array.
     *
     * An identifier, not a free string, because `renderSearchTool` (src/emit/server/search.ts)
     * splices it into three code positions in one line — `const <rows> = (root as { <rows>?:
     * unknown[] } | null)?.<rows>;`. An ordinary envelope key like `data-items` emits
     * `const data-items = …`, which fails as a Biome PARSE error against the generator's own
     * output rather than as a named spec error. `validateSpec` then checks it against every
     * claimed name — see `checkRowsIdentifier` there for why it is checked and not claimed.
     */
    rows: identifierField().optional(),
    /** Per-connector result cap. Corpus: 100 ×24, 200 ×12, 2000 ×2, 50 ×1. */
    maxLimit: z.number().int().positive().default(100),
    filter: SearchFilterSchema.optional(),
  })
  .refine((t) => t.impl === "cli" || (t.impl === "stub") === (t.path === undefined), {
    message:
      '"path" is required when "impl" is not "stub", and must be omitted when "impl" is "stub" ' +
      '— "impl" and "path" disagree',
  })
  .refine((t) => !(t.impl === "stub" && (t.method !== "GET" || t.body !== undefined)), {
    message: 'a "stub" tool issues no request, so "method" and "body" have nothing to describe',
  })
  .refine(
    (t) => !(t.method === "GET" && t.effect !== "read" && t.impl !== "stub" && t.impl !== "cli"),
    {
      message:
        'a GET tool cannot have effect "write" or "delete" — a REST GET that mutates is a bug, ' +
        "not a design. Set the method the API actually requires.",
    },
  )
  .refine((t) => !(t.body !== undefined && t.method === "GET"), {
    message: '"body" requires a non-GET "method"',
  })
  // superRefine only, deliberately: a parallel .refine asserting the same condition would
  // fire alongside this one with a vaguer message, and the test asserts the offending key
  // name appears in the error. One check, one message, naming the key that is wrong.
  .superRefine((t, ctx) => {
    if (t.body === undefined) return;
    for (const k of Object.keys(t.body)) {
      if (!(k in t.args)) {
        ctx.addIssue({ code: "custom", message: `"body" key "${k}" is not a declared arg` });
      }
    }
  })
  .superRefine(checkWriteSafety)
  .refine((t) => (t.impl === "search") === (t.filter !== undefined), {
    message:
      '"filter" is required when "impl" is "search", and is not valid on any other tool kind',
  })
  .refine((t) => !(t.impl === "search" && (t.method !== "GET" || t.body !== undefined)), {
    message: 'a "search" tool issues a GET, so "method" and "body" have nothing to describe',
  })
  .refine((t) => !(t.impl === "search" && t.effect !== "read"), {
    message:
      'a "search" tool cannot mutate — "effect" must be "read". Unlike a stub, it stands in ' +
      "for nothing that will later write.",
  })
  .refine((t) => t.impl === "search" || (t.rows === undefined && t.maxLimit === 100), {
    message: '"rows" and "maxLimit" are only valid on a tool with "impl": "search"',
  })
  .refine((t) => !(t.impl === "stub" && t.query !== undefined), {
    message: 'a "stub" tool issues no request, so "query" has nothing to describe',
  })
  // renderSearchTool (src/emit/server/tools-hand.ts) returns early for impl === "search" and
  // never reads t.query — accepted at parse time and then silently discarded at emit time,
  // the exact "accepted then discarded" failure this project has already fixed once (see
  // the omitWhen/needsExtractor checks above). rest-kit tools cannot be impl: "search" at
  // all (the schema's own rest-kit refine above rejects it), so this only ever fires for
  // hand-rolled or read-only-kit.
  .refine((t) => !(t.impl === "search" && t.query !== undefined), {
    message:
      'a "search" tool builds its query string from "filter", so "query" has nothing to describe',
  })
  .refine((t) => !(t.query !== undefined && (t.path ?? "").includes("?")), {
    message:
      '"query" and a "?" inside "path" both write the query string — use one. A tool that ' +
      'needs "query" moves its whole query string there.',
  })
  .superRefine((t, ctx) => {
    const add: AddQueryIssue = ({ path, message }) =>
      ctx.addIssue({ code: "custom", path, message });

    checkCliTool(t, add);
    checkPathWhen(t, add);

    if (t.query === undefined) return;

    checkQueryPathPrefix(t.name, t.path, add);
    checkQueryEntries(t.query, t.args, ["query"], add);
  });
export type ToolSpec = z.infer<typeof ToolSchema>;
