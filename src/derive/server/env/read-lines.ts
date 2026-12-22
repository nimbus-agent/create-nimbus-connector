/** The variable reads and the guard at the top of an env accessor. */

import type { AstNode } from "../../ast.ts";
import {
  binary,
  blockBody,
  callTo,
  computedMember,
  constDecl,
  functionBody,
  ifStatement,
  isIdent,
  logical,
  memberName,
  memberObject,
  memberOn,
  newOf,
  optionalCallCallee,
  optionalMemberName,
  optionalMemberObject,
  stringLit,
  throwArgument,
} from "../../read.ts";

/**
 * `process.env["VAR"]?.trim()` -> `VAR`.
 *
 * The `?.trim` step is a genuinely optional-chain node (OptionalCallExpression whose callee is
 * an OptionalMemberExpression), a distinct shape from the plain calls the rest of the deriver
 * reads — `optionalCallCallee`/`optionalMemberName`/`optionalMemberObject` are its guarded
 * analogues of `calleeOf`/`memberName`/`memberObject`. `process.env["VAR"]` itself is a plain,
 * deliberately COMPUTED member — the bracketed "VAR" is the point, not a hazard — so it is read
 * with `computedMember` rather than rejected the way `memberName` would reject any computed
 * member.
 */
function envVarRead(init: AstNode | undefined): string | undefined {
  const callee = optionalCallCallee(init);
  const name = optionalMemberName(callee) ?? memberName(callee);
  if (name !== "trim") return undefined;
  const member = optionalMemberObject(callee) ?? memberObject(callee);
  const computed = computedMember(member);
  if (computed === undefined) return undefined;
  return memberOn(computed.object, "process") === "env" ? computed.key : undefined;
}

/**
 * `kit` marks a read through the shared module's own readers — `requiredEnv("<VAR>")`, which
 * carries its guard, or `optionalEnv("<VAR>", "<default>")` — the form src/emit/server/env.ts's
 * `kitReads` writes on a module that fetches through `shared/env-json-api.ts`.
 */
export type ReadLine = { var: string; binding: string; default?: string; kit?: true };

/**
 * One `const <binding> = process.env["<VAR>"]?.trim();` line, or its defaulted form
 * `... || "<default>"` — the two shapes `readLines` in src/emit/server/env.ts writes.
 *
 * `constDecl` carries the `kind === "const"` guard this line used to check by hand — without it,
 * `let <binding> = process.env[...]?.trim();` passed every check below and was claimed as the
 * documented `const` read line, same gap as server/index.ts's isRegistrarConst.
 */
export function parseReadLine(stmt: AstNode): ReadLine | undefined {
  const decl = constDecl(stmt);
  if (decl?.init === undefined) return undefined;
  const binding = decl.name;
  const init = decl.init;

  const required = callTo(init, "requiredEnv", 1);
  if (required !== undefined) {
    const variable = stringLit(required[0]);
    return variable === undefined ? undefined : { var: variable, binding, kit: true };
  }
  const optional = callTo(init, "optionalEnv", 2);
  if (optional !== undefined) {
    const variable = stringLit(optional[0]);
    const fallback = stringLit(optional[1]);
    if (variable === undefined || fallback === undefined) return undefined;
    return { var: variable, binding, default: fallback, kit: true };
  }

  const or = logical(init);
  if (or?.operator === "||") {
    const variable = envVarRead(or.left);
    const right = stringLit(or.right);
    if (variable === undefined || right === undefined) return undefined;
    return { var: variable, binding, default: right };
  }

  const variable = envVarRead(init);
  return variable === undefined ? undefined : { var: variable, binding };
}

/** Flatten a left-associative chain of `||` into its leaves, in source order. */
function flattenOr(node: AstNode): AstNode[] {
  const or = logical(node);
  if (or?.operator === "||") {
    return [...flattenOr(or.left), ...flattenOr(or.right)];
  }
  return [node];
}

/** `<binding> === undefined` or `<binding> === ""`, one leaf of the guard's `||` chain. */
function isBindingCompare(node: AstNode, binding: string, rhs: "undefined" | ""): boolean {
  const b = binary(node);
  if (b?.operator !== "===" || !isIdent(b.left, binding)) return false;
  return rhs === "undefined" ? isIdent(b.right, "undefined") : stringLit(b.right) === "";
}

/**
 * Verify the guard is exactly `guardLines` in src/emit/server/env.ts: for each read, in order,
 * the two-leaf pair `<binding> === undefined || <binding> === ""`, ORed across reads, throwing
 * `Error("<VAR> is not set")` (one var) or `Error("<VAR1> and <VAR2> ... must be set")` (many).
 * Anything else — a different message, a reordered condition, extra statements in the block —
 * is not this shape and must not be treated as though it were.
 */
export function verifyGuard(ifStmt: AstNode | undefined, reads: readonly ReadLine[]): boolean {
  const s = ifStatement(ifStmt);
  if (s === undefined) return false;
  const leaves = flattenOr(s.test);
  if (leaves.length !== reads.length * 2) return false;
  for (let i = 0; i < reads.length; i++) {
    const binding = reads[i]!.binding;
    if (!isBindingCompare(leaves[2 * i]!, binding, "undefined")) return false;
    if (!isBindingCompare(leaves[2 * i + 1]!, binding, "")) return false;
  }

  const body = blockBody(s.consequent);
  if (body?.length !== 1) return false;
  const args = newOf(throwArgument(body[0]!), "Error", 1);
  if (args === undefined) return false;
  const msg = stringLit(args[0]);
  if (msg === undefined) return false;

  const expected =
    reads.length === 1
      ? `${reads[0]!.var} is not set`
      : `${reads.map((r) => r.var).join(" and ")} must be set`;
  return msg === expected;
}

/**
 * A function's body statements when its LAST one is a `return` — undefined otherwise, an empty
 * body included. The frame every synchronous accessor shape shares: `renderEnvAccessor`,
 * `renderSplitAccessor`'s reader half and `renderBasic` each end in exactly one `return` of the
 * value their recognizer then classifies, so a body ending in anything else is none of them and
 * is refused before a single statement is read. What opens the body differs by shape —
 * `collectReadLines` for the first two, `collectBasicPairs` for `renderBasic` — and stays with
 * each caller; this is the part the three recognizers had each written out by hand.
 */
export function returningBody(fn: AstNode): AstNode[] | undefined {
  const statements = functionBody(fn);
  return statements?.at(-1)?.type === "ReturnStatement" ? statements : undefined;
}

type ReadSection = { readonly reads: ReadLine[]; readonly rest: AstNode[] };

/**
 * The leading run of `readLines` reads, and whatever statements follow it.
 *
 * The run stops at the FIRST statement `parseReadLine` refuses rather than scanning past it: a
 * non-read statement between two reads is not a shape `readLines` writes, and skipping it would
 * splice two halves of a different function into one entry. The refused statement stays in
 * `rest`, which accepts it only as the guard or the `return` — `splitBodyTail` judges it on the
 * count, `verifyGuard` on the guard's exact shape.
 */
export function collectReadLines(statements: readonly AstNode[]): ReadSection | undefined {
  const reads: ReadLine[] = [];
  let i = 0;
  while (i < statements.length) {
    const parsed = parseReadLine(statements[i]!);
    if (parsed === undefined) break;
    reads.push(parsed);
    i++;
  }
  if (reads.length === 0) return undefined;

  // A default is a per-entry property in the spec — readLines applies it to every var alike —
  // so a mix of defaulted and bare reads is not a shape this entry's spec field can produce.
  const defaults = new Set(reads.map((r) => r.default));
  if (defaults.size !== 1) return undefined;
  // And `kitReads` decides the form per entry, so one entry never mixes the two.
  if (new Set(reads.map((r) => r.kit === true)).size !== 1) return undefined;

  return { reads, rest: statements.slice(i) };
}

type BodyTail = { readonly guardNode?: AstNode; readonly returnStmt: AstNode };

/**
 * What follows the reads: exactly `[guard,] return` — a lone `return`, or one guard statement
 * then the `return`. Any other count is refused rather than having the extra statements ignored;
 * an accessor carrying a statement this recognizer does not model is not the documented shape,
 * and claiming it would drop whatever that statement does.
 */
export function splitBodyTail(rest: readonly AstNode[]): BodyTail | undefined {
  const returnStmt = rest.at(-1);
  if (returnStmt?.type !== "ReturnStatement") return undefined;
  if (rest.length === 1) return { returnStmt };
  if (rest.length === 2) return { guardNode: rest[0]!, returnStmt };
  return undefined;
}
