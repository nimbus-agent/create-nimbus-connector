import type { PathWhen, StaticPathStyle } from "../../spec.ts";
import type { AstNode } from "../ast.ts";
import type { ClaimSet } from "../claims.ts";
import {
  type Arrow,
  arrowFn,
  awaited,
  blockBody,
  callArgs,
  calleeOf,
  callTo,
  expressionOf,
  identName,
  isIdent,
  newOf,
  stringLit,
  throwArgument,
} from "../read.ts";
import {
  type ArgFields,
  type ArgGuard,
  recognizeArgs,
  type SchemaShape,
  schemaShapeOf,
} from "./args.ts";
import { type BodyTool, recognizeBodyExpr } from "./body.ts";
import { type CliArgv, type CliEnv, recognizeCliHandler } from "./cli.ts";
import { type QueryRunReader, recognizeConditionalPath } from "./conditional-path.ts";
import {
  combineStaticStyles,
  recognizeWriteConfig,
  WRITE_REGISTRAR,
  type WriteFields,
} from "./consent.ts";
import { mergeHoistedArgs, recognizeHoistedBlock, splitHoists } from "./hoists.ts";
import { type PathLocal, recognizePath } from "./path-template.ts";
import {
  type BasePrefix,
  PATH_LOCAL,
  type QueryEntry,
  type QueryTail,
  recognizeQueryBlock,
  recognizeQueryRun,
} from "./query.ts";
import {
  type RegCallParts,
  recognizeSearchTool,
  regCallParts,
  type SearchToolFields,
} from "./search.ts";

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
   * `recognizeStubShape` below (and tools-rest.ts's own use of `recognizeStubHandler`) is its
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
   * and each has its own reader: the hand-rolled write helper's call site, read by this file, and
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
type ToolShape = {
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

function isRegCall(node: AstNode): AstNode | undefined {
  const call = expressionOf(node);
  return isIdent(calleeOf(call), "reg") ? call : undefined;
}

/**
 * `registerWriteTool(name, config, description, schema, handler)` -> the config, and the other four
 * arguments as the `reg(...)` call they would be without it: `registrationHead` writes the config
 * SECOND, and nothing else about the registration differs.
 */
type WriteCall = { readonly config: AstNode; readonly parts: RegCallParts };

function writeCall(node: AstNode): WriteCall | undefined {
  const call = expressionOf(node);
  if (!isIdent(calleeOf(call), WRITE_REGISTRAR)) return undefined;
  const args = callArgs(call);
  if (args?.length !== 5) return undefined;
  const [nameNode, config, descriptionNode, schemaNode, handlerNode] = args as [
    AstNode,
    AstNode,
    AstNode,
    AstNode,
    AstNode,
  ];
  const name = stringLit(nameNode);
  const description = stringLit(descriptionNode);
  if (name === undefined || description === undefined) return undefined;
  return { config, parts: { name, description, schemaNode, handlerNode } };
}

/**
 * One registration's shape. A `registerWriteTool(...)` call goes through
 * {@link recognizeWriteShape}; a `reg(...)` call is tried, in this order, as a plain form, a
 * search tool, then a stub — the first that recognizes it wins.
 */
function recognizeRegShape(
  call: AstNode | undefined,
  write: WriteCall | undefined,
  helperLocal: string,
  cliRunner: string | undefined,
  form?: SendForm,
): ToolShape | undefined {
  if (write !== undefined) return recognizeWriteShape(write, helperLocal, cliRunner, form);
  if (call === undefined) return undefined;
  const parts = regCallParts(call);
  if (parts === undefined) return recognizeSearchShape(call, helperLocal);
  return (
    recognizeOne(parts, helperLocal, form) ??
    recognizeSearchShape(call, helperLocal) ??
    recognizeCliShape(parts) ??
    recognizeStubShape(parts)
  );
}

/**
 * A `cli` tool's registration (src/emit/server/cli.ts's `renderCliTool`): its schema, its handler
 * read by server/cli.ts, and — for a write — its consent config, whose before-state is read
 * through the module's runner. Always a block, and no evidence for `handlerStyle`: the emitter
 * writes the block whatever that field says.
 */
function recognizeCliShape(
  parts: RegCallParts,
  write?: { readonly config: AstNode; readonly runner: string | undefined },
): ToolShape | undefined {
  const argsResult = recognizeArgs(parts.schemaNode, true);
  if (argsResult === undefined) return undefined;
  const handler = recognizeCliHandler(parts.handlerNode, argsResult.args, write !== undefined);
  if (handler === undefined) return undefined;
  let fields: ToolFields = {
    name: parts.name,
    description: parts.description,
    args: handler.args,
    impl: "cli",
    command: handler.command,
    ...(handler.flags === undefined ? {} : { flags: handler.flags }),
  };
  if (write !== undefined) {
    const config = recognizeWriteConfig(write.config, fields, {
      kind: "cli",
      runner: write.runner,
    });
    if (config === undefined) return undefined;
    fields = { ...fields, args: config.args, ...config.fields };
  }
  return {
    fields,
    isBlock: true,
    hasHoists: Object.values(handler.args).some((a) => a.default !== undefined),
    votesHandlerStyle: false,
    schemaShape: schemaShapeOf(argsResult),
    cli: {
      ...(handler.runner === undefined ? {} : { runner: handler.runner }),
      ...(handler.write === undefined ? {} : { write: handler.write }),
      ...(argsResult.guard === undefined ? {} : { guard: argsResult.guard }),
    },
  };
}

/**
 * A `registerWriteTool(...)` registration: its handler read by the same recognizers a `reg(...)`
 * call goes through — the plain forms, the guard ladder, the query branch, the stub — and its
 * config by server/consent.ts, against the args the handler yielded.
 *
 * Never the concise one-liner: `renderTool` gives a write tool the block form whatever
 * `handlerStyle` says, since the one-liner has no slot for a config. For the same reason a write
 * tool carries no `handlerStyle` evidence, and is one of the forced-block shapes `ToolShape`'s
 * docstring lists.
 */
function recognizeWriteShape(
  write: WriteCall,
  helperLocal: string,
  cliRunner: string | undefined,
  form?: SendForm,
): ToolShape | undefined {
  const cli = recognizeCliShape(write.parts, { config: write.config, runner: cliRunner });
  if (cli !== undefined) return cli;
  const inner = recognizeOne(write.parts, helperLocal, form) ?? recognizeStubShape(write.parts);
  if (!inner?.isBlock) return undefined;
  const fields = inner.fields as ToolFields;
  const config = recognizeWriteConfig(write.config, fields, { kind: "helper", local: helperLocal });
  if (config === undefined) return undefined;
  const style = combineStaticStyles(inner.staticStyle, config.staticStyle);
  if (!style.ok) return undefined;
  return {
    ...inner,
    fields: { ...fields, args: config.args, ...config.fields },
    votesHandlerStyle: false,
    ...(style.value === undefined ? {} : { staticStyle: style.value }),
  };
}

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

/**
 * Which write helper a write call is written for: the hand-written `<local>Send(path, "METHOD",
 * JSON.stringify(body))`, or the shared JSON sender's `<local>Send("METHOD", path, body)` (src/emit/
 * server/fetch-helper.ts's `renderJsonApiHelpers`). Both typecheck against either helper — the two
 * leading arguments are strings — so the assembly holds every call to the helper form the module
 * declares rather than trusting the order alone.
 */
export type SendForm = "legacy" | "json-api";

type FetchCall = {
  path: AstNode;
  method?: "POST" | "PUT" | "PATCH" | "DELETE";
  /**
   * The write helper's third argument, handed back UNREAD — `renderBodyExpr`'s output, or the
   * literal `undefined` for a tool that sends no body. Absent for the read helper's one-argument
   * call. Read by `readBody` below rather than here, for the same reason `QueryBlock.returned` is
   * handed back unread: interpreting it needs the tool's merged args, path and query, none of
   * which exist yet at this point.
   */
  bodyNode?: AstNode;
  /** Set exactly when `method` is: the write helper's argument order — see `SendForm`. */
  sendForm?: SendForm;
};

/**
 * The write helper's argument order. The shared sender takes the method first. A leading method
 * name says which order the call is in — unless the path is one too (`path: "POST"` is a valid
 * spec), when only the module's own helper form (`form`) can say. Inferring rather than imposing
 * it otherwise is what lets the assembly name a call in the other helper's order
 * (`fetch-helper:send-form-mismatch`).
 */
function inferSendForm(args: readonly AstNode[], form: SendForm | undefined): SendForm {
  const isMethod = (node: AstNode | undefined) =>
    node !== undefined && WRITE_METHODS.has(stringLit(node) ?? "");
  if (isMethod(args[0]) && isMethod(args[1]) && form !== undefined) return form;
  return isMethod(args[0]) ? "json-api" : "legacy";
}

/** The write helper call `<local>Send(...)`; `undefined` unless it has three arguments and a write method. */
function sendCall(args: readonly AstNode[], form: SendForm | undefined): FetchCall | undefined {
  if (args.length !== 3 || args[0] === undefined || args[1] === undefined) return undefined;
  if (args[2] === undefined) return undefined;
  const sendForm = inferSendForm(args, form);
  const [pathNode, methodNode] = sendForm === "json-api" ? [args[1], args[0]] : [args[0], args[1]];
  const method = stringLit(methodNode);
  if (method === undefined || !WRITE_METHODS.has(method)) return undefined;
  return {
    path: pathNode,
    method: method as "POST" | "PUT" | "PATCH" | "DELETE",
    bodyNode: args[2],
    sendForm,
  };
}

/**
 * The read helper `<local>(path)` or the write helper `<local>Send(path, "METHOD", body)`, and
 * NOTHING else. Reading args[0] without checking the callee derived a POST tool as a GET read
 * tool — losing method, effect and therefore the manifest's hitlRequired — which is a wrong
 * artifact rather than a byte mismatch, and invisible to the totality rule because the statement
 * was claimed, just claimed wrongly. deriveRestKitSpec already performs the equivalent refusal.
 */
function fetchCall(call: AstNode, helperLocal: string, form?: SendForm): FetchCall | undefined {
  const callee = calleeOf(call);
  const args = callArgs(call);
  if (args === undefined) return undefined;

  if (isIdent(callee, helperLocal)) {
    return args.length === 1 && args[0] !== undefined ? { path: args[0] } : undefined;
  }
  if (isIdent(callee, `${helperLocal}Send`)) return sendCall(args, form);
  return undefined;
}

/**
 * The `body` half of one recognized tool: `{}` when there is nothing to record, `{ body: … }`
 * when the observed literal differs from `renderBodyExpr`'s default, `undefined` to refuse the
 * tool. Spread straight into `ToolFields`.
 *
 * `bodyNode` is absent exactly when the call went through the READ helper, which takes only a
 * path — so a call with no body argument that nonetheless recovered a `method` is a shape
 * `renderTool` cannot write (`callPath` picks the helper FROM the method) and is refused rather
 * than read as a bodyless write.
 *
 * `hoistsInScope` is `true` for every caller here: `renderTool` (src/emit/server/tools-hand.ts)
 * builds the body inside the same handler block as the hoists and passes the full
 * `hoistedLocals(tool.args)` map, so a defaulted arg always reaches the body through its hoisted
 * const. The caller that passes `false` is `recognizeInitFn` (server/tools-rest.ts), reading the
 * rest-kit registrar's arity-5 init callback, whose body is built outside any hoist block.
 */
function readBody(
  bodyNode: AstNode | undefined,
  tool: BodyTool,
  sendForm: SendForm | undefined,
): { body?: Record<string, string> } | undefined {
  if (bodyNode === undefined) return tool.method === "GET" ? {} : undefined;
  // The shared sender stringifies the body itself, so its call passes the object bare.
  return recognizeBodyExpr(bodyNode, tool, true, sendForm === "json-api" ? "value" : "string");
}

function awaitedCall(node: AstNode | undefined): AstNode | undefined {
  const call = awaited(node);
  return call?.type === "CallExpression" ? call : undefined;
}

/** `jsonResult(await helper(path, ...))` -> the awaited call. */
function jsonResultCall(node: AstNode | undefined): AstNode | undefined {
  const args = callTo(node, "jsonResult", 1);
  return args === undefined ? undefined : awaitedCall(args[0]);
}

/**
 * `jsonResult(await <helper|helperSend>(...))` -> its path ARGUMENT, unread, and the method.
 *
 * Split out from `pathFromJsonResult` below for the query branch, whose path argument is the bare
 * `path` binding its own tail declares rather than a path expression `recognizePath` could read.
 * One reader for both, not two: reading args[0] without checking the callee is what derived a
 * POST tool as a GET read tool once already (see `fetchCall`), and a query tool routes through
 * the same two helpers a plain tool does — `renderTool` substitutes only the path, keeping the
 * method's choice of helper (src/emit/server/tools-hand.ts's `callPath`).
 */
function fetchFromJsonResult(
  node: AstNode | undefined,
  helperLocal: string,
  form?: SendForm,
): FetchCall | undefined {
  const helperCall = jsonResultCall(node);
  return helperCall === undefined ? undefined : fetchCall(helperCall, helperLocal, form);
}

/**
 * The declared path, its static-path-style evidence, and the method and unread body argument
 * recovered from `jsonResult(await <helper|helperSend>(...))`.
 *
 * Exported for test/derive/conditional-path.test.ts, which drives `recognizeConditionalPath` with
 * the REAL return-shape reader rather than a stand-in — a stand-in would be a second definition of
 * the shape this one already owns, free to accept what this one rejects, which is exactly the
 * drift `hoists.ts` was extracted to stop. The precedent is `namedRegistrarBody`: exported to be
 * read by something outside this file, not because anything else here needs it.
 */
export function pathFromJsonResult(
  node: AstNode | undefined,
  locals: ReadonlyMap<string, PathLocal>,
  helperLocal: string,
  form?: SendForm,
):
  | {
      path: string;
      staticStyle?: StaticPathStyle;
      method?: "POST" | "PUT" | "PATCH" | "DELETE";
      bodyNode?: AstNode;
      sendForm?: SendForm;
    }
  | undefined {
  const fetched = fetchFromJsonResult(node, helperLocal, form);
  if (fetched === undefined) return undefined;
  const recognized = recognizePath(fetched.path, locals);
  if (recognized === undefined) return undefined;
  return {
    path: recognized.path,
    ...(recognized.staticStyle === undefined ? {} : { staticStyle: recognized.staticStyle }),
    ...(fetched.method === undefined ? {} : { method: fetched.method }),
    ...(fetched.bodyNode === undefined ? {} : { bodyNode: fetched.bodyNode }),
    ...(fetched.sendForm === undefined ? {} : { sendForm: fetched.sendForm }),
  };
}

/** What `recognizeQueryTool` needs from the `reg()` call its caller has already read. */
type RegPreamble = {
  readonly name: string;
  readonly description: string;
  readonly args: Readonly<Record<string, ArgFields>>;
  readonly schemaShape: ToolShape["schemaShape"];
};

/**
 * The query branch — `renderTool`'s `if (query !== undefined)` block (src/emit/server/
 * tools-hand.ts). Tried only once the plain hoists-then-return reader has refused, exactly as
 * tools-rest.ts's `recognizeOneCall` orders the same pair: the two are disjoint by construction
 * (that reader requires exactly one statement after the hoists, this one at least four).
 *
 * Its own function because it is disjoint from the other two forms by that same construction, and
 * inline it was the only part of `recognizeOne` whose guards sat a level deep.
 *
 * `staticStyle` is deliberately absent from what this returns — see `QueryBlock`'s docstring for
 * why a query tool carries no evidence of the connector's `staticPathStyle` at all.
 */
/**
 * The query run a hand-rolled module writes, decided by its fetch helper: the shared JSON client's
 * relative `URLSearchParams` run, or the hand-written helpers' absolute `new URL` one. Named by the
 * module's form rather than tried in turn, so neither run is read in a module whose helper the
 * emitter would have given the other.
 */
function queryTail(form: SendForm | undefined): QueryTail {
  return form === "json-api" ? "search" : "binds-path";
}

function recognizeQueryTool(
  arrow: Arrow,
  helperLocal: string,
  preamble: RegPreamble,
  form?: SendForm,
): ToolShape | undefined {
  const param = arrow.params.length === 1 ? identName(arrow.params[0]) : undefined;
  const query = recognizeQueryBlock(arrow.body, preamble.args, queryTail(form), param);
  if (query?.returned === undefined) return undefined;

  // The tail's `return` is read by the SAME reader the two non-query forms use, so a non-GET
  // query tool recovers its `method` — and therefore its effect and the manifest's
  // hitlRequired — exactly as a non-GET plain tool does. Its path argument must be the binding
  // the tail's own `const path` declares, not merely any identifier: `renderTool` substitutes
  // the literal `"path"` for the inline path expression (`callPath`), so a call fetching
  // anything else is a shape it cannot write.
  const fetched = fetchFromJsonResult(query.returned, helperLocal, form);
  if (fetched === undefined || !isIdent(fetched.path, PATH_LOCAL)) return undefined;

  const queryArgs = mergeHoistedArgs(preamble.args, query.hoistMeta);
  if (queryArgs === undefined) return undefined;

  // `query.path` still carries the fetch helper's base prefix here (rebaseQueryTools, in
  // src/derive/index.ts, takes it off later) — harmless for the default body's exclusion set,
  // which reads only the path's ARG placeholders, and `defaultBodyArgs` refuses rather than
  // throws on a prefix that will not parse.
  const readBodyResult = readBody(
    fetched.bodyNode,
    { args: queryArgs, path: query.path, query: query.query, method: fetched.method ?? "GET" },
    fetched.sendForm,
  );
  if (readBodyResult === undefined) return undefined;

  return {
    fields: {
      name: preamble.name,
      description: preamble.description,
      args: queryArgs,
      path: query.path,
      ...(fetched.method === undefined ? {} : { method: fetched.method }),
      query: query.query,
      ...readBodyResult,
    },
    isBlock: true,
    hasHoists: query.hoistMeta.size > 0,
    votesHandlerStyle: false,
    schemaShape: preamble.schemaShape,
    basePrefix: query.basePrefix,
    ...(fetched.sendForm === undefined ? {} : { sendForm: fetched.sendForm }),
  };
}

/**
 * The conditional-endpoint branch — `renderTool`'s guard ladder (src/emit/server/tools-hand.ts).
 * Tried before the plain hoists-then-return reader, the same ordering `recognizeQueryTool` gets
 * for its own disjoint shape: `recognizeHoistedBlock` would refuse a ladder anyway (its tail is
 * more than one statement), so trying this first only keeps the two refusals from being reported
 * as each other's.
 *
 * `votesHandlerStyle: false`, and it is load-bearing rather than incidental. `renderTool` returns
 * the block form for a guarded tool regardless of `spec.handlerStyle` — the concise form is gated
 * on `used.size === 0 && guards.length === 0 && spec.handlerStyle === "concise"` — so a guarded
 * tool with no hoists is a block a "concise" connector emits too, exactly like the query, stub and
 * search shapes `ToolShape`'s own docstring lists this one beside. Counting it would force
 * `handlerStyle: "block"` onto a connector that never declared it, and, worse, a connector
 * pairing one concise tool with one guarded tool would be refused outright by `recognizeTools`'
 * mixed-shape rule — a refusal of this emitter's own output.
 */
function recognizeConditionalTool(
  arrow: Arrow,
  helperLocal: string,
  preamble: RegPreamble,
  form?: SendForm,
): ToolShape | undefined {
  const statements = blockBody(arrow.body);
  if (statements === undefined) return undefined;

  // The handler's OWN parameter name, read off the arrow rather than assumed: the corpus writes
  // `p` 215 times, `parsed` 92 and `data` 4 (measured 2026-08-09 against tree `67c7390a`), and a
  // reader hardcoding `p.` would refuse 92 handlers while looking exactly like a reader that found
  // nothing to read. A guarded tool always declares the parameter — every guard's test reads
  // `<param>.<absent>`, which is why `renderTool`'s `needsParam` counts `guards.length > 0` — so a
  // parameterless or destructured handler is not this shape at all.
  const param = arrow.params.length === 1 ? identName(arrow.params[0]) : undefined;
  if (param === undefined) return undefined;

  // The same split `recognizeHoistedBlock` performs, taken one statement-shape further: a guard's
  // path is a path like any other and may name a hoisted local, so `locals` has to be resolved
  // before any rung's return can be read.
  const section = splitHoists(statements);
  // A query run — a guard's own, or the fallthrough's — ends in the `path` binding and a READ of
  // it: `renderTool` permits a guard's query only on a GET, and a ladder over the write helper is
  // refused for `plainReadPath`'s reason. The run's hoists are the handler's, above the ladder.
  const readQuery: QueryRunReader = (run) => {
    const block = recognizeQueryRun(run, preamble.args, queryTail(form), section.locals, param);
    if (block?.returned === undefined) return undefined;
    const fetched = fetchFromJsonResult(block.returned, helperLocal, form);
    if (fetched === undefined || !isIdent(fetched.path, PATH_LOCAL)) return undefined;
    if (fetched.method !== undefined || fetched.bodyNode !== undefined) return undefined;
    return { path: block.path, query: block.query, basePrefix: block.basePrefix };
  };
  const ladder = recognizeConditionalPath(
    section.rest,
    param,
    (node) => pathFromJsonResult(node, section.locals, helperLocal, form),
    readQuery,
  );
  if (ladder === undefined) return undefined;

  const mergedArgs = mergeHoistedArgs(preamble.args, section.hoistMeta);
  if (mergedArgs === undefined) return undefined;

  return {
    fields: {
      name: preamble.name,
      description: preamble.description,
      args: mergedArgs,
      path: ladder.path,
      ...(ladder.query === undefined ? {} : { query: ladder.query }),
      pathWhen: ladder.pathWhen,
    },
    isBlock: true,
    hasHoists: section.locals.size > 0,
    votesHandlerStyle: false,
    staticStyle: ladder.staticStyle,
    schemaShape: preamble.schemaShape,
    ...(ladder.basePrefix === undefined ? {} : { basePrefix: ladder.basePrefix }),
    ...(ladder.guardPrefixes === undefined ? {} : { guardPrefixes: ladder.guardPrefixes }),
  };
}

function recognizeOne(
  parts: RegCallParts,
  helperLocal: string,
  form?: SendForm,
): ToolShape | undefined {
  const { name, description, schemaNode, handlerNode } = parts;

  const arrow = arrowFn(handlerNode);
  if (arrow === undefined) return undefined;

  const argsResult = recognizeArgs(schemaNode);
  if (argsResult === undefined) return undefined;
  const schemaShape = schemaShapeOf(argsResult);

  // The concise, expression-bodied form: `async (...) => jsonResult(await helper(path))`.
  if (!arrow.isBlock) {
    const recovered = pathFromJsonResult(arrow.body, new Map(), helperLocal, form);
    if (recovered === undefined) return undefined;
    const { staticStyle, bodyNode, sendForm, ...pathFields } = recovered;
    // No hoists exist in this form at all, so no body field can reference one — and the emitter
    // agrees: a body that reads a hoisted const adds it to `used`, which forces the block form.
    const body = readBody(
      bodyNode,
      { args: argsResult.args, path: pathFields.path, method: pathFields.method ?? "GET" },
      sendForm,
    );
    if (body === undefined) return undefined;
    return {
      fields: { name, description, args: argsResult.args, ...pathFields, ...body },
      isBlock: false,
      hasHoists: false,
      votesHandlerStyle: true,
      staticStyle,
      schemaShape,
      ...(sendForm === undefined ? {} : { sendForm }),
    };
  }

  const preamble: RegPreamble = {
    name,
    description,
    args: argsResult.args,
    schemaShape,
  };

  // The guard ladder first — see `recognizeConditionalTool`. It refuses anything whose first
  // statement after the hoists is not a rung, so an ordinary block tool reaches the reader below
  // unchanged, and `recognizeHoistedBlock` would have refused a ladder in any case.
  const conditional = recognizeConditionalTool(arrow, helperLocal, preamble, form);
  if (conditional !== undefined) return conditional;

  // The block form: zero or more hoisted-argument consts, then a single `return jsonResult(...)`.
  // A tool whose block contains anything else (a stub's `throw`, say) is a shape THIS recognizer
  // does not model, and is refused rather than partially read — hoists.ts's
  // `recognizeHoistedBlock` is where that refusal happens, shared with tools-rest.ts, which reads
  // the identical hoist statements behind a different registrar. Two shapes that refusal hands on
  // rather than ends at: the guard ladder above, and the query branch's `new URL(...)` trio below.
  // A stub's throw is the third: `recognizeTools`'s loop falls on to `recognizeStubShape` once
  // `recognizeOne` (i.e. this whole function) refuses, rather than teaching this reader a shape
  // with no hoists and no `jsonResult` at all.
  const block = recognizeHoistedBlock(arrow.body);
  if (block === undefined) {
    return recognizeQueryTool(arrow, helperLocal, preamble, form);
  }

  const recovered = pathFromJsonResult(block.returned, block.locals, helperLocal, form);
  if (recovered === undefined) return undefined;
  const { staticStyle, bodyNode, sendForm, ...pathFields } = recovered;

  // Gap A / Gap B: renderZodSchema never encodes `local` or `default` in the schema text
  // itself (recognizeArgs, above, cannot see either), so both are only visible at the hoist
  // statement — merge them back onto the matching arg now that both are known.
  const mergedArgs = mergeHoistedArgs(argsResult.args, block.hoistMeta);
  if (mergedArgs === undefined) return undefined;

  // After the merge, deliberately: two of `fieldValue`'s three cases turn on an arg's `default`
  // and `local`, neither of which the schema text carries.
  const body = readBody(
    bodyNode,
    { args: mergedArgs, path: pathFields.path, method: pathFields.method ?? "GET" },
    sendForm,
  );
  if (body === undefined) return undefined;

  return {
    fields: { name, description, args: mergedArgs, ...pathFields, ...body },
    isBlock: true,
    hasHoists: block.locals.size > 0,
    votesHandlerStyle: true,
    staticStyle,
    schemaShape,
    ...(sendForm === undefined ? {} : { sendForm }),
  };
}

/**
 * The fallback tried when `recognizeOne` does not recognize a `reg(...)` call — a search tool's
 * handler is shaped entirely differently (`renderSearchTool` never writes `jsonResult`, so
 * `recognizeOne`'s block-form reader always and safely refuses it; see `search.ts`'s own module
 * docstring). Wraps `recognizeSearchTool`'s result into the same `ToolShape` shape `recognizeOne`
 * produces so the caller's loop, claim and votes do not need to know which recognizer fired.
 *
 * `isBlock`/`hasHoists` are reported as what `renderSearchTool` actually writes (a block with no
 * hoists) rather than a value chosen to influence the vote — `votesHandlerStyle: false` is what
 * excludes this shape from the vote outright, so these two stay honest.
 */
function recognizeSearchShape(call: AstNode, helperLocal: string): ToolShape | undefined {
  const result = recognizeSearchTool(call, helperLocal);
  if (result === undefined) return undefined;
  return {
    fields: result.fields,
    isBlock: true,
    hasHoists: false,
    votesHandlerStyle: false,
    staticStyle: result.staticStyle,
    schemaShape: result.schemaShape,
  };
}

/**
 * `{ throw new Error("<name> is not implemented"); }` — the ONE statement `renderTool`'s
 * `impl === "stub"` branch ever writes, in EITHER registration style — that branch exists in both
 * src/emit/server/tools-hand.ts, as this file's own `reg(...)` stub, and in
 * src/emit/server/tools-rest.ts, as the registrar stub. The
 * two differ only in whether the wrapping arrow is `async` — this file's own stub always is,
 * tools-rest.ts's never is — so `requireAsync` is supplied by the caller rather than fixed here;
 * it is the one thing that differs between the two shapes, and exported so tools-rest.ts reads
 * the identical block rather than growing a second copy of this check (the drift `hoists.ts` was
 * extracted to stop, restated for a third shape).
 *
 * The thrown message is DERIVED from `name` — the tool's own declared name, already read by the
 * caller — not an author-supplied string: `renderTool` always writes exactly
 * `` `${tool.name} is not implemented` ``, so anything else (even a similar message) is a
 * hand-written stub this generator was never asked to produce, and is refused. A statement before
 * the throw, a thrown value that is not `new Error(...)`, or a parameter on the arrow are each
 * refused for the same reason: none is a shape `renderTool` can write.
 */
export function recognizeStubHandler(node: AstNode, name: string, requireAsync: boolean): boolean {
  const arrow = arrowFn(node);
  if (arrow === undefined || !arrow.isBlock || arrow.isAsync !== requireAsync) return false;
  if (arrow.params.length !== 0) return false;
  const statements = blockBody(arrow.body);
  if (statements?.length !== 1) return false;
  const errArgs = newOf(throwArgument(statements[0]), "Error", 1);
  if (errArgs === undefined) return false;
  return stringLit(errArgs[0]) === `${name} is not implemented`;
}

/**
 * The fallback tried when neither `recognizeOne` nor `recognizeSearchShape` recognizes a
 * `reg(...)` call — `renderTool`'s `impl === "stub"` branch (src/emit/server/tools-hand.ts), the
 * same four-argument call shape `recognizeOne` reads (`regCallParts`, shared with it), but a
 * handler that throws rather than fetches. `recognizeStubHandler` above does the actual check,
 * requiring `async` — this file's own stub always writes it, unlike tools-rest.ts's.
 *
 * `isBlock: true, hasHoists: false` report what the emitter actually writes — the same discipline
 * `recognizeSearchShape`'s docstring states for its own two fields — and `votesHandlerStyle:
 * false` is what excludes this shape from the connector-wide vote: see `ToolShape`'s own
 * docstring for why (the identical reasoning that renamed `isSearch` to `votesHandlerStyle` in
 * the first place, restated for a third shape rather than re-derived here).
 */
function recognizeStubShape(parts: RegCallParts): ToolShape | undefined {
  const { name, description, schemaNode, handlerNode } = parts;
  if (!recognizeStubHandler(handlerNode, name, true)) return undefined;

  const argsResult = recognizeArgs(schemaNode);
  if (argsResult === undefined) return undefined;

  return {
    fields: { name, description, args: argsResult.args, impl: "stub" },
    isBlock: true,
    hasHoists: false,
    votesHandlerStyle: false,
    schemaShape: schemaShapeOf(argsResult),
  };
}

/**
 * Every `reg(...)` call in the module, or undefined if any one of them is not understood.
 *
 * All-or-nothing on purpose: a connector with nine recognized tools and one bespoke handler is
 * not nine-tenths regenerable, it is blocked — deriving a spec for the nine would produce a
 * server.ts missing a tool, which then fails the byte-diff for a reason the report would
 * misattribute to formatting rather than to the real, unmodeled tenth handler.
 *
 * `handlerStyle` is recovered here, from the SET of recognized tools, not per-tool — see
 * renderTool in src/emit/server/tools-hand.ts: a hoist forces a block body regardless of
 * `spec.handlerStyle` (`used.size === 0 && spec.handlerStyle === "concise"` is the only
 * condition that renders the one-line concise form), so a block body alone is not evidence of
 * `handlerStyle: "block"` — a block body with ZERO hoists is, because that shape can only come
 * from an explicit "block" setting; a "concise" connector would have rendered that same tool
 * as the one-line form instead.
 *
 * Two style-carrying shapes are consistent with a single connector-wide value:
 *   - "concise": some tools render concise (no hoists needed), the rest render block (hoists
 *     forced it) — never a block tool with zero hoists.
 *   - "block": every tool renders block, hoisted or not — never a concise tool.
 * A module mixing a concise tool with a block-without-hoists tool matches neither, and is
 * refused as an unmodeled shape rather than guessed at.
 *
 * `helperLocal` is the fetch helper's recognized name (`FetchHelperFields.local`), threaded in
 * by the caller so `fetchCall` can verify each reg() handler's fetch call is actually the
 * connector's own helper rather than assume it. It is `undefined` when `recognizeFetchHelper`
 * itself found nothing — with no name to check a callee against, refusing every call here is the
 * only option that does not risk attributing a method/effect to a call this recognizer cannot
 * verify. Refusing claims nothing, so those reg() statements fall through to the totality rule
 * and are reported by name rather than silently inheriting the (unrelated) no-fetch-helper case.
 */
export function recognizeTools(
  statements: readonly AstNode[],
  claims: ClaimSet,
  helperLocal: string | undefined,
  consent = false,
  cliRunner?: string,
  hasCli = false,
  form?: SendForm,
): ToolsResult | undefined {
  // A `cli` connector may have no fetch helper at all. The empty string names no identifier, so
  // every HTTP recognizer below refuses — exactly what a module with no helper should get.
  if (helperLocal === undefined && !hasCli) return undefined;
  const helper = helperLocal ?? "";

  // A write tool's `registerWriteTool(...)` call is a registration like `reg(...)`, in the same
  // spec order — `renderHandRolledTools` interleaves the two exactly as `spec.tools` lists them.
  // Collected only once the frame recognized the registrar it calls (`consent`); otherwise each one
  // stays unclaimed and blocks by name.
  const regs = statements
    .map((statement) => ({
      statement,
      call: isRegCall(statement),
      write: consent ? writeCall(statement) : undefined,
    }))
    .filter((entry) => entry.call !== undefined || entry.write !== undefined);

  // A frame with zero reg() calls is not a hand-rolled connector with no tools — it is this
  // recognizer failing to find any reg() calls at all (e.g. a module this plan's recognizers
  // do not model). Deriving `{ tools: [] }` for it is accepted by parseSpec/validateSpec and
  // regenerates a connector that never existed, a false `emits`. Refuse instead.
  if (regs.length === 0) return undefined;

  const shapes: ToolShape[] = [];
  for (const { call, write } of regs) {
    const shape = recognizeRegShape(call, write, helper, cliRunner, form);
    if (shape === undefined) return undefined;
    shapes.push(shape);
  }

  // Search, query, stub and `pathWhen`-ladder shapes carry no handlerStyle evidence either way —
  // ToolShape's own docstring is the list, and it is the one place to extend — so the vote runs
  // over the subset that does. A connector whose every tool is one of those four correctly
  // abstains entirely (both booleans false), leaving handlerStyle unset.
  const votingShapes = shapes.filter((s) => s.votesHandlerStyle);
  const hasBlockWithoutHoists = votingShapes.some((s) => s.isBlock && !s.hasHoists);
  const hasConcise = votingShapes.some((s) => !s.isBlock);
  if (hasBlockWithoutHoists && hasConcise) return undefined;

  claims.claim(
    regs.map((entry) => entry.statement),
    "tools",
  );
  return {
    ...toolColumns(shapes),
    ...(hasBlockWithoutHoists ? { handlerStyle: "block" as const } : {}),
    ...(shapes.some((s) => s.cli !== undefined)
      ? { cliEvidence: shapes.flatMap((s) => (s.cli === undefined ? [] : [s.cli])) }
      : {}),
    ...(shapes.some((s) => s.sendForm !== undefined)
      ? {
          sendForms: [
            ...new Set(shapes.flatMap((s) => (s.sendForm === undefined ? [] : [s.sendForm]))),
          ],
        }
      : {}),
  };
}
