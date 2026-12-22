/** One `set` call on the query string, and the guard around it. */

import type { AstNode } from "../../ast.ts";
import {
  binary,
  blockBody,
  callArgs,
  calleeOf,
  callTo,
  expressionOf,
  identName,
  ifStatement,
  isIdent,
  literalLookup,
  logical,
  memberName,
  memberObject,
  numericValue,
  quoteMinimalProps,
  stringLit,
} from "../../read.ts";
import type { PathLocal } from "../path-template.ts";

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
export function setCall(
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
export function guardedSet(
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
