/** The fields a recognized registration yields, and the source columns they came from. */

import type { PathWhen, StaticPathStyle } from "../../../spec.ts";
import type { ArgFields, ArgGuard, SchemaShape } from "../args.ts";
import type { CliArgv, CliEnv } from "../cli.ts";
import type { WriteFields } from "../consent.ts";
import type { BasePrefix, QueryEntry } from "../query.ts";
import type { SearchToolFields } from "../search.ts";

/**
 * The inverse of src/emit/server/tools-hand.ts's renderTool — recovers one `reg(...)` call's
 * declared spec fields, including which of the two fetch helpers produced the call:
 * `jsonResult(await <helper>(<path>, ...))` for GET, `<helper>Send(<path>, <method>, <body>)`
 * for everything else. Reading the path argument without checking WHICH function produced it
 * used to derive a POST tool as a GET read tool — see `fetchCall`'s docstring.
 */
export type ToolFields = {
  name: string;
  description: string;
  args: Record<string, ArgFields>;
  /**
   * Omitted only for a stub (`impl: "stub"`) — `ToolSchema`'s own refine pins that pairing both
   * ways: `(t.impl === "stub") === (t.path === undefined)` (src/spec.ts). Every other shape this
   * deriver recognizes always sets it.
   */
  path?: string;
  /**
   * "stub" when the handler is the throwing placeholder `renderTool`'s `impl === "stub"` branch
   * writes, in either emitter (src/emit/server/tools-hand.ts, tools-rest.ts) —
   * `recognizeStubShape` in `stub-and-search.ts` (and tools-rest.ts's own use of `recognizeStubHandler`) is its
   * only source. Omitted for every
   * other tool kind, the same omit-the-default discipline `method` already uses below, so a
   * non-stub tool's derived spec is byte-unchanged by this field's existence.
   */
  impl?: "stub" | "cli";
  /** A `cli` tool's argv words and flags (server/cli.ts); omitted for every other kind. */
  command?: string[];
  flags?: QueryEntry[];
  /**
   * Omitted for GET, so ToolSchema's `.default("GET")` applies and a read connector's derived
   * spec is byte-unchanged by this field's existence. Two emitted shapes carry a method literal
   * and each has its own reader: the hand-rolled write helper's call site, read by `calls.ts`, and
   * the rest-kit registrar's arity-5 init callback `{ method: "POST", … }`, read by
   * `recognizeInitFn` (server/tools-rest.ts). This docstring named only the first, which was true
   * until that callback was recognized. Always omitted for a stub — ToolSchema's refine pins one
   * to `method: "GET"`, so there is nothing non-default to record.
   */
  method?: "POST" | "PUT" | "PATCH" | "DELETE";
  /**
   * The entries recovered from a query-branch handler (see server/query.ts). Omitted for every
   * other handler shape, so a tool with none is byte-unchanged by this field's existence — the
   * same reason `method` is omitted for GET. It lives on the shared `ToolFields` rather than on
   * tools-rest.ts's own result because `renderQueryLines` writes one statement shape for both
   * styles, parameterised only by the handler's parameter name.
   */
  query?: QueryEntry[];
  /**
   * The guard ladder recovered from a conditional-endpoint handler (see
   * server/conditional-path.ts). Omitted for every other handler shape, so a tool with no ladder
   * is byte-unchanged by this field's existence — the same reason `method` is omitted for GET.
   *
   * Never set beside `query`: ToolSchema refuses that pairing outright (src/spec.ts), and the two
   * recognizers are disjoint by construction anyway — a ladder's tail is a bare `return`, the
   * query branch's is the `new URL(...)` trio.
   */
  pathWhen?: PathWhen[];
  /**
   * The `arg name -> API field name` mapping, recovered ONLY when the observed JSON body differs
   * from what `renderBodyExpr`'s default would have produced — see server/body.ts's header.
   * Omitted otherwise, so a tool whose body IS the default is byte-unchanged by this field's
   * existence, the same reason `method` is omitted for GET.
   */
  body?: Record<string, string>;
} & Partial<WriteFields>;

/**
 * The connector-wide `handlerStyle` recovered from the SET of recognized tools, not from any
 * one of them — `handlerStyle` is a top-level `ConnectorSpec` field
 * (`z.enum(["concise","block"]).default("concise")`, src/spec.ts), not a per-tool one.
 *
 * The result of one tool's recognition, before that aggregation: whether its handler was a
 * block body, and — only meaningful when it was — whether that block contained any hoisted
 * consts. `staticStyle`/`schemaShape` are the same per-tool evidence for the other two
 * connector-wide style votes (index.ts's `voteStaticPathStyle`/`voteArgsSchemaStyle`) — carried
 * here rather than folded into `fields`, because neither belongs on a TOOL in the derived spec:
 * both are `ConnectorSpecSchema`/`FetchHelperSchema` fields, and `ToolSchema` is a
 * `strictObject` that would reject them.
 *
 * `votesHandlerStyle` is false for the four shapes whose handler form the emitter FORCES,
 * independently of `spec.handlerStyle`, and which therefore carry no evidence for the vote below
 * — counting any of them would force `handlerStyle: "block"` on connectors that never declared
 * it, regardless of what their OTHER tools show. This list is the authority the individual
 * recognizers cite, so a new forced-block shape belongs here in the same change that adds it:
 *
 *   - a search tool: `renderSearchTool` always writes a hoist-free block;
 *   - a query tool: `renderTool`'s `if (query !== undefined)` branch returns its block form
 *     BEFORE the `used.size === 0 && guards.length === 0 && spec.handlerStyle === "concise"` test
 *     is ever reached (src/emit/server/tools-hand.ts), so a query tool with no hoists is a block a
 *     "concise" connector emits too;
 *   - a stub tool: `renderTool`'s `if (tool.impl === "stub")` branch returns its block form even
 *     earlier still — before the schema-and-path machinery both the query branch and the plain
 *     form share is ever reached — so a stub is a block every connector emits, "concise" or not;
 *   - a `pathWhen` tool: the `guards.length === 0` conjunct in that same test fails, so a guard
 *     ladder is a block whatever the connector declared — a ladder is statements and cannot be
 *     written as an expression body at all. `recognizeConditionalTool`'s own docstring carries the
 *     rest of the reasoning, including what counting it would do to a connector that pairs one
 *     concise tool with one guarded one.
 *   - a write tool on the servers target: the `writeConfig === undefined` conjunct fails, because
 *     the one-liner has no slot for the consent config — see `recognizeWriteShape`.
 *
 * `basePrefix` is set only for a query tool, whose `new URL(...)` was rendered with the fetch
 * helper's base spliced in ahead of the path. It is not a spec field — it is a fact about this
 * module that only the assembly can check, against the fetch helper recognized separately from
 * the same file. See `BasePrefix`.
 */
export type ToolShape = {
  fields: ToolFields | SearchToolFields;
  isBlock: boolean;
  hasHoists: boolean;
  votesHandlerStyle: boolean;
  staticStyle?: StaticPathStyle;
  schemaShape: SchemaShape;
  basePrefix?: BasePrefix;
  /**
   * A `cli` tool's evidence about the connector's `cli` block, which only the assembly can hold
   * against the runner it recognized: the runner a read called, a write's own argv and env, and
   * the argument guard its schema used.
   */
  cli?: CliEvidence;
  /** Per `pathWhen` guard: the prefix its query path still carries — see `ConditionalPath`. */
  guardPrefixes?: (BasePrefix | undefined)[];
  /** A write tool's call order — see `SendForm`. */
  sendForm?: SendForm;
};

/** `handlerStyle` omitted lets ConnectorSpecSchema's `.default("concise")` apply. `staticPathStyles`/
 * `schemaShapes` are the per-tool style evidence index.ts's two votes consume. */
export type ToolsResult = {
  tools: (ToolFields | SearchToolFields)[];
  handlerStyle?: "block";
  staticPathStyles: readonly (StaticPathStyle | undefined)[];
  schemaShapes: readonly SchemaShape[];
  /**
   * Parallel to `tools`, and `undefined` for every tool that is not a query tool — the same
   * per-index shape `staticPathStyles` uses, and the same field tools-rest.ts's `RestToolsResult`
   * carries. The caller reads it alongside `tools[i]`, which is what lets a `literal` prefix's
   * base be taken off that tool's own path; see `BasePrefix`.
   */
  basePrefixes: readonly (BasePrefix | undefined)[];
  /**
   * Parallel to `tools`: for a tool with `pathWhen`, one entry per guard, set where that guard
   * builds its own query URL and its path therefore still carries the base prefix. Absent when no
   * tool has such a guard, so every other result is what it always was.
   */
  guardPrefixes?: readonly ((BasePrefix | undefined)[] | undefined)[];
  /** Every `cli` tool's evidence, in tool order — see `CliEvidence`. */
  cliEvidence?: readonly CliEvidence[];
  /** Every write call's form, deduplicated; absent when no tool calls the write helper. */
  sendForms?: readonly SendForm[];
};

/** What one `cli` tool says about the connector's `cli` block — see `ToolShape.cli`. */
export type CliEvidence = {
  readonly runner?: string;
  readonly write?: { readonly argv: CliArgv; readonly env: CliEnv };
  readonly guard?: ArgGuard;
};

/** The per-tool evidence `toolColumns` reads — the part both styles' shapes have in common. */
type ColumnSource<F> = {
  readonly fields: F;
  readonly staticStyle?: StaticPathStyle;
  readonly schemaShape: SchemaShape;
  readonly basePrefix?: BasePrefix;
  readonly guardPrefixes?: (BasePrefix | undefined)[];
};

/**
 * A recognizer's shapes as the parallel columns its result carries — `tools[i]`,
 * `staticPathStyles[i]`, `schemaShapes[i]` and `basePrefixes[i]` all describe tool i. Both
 * registration styles return these four (`ToolsResult` here, tools-rest.ts's `RestToolsResult`)
 * and index.ts reads them from either the same way: `finalizeTools` votes over the two style
 * columns and `rebaseQueryTools` reads the prefix column beside the tools. So they are built in one
 * place for both recognizers, and only what one style alone carries — `handlerStyle`, here — is
 * added by its caller.
 */
export function toolColumns<F>(shapes: readonly ColumnSource<F>[]): {
  tools: F[];
  staticPathStyles: (StaticPathStyle | undefined)[];
  schemaShapes: SchemaShape[];
  basePrefixes: (BasePrefix | undefined)[];
  guardPrefixes?: ((BasePrefix | undefined)[] | undefined)[];
} {
  return {
    tools: shapes.map((s) => s.fields),
    staticPathStyles: shapes.map((s) => s.staticStyle),
    schemaShapes: shapes.map((s) => s.schemaShape),
    basePrefixes: shapes.map((s) => s.basePrefix),
    ...(shapes.some((s) => s.guardPrefixes !== undefined)
      ? { guardPrefixes: shapes.map((s) => s.guardPrefixes) }
      : {}),
  };
}

/**
 * Which write helper a write call is written for: the hand-written `<local>Send(path, "METHOD",
 * JSON.stringify(body))`, or the shared JSON sender's `<local>Send("METHOD", path, body)` (src/emit/
 * server/fetch-helper.ts's `renderJsonApiHelpers`). Both typecheck against either helper — the two
 * leading arguments are strings — so the assembly holds every call to the helper form the module
 * declares rather than trusting the order alone.
 */
export type SendForm = "legacy" | "json-api";
