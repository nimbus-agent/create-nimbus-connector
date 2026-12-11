import type { AstNode } from "../ast.ts";
import {
  arrayElements,
  bareKeyedProps,
  callArgs,
  calleeOf,
  identName,
  isIdent,
  memberName,
  memberObject,
  numericValue,
  startLine,
  stringLit,
} from "../read.ts";

export type ArgFields = {
  type: "string" | "number" | "boolean";
  optional?: true;
  int?: true;
  min?: number;
  max?: number;
  /**
   * The hoisted const name, when it differs from the arg's own key. Not recoverable from the
   * `z.object({...})` schema this file reads — `renderZodSchema` never encodes it — so it is
   * left unset here and filled in by tools-hand.ts's `recognizeOne`, which reads it off the
   * hoist statement itself (renderHoists writes `a.local ?? name`; see Gap A).
   */
  local?: string;
  /**
   * Same story as `local`: `renderZodSchema` never encodes a default value in the schema text
   * (`.optional()` is the only trace an optional-with-default arg leaves there), so this is
   * left unset here and filled in by tools-hand.ts from the `?? <default>` hoist statement
   * (Gap B).
   */
  default?: string | number | boolean;
  /** A `z.enum([...])` base's literals, in written order — the spec's `values`. */
  values?: string[];
};

/**
 * One tool's evidence for the connector-wide `argsSchemaStyle` vote — see `voteArgsSchemaStyle`
 * (src/derive/index.ts) for why a `propertyCount` of 0 abstains and why a single one-liner is
 * decisive while multi-line is not. Named because it was inlined at seven sites, and an inline
 * structural type is a place for one site to gain a field the other six silently ignore.
 */
export type SchemaShape = { readonly propertyCount: number; readonly oneLine: boolean };

const BASE_TYPES = new Set(["string", "number", "boolean"]);

export type ArgGuard = "generic" | "aws" | "az";

/** The guard schemas a `cli` tool's string args are emitted through, by spec value. */
const GUARDS: ReadonlyMap<string, ArgGuard> = new Map([
  ["cliArg", "generic"],
  ["awsCliArg", "aws"],
  ["azCliArg", "az"],
]);

/** `recognizeArgs`'s result: the args record it always produced, plus the inline/expanded
 * evidence this tool's own schema carries — see `recognizeArgs`'s docstring. */
export type ArgsResult = {
  args: Record<string, ArgFields>;
  /**
   * "inline" when the `z.object(...)` argument and its first property share a source line,
   * "expanded" when they do not, and omitted for an empty `z.object({})` — identical under
   * both conventions, so it is not evidence of either. index.ts's `voteArgsSchemaStyle`
   * consumes this across every tool; see that function's docstring for why the two labels are
   * NOT treated symmetrically.
   */
  schemaStyle?: "inline" | "expanded";
  /**
   * The `cli` argument guard a plain string arg was written through — `cliArg`, `awsCliArg` or
   * `azCliArg` in place of `z.string()` (src/emit/server/args.ts's `stringBase`) — as the spec's
   * `cli.argGuard`. Omitted when no arg uses one. A schema mixing two guards, a guard and a bare
   * `z.string()`, a guard outside a `cli` tool or a bare `z.string()` inside one is no spec's
   * output and is refused — `recognizeArgs`' `cli` flag says which tool is being read.
   */
  guard?: ArgGuard;
};

/**
 * The `SchemaShape` a recognized `z.object(...)` carries: how many properties it was written
 * with, and whether it was written on one line. The construction is shared for the reason the
 * type is named — four recognizers built this literal by hand (tools-hand.ts twice, tools-rest.ts
 * and search.ts's merged form), and a hand-built copy is a place for one of them to count
 * differently from the rest.
 */
export function schemaShapeOf(result: ArgsResult): SchemaShape {
  return {
    propertyCount: Object.keys(result.args).length,
    oneLine: result.schemaStyle === "inline",
  };
}

/** Every property's recognized fields, and the set of guards they spell their string args with. */
function recognizeProps(
  props: readonly { key: string; value: AstNode }[],
): { out: Record<string, ArgFields>; guards: Set<ArgGuard | "z.string"> } | undefined {
  const out: Record<string, ArgFields> = {};
  const guards = new Set<ArgGuard | "z.string">();
  for (const property of props) {
    const parsed = recognizeOne(property.value);
    if (parsed === undefined) return undefined;
    const { guard: argGuard, ...fields } = parsed;
    out[property.key] = fields;
    if (argGuard !== undefined) guards.add(argGuard);
    else if (fields.type === "string" && fields.values === undefined) guards.add("z.string");
  }
  return { out, guards };
}

/**
 * An empty object has no first property to compare against — "inline" and "expanded" both
 * spell it `z.object({})` (renderZodSchema's own empty-object special case), so it carries no
 * evidence either way and schemaStyle stays unset.
 */
function schemaStyleOf(
  objectNode: AstNode | undefined,
  props: readonly { key: string; value: AstNode }[],
): "inline" | "expanded" | undefined {
  const first = props[0];
  if (first === undefined || objectNode === undefined) return undefined;
  return startLine(objectNode) === startLine(first.value) ? "inline" : "expanded";
}

/**
 * Unwind `z.number().int().min(1).optional()` from the outside in.
 *
 * Returns undefined on the first modifier this recognizer does not model. That is deliberate:
 * silently dropping `.email()` would derive a spec that regenerates a DIFFERENT schema and then
 * report the byte mismatch as a mystery, instead of naming the modifier as the blocker.
 */
export function recognizeArgs(node: AstNode, cli = false): ArgsResult | undefined {
  const args = callArgs(node);
  if (args?.length !== 1) return undefined;
  // A computed member (`z[object](...)`) can have an Identifier `property` too — the KEY
  // variable's name, not a property name. Unguarded, this would accept `z[object](...)` as
  // `z.object(...)` whenever the index variable happened to be named "object". Same hazard as
  // `bareKeyedProps` below guards on an object literal's OWN keys (a computed `{ [KEY]:
  // z.string() }` would otherwise derive an arg literally named "KEY", the identifier's own
  // name, rather than being refused) and server/index.ts's isConnect guards on a member call's
  // receiver. `memberName`/`memberObject` carry this guard already.
  const callee = calleeOf(node);
  if (memberName(callee) !== "object") return undefined;
  if (!isIdent(memberObject(callee), "z")) return undefined;

  const objectNode = args[0];
  // `bareKeyedProps`, not `quoteMinimalProps`, even though the key names here are VARIABLE: the
  // two rules agree on every producible name, and disagree only on one that no spec can carry.
  // `renderZodFieldList` (src/emit/server/args.ts) interpolates `${name}:` unquoted with no
  // spelling test of its own, and `ToolSchema.args`' key regex (src/spec.ts) already confines
  // `name` to a valid identifier — so the quoted spelling is unreachable in both directions.
  // Under `quoteMinimalProps`, `{ "my-arg": z.string() }` would instead be ACCEPTED and derive an
  // arg named "my-arg", which `parseSpec` then rejects one tier down with no bucket naming the
  // construct that caused it. Refusing at the recognizer is what keeps the histogram honest —
  // server/body.ts's `fieldName` makes the same choice for the same reason, on its empty key.
  const props = bareKeyedProps(objectNode);
  if (props === undefined) return undefined;

  const recognized = recognizeProps(props);
  if (recognized === undefined) return undefined;
  const { out, guards } = recognized;
  // One guard for every plain string arg — `renderZodSchema` is handed one `stringBase` per tool —
  // and a guard exactly on a `cli` tool: `renderCliTool` passes one, and no other renderer does.
  // A guard elsewhere, or a bare `z.string()` on a `cli` tool, re-emits as the other spelling.
  if (guards.size > 1) return undefined;
  if (guards.has("z.string") === cli && guards.size > 0) return undefined;
  const [only] = guards;
  const guard = only === undefined || only === "z.string" ? undefined : only;

  const schemaStyle = schemaStyleOf(objectNode, props);

  return {
    args: out,
    ...(schemaStyle === undefined ? {} : { schemaStyle }),
    ...(guard === undefined ? {} : { guard }),
  };
}

type Modifier = { name: string; args: AstNode[] };

/**
 * Peel a `z.<base>().<mod>()...` chain outside-in into its calls — outermost first, so the base
 * call (`z.number()`) lands LAST — or undefined when any step is not a plain `.name(...)` member
 * call, or the innermost receiver is not `z`.
 */
function unwindModifiers(node: AstNode): { modifiers: Modifier[]; root: string } | undefined {
  const modifiers: Modifier[] = [];
  let current: AstNode | undefined = node;

  while (current?.type === "CallExpression") {
    // Same computed-member hazard as recognizeArgs above: `z.number()[int]()` would otherwise
    // be read as the `.int()` modifier whenever the index variable was named "int".
    const callee = calleeOf(current);
    const property = memberName(callee);
    if (property === undefined) return undefined;
    const callArgList = callArgs(current);
    if (callArgList === undefined) return undefined;
    modifiers.push({ name: property, args: callArgList });
    current = memberObject(callee);
  }

  // The innermost receiver is `z`, or one of the `cli` guards — which is a schema already, so it
  // carries the modifiers directly and has no base call of its own.
  const root = identName(current);
  if (root === undefined || (root !== "z" && !GUARDS.has(root))) return undefined;
  return { modifiers, root };
}

/** `.optional()` / `.int()` — the two flag modifiers, both of which take no arguments. */
function applyFlagModifier(out: ArgFields, name: "optional" | "int", args: AstNode[]): boolean {
  if (args.length !== 0) return false;
  if (name === "optional") out.optional = true;
  else out.int = true;
  return true;
}

/**
 * `.min(n)` / `.max(n)` — the two single-argument bound modifiers.
 *
 * `numericValue`, not `numberLit`: ArgSchema permits a negative bound, so `.min(-5)` must
 * recognize rather than block on a sign this schema never rejects.
 */
function applyBoundModifier(out: ArgFields, name: "min" | "max", args: AstNode[]): boolean {
  if (args.length !== 1) return false;
  const value = numericValue(args[0]);
  if (value === undefined) return false;
  if (name === "min") out.min = value;
  else out.max = value;
  return true;
}

/**
 * Fold one modifier call onto the fields recognized so far, or `false` for a modifier — or an
 * argument list — this recognizer does not model, which `recognizeOne` turns into the same
 * refusal `recognizeArgs`'s docstring describes: block on it rather than drop it.
 */
function applyModifier(out: ArgFields, modifier: Modifier): boolean {
  const { name, args } = modifier;
  if (name === "optional" || name === "int") return applyFlagModifier(out, name, args);
  if (name === "min" || name === "max") return applyBoundModifier(out, name, args);
  return false;
}

/**
 * `z.enum(["a", "b"])` — the base `renderOne` writes for an arg with `values`: exactly one array
 * argument whose every element is a string literal. A spread, a non-literal or a second argument
 * (a custom error) is refused, for `recognizeOne`'s own reason. An empty list is refused too:
 * `values` requires at least one, so `z.enum([])` is no spec's output.
 */
function enumValues(args: readonly AstNode[]): string[] | undefined {
  if (args.length !== 1) return undefined;
  const elements = arrayElements(args[0]);
  if (elements === undefined || elements.length === 0) return undefined;
  const values: string[] = [];
  for (const element of elements) {
    const value = stringLit(element);
    if (value === undefined) return undefined;
    values.push(value);
  }
  return values;
}

/** The base call — `z.string()`, `z.number()`, `z.boolean()` or `z.enum([...])` — as fields. */
function baseFields(base: Modifier): ArgFields | undefined {
  if (base.name === "enum") {
    const values = enumValues(base.args);
    return values === undefined ? undefined : { type: "string", values };
  }
  if (!BASE_TYPES.has(base.name)) return undefined;
  // `z.string` takes no arguments; a base call with args is not the plain-base shape this
  // recognizer models (e.g. a custom error-message argument would silently vanish otherwise).
  if (base.args.length !== 0) return undefined;
  return { type: base.name as ArgFields["type"] };
}

function recognizeOne(node: AstNode): (ArgFields & { guard?: ArgGuard }) | undefined {
  const unwound = unwindModifiers(node);
  if (unwound === undefined) return undefined;
  const { modifiers, root } = unwound;

  let out: (ArgFields & { guard?: ArgGuard }) | undefined;
  const guard = GUARDS.get(root);
  if (guard !== undefined) {
    out = { type: "string", guard };
  } else {
    // The innermost call is the base type — `unwindModifiers` pushes it last.
    const base = modifiers.pop();
    if (base === undefined) return undefined;
    out = baseFields(base);
  }
  if (out === undefined) return undefined;
  // `renderOne` writes no bound on an enum (the schema refuses min/max beside `values`), so a
  // bounded one is no spec's output; the check after the loop refuses it.
  // Innermost modifier first, matching the order they were written in.
  for (const modifier of modifiers.toReversed()) {
    if (!applyModifier(out, modifier)) return undefined;
  }
  if (out.values !== undefined && (out.min !== undefined || out.max !== undefined)) {
    return undefined;
  }
  return out;
}
