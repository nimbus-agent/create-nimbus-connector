/** The before-state read in each of its forms: helper, `cli` and rest-kit. */

import { cliArgRef, type StaticPathStyle } from "../../../spec.ts";
import type { AstNode } from "../../ast.ts";
import {
  arrayElements,
  arrowFn,
  awaited,
  bareKeyedProps,
  blockBody,
  callArgs,
  calleeOf,
  callTo,
  constDecl,
  ifStatement,
  isIdent,
  memberName,
  memberObject,
  memberOn,
  newOf,
  numberLit,
  returnArgument,
  stringLit,
  templateLiteral,
  throwArgument,
} from "../../read.ts";
import type { ArgFields } from "../args.ts";
import { literalWord } from "../cli.ts";
import { isThrowGuard } from "../fetch-helper.ts";
import { ARGS, argRead, placeholder } from "./arg-reads.ts";

/** How a write tool's before-state is read — the read helper, or rest-kit's own fetch. */
export type PreStateReader =
  | { readonly kind: "helper"; readonly local: string }
  /** A `cli` write's before-state, read through the connector's JSON runner. */
  | { readonly kind: "cli"; readonly runner: string | undefined }
  | {
      readonly kind: "rest";
      readonly fetch: string;
      readonly tokenEnv: string;
      readonly serviceLabel: string;
    };

type PreStatePath = {
  readonly path: string;
  readonly staticStyle?: StaticPathStyle;
  readonly readsArg: boolean;
  readonly args: Record<string, ArgFields>;
};

/**
 * The before-state read's path argument — `renderPath` with `inlineHoists`, so a defaulted or
 * boolean arg is read inline rather than through a const no arrow here declares.
 */
function preStatePath(
  node: AstNode | undefined,
  args: Record<string, ArgFields>,
  reads: ReadonlySet<string>,
): PreStatePath | undefined {
  const lit = stringLit(node);
  if (lit !== undefined) return { path: lit, staticStyle: "quoted", readsArg: false, args };
  const t = templateLiteral(node);
  if (t === undefined) return undefined;
  if (t.expressions.length === 0) {
    return { path: t.quasis[0]!, staticStyle: "template", readsArg: false, args };
  }
  let path = "";
  let readsArg = false;
  let merged = args;
  for (const [i, cooked] of t.quasis.entries()) {
    path += cooked;
    const expression = t.expressions[i];
    if (expression === undefined) continue;
    const p = placeholder(expression, merged, reads);
    if (p === undefined) return undefined;
    path += p.text;
    readsArg ||= p.readsArg;
    merged = p.args;
  }
  return { path, readsArg, args: merged };
}

/**
 * Whether the arrow's parameter list is the one the emitter writes for this path: `(args)` exactly
 * when the path reads an arg, `()` otherwise.
 */
function paramsFitPath(params: readonly AstNode[], path: PreStatePath): boolean {
  return path.readsArg ? params.length === 1 && isIdent(params[0], ARGS) : params.length === 0;
}

/** `async (args) => ({ before: await <local>(<path>) })` — through the read helper. */
export function helperPreState(
  node: AstNode,
  local: string,
  args: Record<string, ArgFields>,
  reads: ReadonlySet<string>,
): PreStatePath | undefined {
  const arrow = arrowFn(node);
  if (arrow === undefined || !arrow.isAsync || arrow.isBlock) return undefined;
  const props = bareKeyedProps(arrow.body);
  if (props?.length !== 1 || props[0]?.key !== "before") return undefined;
  const call = callTo(awaited(props[0].value), local, 1);
  const path = preStatePath(call?.[0], args, reads);
  if (path === undefined || !paramsFitPath(arrow.params, path)) return undefined;
  return path;
}

/**
 * `capturePreState: async (args) => ({ before: await <runner>([<command>]) })` -> the command, for a
 * `cli` write (src/emit/server/cli.ts's `renderCliCapturePreState`). An element is a literal word,
 * or an arg read in `inlineHoists`' forms (`argRead`) — a defaulted arg as `args.<x> ?? <default>`,
 * which is where that default can be recovered — wrapped in `String(...)` exactly when the arg is
 * a number. The parameter is written exactly when an element reads it.
 */
export function cliPreState(
  node: AstNode,
  runner: string,
  args: Record<string, ArgFields>,
  reads: ReadonlySet<string>,
): { command: string[]; args: Record<string, ArgFields> } | undefined {
  const arrow = arrowFn(node);
  if (arrow === undefined || !arrow.isAsync || arrow.isBlock) return undefined;
  const props = bareKeyedProps(arrow.body);
  if (props?.length !== 1 || props[0]?.key !== "before") return undefined;
  const elements = arrayElements(callTo(awaited(props[0].value), runner, 1)?.[0]);
  if (elements === undefined || elements.length === 0) return undefined;
  // Read twice. A default recovered from one element (`args.x ?? 1`) is unknown while the elements
  // before it are read, so an earlier bare `args.x` passes the first pass; the second, with every
  // default known, holds each element to it — `bareArg` refuses a bare read of a defaulted arg —
  // and must recover nothing new.
  const first = cliPreStateWords(elements, args, reads);
  const second = first === undefined ? undefined : cliPreStateWords(elements, first.args, reads);
  if (second === undefined || second.args !== first?.args) return undefined;
  const { command, args: current } = second;
  const readsParam = command.some((w) => cliArgRef(w) !== undefined);
  const params = arrow.params;
  if (readsParam ? params.length !== 1 || !isIdent(params[0], ARGS) : params.length !== 0) {
    return undefined;
  }
  return { command, args: current };
}

/** One pass of `cliPreState` over the before-state argv: its words, and the args after it. */
function cliPreStateWords(
  elements: readonly AstNode[],
  args: Record<string, ArgFields>,
  reads: ReadonlySet<string>,
): { command: string[]; args: Record<string, ArgFields> } | undefined {
  const command: string[] = [];
  let current = args;
  for (const element of elements) {
    if (stringLit(element) !== undefined) {
      const word = literalWord(element);
      if (word === undefined) return undefined;
      command.push(word);
      continue;
    }
    const wrapped = callTo(element, "String", 1);
    const read = argRead(wrapped === undefined ? element : wrapped[0], current, reads);
    if (read === undefined || read.bool) return undefined;
    if ((wrapped !== undefined) !== (read.args[read.name]?.type === "number")) return undefined;
    current = read.args;
    command.push(`\${arg.${read.name}}`);
  }
  return { command, args: current };
}

/** `` `<label> ${String(res.status)}: ${res.text.slice(0, 300)}` `` -> `<label>`. */
function statusMessageLabel(node: AstNode | undefined): string | undefined {
  const t = templateLiteral(node);
  if (t?.expressions.length !== 2 || t.quasis[1] !== ": " || t.quasis[2] !== "") return undefined;
  const head = t.quasis[0];
  if (!head?.endsWith(" ")) return undefined;
  const status = callTo(t.expressions[0], "String", 1);
  if (status === undefined || memberOn(status[0], "res") !== "status") return undefined;
  const slice = t.expressions[1];
  const sliceArgs = callArgs(slice);
  const callee = calleeOf(slice);
  if (memberName(callee) !== "slice" || memberOn(memberObject(callee), "res") !== "text") {
    return undefined;
  }
  if (sliceArgs?.length !== 2 || numberLit(sliceArgs[0]) !== 0 || numberLit(sliceArgs[1]) !== 300) {
    return undefined;
  }
  return head.slice(0, -1);
}

/**
 * rest-kit's before-state read, which takes its own token and checks `res.ok` itself:
 *
 *   async (args) => {
 *     const res = await <fetch>(requireProcessEnv("<TOKEN>"), <path>);
 *     if (!res.ok) { throw new Error(`<label> ${String(res.status)}: ${res.text.slice(0, 300)}`); }
 *     return { before: res.json };
 *   }
 *
 * The fetch, the token variable and the label must be the write factory's own: the emitter writes
 * all three from the spec fields that factory carries.
 */
export function restPreState(
  node: AstNode,
  reader: Extract<PreStateReader, { kind: "rest" }>,
  args: Record<string, ArgFields>,
  reads: ReadonlySet<string>,
): PreStatePath | undefined {
  const arrow = arrowFn(node);
  if (!arrow?.isAsync) return undefined;
  const statements = blockBody(arrow.body);
  if (statements?.length !== 3) return undefined;
  const [fetchStmt, guard, ret] = statements;

  const res = constDecl(fetchStmt);
  if (res?.name !== "res") return undefined;
  const call = callTo(awaited(res.init), reader.fetch, 2);
  const token = callTo(call?.[0], "requireProcessEnv", 1);
  if (stringLit(token?.[0]) !== reader.tokenEnv) return undefined;

  if (!isThrowGuard(guard)) return undefined;
  const thrown = blockBody(ifStatement(guard)?.consequent)?.[0];
  const message = newOf(throwArgument(thrown), "Error", 1);
  if (statusMessageLabel(message?.[0]) !== reader.serviceLabel) return undefined;

  const returned = bareKeyedProps(returnArgument(ret));
  if (returned?.length !== 1 || returned[0]?.key !== "before") return undefined;
  if (memberOn(returned[0].value, "res") !== "json") return undefined;

  const path = preStatePath(call?.[1], args, reads);
  if (path === undefined || !paramsFitPath(arrow.params, path)) return undefined;
  return path;
}
