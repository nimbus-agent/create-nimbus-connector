import type { ArgSpec, PathSegment, QueryParam } from "../../spec.ts";
import { renderHoists } from "./args.ts";
import { objectKey } from "./env.ts";

export type QueryContext = {
  readonly param: string;
  readonly hoisted: ReadonlyMap<string, string>;
  /** Declared args of the tool the query belongs to — the source of each value's JS type. */
  readonly args: Readonly<Record<string, ArgSpec>>;
};

/** The expression that reads one query entry's value — the hoisted const, or the parameter. */
function valueExpr(q: QueryParam, ctx: QueryContext): string {
  return ctx.hoisted.get(q.arg) ?? `${ctx.param}.${q.arg}`;
}

/**
 * Whether a value expression must be wrapped in `String(...)` before it reaches
 * `searchParams.set`, which only accepts a string.
 *
 * Driven by the argument's declared type, not by whether the entry is guarded — tabulated
 * across every guarded `searchParams.set` in the six in-scope connectors: `github` and
 * `github-actions` wrap their numeric `page` (`String(parsed.page)`) even though it is
 * guarded, while every guarded *string* arg (circleci's `pageToken`, github-actions's
 * `branch`/`event`/`status`, discord/google-meet/google-photos's `after`/`pageToken`/
 * `filter`) is written bare. Guardedness never enters the decision — only the declared type
 * does, matching every entry in the corpus, unconditional or not.
 */
function wrapsInString(type: ArgSpec["type"]): boolean {
  return type !== "string";
}

/** The guard predicate `omitWhen` selects, as a boolean expression testing `value`. */
function guardExpr(value: string, omitWhen: "absent" | "empty"): string {
  return omitWhen === "empty"
    ? `${value} !== undefined && ${value} !== ""`
    : `${value} !== undefined`;
}

/**
 * A `map` entry's lookup: the object literal indexed by the value, `{ "not-finished": 0, … }[v]`.
 * Inline rather than a named const, so it declares no module- or handler-scope name, and keyed in
 * the arg's own `values` order (the schema holds the two sets equal). Wrapped in `String(...)` only
 * when some mapped value is a number — an all-string map already yields a string.
 */
function mappedExpr(
  map: Readonly<Record<string, string | number>>,
  arg: ArgSpec,
  value: string,
): string {
  const keys = arg.values ?? Object.keys(map);
  const members = keys.map((k) => `${objectKey(k)}: ${JSON.stringify(map[k])}`);
  const literal = `{ ${members.join(", ")} }`;
  const lookup = `${literal}[${value}]`;
  return Object.values(map).some((v) => typeof v === "number") ? `String(${lookup})` : lookup;
}

/** An unmapped entry's value: wrapped in `String(...)` when the arg is not already a string. */
function plainExpr(arg: ArgSpec, value: string): string {
  return wrapsInString(arg.type) ? `String(${value})` : value;
}

/**
 * The `searchParams` statements for one tool, unindented — `renderQueryBlock` below indents them
 * along with the rest of the block they sit in.
 */
/**
 * The statement that sends one entry: `u.searchParams.set(...)` for a query, `args.push(...)` for
 * a `cli` tool's flag (src/emit/server/cli.ts). Everything else about an entry — its guard, its
 * `String(...)` wrap, its map — is decided here once for both.
 */
export type EntryWriter = (key: string, value: string) => string;

const setSearchParam: EntryWriter = (key, value) => `u.searchParams.set(${key}, ${value});`;

export function renderQueryLines(
  query: readonly QueryParam[],
  ctx: QueryContext,
  write: EntryWriter = setSearchParam,
): string[] {
  const lines: string[] = [];
  for (const q of query) {
    const key = JSON.stringify(q.name);
    const value = valueExpr(q, ctx);
    // Present for every arg reachable here: ToolSchema's superRefine rejects any "query"
    // entry naming an arg t.args does not declare as its own key (see the Object.hasOwn
    // check there), before this ever runs.
    const arg = ctx.args[q.arg]!;
    const rendered = q.map === undefined ? plainExpr(arg, value) : mappedExpr(q.map, arg, value);
    if (q.omitWhen === undefined) {
      lines.push(write(key, rendered));
      continue;
    }
    lines.push(`if (${guardExpr(value, q.omitWhen)}) {`, `  ${write(key, rendered)}`, "}");
  }
  return lines;
}

export type QueryBlockContext = QueryContext & {
  /** The hoists something in the callback reads — `usedHoists`' result; see `renderHoists`. */
  readonly used: ReadonlySet<string>;
  /** The path rendered with the base spliced in ahead of it: what `new URL(...)` is handed. */
  readonly pathExpr: string;
  /**
   * Statements between the hoists and the URL const, unindented — a `pathWhen` ladder, whose
   * guards may read a hoist and must return before the fallthrough's URL is built.
   */
  readonly between?: readonly string[];
  /**
   * Which run the block writes: `"url"` (the default) builds the absolute `new URL` the
   * hand-written helpers and rest-kit's buildPath take; `"search"` builds the relative
   * `URLSearchParams` path the shared JSON client takes (`renderSearchRun`), and `pathExpr` is then
   * the relative path with `searchSuffix` already on it.
   */
  readonly run?: "url" | "search";
};

/**
 * The statements every query tool's callback opens with, indented for that callback's block: the
 * hoists it reads, `const u = new URL(<pathExpr>);`, then the `searchParams` lines.
 *
 * `renderTool`'s query branch writes this run in BOTH registration styles (tools-hand.ts and
 * tools-rest.ts), at the same depth — each callback is the fourth argument of its registration
 * call — and the two differ only in what follows it: the hand-rolled handler binds
 * `` const path = `${u}` `` and fetches, the rest-kit callback returns `` `${u}` `` itself. That
 * ending stays with each caller, beside its comment on why the URL is absolute. The deriver reads
 * the run the same way, through one `recognizeQueryBlock` (src/derive/server/query.ts) for both
 * styles; two hand-written copies here were two places for the emitter half of that pair to
 * drift, the reason `usedHoists` below lives in this module too.
 */
export function renderQueryBlock(query: readonly QueryParam[], ctx: QueryBlockContext): string[] {
  const run =
    ctx.run === "search"
      ? renderSearchRun(query, ctx, ctx.pathExpr)
      : [`const u = new URL(${ctx.pathExpr});`, ...renderQueryLines(query, ctx)];
  return [...renderHoists(ctx.args, ctx.param, ctx.used), ...(ctx.between ?? []), ...run].map(
    (l) => `    ${l}`,
  );
}

/**
 * The `URLSearchParams` const the shared-JSON-client form writes its entries into, and the string
 * const an all-guarded query reads it back through. Both pinned, and both in
 * `RESERVED_IDENTIFIERS` (src/validate.ts) for the reason "u" is: a hoisted argument of either name
 * would redeclare it in the handler. The deriver pins the same two names (src/derive/server/
 * query.ts). `search` and `qs` are the names live nimbus-mcp-servers connectors give these two
 * consts (bitrise, dbt, flagsmith and greenhouse write `search`).
 */
const SEARCH_LOCAL = "search";
const QS_LOCAL = "qs";

/**
 * Whether every entry is guarded, so the query string can be empty — the one fact that decides
 * how the search form's path carries it. The deriver holds a module to the same rule
 * (`readSearchRun`, src/derive/server/query.ts), by its own reading rather than by importing this.
 */
function queryMayBeEmpty(query: readonly QueryParam[]): boolean {
  return query.every((q) => q.omitWhen !== undefined);
}

/**
 * The template text `renderPath` appends (its `suffix`) to carry the query string on a relative
 * path. An entry sent unconditionally makes the string non-empty, so `?` is written outright; with
 * every entry guarded it may be empty, and a bare trailing `?` is then a different request line
 * from the `new URL` form's (`${u}` writes no `?` for an empty search), so the `?` goes in only
 * when there is something after it.
 */
export function searchSuffix(query: readonly QueryParam[]): string {
  return queryMayBeEmpty(query)
    ? `\${${QS_LOCAL} === "" ? "" : \`?\${${QS_LOCAL}}\`}`
    : `?\${${SEARCH_LOCAL}.toString()}`;
}

/**
 * The shared JSON client's query run, unindented: `const search = new URLSearchParams();`, one
 * `search.set(...)` per entry (the same guard, wrap and map `renderQueryLines` decides for the
 * `new URL` form), `const qs = search.toString();` when the string may be empty, and
 * `const path = <pathExpr>;`, where `pathExpr` is the RELATIVE path with `searchSuffix` on it.
 *
 * Relative, unlike the `new URL` form's absolute one, because `createJsonGetter` /
 * `createJsonSender` prepend their configured base to every path unconditionally: an absolute URL
 * would be prefixed a second time. This is the form live nimbus-mcp-servers connectors write
 * (`` `/v0.1/apps/…/builds?${search.toString()}` ``).
 */
export function renderSearchRun(
  query: readonly QueryParam[],
  ctx: QueryContext,
  pathExpr: string,
): string[] {
  return [
    `const ${SEARCH_LOCAL} = new URLSearchParams();`,
    ...renderQueryLines(query, ctx, (key, value) => `${SEARCH_LOCAL}.set(${key}, ${value});`),
    ...(queryMayBeEmpty(query) ? [`const ${QS_LOCAL} = ${SEARCH_LOCAL}.toString();`] : []),
    `const path = ${pathExpr};`,
  ];
}

/** Hoisted arg names this query reads, so the caller emits exactly the hoists something uses. */
export function queryArgsUsed(
  query: readonly QueryParam[],
  hoisted: ReadonlyMap<string, string>,
): Set<string> {
  const used = new Set<string>();
  for (const q of query) {
    if (hoisted.has(q.arg)) used.add(q.arg);
  }
  return used;
}

/**
 * The hoisted consts one tool's emitted callback actually reads — see renderHoists for why only
 * those may be emitted.
 *
 * The path consumes every hoisted arg it names, and a query entry reads the same hoisted const
 * the path would, so its args must join the set or the hoist is never emitted and the reference
 * dangles. `seed` is the caller's own contribution: the hand-rolled emitter passes the BODY's
 * usage (which excludes booleans — a boolean reaches the body as the raw parameter, never
 * through its hoist), and the rest-kit emitter passes nothing, because its hoists are emitted
 * inside the path callback and the init callback is a separate arrow with its own scope.
 *
 * Lives here, beside `queryArgsUsed`, rather than once per caller: tools-hand.ts and
 * tools-rest.ts each held a copy, identical but for that seed, and a fix to one would not have
 * reached the other. Getting the set too small is a TS6133 in the generated package
 * (noUnusedLocals) — reachable from a rest-kit POST with one boolean arg and a static path.
 */
export function usedHoists(
  segments: readonly PathSegment[],
  hoisted: ReadonlyMap<string, string>,
  query: readonly QueryParam[] | undefined,
  seed: Iterable<string>,
): Set<string> {
  const used = new Set<string>(seed);
  for (const s of segments) {
    if (s.kind === "arg" && hoisted.has(s.name)) used.add(s.name);
  }
  if (query !== undefined) {
    for (const name of queryArgsUsed(query, hoisted)) used.add(name);
  }
  return used;
}
