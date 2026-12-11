import type { PathWhen, StaticPathStyle } from "../../spec.ts";
import type { AstNode } from "../ast.ts";
import { binary, blockBody, ifStatement, isIdent, memberOn, returnArgument } from "../read.ts";
import type { BasePrefix, QueryEntry } from "./query.ts";

/**
 * The inverse of `renderTool`'s guard ladder (src/emit/server/tools-hand.ts):
 *
 *   if (<param>.<absent> === undefined) {
 *     return <the same call the fallthrough makes, around a different path>;
 *   }
 *   ...
 *   return <call>;
 *
 * The emitter writes guard-return, guard-return, fallthrough — never an `else`, never a compound
 * test, never a test other than `=== undefined`. Each of those three is REFUSED here rather than
 * read as a near-miss, and none of the three is a formatting difference:
 *
 *   - an `else` makes the fallthrough conditional, so the ladder's "and otherwise" is no longer
 *     what the module says;
 *   - a compound guard (`<param>.a === undefined && <param>.b === undefined` — semgrep's shape)
 *     means ONE path when ALL of them are absent, where a ladder means a different path PER
 *     argument. Reading it as a ladder would change behaviour, which is why `binary` is the
 *     reader and a LogicalExpression falls out on its own;
 *   - measured 2026-08-09 against the pre-move `packages/mcp-connectors` tree `67c7390a`, all
 *     twelve corpus connectors that branch on an optional argument test `=== undefined` and
 *     nothing else, so any other test is a hand-written shape this generator was never asked to
 *     produce.
 */

/**
 * What the caller's return-shape reader hands back for one `return jsonResult(await …)` —
 * `pathFromJsonResult`'s result (server/tools-hand.ts), named structurally rather than imported.
 *
 * A callback, not an import, and that is the whole reason this module can exist beside its
 * caller: `tools-hand.ts` imports THIS module to try the ladder, so importing its reader back
 * would be a runtime import cycle. Parameterising instead keeps the dependency one-way and keeps
 * the return shape defined exactly once — this module never learns what a `jsonResult(await
 * <helper>(…))` call looks like, only what a LADDER looks like.
 */
export type ReturnReader = (node: AstNode | undefined) =>
  | {
      readonly path: string;
      readonly staticStyle?: StaticPathStyle;
      readonly method?: string;
      readonly bodyNode?: AstNode;
    }
  | undefined;

/**
 * The query run a guard or the fallthrough writes when it carries a query (`renderTool`'s guard
 * ladder, src/emit/server/tools-hand.ts): the URL const, the `searchParams` lines, the `path`
 * binding and the `return`. A callback for `ReturnReader`'s reason — the caller owns both the
 * query recognizer and the check that the returned call fetches `path` through the read helper.
 * Its `path` still carries the base prefix, which only the fetch helper can take off.
 */
export type QueryRunReader = (
  statements: readonly AstNode[],
) =>
  | { readonly path: string; readonly query: QueryEntry[]; readonly basePrefix?: BasePrefix }
  | undefined;

export type ConditionalPath = {
  readonly pathWhen: PathWhen[];
  /** The final unguarded return's path — the tool's own `path`. */
  readonly path: string;
  /** The fallthrough's own query, when it builds one, and the prefix its `path` still carries. */
  readonly query?: QueryEntry[];
  readonly basePrefix?: BasePrefix;
  /**
   * Per guard, in `pathWhen` order: the prefix a guard's query path still carries, if it has one.
   * Absent when no guard builds a query, so a plain ladder's result is what it always was.
   */
  readonly guardPrefixes?: (BasePrefix | undefined)[];
  /**
   * The one static-path-style vote this tool carries, over the fallthrough AND every guard: all
   * of them go through `renderPath` with the SAME `RenderContext` (src/emit/server/
   * tools-hand.ts), so two paths in one ladder disagreeing about the convention is a module the
   * emitter cannot have written, and is refused rather than voted on with whichever one came
   * first.
   */
  readonly staticStyle?: StaticPathStyle;
};

/**
 * One recovered return, restricted to the READ helper's bodyless one-argument call.
 *
 * A ladder over the WRITE helper is a shape the emitter can write (`pathWhen` is legal on a POST)
 * and this reader deliberately refuses it: every rung repeats `renderBodyExpr`'s output verbatim,
 * so accepting a ladder whose rungs carry bodies would mean pinning those body expressions equal
 * to each other, and nothing at this layer can compare two expression NODES — only the module
 * source could, which the tool recognizers do not have. Reading only the fallthrough's body and
 * ignoring the rungs' would claim a module that re-emits with the wrong body in every guard. A
 * refusal claims nothing and shows up by name in the blocker histogram; a wrong claim does not.
 */
function plainReadPath(
  node: AstNode | undefined,
  readReturn: ReturnReader,
): { path: string; staticStyle?: StaticPathStyle } | undefined {
  const recovered = readReturn(node);
  if (recovered === undefined) return undefined;
  if (recovered.method !== undefined || recovered.bodyNode !== undefined) return undefined;
  return recovered;
}

/** The block-bodied `{ return <call>; }` a guard's consequent always is — nothing else. */
function returnedFromBlock(consequent: AstNode): AstNode | undefined {
  const statements = blockBody(consequent);
  if (statements?.length !== 1) return undefined;
  const only = statements[0]!;
  if (only.type !== "ReturnStatement") return undefined;
  return returnArgument(only);
}

/**
 * One rung: `if (<param>.<absent> === undefined) { return <call>; }`.
 *
 * `param` is an INPUT, never the literal `"p"`. The corpus writes three spellings — measured
 * 2026-08-09 against the pre-move `packages/mcp-connectors` tree `67c7390a`, by grepping every
 * connector's `src/*.ts` for `async (<name>) =>`: 215 `p`, 92 `parsed`, 4 `data`. (The pattern is
 * not spelled out here: it contains a glob that would close this comment.) A reader hardcoding `p.`
 * would fail 92 handlers SILENTLY — a recognizer that matches nothing simply leaves the connector
 * blocked, which is indistinguishable from a connector that genuinely cannot be read, and every
 * other test in this module's test file would still pass. `tools-hand.ts` already threads the name
 * through for the same reason (`ToolFields.query`'s docstring: "parameterised only by the handler's
 * parameter name").
 *
 * `memberOn` is what pins the receiver: unlike `hoists.ts`'s and `path-template.ts`'s deliberately
 * lax `<anything>.<name>` reads, a guard's test is the ONE place the parameter identity decides
 * whether a statement is a rung at all — `someOtherObject.buildId === undefined` is not a test on
 * this tool's argument, and reading it as one would name a guard after an argument the connector
 * never declared.
 */
function recognizeRung(
  statement: AstNode,
  param: string,
  readReturn: ReturnReader,
  readQuery: QueryRunReader,
): { guard: PathWhen; staticStyle?: StaticPathStyle; basePrefix?: BasePrefix } | undefined {
  const parts = ifStatement(statement);
  // An `else` is refused before anything else is read: the emitter writes guard-return with no
  // alternate at all, and an if/else says something a ladder cannot.
  if (parts === undefined || parts.alternate !== undefined) return undefined;

  // `binary`, not `logical` — a compound guard is a LogicalExpression and is refused here by node
  // type, which is the refusal this reader most needs to make. See the module docstring.
  const test = binary(parts.test);
  if (test?.operator !== "===" || !isIdent(test.right, "undefined")) return undefined;
  const absent = memberOn(test.left, param);
  if (absent === undefined) return undefined;

  // A guard with its own query writes the query run inside its block; any other guard is the
  // single `return`. Which one is decided by the block's length: a query run is at least four
  // statements, so the two readers can never both accept one block.
  const consequent = blockBody(parts.consequent);
  if (consequent !== undefined && consequent.length > 1) {
    const run = readQuery(consequent);
    if (run === undefined) return undefined;
    return { guard: { absent, path: run.path, query: run.query }, basePrefix: run.basePrefix };
  }
  const recovered = plainReadPath(returnedFromBlock(parts.consequent), readReturn);
  if (recovered === undefined) return undefined;
  return { guard: { absent, path: recovered.path }, staticStyle: recovered.staticStyle };
}

/**
 * A run of guard rungs followed by exactly one unguarded `return`, or undefined for anything else
 * — including a handler with NO rung at all, which is the ordinary single-path shape
 * `recognizeHoistedBlock` reads and not this reader's business.
 *
 * `statements` is the handler block's tail, after `splitHoists` has taken the hoisted-argument
 * consts off the front: a guard's path is a path like any other and may name a hoisted local, so
 * the caller resolves those through the `locals` map it binds into `readReturn`.
 */
export function recognizeConditionalPath(
  statements: readonly AstNode[],
  param: string,
  readReturn: ReturnReader,
  readQuery: QueryRunReader,
): ConditionalPath | undefined {
  const { pathWhen, guardPrefixes, styles, end } = readRungs(
    statements,
    param,
    readReturn,
    readQuery,
  );
  if (pathWhen.length === 0) return undefined;

  // Whatever ended the run must be the fallthrough and nothing more: one `return`, or the query
  // run the fallthrough writes when the tool has a `query`. A statement the rung reader refused —
  // an `else`, a compound test — lands here as an extra statement rather than as a silently
  // dropped one, so a near-miss ladder is refused whole instead of read as a shorter one.
  const rest = statements.slice(end);
  if (rest.length !== 1) {
    return queryFallthrough(rest, readQuery, pathWhen, guardPrefixes, styles);
  }
  const last = rest[0]!;
  if (last.type !== "ReturnStatement") return undefined;

  const fallthrough = plainReadPath(returnArgument(last), readReturn);
  if (fallthrough === undefined) return undefined;
  if (fallthrough.staticStyle !== undefined) styles.add(fallthrough.staticStyle);
  if (styles.size > 1) return undefined;

  const [staticStyle] = styles;
  return {
    pathWhen,
    path: fallthrough.path,
    ...withGuardPrefixes(guardPrefixes),
    ...(staticStyle === undefined ? {} : { staticStyle }),
  };
}

/** The leading run of guard rungs, what each one voted, and the index of the first non-rung. */
function readRungs(
  statements: readonly AstNode[],
  param: string,
  readReturn: ReturnReader,
  readQuery: QueryRunReader,
) {
  const pathWhen: PathWhen[] = [];
  const guardPrefixes: (BasePrefix | undefined)[] = [];
  const styles = new Set<StaticPathStyle>();
  let end = 0;
  for (; end < statements.length; end++) {
    const rung = recognizeRung(statements[end]!, param, readReturn, readQuery);
    if (rung === undefined) break;
    pathWhen.push(rung.guard);
    guardPrefixes.push(rung.basePrefix);
    if (rung.staticStyle !== undefined) styles.add(rung.staticStyle);
  }
  return { pathWhen, guardPrefixes, styles, end };
}

/** The fallthrough of a ladder whose tool has a `query`: the query run in place of one `return`. */
function queryFallthrough(
  rest: readonly AstNode[],
  readQuery: QueryRunReader,
  pathWhen: PathWhen[],
  guardPrefixes: (BasePrefix | undefined)[],
  styles: ReadonlySet<StaticPathStyle>,
): ConditionalPath | undefined {
  const run = readQuery(rest);
  if (run === undefined) return undefined;
  // A query path carries no static-path-style evidence (see QueryBlock), so only the plain
  // rungs voted; they still have to agree with one another.
  if (styles.size > 1) return undefined;
  const [staticStyle] = styles;
  return {
    pathWhen,
    path: run.path,
    query: run.query,
    basePrefix: run.basePrefix,
    ...withGuardPrefixes(guardPrefixes),
    ...(staticStyle === undefined ? {} : { staticStyle }),
  };
}

function withGuardPrefixes(prefixes: (BasePrefix | undefined)[]): {
  guardPrefixes?: (BasePrefix | undefined)[];
} {
  return prefixes.some((p) => p !== undefined) ? { guardPrefixes: prefixes } : {};
}
