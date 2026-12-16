import {
  type ConnectorSpec,
  fetchHelperOf,
  parsePathTemplate,
  type QueryParam,
  type ToolSpec,
} from "../../spec.ts";
import { hoistedLocals, renderHoists, renderZodSchema } from "./args.ts";
import { renderBodyExpr } from "./body.ts";
import { renderCliTool } from "./cli.ts";
import { isConsentWrite, renderWriteToolConfig } from "./consent.ts";
import { baseExpr, jsonApiHelpers } from "./fetch-helper.ts";
import { type RenderContext, renderPath } from "./path-template.ts";
import {
  renderQueryBlock,
  renderQueryLines,
  renderSearchRun,
  searchSuffix,
  usedHoists,
} from "./query.ts";
import { renderSearchTool } from "./search.ts";

const PARAM = "p";

/**
 * The one-line `reg(name, description, schema, async … => call,\n);` form, which only the
 * "concise" convention uses.
 *
 * `inline` keeps the call on the arrow's own line — the shape a handler that takes a
 * parameter writes; a parameterless one wraps the call onto the next line instead.
 */
function renderConciseTool(head: string, param: string, call: string, inline: boolean): string {
  if (inline) return `reg(${head}, async ${param} => ${call},\n);`;
  return `reg(${head}, async ${param} =>\n  ${call},\n);`;
}

/** What a registration's opening lines name of the tool. */
type ToolHeading = Pick<ToolSpec, "name" | "description">;

/**
 * A multi-line registration call's opening: the callee, then the tool's name, description and
 * schema one per line. Every multi-line form in both registration styles opens with it — `reg(`
 * here, the registrar's own name in tools-rest.ts — and the deriver reads the same three
 * arguments back through `regCallParts` and `registrarCallParts`.
 *
 * `config` is a write tool's consent config (consent.ts's `renderWriteToolConfig`), which
 * `registerWriteTool` takes SECOND — between the name and the description, the target's
 * `WriteToolRegistrar` order.
 */
export function registrationHead(
  callee: string,
  tool: ToolHeading,
  schema: string,
  config?: string,
): string[] {
  return [
    `${callee}(`,
    `  ${JSON.stringify(tool.name)},`,
    ...(config === undefined ? [] : `${config},`.split("\n").map((l) => `  ${l}`)),
    `  ${JSON.stringify(tool.description)},`,
    `  ${schema},`,
  ];
}

/**
 * An `impl: "stub"` tool in either registration style: the opening, then a parameterless handler
 * whose only statement throws `<name> is not implemented`. The styles differ in exactly one
 * respect — this file's handler is always `async`, tools-rest.ts's registrar callback never is —
 * and that is the one parameter the deriver's `recognizeStubHandler` takes to read the same shape
 * back, for the same reason: two copies of the stub were two places for one style to drift.
 */
export function renderStubTool(
  head: readonly string[],
  tool: ToolHeading,
  isAsync: boolean,
): string {
  const notImplemented = JSON.stringify(`${tool.name} is not implemented`);
  return [
    ...head,
    `  ${isAsync ? "async " : ""}() => {`,
    `    throw new Error(${notImplemented});`,
    "  },",
    ");",
  ].join("\n");
}

/** The body expression of a non-GET tool, `undefined` for a GET; see `renderBodyExpr`. */
function renderToolBody(
  tool: ConnectorSpec["tools"][number],
  hoisted: ReturnType<typeof hoistedLocals>,
  jsonApi: boolean,
): ReturnType<typeof renderBodyExpr> | undefined {
  if (tool.method === "GET") return undefined;
  return renderBodyExpr(tool, { param: PARAM, hoisted }, jsonApi ? "value" : "string");
}

/**
 * One `jsonResult(await <helper>(...))` call. The shared JSON sender takes the method first, the
 * hand-written `<local>Send` the path first; a GET goes through the read helper whatever the style.
 */
function renderFetchCall(
  local: string,
  method: string,
  pathArg: string,
  bodyExpr: string | undefined,
  jsonApi: boolean,
): string {
  if (method === "GET") return `jsonResult(await ${local}(${pathArg}))`;
  const body = bodyExpr ?? "undefined";
  const m = JSON.stringify(method);
  const args = jsonApi ? `${m}, ${pathArg}, ${body}` : `${pathArg}, ${m}, ${body}`;
  return `jsonResult(await ${local}Send(${args}))`;
}

/** Whether the path or the query names an arg the handler reads straight off the parameter. */
function readsUnhoistedArg(
  segments: ReturnType<typeof parsePathTemplate>,
  query: readonly QueryParam[] | undefined,
  hoisted: ReadonlyMap<string, unknown>,
): boolean {
  return (
    segments.some((s) => s.kind === "arg" && !hoisted.has(s.name)) ||
    (query ?? []).some((q) => !hoisted.has(q.arg))
  );
}

/**
 * A guard's own hand-written query run: the `new URL` const, its searchParams lines, and the
 * `path` binding the fallthrough's query branch writes.
 */
function renderUrlGuardRun(
  entries: readonly QueryParam[],
  guardPath: string,
  ctx: Parameters<typeof renderQueryLines>[1],
): string[] {
  return [
    `const u = new URL(${guardPath});`,
    ...renderQueryLines(entries, ctx),
    "const path = `${u}`;",
  ];
}

type ParsedGuard = {
  readonly absent: string;
  readonly segments: ReturnType<typeof parsePathTemplate>;
  readonly query: readonly QueryParam[] | undefined;
};

type GuardRenderOptions = {
  readonly relativeCtx: RenderContext;
  readonly queryCtx: (entries: readonly QueryParam[]) => RenderContext;
  readonly runQuery: (entries: readonly QueryParam[], guardPath: string) => string[];
  readonly callFor: (pathArg: string) => string;
};

/**
 * One statement per guard, in spec order — the ladder is the author's, not sorted. Each guard's
 * path goes through the same renderPath and the same callFor the fallthrough uses, so a guard
 * cannot render differently from an ordinary path. A guard with its own query writes the
 * fallthrough query branch's own run inside its block, so one reader serves both. Unindented:
 * each caller indents.
 */
function renderGuardLines(guards: readonly ParsedGuard[], opts: GuardRenderOptions): string[] {
  return guards.flatMap((g) => {
    const body =
      g.query === undefined
        ? [`  return ${opts.callFor(renderPath(g.segments, opts.relativeCtx))};`]
        : [
            ...opts
              .runQuery(g.query, renderPath(g.segments, opts.queryCtx(g.query)))
              .map((l) => `  ${l}`),
            `  return ${opts.callFor("path")};`,
          ];
    return [`if (${PARAM}.${g.absent} === undefined) {`, ...body, "}"];
  });
}

function buildToolHeader(
  spec: ConnectorSpec,
  tool: ToolSpec,
  consent: boolean,
  schema: string,
): { readonly writeConfig: string | undefined; readonly headLines: readonly string[] } {
  // A write tool on the servers target registers through the consent registrar, its config the
  // second argument — see consent.ts.
  const writeConfig =
    consent && isConsentWrite(spec, tool) ? renderWriteToolConfig(spec, tool) : undefined;
  // The same three arguments one per line, for every form but the concise one-liner: the stub,
  // the query branch and the block body below.
  const headLines = registrationHead(
    writeConfig === undefined ? "reg" : "registerWriteTool",
    tool,
    schema,
    writeConfig,
  );
  return { writeConfig, headLines };
}

type QueryToolBlockOptions = {
  readonly headLines: readonly string[];
  readonly param: string;
  readonly query: readonly QueryParam[];
  readonly hoisted: ReturnType<typeof hoistedLocals>;
  readonly args: ToolSpec["args"];
  readonly used: ReadonlySet<string>;
  readonly pathExpr: string;
  readonly guardLines: readonly string[];
  readonly call: string;
  readonly mode: "search" | "url";
};

function renderQueryToolBlock(opts: QueryToolBlockOptions): string {
  const isSearch = opts.mode === "search";
  return [
    ...opts.headLines,
    `  async ${opts.param} => {`,
    ...renderQueryBlock(opts.query, {
      param: PARAM,
      hoisted: opts.hoisted,
      args: opts.args,
      used: opts.used,
      pathExpr: opts.pathExpr,
      between: opts.guardLines,
      ...(isSearch ? { run: "search" as const } : {}),
    }),
    // The absolute URL, NOT `${u.pathname}${u.search}` — that drops only the origin and
    // keeps `u.pathname`, which still carries the base's OWN path component (e.g.
    // "/api/v10"), because `pathExpr` was built with the base spliced in as a `new URL(...)`
    // prefix. Returning the pathname+search reintroduces that component as a plain string,
    // and `call`'s fetch helper (`<local>` / `<local>Send`) then prepends the base a second
    // time — "/api/v10/api/v10/...". Both fetch helpers short-circuit on
    // `path.startsWith("http")` and pass an absolute URL through untouched, so this is the
    // intended use of that contract, not a workaround. The shared client's search run binds its
    // own relative `path` (`renderSearchRun`).
    ...(isSearch ? [] : ["    const path = `${u}`;"]),
    `    return ${opts.call};`,
    "  },",
    ");",
  ].join("\n");
}

function renderTool(
  spec: ConnectorSpec,
  tool: ConnectorSpec["tools"][number],
  consent: boolean,
): string {
  if (tool.impl === "search") return renderSearchTool(spec, tool);
  if (tool.impl === "cli") return renderCliTool(spec, tool, consent);
  const schema = renderZodSchema(tool.args, spec.argsSchemaStyle);
  const head = `${JSON.stringify(tool.name)}, ${JSON.stringify(tool.description)}, ${schema}`;
  const { writeConfig, headLines } = buildToolHeader(spec, tool, consent, schema);

  if (tool.impl === "stub") return renderStubTool(headLines, tool, true);

  // Schema guarantees "path" is present here — ToolSchema's refine rejects any
  // impl !== "stub" tool with no path.
  const path = tool.path!;

  const hoisted = hoistedLocals(tool.args);
  const query = tool.query;
  const segments = parsePathTemplate(path);
  // The shared JSON sender (`jsonApiHelpers`) takes the method first and the body as a value it
  // stringifies itself; the hand-written `<local>Send` takes the path first and a string. And the
  // shared client prepends its base to every path, so a query tool hands it a RELATIVE path with
  // the query string on the end (`renderSearchRun`), where the hand-written helpers take the
  // absolute `new URL` and pass it through.
  const jsonApi = jsonApiHelpers(spec, consent);
  const relativeCtx: RenderContext = {
    param: PARAM,
    hoisted,
    staticStyle: fetchHelperOf(spec).staticPathStyle,
  };
  // A query path's context: the base ahead of it for `new URL`, or the query string behind it for
  // the shared client. A guard with its own query takes the same one for its own entries; a guard
  // without one is an ordinary relative path whatever the fallthrough does.
  const queryCtx: (entries: readonly QueryParam[]) => RenderContext = jsonApi
    ? (entries) => ({ ...relativeCtx, suffix: searchSuffix(entries) })
    : () => ({ ...relativeCtx, prefix: baseExpr(spec) });
  const pathExpr = renderPath(segments, query === undefined ? relativeCtx : queryCtx(query));

  // A guard's path is parsed once and read twice — by usedHoists below and by the ladder at the
  // end — so the two can never disagree about which args a guard names.
  const guards: ParsedGuard[] = (tool.pathWhen ?? []).map((g) => ({
    absent: g.absent,
    segments: parsePathTemplate(g.path),
    query: g.query,
  }));

  // A non-GET tool routes through the write helper (`${local}Send`) with its method and
  // JSON body; renderBodyExpr returns undefined for a tool that sends no body (e.g. a
  // DELETE with no args), which becomes a literal `undefined` argument rather than
  // `JSON.stringify({})`.
  //
  // Hand-rolled hoists live in the same handler block the body expression is built in, so
  // they ARE in scope here and the full map is passed: a defaulted arg appearing in both
  // the path and the body renders the same const in both, rather than the defaulted value
  // in the URL and the raw `undefined` arg in the body.
  const body = renderToolBody(tool, hoisted, jsonApi);
  const bodyExpr = body?.expr;
  // With a query the path is the `path` const the block below declares, not the inline
  // expression — but WHICH helper receives it is still the method's decision. Substituting
  // the path rather than duplicating the ternary is what keeps a non-GET query tool from
  // silently routing through the read helper.
  const callPath = query === undefined ? pathExpr : "path";
  // Named rather than inlined because a pathWhen guard builds the same call around a different
  // path: two hand-written copies of this ternary would compile even after they diverged, so the
  // moment the write path changes only one of them would follow.
  const callFor = (pathArg: string): string =>
    renderFetchCall(fetchHelperOf(spec).local, tool.method, pathArg, bodyExpr, jsonApi);
  const call = callFor(callPath);

  // Only hoists something actually reads are emitted — see renderHoists, and usedHoists for
  // which of the body, the path and the query contributes what. A guard's path is a path like
  // any other: a hoisted arg it names is read at runtime, so it joins the set or the guard
  // references a const the handler never declares.
  const used = usedHoists(
    [...segments, ...guards.flatMap((g) => g.segments)],
    hoisted,
    [...(query ?? []), ...guards.flatMap((g) => g.query ?? [])],
    body?.hoistsUsed ?? [],
  );

  const guardCtx = { param: PARAM, hoisted, args: tool.args };
  const runQuery: GuardRenderOptions["runQuery"] = jsonApi
    ? (entries, guardPath) => renderSearchRun(entries, guardCtx, guardPath)
    : (entries, guardPath) => renderUrlGuardRun(entries, guardPath, guardCtx);
  const guardLines = renderGuardLines(guards, { relativeCtx, queryCtx, runQuery, callFor });

  // The body only ever references PARAM through renderBodyExpr's own param.field
  // expressions, so a defined bodyExpr always needs the parameter — even when the path
  // itself does not. Without this, a write tool whose path is fully static (e.g. a
  // POST to a fixed collection endpoint) would emit an unused `p`, which the generated
  // package's own noUnusedParameters tsconfig setting rejects. A query entry naming an
  // unhoisted arg needs the same thing, for the same reason — it reads `p.<arg>` directly.
  // Every guard reads `p.<absent>` in its own test, so one guard is enough to need the
  // parameter even when nothing else in the tool does — a fully static fallthrough path with
  // one guard would otherwise emit `async () =>` around a body referencing `p`.
  const needsParam =
    used.size > 0 ||
    guards.length > 0 ||
    bodyExpr !== undefined ||
    readsUnhoistedArg(segments, query, hoisted);

  const param = needsParam ? `(${PARAM})` : "()";
  const queryMode = jsonApi ? "search" : "url";

  if (query !== undefined) {
    return renderQueryToolBlock({
      headLines,
      param,
      query,
      hoisted,
      args: tool.args,
      used,
      pathExpr,
      guardLines,
      call,
      mode: queryMode,
    });
  }

  // A hoist has nowhere to live in an expression body, so a tool that needs one takes the block
  // form regardless of the connector's declared style. A pathWhen ladder is statements for the
  // same reason — and it has to be named here explicitly, because `used` counts HOISTS and a
  // guarded tool need not have any. Without this a guarded tool with no defaulted arg takes the
  // expression form and emits none of its guards: it compiles, it lints, and only a byte-diff
  // would ever see it.
  // The one-liner is `reg(...)` with no slot for a config, so a write tool always takes the block.
  if (
    writeConfig === undefined &&
    used.size === 0 &&
    guards.length === 0 &&
    spec.handlerStyle === "concise"
  ) {
    return renderConciseTool(head, param, call, needsParam);
  }

  const hoists = renderHoists(tool.args, PARAM, used).map((l) => `    ${l}`);
  return [
    ...headLines,
    `  async ${param} => {`,
    ...hoists,
    ...guardLines.map((l) => `    ${l}`),
    `    return ${call};`,
    "  },",
    ");",
  ].join("\n");
}

/**
 * `consent` is true on the servers target, where a write tool registers through
 * `registerWriteTool`; standalone passes false and registers every tool through `reg`.
 */
export function renderHandRolledTools(spec: ConnectorSpec, consent = false): string {
  return spec.tools.map((t) => renderTool(spec, t, consent)).join("\n\n");
}
