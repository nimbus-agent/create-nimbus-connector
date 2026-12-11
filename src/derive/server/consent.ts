/**
 * The write-safety declarations, read back from the consent registrar — the inverse of
 * src/emit/server/consent.ts.
 *
 * Three constructs carry them, and each is read whole or not at all, by the same discipline every
 * other recognizer here follows: an element in any form the emitter does not write is refused, and
 * the refusal surfaces as a named blocker rather than as a guess.
 *
 * - The consent import, `import { type ConsentServer, createWriteToolRegistrar } from "…";`.
 * - The registrar const, `const registerWriteTool = createWriteToolRegistrar(<server>, { connector,
 *   scopeEnv, scopeKinds })`, which yields `writeScope.kinds`. `connector` and `scopeEnv` are
 *   derived from the connector id, never chosen, so they are checked rather than recovered.
 * - Each write tool's config literal, `{ mutates, recoverable, scopeTargetOf[, capturePreState] }`,
 *   which yields the four per-tool fields.
 *
 * What this module reads is the CONFIG; the registration around it — the tool's name, schema and
 * handler — is read by the same recognizers a read tool goes through (server/tools-hand.ts,
 * server/tools-rest.ts), which hand the config here with the args they recovered.
 */
import { type ArgMode, cliArgRef, parsePathTemplate, type StaticPathStyle } from "../../spec.ts";
import type { AstNode } from "../ast.ts";
import {
  arrayElements,
  arrowFn,
  asExpression,
  awaited,
  bareKeyedProps,
  binary,
  blockBody,
  boolLit,
  callArgs,
  calleeOf,
  callTo,
  callToAny,
  conditional,
  constDecl,
  identName,
  ifStatement,
  importNames,
  importSource,
  isBareType,
  isIdent,
  isTypeOnlyImport,
  logical,
  memberName,
  memberObject,
  memberOn,
  newOf,
  numberLit,
  returnArgument,
  stringLit,
  templateLiteral,
  throwArgument,
} from "../read.ts";
import type { ArgFields } from "./args.ts";
import { literalWord } from "./cli.ts";
import { isThrowGuard } from "./fetch-helper.ts";
import { hoistDefaultLiteral } from "./hoists.ts";
import type { ToolFields } from "./tools-hand.ts";

/** The emitter's exact specifier (src/emit/server/consent.ts's `CONSENT_KIT`). */
const CONSENT_KIT = "../../../shared/consent-kit.ts";

/** The registrar const's name, which `renderWriteRegistrar` always writes. */
export const WRITE_REGISTRAR = "registerWriteTool";

/** The parameter both config arrows take — `scopeTargetOf` and `capturePreState`. */
const ARGS = "args";

/** `import { type ConsentServer, createWriteToolRegistrar } from "../../../shared/consent-kit.ts";` */
export function isConsentImport(node: AstNode): boolean {
  if (importSource(node) !== CONSENT_KIT || isTypeOnlyImport(node)) return false;
  const names = importNames(node);
  if (names?.length !== 2) return false;
  const [type, fn] = names;
  return (
    type?.imported === "ConsentServer" &&
    type.local === "ConsentServer" &&
    type.isType &&
    fn?.imported === "createWriteToolRegistrar" &&
    fn.local === "createWriteToolRegistrar" &&
    !fn.isType
  );
}

/**
 * Whether `node` is SOME `const <x> = createWriteToolRegistrar(…)`, whatever its arguments — used
 * only to tell a write registrar in the wrong form from a register function that has none, two
 * refusals that point at different work.
 */
export function isWriteRegistrarAttempt(node: AstNode | undefined): boolean {
  return callToAny(constDecl(node)?.init, "createWriteToolRegistrar") !== undefined;
}

/** `server`, or `server as ConsentServer` when `cast` — read-only-kit's `unknown` server. */
function isServerArg(node: AstNode | undefined, cast: boolean): boolean {
  if (!cast) return isIdent(node, "server");
  const as = asExpression(node);
  return isIdent(as?.expression, "server") && isBareType(as?.typeAnnotation, "ConsentServer");
}

/**
 * `const registerWriteTool = createWriteToolRegistrar(<server>, { connector: "<name>", scopeEnv:
 * "NIMBUS_MCP_<ID>_WRITE_SCOPE", scopeKinds: [<kinds>] });` -> the kinds, or undefined.
 *
 * The cast is the caller's to decide, from the style: hand-rolled and rest-kit pass the server
 * uncast (their parameter is already a `ConsentServer`), read-only-kit casts its `unknown` one.
 * Either form in the other style is a module this emitter did not write.
 */
export function writeRegistrarKinds(
  node: AstNode | undefined,
  name: string,
  cast: boolean,
): string[] | undefined {
  const decl = constDecl(node);
  if (decl?.name !== WRITE_REGISTRAR) return undefined;
  const args = callTo(decl.init, "createWriteToolRegistrar", 2);
  if (args === undefined || !isServerArg(args[0], cast)) return undefined;

  const props = bareKeyedProps(args[1]);
  if (props?.length !== 3) return undefined;
  const [connector, scopeEnv, scopeKinds] = props;
  if (connector?.key !== "connector" || stringLit(connector.value) !== name) return undefined;
  const id = name.toUpperCase().replaceAll("-", "_");
  if (
    scopeEnv?.key !== "scopeEnv" ||
    stringLit(scopeEnv.value) !== `NIMBUS_MCP_${id}_WRITE_SCOPE`
  ) {
    return undefined;
  }
  if (scopeKinds?.key !== "scopeKinds") return undefined;
  const elements = arrayElements(scopeKinds.value);
  if (elements === undefined || elements.length === 0) return undefined;
  const kinds: string[] = [];
  for (const element of elements) {
    const kind = stringLit(element);
    // A repeated kind is one parseSpec refuses ("more than once"), so no spec emits it.
    if (kind === undefined || kinds.includes(kind)) return undefined;
    kinds.push(kind);
  }
  return kinds;
}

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

/** The four per-tool declarations, as the spec spells them. */
export type WriteFields = {
  mutates: string;
  recoverable: boolean;
  scopeTarget: { kind: string; arg: string };
  preState?: { path: string } | { command: string[] };
};

export type RecognizedWriteConfig = {
  readonly fields: WriteFields;
  /**
   * The tool's args with any default the config revealed merged in. A default lives in no schema
   * text, only in the `?? <default>` that reads it, and a write tool's config can be the one place
   * an arg is read at all — a stub's scope arg, say. See `withDefault`.
   */
  readonly args: Record<string, ArgFields>;
  /** A static before-state path's spelling: evidence for the connector's `staticPathStyle`. */
  readonly staticStyle?: StaticPathStyle;
};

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
function handlerReads(tool: ToolFields): Set<string> {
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
function argRead(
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
function placeholder(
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
function helperPreState(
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
function cliPreState(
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
function restPreState(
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

/**
 * `(args) => ({ kind: "<kind>", value: <read> })`, where `<read>` is `args.<arg>`, or
 * `args.<arg> ?? "<default>"` for an arg with a default — `scopeValue`'s two forms. The arg must be
 * a declared string arg: the scope target is the string the scope check judges.
 */
function scopeTarget(
  node: AstNode,
  args: Record<string, ArgFields>,
  reads: ReadonlySet<string>,
): { kind: string; arg: string; args: Record<string, ArgFields> } | undefined {
  const arrow = arrowFn(node);
  if (arrow === undefined || arrow.isAsync || arrow.isBlock) return undefined;
  if (arrow.params.length !== 1 || !isIdent(arrow.params[0], ARGS)) return undefined;
  const props = bareKeyedProps(arrow.body);
  if (props?.length !== 2) return undefined;
  const [kindProp, valueProp] = props;
  if (kindProp?.key !== "kind" || valueProp?.key !== "value") return undefined;
  const kind = stringLit(kindProp.value);
  if (kind === undefined) return undefined;

  const read = argRead(valueProp.value, args, reads);
  if (read === undefined || read.bool) return undefined;
  if (read.args[read.name]?.type !== "string") return undefined;
  // `scopeValue` writes a default through JSON.stringify of a string default only.
  const declared = read.args[read.name]?.default;
  if (declared !== undefined && typeof declared !== "string") return undefined;
  return { kind, arg: read.name, args: read.args };
}

/**
 * A write tool's config literal, read against the tool its registration already yielded:
 * `{ mutates, recoverable, scopeTargetOf[, capturePreState] }`, exactly those keys, bare, in that
 * order, `capturePreState` present exactly when `recoverable` is false — the only pairing a spec
 * `parseSpec` accepts can emit.
 */
export function recognizeWriteConfig(
  node: AstNode,
  tool: ToolFields,
  reader: PreStateReader,
): RecognizedWriteConfig | undefined {
  const props = bareKeyedProps(node);
  if (props === undefined || (props.length !== 3 && props.length !== 4)) return undefined;
  const [mutatesProp, recoverableProp, scopeProp, preStateProp] = props;
  if (mutatesProp?.key !== "mutates" || recoverableProp?.key !== "recoverable") return undefined;
  if (scopeProp?.key !== "scopeTargetOf") return undefined;
  const mutates = stringLit(mutatesProp.value);
  const recoverable = boolLit(recoverableProp.value);
  if (mutates === undefined || recoverable === undefined) return undefined;
  if (recoverable !== (preStateProp === undefined)) return undefined;

  const reads = handlerReads(tool);
  const scope = scopeTarget(scopeProp.value, tool.args, reads);
  if (scope === undefined) return undefined;
  const fields: WriteFields = {
    mutates,
    recoverable,
    scopeTarget: { kind: scope.kind, arg: scope.arg },
  };
  if (preStateProp === undefined) return { fields, args: scope.args };

  return withPreState(fields, preStateProp, reader, scope.args, reads);
}

/** A non-recoverable write's `capturePreState` entry, read through the connector's reader kind. */
function withPreState(
  fields: WriteFields,
  preStateProp: { key: string; value: AstNode },
  reader: PreStateReader,
  scopeArgs: Record<string, ArgFields>,
  reads: ReturnType<typeof handlerReads>,
): RecognizedWriteConfig | undefined {
  if (preStateProp.key !== "capturePreState") return undefined;
  if (reader.kind === "cli") {
    // No runner means the module declares none, and a before-state read cannot have been written.
    if (reader.runner === undefined) return undefined;
    const read = cliPreState(preStateProp.value, reader.runner, scopeArgs, reads);
    if (read === undefined) return undefined;
    return { fields: { ...fields, preState: { command: read.command } }, args: read.args };
  }
  const path =
    reader.kind === "helper"
      ? helperPreState(preStateProp.value, reader.local, scopeArgs, reads)
      : restPreState(preStateProp.value, reader, scopeArgs, reads);
  if (!path?.path.startsWith("/")) return undefined;
  return {
    fields: { ...fields, preState: { path: path.path } },
    args: path.args,
    ...(path.staticStyle === undefined ? {} : { staticStyle: path.staticStyle }),
  };
}

/**
 * One tool's static-path-style evidence from its own path and its before-state path together. Both
 * are rendered with the connector's one `staticPathStyle`, so two static paths spelled differently
 * in one tool are a module the emitter did not write: `{ ok: false }`.
 */
export function combineStaticStyles(
  a: StaticPathStyle | undefined,
  b: StaticPathStyle | undefined,
): { ok: true; value: StaticPathStyle | undefined } | { ok: false } {
  if (a !== undefined && b !== undefined && a !== b) return { ok: false };
  return { ok: true, value: a ?? b };
}
