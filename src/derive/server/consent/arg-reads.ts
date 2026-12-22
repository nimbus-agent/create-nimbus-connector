/** Reading which tool argument an expression in a consent config refers to. */

import { type ArgMode, cliArgRef, parsePathTemplate } from "../../../spec.ts";
import type { AstNode } from "../../ast.ts";
import {
  binary,
  boolLit,
  callArgs,
  calleeOf,
  conditional,
  identName,
  logical,
  memberOn,
  stringLit,
} from "../../read.ts";
import type { ArgFields } from "../args.ts";
import { hoistDefaultLiteral } from "../hoists.ts";
import type { ToolFields } from "../tools-hand.ts";

/** The parameter both config arrows take — `scopeTargetOf` and `capturePreState`. */
export const ARGS = "args";

/** What `renderHoists`/`inlineHoists` treat as hoisted: a defaulted or a boolean arg. */
function isHoisted(a: ArgFields): boolean {
  return a.default !== undefined || a.type === "boolean";
}

/**
 * The args a tool's HANDLER reads — its path, its guards, its query and its request body. An arg
 * the handler reads and that carries a default is hoisted there (or, in a rest-kit init callback,
 * inlined), so its default is already known by the time a config is read; a default the config
 * shows for an arg the handler reads WITHOUT one is a module the emitter did not write.
 */
export function handlerReads(tool: ToolFields): Set<string> {
  const out = new Set<string>();
  const addPath = (path: string | undefined): void => {
    if (path === undefined) return;
    for (const s of parsePathTemplate(path)) if (s.kind === "arg") out.add(s.name);
  };
  addPath(tool.path);
  for (const g of tool.pathWhen ?? []) {
    out.add(g.absent);
    addPath(g.path);
  }
  for (const q of tool.query ?? []) out.add(q.arg);
  // A `cli` handler reads the args its command names as words, and every flag's.
  for (const word of tool.command ?? []) {
    const ref = cliArgRef(word);
    if (ref !== undefined) out.add(ref);
  }
  for (const f of tool.flags ?? []) out.add(f.arg);
  if (tool.method !== undefined) {
    // The default body is every arg the URL does not carry, so with no explicit mapping every arg
    // is read somewhere; with one, exactly the mapped args are.
    for (const a of tool.body === undefined ? Object.keys(tool.args) : Object.keys(tool.body)) {
      out.add(a);
    }
  }
  return out;
}

/**
 * `args` with `value` recorded as `name`'s default, or undefined when that contradicts what is
 * already known: a different default, or none on an arg the handler reads (see `handlerReads`).
 */
function withDefault(
  args: Record<string, ArgFields>,
  name: string,
  value: string | number | boolean,
  reads: ReadonlySet<string>,
): Record<string, ArgFields> | undefined {
  const declared = Object.hasOwn(args, name) ? args[name] : undefined;
  if (declared === undefined || declared.type === "boolean") return undefined;
  if (declared.default !== undefined) return declared.default === value ? args : undefined;
  if (reads.has(name)) return undefined;
  return { ...args, [name]: { ...declared, default: value } };
}

/** A declared, un-hoisted arg read as the bare `args.<name>`. */
function bareArg(node: AstNode | undefined, args: Record<string, ArgFields>): string | undefined {
  const name = memberOn(node, ARGS);
  if (name === undefined || !Object.hasOwn(args, name)) return undefined;
  return isHoisted(args[name]!) ? undefined : name;
}

type ArgRead = {
  readonly name: string;
  readonly bool: boolean;
  readonly args: Record<string, ArgFields>;
};

/**
 * One arg reference inside a config arrow, in any of `inlineHoists`' three forms — the bare
 * member for an un-hoisted arg, `args.<name> ?? <default>` for a defaulted one, and
 * `args.<name> === true ? "true" : "false"` for a boolean.
 */
export function argRead(
  node: AstNode | undefined,
  args: Record<string, ArgFields>,
  reads: ReadonlySet<string>,
): ArgRead | undefined {
  const bare = bareArg(node, args);
  if (bare !== undefined) return { name: bare, bool: false, args };

  const l = logical(node);
  if (l?.operator === "??") {
    const name = memberOn(l.left, ARGS);
    const value = hoistDefaultLiteral(l.right);
    if (name === undefined || value === undefined) return undefined;
    const merged = withDefault(args, name, value, reads);
    return merged === undefined ? undefined : { name, bool: false, args: merged };
  }

  const c = conditional(node);
  if (c === undefined) return undefined;
  if (stringLit(c.consequent) !== "true" || stringLit(c.alternate) !== "false") return undefined;
  const test = binary(c.test);
  if (test?.operator !== "===" || boolLit(test.right) !== true) return undefined;
  const name = memberOn(test.left, ARGS);
  if (name === undefined || args[name]?.type !== "boolean" || !Object.hasOwn(args, name)) {
    return undefined;
  }
  return { name, bool: true, args };
}

/** The two wrappers `argExpression` (src/emit/server/path-template.ts) writes, by callee. */
const WRAPPERS: ReadonlyMap<string, ArgMode> = new Map<string, ArgMode>([
  ["String", "num"],
  ["encodeURIComponent", "enc"],
]);

type Placeholder = {
  readonly text: string;
  readonly readsArg: boolean;
  readonly args: Record<string, ArgFields>;
};

/** One `${…}` of a before-state path: an env accessor call, or an arg read, optionally wrapped. */
export function placeholder(
  node: AstNode,
  args: Record<string, ArgFields>,
  reads: ReadonlySet<string>,
): Placeholder | undefined {
  const callee = identName(calleeOf(node));
  const callArguments = callArgs(node);
  if (callee !== undefined && callArguments !== undefined) {
    const mode = WRAPPERS.get(callee);
    if (mode === undefined) {
      return callArguments.length === 0
        ? { text: `\${env.${callee}}`, readsArg: false, args }
        : undefined;
    }
    if (callArguments.length !== 1) return undefined;
    const read = argRead(callArguments[0], args, reads);
    if (read === undefined) return undefined;
    return { text: `\${arg.${read.name}|${mode}}`, readsArg: true, args: read.args };
  }
  const read = argRead(node, args, reads);
  if (read === undefined) return undefined;
  return {
    text: `\${arg.${read.name}${read.bool ? "|bool" : ""}}`,
    readsArg: true,
    args: read.args,
  };
}
