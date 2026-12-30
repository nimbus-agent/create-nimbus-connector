/** One scalar schema to an argument declaration: type, enum, bounds and default. */

import { type OpenApiSchemaNode, OpenApiSchemaNodeSchema } from "../schema.ts";
import { type Collected, issuesOf, note, refuse } from "./collected.ts";

/** What one OpenAPI scalar type becomes in an `ArgSchema`: its type, and whether it is an int. */
type ScalarType = { type: "string" | "number" | "boolean"; int?: true };

/**
 * The OpenAPI types an argument can be generated from, keyed by the document's own `type` string.
 *
 * A Map, not an object literal, because the key is the document's: an object answers for every
 * name it inherits as well as its own four, and `type: "toString"` found Object.prototype.toString
 * — not undefined — so the parameter mapped as an argument with no type at all, and the command
 * failed later at parseSpec with a message about a missing key instead of refusing here.
 */
const SCALAR_TYPES: ReadonlyMap<string, ScalarType> = new Map<string, ScalarType>([
  ["string", { type: "string" }],
  ["number", { type: "number" }],
  ["integer", { type: "number", int: true }],
  ["boolean", { type: "boolean" }],
]);

/** The two types that make a request body nested rather than flat. */
const NESTED_TYPES = new Set(["object", "array"]);

/** One argument as `ArgSchema` spells it, with every field that matches a default left out. */
export type ArgDecl = {
  type: "string" | "number" | "boolean";
  optional?: true;
  default?: string | number | boolean;
  min?: number;
  max?: number;
  int?: true;
  values?: string[];
};

const COMPOSITION_KEYS = ["oneOf", "anyOf", "allOf"] as const;
// Metadata that does not change which instances a null branch accepts.
const NULL_BRANCH_KEYS = new Set(["type", "title", "description", "$comment", "examples"]);

/**
 * Recognize only the scalar subset of nullable JSON Schema unions. Flatten the scalar branch
 * without dropping sibling constraints. A conflicting keyword would require computing a schema
 * intersection, so leave that composition to the existing named refusal instead of overwriting it.
 */
function nullableScalar(schema: OpenApiSchemaNode): OpenApiSchemaNode | undefined {
  const composed = COMPOSITION_KEYS.filter((k) => schema[k] !== undefined);
  if (composed.length === 0 && Array.isArray(schema.type) && schema.type.length === 2) {
    const type = schema.type.find((t) => t !== "null");
    if (schema.type.includes("null") && typeof type === "string" && SCALAR_TYPES.has(type)) {
      return { ...schema, type };
    }
    return undefined;
  }
  const keyword = composed[0];
  if (
    composed.length !== 1 ||
    keyword === undefined ||
    keyword === "allOf" ||
    schema.type !== undefined
  ) {
    return undefined;
  }
  const branches = schema[keyword];
  if (!Array.isArray(branches) || branches.length !== 2) return undefined;

  const parsed = branches.map((branch) => OpenApiSchemaNodeSchema.safeParse(branch));
  if (!parsed[0]?.success || !parsed[1]?.success) return undefined;
  const nodes = [parsed[0].data, parsed[1].data];
  const nullBranch = nodes.find(
    (branch) =>
      branch.type === "null" && Object.keys(branch).every((key) => NULL_BRANCH_KEYS.has(key)),
  );
  const scalarBranch = nodes.find(
    (branch) =>
      typeof branch.type === "string" &&
      SCALAR_TYPES.has(branch.type) &&
      COMPOSITION_KEYS.every((key) => branch[key] === undefined),
  );
  if (nullBranch === undefined || scalarBranch === undefined) return undefined;
  const flattened = { ...schema };
  delete flattened[keyword];
  for (const [key, value] of Object.entries(scalarBranch)) {
    // Outer annotations describe the argument; unlike constraints, they need not agree.
    if (NULL_BRANCH_KEYS.has(key) && Object.hasOwn(flattened, key)) continue;
    if (Object.hasOwn(flattened, key) && !Object.is(flattened[key], value)) return undefined;
    // Define a data property even for unusual names such as "__proto__".
    Object.defineProperty(flattened, key, {
      value,
      enumerable: true,
      configurable: true,
      writable: true,
    });
  }
  return flattened;
}

/**
 * One scalar schema node as an `ArgSchema` declaration, or `undefined` once it has been refused.
 *
 * `nestedKind` is the refusal a NON-scalar type earns, and it differs by caller because the two
 * cases are genuinely different constructs. An `array` query PARAMETER is not "nested" — it is a
 * type the spec language lacks, so it earns `schema-type`. A request-body PROPERTY carrying its
 * own `properties`, or typed `object`/`array`, is the non-flat body this mapper cannot flatten,
 * so it earns `nested-request-body`. Collapsing the two into one kind would make the message
 * wrong for whichever case lost.
 */
export function mapScalarSchema(
  node: unknown,
  where: string,
  required: boolean,
  nestedKind: string | undefined,
  c: Collected,
): ArgDecl | undefined {
  const parsed = OpenApiSchemaNodeSchema.safeParse(node);
  if (!parsed.success) {
    return refuse(c, "schema-shape", `${where} has an unreadable schema (${issuesOf(parsed)}).`);
  }
  const nullable = nullableScalar(parsed.data);
  const schema = nullable ?? parsed.data;

  const composed = COMPOSITION_KEYS.filter((k) => schema[k] !== undefined);
  if (composed.length > 0) {
    return refuse(
      c,
      "schema-composition",
      `${where} uses ${composed.join("/")}. A tool argument is one value of one type, and there ` +
        "is no branch in the generated schema for a value that could be either.",
    );
  }

  const scalar = typeof schema.type === "string" ? SCALAR_TYPES.get(schema.type) : undefined;
  if (scalar === undefined) {
    const nested =
      nestedKind !== undefined &&
      (schema.properties !== undefined ||
        (typeof schema.type === "string" && NESTED_TYPES.has(schema.type)));
    return refuse(
      c,
      nested ? nestedKind : "schema-type",
      schema.type === undefined
        ? `${where} declares no type, so there is nothing to generate an argument from.`
        : `${where} declares type ${JSON.stringify(schema.type)}, which has no equivalent among ` +
            'the spec language\'s "string", "number" and "boolean".',
    );
  }

  const arg: ArgDecl = { type: scalar.type };
  if (!required) arg.optional = true;
  if (nullable !== undefined) {
    note(c, `TODO: ${where} allows null in the document, but the generated tool cannot send null.`);
  }
  if (nullable !== undefined && schema.default === null) {
    note(
      c,
      `TODO: ${where} declares a default of null, which is dropped — a tool argument cannot carry it.`,
    );
  } else if (!applyDefault(schema, arg, where, required, c)) {
    return undefined;
  }
  applyBounds(schema, arg, where, c);
  if (scalar.int === true) arg.int = true;

  if (typeof schema.format === "string") {
    note(
      c,
      `TODO: ${where} declares format "${schema.format}", which the spec language does not ` +
        "carry — the generated schema does not check it.",
    );
  }
  if (Array.isArray(schema.enum)) {
    // A nullable union's null enum member is already covered by the null TODO; keep any
    // representable non-null enum members rather than letting the null widen a string enum.
    const members = nullable === undefined ? schema.enum : schema.enum.filter((v) => v !== null);
    if (nullable !== undefined && members.length === 0) {
      return refuse(
        c,
        "schema-type",
        `${where} declares an enum with no non-null members, so the generated tool cannot send any allowed value.`,
      );
    }
    applyEnum(members, arg, where, c);
  }
  applyUncarried(schema, where, c);
  return arg;
}

/**
 * A document `enum` as the arg's `values` when `ArgSchema` can carry it — a string arg, every
 * member a distinct non-empty string, any default among them — and a note otherwise, so the
 * generated schema is never silently looser than the document. Each condition is one of
 * `ArgSchema`'s own refusals; mapping a list it would reject would hand the user a spec that
 * fails validation for a reason the document did not cause.
 */
function applyEnum(members: unknown[], arg: ArgDecl, where: string, c: Collected): void {
  const listed = members.map((v) => JSON.stringify(v)).join(", ");
  const strings = members.filter((v): v is string => typeof v === "string" && v !== "");
  const carried =
    arg.type === "string" &&
    strings.length > 0 &&
    strings.length === members.length &&
    new Set(strings).size === strings.length &&
    (arg.default === undefined || strings.includes(arg.default as string));
  if (carried) {
    arg.values = strings;
    return;
  }
  note(
    c,
    `TODO: ${where} accepts only ${listed} in the document; the spec language's "values" carries ` +
      "only distinct non-empty strings on a string argument, so the generated schema accepts any " +
      "value.",
  );
}

/**
 * Constraint keywords `ArgSchema` has no field for, reported rather than dropped in silence.
 *
 * `format` and `enum` above are the same class and already get a note each; these were the ones
 * that did not, which made the rule "a constraint the generated schema will not enforce is
 * reported" true of two keywords and false of seven. One sweep instead of seven branches, so a
 * keyword added to the list cannot be added without its note.
 *
 * `readOnly` earns a second, sharper note. The others make the generated schema LOOSER than the
 * document — it accepts values the API will reject, which the caller finds out from the API.
 * `readOnly: true` on a request-body property is different in kind: the API rejects the field
 * itself on a write, so the tool is offering an argument that cannot be sent at all.
 */
const UNCARRIED_KEYWORDS = [
  "pattern",
  "minLength",
  "maxLength",
  "multipleOf",
  "nullable",
  "readOnly",
  "writeOnly",
] as const;

function applyUncarried(schema: OpenApiSchemaNode, where: string, c: Collected): void {
  const node = schema as Record<string, unknown>;
  const present = UNCARRIED_KEYWORDS.filter((k) => node[k] !== undefined);
  if (present.length > 0) {
    note(
      c,
      `TODO: ${where} declares ${present.join(", ")}, which the spec language does not carry — ` +
        "the generated schema does not enforce them.",
    );
  }
  if (schema.readOnly === true) {
    note(
      c,
      `TODO: ${where} is readOnly in the document, so the API rejects it on a write. The ` +
        "generated tool offers it as an argument a caller can set — remove it, or the request " +
        "fails whenever it is used.",
    );
  }
}

/**
 * `default` onto an argument, or a refusal. Returns whether mapping may continue.
 *
 * Two kinds of default are dropped rather than carried, and both are `ArgSchema` refines rather
 * than judgement calls: a boolean's default is ignored by the emitted hoist
 * (`renderHoists` writes `p.x === true ? "true" : "false"`, which never consults it), and a
 * required argument's default can never be reached because the schema demands a value. Both are
 * noted, because a dropped default is a difference between the document and the connector.
 */
function applyDefault(
  schema: OpenApiSchemaNode,
  arg: ArgDecl,
  where: string,
  required: boolean,
  c: Collected,
): boolean {
  if (!Object.hasOwn(schema, "default")) return true;
  const value = schema.default;
  if (typeof value !== "string" && typeof value !== "number" && typeof value !== "boolean") {
    refuse(
      c,
      "schema-default",
      `${where} declares a default of ${JSON.stringify(value)}, which is not a string, a number ` +
        "or a boolean — the only three a spec argument can hold.",
    );
    return false;
  }
  if (typeof value !== arg.type) {
    refuse(
      c,
      "schema-default",
      `${where} is type "${arg.type}" but declares a ${typeof value} default ` +
        `(${JSON.stringify(value)}). The emitted hoist would put that value where the argument's ` +
        "own type belongs, which does not typecheck.",
    );
    return false;
  }
  if (arg.type === "boolean") {
    note(
      c,
      `TODO: ${where} declares a default, which is dropped — the generated hoist for a boolean ` +
        'argument emits `=== true ? "true" : "false"` and never reads one.',
    );
    return true;
  }
  if (required) {
    note(
      c,
      `TODO: ${where} declares a default, which is dropped — the argument is required, so the ` +
        "schema demands a value and the default can never be reached.",
    );
    return true;
  }
  arg.default = value;
  return true;
}

/** One end of a numeric range: the inclusive bound to emit, and whether the document meant `>`. */
/**
 * One end of a numeric range: the inclusive bound to emit, and whether emitting it LOSES the
 * document's `>` — which is the fact `applyBounds`'s note asserts.
 *
 * The field is named for that fact rather than for the input that produces it, and the rename is
 * the fix for a real defect rather than a tidy-up. It was `exclusive`, meaning "an exclusive
 * keyword was present", while the note it gated claimed "the generated schema accepts the boundary
 * value the document excludes". For `{minimum: 10, exclusiveMinimum: 5}` the first is true and the
 * second is false — `x >= 10` already implies `x > 5`, so `z.number().min(10)` is exact — and the
 * note said something untrue about the document. A flag named for the input reads as correct at
 * every call site; one named for the claim does not.
 */
type Bound = { value: number | undefined; widened: boolean };

/**
 * One bound as `ArgSchema` can express it, which is INCLUSIVE and only inclusive.
 *
 * Both OpenAPI dialects reach here, because `assertSupportedVersion` accepts any 3.x. OpenAPI
 * **3.0** spells `> 5` as `minimum: 5` with the boolean `exclusiveMinimum: true`; **3.1** (JSON
 * Schema 2020-12) spells it as the number `exclusiveMinimum: 5`. Reading only `minimum` — which
 * is what this did first — turned `> 5` into `>= 5` with nothing said, so the generated tool
 * accepted a value the document says the API rejects. That is a spec whose constraint
 * CONTRADICTS its source, which is worse than one that merely fails to carry it.
 *
 * Where both a numeric `exclusiveMinimum` and a `minimum` are present, every keyword in a schema
 * must hold, so the tighter of the two is the effective bound. That is JSON Schema's own
 * semantics, not an approximation invented here — which is why `tighter` is passed in
 * (`Math.max` for a lower bound, `Math.min` for an upper one) rather than assumed.
 *
 * **`widened` follows which side WON, not which keywords were present.** The emitted number is
 * correct in every combination; only the note can be wrong, and it is wrong precisely when the
 * inclusive side is the binding one. A tie counts as widened — `x >= 5 && x > 5` is `x > 5`, so
 * emitting `min(5)` does lose the `>`.
 *
 * The boolean arm carries the same rule in its degenerate form: 3.0's `exclusiveMinimum: true`
 * MODIFIES `minimum`, so with no `minimum` beside it there is no bound to emit and nothing to
 * widen. That leaves the invariant this function's caller relies on — `widened` is true only when
 * `value` is a number.
 */
function inclusiveBound(
  inclusive: number | undefined,
  exclusive: boolean | number | undefined,
  tighter: (a: number, b: number) => number,
): Bound {
  if (typeof exclusive === "number") {
    const value = inclusive === undefined ? exclusive : tighter(inclusive, exclusive);
    return { value, widened: value === exclusive };
  }
  return { value: inclusive, widened: exclusive === true && inclusive !== undefined };
}

/**
 * `minimum`/`maximum` onto a numeric argument, widened from exclusive where necessary.
 *
 * Carried only for a number, because `ArgSchema`'s `min`/`max` emit `z.string().min(n)` on a
 * string — a LENGTH constraint, where OpenAPI's `minimum` is a numeric bound — and are rejected
 * outright on a boolean by the schema's own refine. Silently turning a value bound into a length
 * bound would generate a schema that rejects valid input, so the pair is dropped with a note.
 *
 * An exclusive bound is mapped and NOTED rather than refused, matching how `enum` and `format`
 * are handled two functions up: all three make the generated schema looser than the document, and
 * refusing an operation over an off-by-one bound would cost more reach than the looseness costs
 * correctness — `exclusiveMinimum: 0` for "a positive number" is ordinary in real documents. The
 * note is what stops it being silence. Widening to `>= 6` for an integer would be exact, and is
 * deliberately not done: it is a bound the document does not state, and it would be right for
 * `integer` and wrong for `number`.
 */
function applyBounds(schema: OpenApiSchemaNode, arg: ArgDecl, where: string, c: Collected): void {
  const min = inclusiveBound(schema.minimum, schema.exclusiveMinimum, Math.max);
  const max = inclusiveBound(schema.maximum, schema.exclusiveMaximum, Math.min);
  // `widened` implies `value !== undefined` (see inclusiveBound), so there is nothing to report
  // about a node that produced neither bound.
  if (min.value === undefined && max.value === undefined) return;
  if (arg.type !== "number") {
    note(
      c,
      `TODO: ${where} declares minimum/maximum, which are dropped — the spec language's ` +
        `"min"/"max" bound a number's value, and mean something else on a string (its length) ` +
        "or nothing at all on a boolean.",
    );
    return;
  }
  if (min.value !== undefined) arg.min = min.value;
  if (max.value !== undefined) arg.max = max.value;
  if (min.widened || max.widened) {
    const which = [min.widened ? "exclusiveMinimum" : "", max.widened ? "exclusiveMaximum" : ""]
      .filter((s) => s !== "")
      .join(" and ");
    note(
      c,
      `TODO: ${where} declares ${which}, and the spec language's "min"/"max" are INCLUSIVE — the ` +
        "generated schema accepts the boundary value the document excludes. Move the bound by " +
        "one, or drop it.",
    );
  }
}
