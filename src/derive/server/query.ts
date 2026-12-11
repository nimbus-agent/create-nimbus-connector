import type { AstNode } from "../ast.ts";
import {
  binary,
  blockBody,
  callArgs,
  calleeOf,
  callTo,
  conditional,
  constDecl,
  expressionOf,
  identName,
  ifStatement,
  isIdent,
  literalLookup,
  logical,
  memberName,
  memberObject,
  methodCallTo,
  newOf,
  numericValue,
  quoteMinimalProps,
  returnArgument,
  stringLit,
  templateLiteral,
} from "../read.ts";
import type { ArgFields } from "./args.ts";
import { type HoistMeta, splitHoists } from "./hoists.ts";
import { type PathLocal, recognizePathParts } from "./path-template.ts";

/**
 * The inverse of src/emit/server/query.ts's `renderQueryLines`, plus the block it lives inside —
 * `renderTool`'s query branch, which BOTH emitters write, differing only in how the block ends:
 *
 *   (parsed) => {                            |   async (p) => {
 *     <zero or more hoist consts>            |     <zero or more hoist consts>
 *     const u = new URL(<prefixed pathExpr>);|     const u = new URL(<prefixed pathExpr>);
 *     <query lines>                          |     <query lines>
 *     return `${u}`;                         |     const path = `${u}`;
 *   }                                        |     return <jsonResult(await …(path))>;
 *                                            |   }
 *   src/emit/server/tools-rest.ts            |   src/emit/server/tools-hand.ts
 *
 * The tail is selected by the caller rather than tried in turn, so neither style's ending can be
 * accepted for the other's block: a rest-kit `pathFn` binding `path` and returning a fetch call
 * is not a shape `renderTool` writes for rest-kit, and a hand-rolled handler returning a bare
 * `` `${u}` `` returns a string where the registrar expects an MCP result.
 *
 * `String(...)` is NOT recorded — it is VERIFIED. `wrapsInString` (src/emit/server/query.ts)
 * derives the wrapper from the argument's declared type alone; see its own docstring, which
 * tabulates the corpus specifically to establish that guardedness never enters the decision. The
 * wrapper therefore carries no information the schema does not already hold. Recording it would
 * invent a spec field; checking it is what makes a `String(...)` around a declared `string` — a
 * shape the emitter cannot write — a refusal rather than a silently claimed statement.
 *
 * The check is split across the two exports below on purpose: `recognizeQueryLines` reads the
 * statements and reports `wrapped` per entry, because it has no access to any arg's declared
 * type; `recognizeQueryBlock`, which is handed `recognizeArgs`'s result, is where `wrapped` is
 * held against that type and the entry either becomes a `QueryEntry` or the block is refused.
 *
 * Nothing here claims: `recognizeRestTools` claims the whole `<registrar>(...)` statement and
 * `recognizeTools` the whole `reg(...)` one, and claims are byte ranges with containment coverage
 * (see claims.ts), so every statement of this block is covered by that one claim either way.
 */

/** One recovered `query` entry, in the shape QueryParamSchema (src/spec.ts) declares. */
export type QueryEntry = {
  readonly name: string;
  readonly arg: string;
  readonly omitWhen?: "absent" | "empty";
  readonly map?: Readonly<Record<string, string | number>>;
};

/**
 * A map's lookup table — `{ "not-finished": 0, successful: 1 }` — as the ordered entries
 * `mappedExpr` (src/emit/server/query.ts) writes: keys quote-minimal through the emitter's own
 * `objectKey` (hence `quoteMinimalProps`), each value a string or number literal. Kept as an
 * ordered list so the caller can hold the key ORDER against the arg's `values`, which is the order
 * the emitter writes them in.
 */
function mapTable(node: AstNode): [string, string | number][] | undefined {
  const props = quoteMinimalProps(node);
  if (props === undefined || props.length === 0) return undefined;
  const out: [string, string | number][] = [];
  for (const p of props) {
    const value = stringLit(p.value) ?? numericValue(p.value);
    if (value === undefined) return undefined;
    out.push([p.key, value]);
  }
  return out;
}

/** A `QueryEntry` plus the `String(...)` evidence only `recognizeQueryBlock` can adjudicate. */
export type QueryLine = Omit<QueryEntry, "map"> & {
  readonly wrapped: boolean;
  /** A map's table in written order — held against the arg's `values` in `toQueryEntries`. */
  readonly table?: readonly [string, string | number][];
};

/**
 * A value expression as one query line reads it: which spec ARG it names, and — when it arrived
 * through a hoisted const rather than a direct `<param>.<arg>` read — that const's own name.
 *
 * `local` is carried rather than discarded because a guard and the `set` call it wraps have to
 * name the same EXPRESSION, not merely the same arg: `renderQueryLines` builds both from one
 * `valueExpr(q, ctx)` string, so `if (lim !== undefined) { u.searchParams.set("limit",
 * String(parsed.limit)); }` — two spellings of arg "limit" — is a shape it cannot write, and
 * accepting it would derive a spec that re-emits different bytes.
 */
type ValueRef = { readonly arg: string; readonly local: string | undefined };

/**
 * `<hoistedConst>` or `<param>.<arg>` -> the ARG name, plus the const it arrived through.
 *
 * `locals` is `splitHoists`'s map, keyed by the const's own identifier. An identifier that is not
 * in it is not a hoisted local this recognizer can name, and is refused rather than guessed at —
 * the same rule `path-template.ts`'s `placeholderFor` applies to a bare identifier.
 *
 * The bare-member form is resolved WITHOUT checking the receiver, the same lax rule `hoists.ts`'s
 * `memberArgName` and `path-template.ts`'s `argNameFromExpr` already use — pinning a check here
 * that neither use site makes would create a second, inconsistent notion of "the param".
 * `memberName`/`memberObject` carry the computed-member guard both of those cite: `parsed[key]`
 * has an Identifier `property` too, naming the KEY variable rather than an arg.
 */
function valueRef(
  node: AstNode | undefined,
  locals: ReadonlyMap<string, PathLocal>,
  param?: string,
): ValueRef | undefined {
  const local = identName(node);
  if (local !== undefined) {
    const hoisted = locals.get(local);
    return hoisted === undefined ? undefined : { arg: hoisted.arg, local };
  }

  // `param`, when given, pins the receiver: a `cli` handler's flag reads `p.<arg>`, and its argv
  // is itself named `args`, so `args.length` would otherwise read as an arg named `length`.
  const receiver = identName(memberObject(node));
  if (receiver === undefined || (param !== undefined && receiver !== param)) return undefined;
  const arg = memberName(node);
  return arg === undefined ? undefined : { arg, local: undefined };
}

type SetCall = {
  readonly name: string;
  readonly value: ValueRef;
  readonly wrapped: boolean;
  readonly table?: [string, string | number][];
};

/**
 * `<urlVar>.searchParams.set("<name>", <value>)` — the receiver pinned to the `new URL` const's
 * own binding, and the method pinned to `set`. `renderQueryLines` writes only `set`; accepting
 * `append` too would claim a statement with different semantics (repeated keys) for a spec that
 * regenerates `set`.
 *
 * The receiver is a TWO-level member expression, which `methodCallTo` deliberately does not
 * model — see `calleeOf`'s docstring in read.ts, which names this exact call and spells out the
 * composition used here, each step keeping its own guard.
 */
function setCall(
  expr: AstNode | undefined,
  sink: EntrySink,
  locals: ReadonlyMap<string, PathLocal>,
  param?: string,
): SetCall | undefined {
  const args = callArgs(expr);
  if (args?.length !== 2) return undefined;
  if (!sink(calleeOf(expr))) return undefined;

  const name = stringLit(args[0]);
  if (name === undefined) return undefined;

  const wrapper = callTo(args[1], "String", 1);
  const inner = wrapper === undefined ? args[1] : wrapper[0];
  const wrapped = wrapper !== undefined;
  // A map's `{ … }[value]` lookup, or the value itself. The table is read here and held against
  // the arg's `values` by the caller, which has them.
  const lookup = literalLookup(inner);
  if (lookup !== undefined) {
    const table = mapTable(lookup.table);
    const value = valueRef(lookup.index, locals, param);
    if (table === undefined || value === undefined) return undefined;
    return { name, value, wrapped, table };
  }
  const value = valueRef(inner, locals, param);
  return value === undefined ? undefined : { name, value, wrapped };
}

/**
 * Which call an entry line sends its value through, judged on the call's CALLEE: the query
 * branch's `<urlVar>.searchParams.set`, or a `cli` tool's `args.push` (src/emit/server/cli.ts,
 * which writes its flag lines through the emitter's same `renderQueryLines`). Everything else
 * about the line — the guard, the `String(...)` wrap, a map's lookup — is read once for both.
 */
export type EntrySink = (callee: AstNode | undefined) => boolean;

/**
 * `<urlVar>.searchParams.set` — the receiver pinned to the `new URL` const's own binding, and the
 * method to `set`; the receiver is a TWO-level member expression, which `methodCallTo` does not
 * model (see `calleeOf` in read.ts).
 */
export function searchParamsSink(urlVar: string): EntrySink {
  return (callee) => {
    if (memberName(callee) !== "set") return false;
    const receiver = memberObject(callee);
    if (memberName(receiver) !== "searchParams") return false;
    return isIdent(memberObject(receiver), urlVar);
  };
}

/** `<value> !== <right>`, with `<value>` required to be the same expression the `set` call reads. */
function isNotEqual(
  node: AstNode | undefined,
  right: (n: AstNode) => boolean,
  value: ValueRef,
  locals: ReadonlyMap<string, PathLocal>,
  param?: string,
): boolean {
  const b = binary(node);
  if (b?.operator !== "!==" || !right(b.right)) return false;
  const left = valueRef(b.left, locals, param);
  return left?.arg === value.arg && left.local === value.local;
}

/**
 * `<value> !== undefined` -> "absent"; `<value> !== undefined && <value> !== ""` -> "empty" —
 * `guardExpr`'s two forms (src/emit/server/query.ts), and no third.
 *
 * The two are distinguishable by node type alone: one `BinaryExpression` versus a
 * `LogicalExpression` of two, which read.ts's `binary` and `logical` keep strictly apart. Both
 * operands of the `&&` are checked, and both must name the SAME value expression the guarded
 * `set` call uses — a guard on one arg wrapping a `set` of another is a shape `renderQueryLines`
 * cannot write, and claiming it would derive an `omitWhen` attached to the wrong argument.
 */
function guardKind(
  test: AstNode,
  value: ValueRef,
  locals: ReadonlyMap<string, PathLocal>,
  param?: string,
): "absent" | "empty" | undefined {
  const notUndefined = (n: AstNode | undefined): boolean =>
    isNotEqual(n, (r) => isIdent(r, "undefined"), value, locals, param);

  if (notUndefined(test)) return "absent";

  const l = logical(test);
  if (l?.operator !== "&&" || !notUndefined(l.left)) return undefined;
  return isNotEqual(l.right, (r) => stringLit(r) === "", value, locals, param)
    ? "empty"
    : undefined;
}

/**
 * `if (<guard>) { <urlVar>.searchParams.set(...); }` — exactly one statement in the consequent
 * and no `else`, matching the three lines `renderQueryLines` pushes for a guarded entry.
 */
function guardedSet(
  statement: AstNode,
  sink: EntrySink,
  locals: ReadonlyMap<string, PathLocal>,
  param?: string,
): QueryLine | undefined {
  const s = ifStatement(statement);
  if (s === undefined || s.alternate !== undefined) return undefined;

  const body = blockBody(s.consequent);
  if (body?.length !== 1) return undefined;

  const set = setCall(expressionOf(body[0]!), sink, locals, param);
  if (set === undefined) return undefined;

  const omitWhen = guardKind(s.test, set.value, locals, param);
  if (omitWhen === undefined) return undefined;
  return {
    name: set.name,
    arg: set.value.arg,
    omitWhen,
    wrapped: set.wrapped,
    ...(set.table === undefined ? {} : { table: set.table }),
  };
}

/**
 * The `searchParams` statements of one query block, in order — refusing on the first statement
 * that is neither a bare `set` call nor an `if` wrapping exactly one.
 *
 * Zero statements yields `[]` rather than a refusal; it is `recognizeQueryBlock` that treats an
 * empty query as one, because the fact that makes it wrong lives there: `renderTool` emits the
 * `new URL` trio only inside `if (query !== undefined)`, and ToolSchema rejects an empty `query`
 * array, so a trio with no lines between it is not a shape the emitter can produce.
 */
export function recognizeQueryLines(
  statements: readonly AstNode[],
  urlVar: string,
  locals: ReadonlyMap<string, PathLocal>,
): QueryLine[] | undefined {
  return recognizeEntryLines(statements, searchParamsSink(urlVar), locals);
}

/**
 * `recognizeQueryLines` for any `EntrySink` — a `cli` tool's flags read through `args.push`.
 * `param`, when given, is the only receiver a `<param>.<arg>` value or guard may name.
 */
export function recognizeEntryLines(
  statements: readonly AstNode[],
  sink: EntrySink,
  locals: ReadonlyMap<string, PathLocal>,
  param?: string,
): QueryLine[] | undefined {
  const out: QueryLine[] = [];
  for (const statement of statements) {
    const bare = setCall(expressionOf(statement), sink, locals, param);
    if (bare !== undefined) {
      out.push({
        name: bare.name,
        arg: bare.value.arg,
        wrapped: bare.wrapped,
        ...(bare.table === undefined ? {} : { table: bare.table }),
      });
      continue;
    }
    const guarded = guardedSet(statement, sink, locals, param);
    if (guarded === undefined) return undefined;
    out.push(guarded);
  }
  return out;
}

/**
 * The `new URL(...)` prefix, in the two forms `baseExpr` (src/emit/server/fetch-helper.ts) can
 * write: the resolved literal text, or `` `${<baseConst>}` ``. Compared against the recognized
 * fetch helper's own fields by the caller — see `deriveRestKitSpec`, which is also where a
 * `literal` prefix's base is finally taken back OFF the path.
 *
 * The literal variant's field is named `leadingQuasi`, not `text` or `base`, and the name is
 * load-bearing: it is the template's whole leading quasi, which CONTAINS the base but is not it.
 * `renderPath` splices the prefix in as raw template text immediately ahead of the path's first
 * literal segment, so the two arrive fused (`https://api.x.test` + `/v1/items` -> one quasi
 * `https://api.x.test/v1/items`) with no marker between them. A base may itself carry a path
 * component (discord's `https://discord.com/api/v10`) and a query tool's path must start with "/"
 * (ToolSchema's `checkQueryPathPrefix`), so several splits of that quasi are byte-identical and
 * THIS recognizer cannot pick the right one — only the module's own fetch helper says where the
 * base ends. The quasi is handed over whole and the caller, which has that fact, does the split.
 * Reading this field as though it were the base is the single mistake the split exists to
 * prevent, so it is spelled so that the misreading does not survive being written down.
 */
export type BasePrefix =
  | { kind: "literal"; leadingQuasi: string }
  | { kind: "const"; name: string };

/**
 * A recognized query block. `path` still carries a `literal` base prefix (see `BasePrefix`); a
 * `const` one is already gone, because the base const is a whole template expression and dropping
 * it is unambiguous.
 *
 * There is no `staticStyle`, deliberately: `renderPath`'s fast path is
 * `if (!dynamic && prefix === "")`, so a query tool's non-empty prefix forces the template branch
 * regardless of `ctx.staticStyle`, exactly as a dynamic segment does. The path therefore carries
 * no evidence of the connector's convention, and reporting "template" for one would be reading
 * the prefix as if it were the convention — which `voteStaticPathStyle` BLOCKS on when another
 * tool votes "quoted", manufacturing a refusal against a module the emitter wrote correctly.
 */
export type QueryBlock = {
  readonly path: string;
  readonly query: QueryEntry[];
  /** Absent for the shared JSON client's search run, whose path is relative (`readSearchRun`). */
  readonly basePrefix?: BasePrefix;
  readonly hoistMeta: ReadonlyMap<string, HoistMeta>;
  /**
   * The expression the block's final `return` returns, left UNREAD — set only for the
   * `"binds-path"` tail, whose `return` carries a `jsonResult(await <helper>(path))` call rather
   * than the URL itself. Handed back rather than read here for the same reason
   * `recognizeHoistedBlock` hands its own `returned` back (hoists.ts): what a returned expression
   * means is the caller's concern, and only tools-hand.ts knows the fetch helper's local name to
   * check that call against.
   */
  readonly returned?: AstNode;
};

/**
 * The URL const's name, pinned rather than recovered. `renderTool` writes `const u = new URL(...)`
 * literally, and `RESERVED_IDENTIFIERS` (src/validate.ts) reserves "u" unconditionally BECAUSE it
 * does — so a module binding this URL to any other name is one this generator cannot reproduce,
 * and reading it anyway would derive a spec that re-emits `u` and byte-matches nothing.
 */
const URL_LOCAL = "u";

/**
 * The hand-rolled tail's path const, pinned for the same reason `URL_LOCAL` is: `renderTool`
 * (src/emit/server/tools-hand.ts) writes `` const path = `${u}`; `` literally and then
 * substitutes the bare identifier `path` into the fetch call (`callPath`), and
 * `RESERVED_IDENTIFIERS` (src/validate.ts) reserves "path" unconditionally BECAUSE it does.
 *
 * Exported because the statement that BINDS it is matched here while the call that READS it is
 * matched in tools-hand.ts, and the two must name the same binding. A second literal there is a
 * place for one side to be tightened while the other keeps accepting what its twin just learned
 * to reject — the rule hoists.ts's module docstring states.
 */
export const PATH_LOCAL = "path";

/** The `new URL(...)` argument: its base prefix, and the path template behind it. */
function prefixedPath(
  node: AstNode,
  locals: ReadonlyMap<string, PathLocal>,
): { path: string; basePrefix: BasePrefix } | undefined {
  // Always a template literal: `renderPath`'s quoted-string fast path requires `prefix === ""`,
  // and a query tool's prefix is `baseExpr(spec)`, which FetchHelperSchema keeps non-empty
  // (`base: z.string().min(1)`).
  const t = templateLiteral(node);
  const head = t?.quasis[0];
  if (t === undefined || head === undefined) return undefined;

  // The hoisted-base form, `` `${BASE}<path>` ``: `baseExpr` writes the expression as the very
  // first thing in the template, so the leading quasi is empty.
  //
  // An empty leading quasi does NOT prove the hoisted form on its own, and the check that
  // actually decides it is `identName` below. For rest-kit a literal base cannot produce one —
  // `base` is non-empty and the schema's rest-kit refine forbids `${env.X}` in it, so `baseExpr`
  // returns that literal text verbatim. Hand-rolled has no such refine: `baseExpr` runs
  // `resolveEnvRefs(base)` there, so a base of `"${env.HOST}/api"` renders `` `${HOST()}/api…` ``
  // — an empty leading quasi with a literal base behind it.
  //
  // An env-ref base is REFUSED, deliberately, not merely unhandled. It is refused here because
  // the first expression is a CallExpression, so `identName` returns undefined and no base const
  // is invented; the form with text ahead of the accessor (`"https://${env.HOST}/api"`) takes the
  // literal branch below instead and is refused by `rebaseQueryTools` (src/derive/index.ts),
  // whose docstring carries the proof that the two halves cover every UNESCAPED env-ref base
  // between them — and names the escaped form as the pre-existing hole neither of them closes.
  // Supporting it would mean a third `BasePrefix` variant spanning a quasi AND an expression,
  // splittable only against a base whose own value is decided per request — and the whole point
  // of `BasePrefix` is that this recognizer cannot pick the split, only the caller's fetch helper
  // can. Nothing in the corpus writes it (the hand-rolled query shape appears zero times across
  // 94 connectors, measured 2026-08-06), so the cost of the refusal is a named blocker on a spec
  // someone would have to write on purpose.
  //
  // An identifier already in `locals` is a path placeholder, not a base const, and is refused for
  // the same reason.
  if (head === "") {
    const name = identName(t.expressions[0]);
    if (name === undefined || locals.has(name)) return undefined;
    const path = recognizePathParts(t.quasis.slice(1), t.expressions.slice(1), locals);
    return path === undefined ? undefined : { path, basePrefix: { kind: "const", name } };
  }

  const path = recognizePathParts(t.quasis, t.expressions, locals);
  return path === undefined
    ? undefined
    : { path, basePrefix: { kind: "literal", leadingQuasi: head } };
}

/**
 * `` `${u}` `` — one expression, two empty quasis: the absolute URL both tails are built from.
 *
 * The template form is pinned, not `u` in any stringifying position. Ten corpus connectors write
 * `new URL(...)` in a buildPath callback and every one of them reaches for
 * `` `${u.pathname}${u.search}` `` or `u.toString()` instead — measured 2026-08-06 — so a lax
 * reader would claim ten modules this generator cannot reproduce.
 */
function isUrlTemplate(node: AstNode | undefined, urlVar: string): boolean {
  const t = templateLiteral(node);
  if (t?.expressions.length !== 1) return false;
  return t.quasis[0] === "" && t.quasis[1] === "" && isIdent(t.expressions[0], urlVar);
}

/** `` return `${u}`; `` — the rest-kit tail, whole. */
function isUrlReturn(statement: AstNode, urlVar: string): boolean {
  return isUrlTemplate(returnArgument(statement), urlVar);
}

/** `` const path = `${u}`; `` — the hand-rolled tail's first statement. See `PATH_LOCAL`. */
function isPathConst(statement: AstNode, urlVar: string): boolean {
  const decl = constDecl(statement);
  return decl?.name === PATH_LOCAL && isUrlTemplate(decl.init, urlVar);
}

/**
 * The hand-rolled tail: `` const path = `${u}`; `` then a `return`, whose argument is handed
 * back unread (see `QueryBlock.returned`). A `return` with no argument is refused — `renderTool`
 * always returns the fetch call — rather than recorded as a tool that returns nothing.
 */
function readPathConstTail(statements: readonly AstNode[], urlVar: string): AstNode | undefined {
  const [bind, ret] = statements;
  if (bind === undefined || ret === undefined) return undefined;
  if (!isPathConst(bind, urlVar) || ret.type !== "ReturnStatement") return undefined;
  return returnArgument(ret);
}

/**
 * `renderTool`'s query branch, whole: the hoists, `const u = new URL(<pathExpr>)`, the query
 * lines, and the `tail` the caller names — see this module's header for the two forms and why
 * the caller chooses rather than this function trying both.
 *
 * The tail is verified precisely rather than accepted as "any return"; `isUrlTemplate` carries
 * the corpus measurement behind that. The emitter's choice of the absolute form is deliberate and
 * documented at the `` `${u}` `` line in each emitter.
 *
 * `args` is `recognizeArgs`'s result — the schema's declared types, before `mergeHoistedArgs` —
 * which is what the `String(...)` wrapper is held against; see this module's header.
 */
/**
 * The recognized query lines as spec `query` entries, cross-checked against the args they name.
 *
 * Its own function because it is the one part of `recognizeQueryBlock` that reads neither the URL
 * const, the tail, nor the hoists: given the lines and the args it is decidable on its own, and
 * inline it was the block's only nested region.
 */
export function toQueryEntries(
  lines: readonly QueryLine[],
  args: Readonly<Record<string, ArgFields>>,
): QueryEntry[] | undefined {
  const query: QueryEntry[] = [];
  for (const line of lines) {
    const arg = args[line.arg];
    if (arg === undefined) return undefined;
    const map = line.table === undefined ? undefined : mapFor(line.table, line.wrapped, arg);
    if (line.table !== undefined && map === undefined) return undefined;
    // src/emit/server/query.ts's `wrapsInString`: the wrapper is written iff the declared type
    // is not "string", regardless of guardedness. Checked rather than recorded — see the header.
    // A mapped entry's wrapper is `mapFor`'s to check instead.
    if (map === undefined && line.wrapped !== (arg.type !== "string")) return undefined;
    query.push({
      name: line.name,
      arg: line.arg,
      ...(line.omitWhen === undefined ? {} : { omitWhen: line.omitWhen }),
      ...(map === undefined ? {} : { map }),
    });
  }
  return query;
}

/**
 * A map's table as the spec's `map`, or undefined when it is not what `mappedExpr` writes: its
 * keys must be the arg's `values` IN ORDER (the emitter writes them in that order, so any other
 * order is a module it did not write), and `String(...)` must be present iff some value is a
 * number — the emitter's rule, checked rather than recorded, as `wrapsInString`'s is.
 */
function mapFor(
  table: readonly [string, string | number][],
  wrapped: boolean,
  arg: ArgFields,
): Record<string, string | number> | undefined {
  const values = arg.values;
  if (values?.length !== table.length) return undefined;
  if (!table.every(([key], i) => key === values[i])) return undefined;
  if (wrapped !== table.some(([, v]) => typeof v === "number")) return undefined;
  return Object.fromEntries(table);
}

/**
 * Which run a query block writes, and how it ends: rest-kit's `new URL` run returning the URL, the
 * hand-written helpers' `new URL` run binding `path` from it, or the shared JSON client's
 * `URLSearchParams` run binding a relative `path` (`readSearchRun`). The caller names it from what
 * the module's fetch helper is, so no form is accepted where the emitter would write another.
 */
export type QueryTail = "returns-url" | "binds-path" | "search";

export function recognizeQueryBlock(
  body: AstNode,
  args: Readonly<Record<string, ArgFields>>,
  tail: QueryTail,
  param?: string,
): QueryBlock | undefined {
  const statements = blockBody(body);
  if (statements === undefined) return undefined;

  const section = splitHoists(statements);
  const run = recognizeQueryRun(section.rest, args, tail, section.locals, param);
  return run === undefined ? undefined : { ...run, hoistMeta: section.hoistMeta };
}

/** The run's tail: `return \`${u}\`;`, or the `path` const and the call's returned expression. */
function readRunTail(
  tail: QueryTail,
  tailStatements: readonly AstNode[],
): { returned?: AstNode } | undefined {
  if (tail === "returns-url") {
    return isUrlReturn(tailStatements[0]!, URL_LOCAL) ? {} : undefined;
  }
  const returned = readPathConstTail(tailStatements, URL_LOCAL);
  return returned === undefined ? undefined : { returned };
}

/**
 * The query run with no hoists in front of it: the URL const, the query lines and the tail.
 * `recognizeQueryBlock` reads one after `splitHoists`; a `pathWhen` guard with its own query
 * writes one inside its `if` block (`renderTool`'s guard ladder), where the hoists — `locals` —
 * are the enclosing handler's, declared above the ladder.
 */
export function recognizeQueryRun(
  rest: readonly AstNode[],
  args: Readonly<Record<string, ArgFields>>,
  tail: QueryTail,
  locals: ReadonlyMap<string, PathLocal>,
  param?: string,
): Omit<QueryBlock, "hoistMeta"> | undefined {
  if (tail === "search") {
    return param === undefined ? undefined : readSearchRun(rest, args, locals, param);
  }
  const tailLength = tail === "binds-path" ? 2 : 1;
  // The URL const, at least one query line, and the tail. Fewer means either a missing tail or an
  // empty query, and `renderTool` writes the trio only for a non-empty one.
  if (rest.length < 2 + tailLength) return undefined;

  const urlDecl = constDecl(rest[0]!);
  if (urlDecl?.name !== URL_LOCAL) return undefined;
  const urlArgs = newOf(urlDecl.init, "URL", 1);
  if (urlArgs === undefined) return undefined;

  const prefixed = prefixedPath(urlArgs[0]!, locals);
  if (prefixed === undefined) return undefined;

  const tailRead = readRunTail(tail, rest.slice(-tailLength));
  if (tailRead === undefined) return undefined;
  const { returned } = tailRead;

  const lines = recognizeQueryLines(rest.slice(1, -tailLength), URL_LOCAL, locals);
  if (lines === undefined) return undefined;

  const query = toQueryEntries(lines, args);
  if (query === undefined) return undefined;

  return {
    path: prefixed.path,
    query,
    basePrefix: prefixed.basePrefix,
    ...(returned === undefined ? {} : { returned }),
  };
}

/**
 * The search run's two consts, pinned for the reason `URL_LOCAL` is: `renderSearchRun`
 * (src/emit/server/query.ts) writes `search` and `qs` literally, and `RESERVED_IDENTIFIERS`
 * reserves both because it does.
 */
const SEARCH_LOCAL = "search";
const QS_LOCAL = "qs";

/** `search.toString()`, no arguments. */
function isSearchToString(node: AstNode | undefined): boolean {
  return methodCallTo(node, SEARCH_LOCAL, "toString", 0) !== undefined;
}

/** `` qs === "" ? "" : `?${qs}` `` — the all-guarded suffix's one expression, whole. */
function isOptionalQuery(node: AstNode | undefined): boolean {
  const c = conditional(node);
  if (c === undefined || stringLit(c.consequent) !== "") return false;
  const test = binary(c.test);
  if (test?.operator !== "===" || !isIdent(test.left, QS_LOCAL) || stringLit(test.right) !== "") {
    return false;
  }
  const t = templateLiteral(c.alternate);
  return (
    t?.expressions.length === 1 &&
    t.quasis[0] === "?" &&
    t.quasis[1] === "" &&
    isIdent(t.expressions[0], QS_LOCAL)
  );
}

/**
 * The relative path a search run's `path` const carries, with `searchSuffix`'s text taken back off
 * the end: `` `<path>?${search.toString()}` `` when `mayBeEmpty` is false, and
 * `` `<path>${qs === "" ? "" : `?${qs}`}` `` when it is true. Which one is decided by the entries
 * and handed in, so a module writing the other is refused rather than read.
 */
function searchPath(
  node: AstNode | undefined,
  mayBeEmpty: boolean,
  locals: ReadonlyMap<string, PathLocal>,
): string | undefined {
  const t = templateLiteral(node);
  if (t?.quasis.at(-1) !== "" || t.expressions.length === 0) return undefined;
  const suffix = t.expressions.at(-1);
  const quasis = t.quasis.slice(0, -1);
  if (mayBeEmpty) {
    if (!isOptionalQuery(suffix)) return undefined;
  } else {
    const last = quasis.at(-1)!;
    if (!isSearchToString(suffix) || !last.endsWith("?")) return undefined;
    quasis[quasis.length - 1] = last.slice(0, -1);
  }
  return recognizePathParts(quasis, t.expressions.slice(0, -1), locals);
}

/**
 * The shared JSON client's query run — `renderSearchRun` (src/emit/server/query.ts), whole:
 *
 *   const search = new URLSearchParams();
 *   <search.set lines>
 *   const qs = search.toString();               (only when every entry is guarded)
 *   const path = `<relative path><suffix>`;
 *   return <jsonResult(await …(path))>;
 *
 * The `qs` const and the suffix's form are both held to the entries: an unguarded entry makes the
 * string non-empty and the emitter writes `?` outright, so `qs` beside one (or the `?` written
 * outright beside none) is a module it did not write. The path is relative, so there is no base
 * prefix to take off later. `param` is the handler's parameter, which every argument read in the
 * lines must name.
 */
function readSearchRun(
  rest: readonly AstNode[],
  args: Readonly<Record<string, ArgFields>>,
  locals: ReadonlyMap<string, PathLocal>,
  param: string,
): Omit<QueryBlock, "hoistMeta"> | undefined {
  // The search const, at least one line, the path const and the return.
  if (rest.length < 4) return undefined;
  const searchDecl = constDecl(rest[0]!);
  if (searchDecl?.name !== SEARCH_LOCAL) return undefined;
  if (newOf(searchDecl.init, "URLSearchParams", 0) === undefined) return undefined;

  const ret = rest.at(-1)!;
  if (ret.type !== "ReturnStatement") return undefined;
  const returned = returnArgument(ret);
  if (returned === undefined) return undefined;
  const pathDecl = constDecl(rest.at(-2));
  if (pathDecl?.name !== PATH_LOCAL) return undefined;

  const qsDecl = constDecl(rest.at(-3));
  const hasQs = qsDecl?.name === QS_LOCAL;
  if (hasQs && !isSearchToString(qsDecl.init)) return undefined;

  const lines = recognizeEntryLines(
    rest.slice(1, hasQs ? -3 : -2),
    (callee) => memberName(callee) === "set" && isIdent(memberObject(callee), SEARCH_LOCAL),
    locals,
    // The handler's own parameter pins every value's and guard's receiver: the run declares
    // `search` in the same block, so a lax `<anything>.<name>` would read `search.size` as an
    // argument named `size` and re-emit `p.size`.
    param,
  );
  if (lines === undefined || lines.length === 0) return undefined;
  const mayBeEmpty = lines.every((l) => l.omitWhen !== undefined);
  if (hasQs !== mayBeEmpty) return undefined;

  const path = searchPath(pathDecl.init, mayBeEmpty, locals);
  if (path === undefined) return undefined;
  const query = toQueryEntries(lines, args);
  if (query === undefined) return undefined;
  return { path, query, returned };
}
