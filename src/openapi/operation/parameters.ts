/** Declared parameters: merging the path item's with the operation's, and mapping each to an argument. */

import { canOmitQueryValue } from "../../spec.ts";
import { OpenApiParameterSchema } from "../schema.ts";
import { slugifyArgName } from "./arg-names.ts";
import { type Collected, issuesOf, note, refuse } from "./collected.ts";
import { type ArgDecl, mapScalarSchema } from "./scalar-schema.ts";

/* ------------------------------------------------------------------------------------------ *
 * Parameters, and OpenAPI's merge rule
 * ------------------------------------------------------------------------------------------ */

type ParameterIdentity = { name: string; location: string };

/** A parameter's `(name, in)` pair, or `undefined` when it has neither — see `mergeParameters`. */
export function parameterIdentity(value: unknown): ParameterIdentity | undefined {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return undefined;
  const { name, in: location } = value as { name?: unknown; in?: unknown };
  if (typeof name !== "string" || typeof location !== "string") return undefined;
  return { name, location };
}

/**
 * OpenAPI's override test, written as the two comparisons it actually is.
 *
 * Deliberately NOT a composite string key. Joining the pair needs a separator that can appear
 * in neither half, and choosing one wrong is a bug that surfaces only on the one document whose
 * parameter name contains it — a silent wrong answer in the exact place this rule exists to
 * prevent one.
 */
function sameParameter(a: ParameterIdentity, b: ParameterIdentity): boolean {
  return a.name === b.name && a.location === b.location;
}

/**
 * The path item's `parameters` and the operation's own, merged on OPENAPI's rule — implemented
 * here rather than re-derived, because the rule has a trap in it.
 *
 * A path-level parameter applies to every operation in the item, and an operation-level parameter
 * OVERRIDES it when both `name` **and** `in` match. Matching on `name` alone is wrong: the same
 * name may legally appear once in `path` and once in `query`, and collapsing those two would
 * silently drop the path declaration — leaving a `{widgetId}` in the template with nothing
 * declaring it, or, worse, an argument sent to the wrong half of the URL.
 *
 * An override replaces the path-level entry IN PLACE. Order is emitted bytes (see the header of
 * `../operation.ts`), so the alternative — dropping the inherited entry and appending the override — would
 * mean that adding an override to a document reorders the generated tool's argument schema. A
 * parameter with no readable `(name, in)` can match nothing and is appended; `mapParameters`
 * refuses it by shape a moment later.
 */
export function mergeParameters(pathLevel: readonly unknown[], own: readonly unknown[]): unknown[] {
  const merged = [...pathLevel];
  for (const parameter of own) {
    const identity = parameterIdentity(parameter);
    const at =
      identity === undefined
        ? -1
        : merged.findIndex((m) => {
            const other = parameterIdentity(m);
            return other !== undefined && sameParameter(other, identity);
          });
    if (at >= 0) merged[at] = parameter;
    else merged.push(parameter);
  }
  return merged;
}

/** Whether one of the operation's own parameters replaces this path-level one. */
export function isOverridden(pathLevel: unknown, own: unknown): boolean {
  const identity = parameterIdentity(pathLevel);
  if (identity === undefined || !Array.isArray(own)) return false;
  return own.some((parameter) => {
    const other = parameterIdentity(parameter);
    return other !== undefined && sameParameter(other, identity);
  });
}

/** The operation's own `parameters`, or `[]` — a non-array is refused by shape, not coerced. */
export function readOwnParameters(parameters: unknown, c: Collected): unknown[] {
  if (parameters === undefined) return [];
  if (!Array.isArray(parameters)) {
    return (
      refuse(
        c,
        "parameter-shape",
        `an operation's "parameters" must be an array, found ${typeof parameters}.`,
      ) ?? []
    );
  }
  return parameters;
}

type MappedParameter = {
  readonly slug: string;
  readonly documentName: string;
  readonly location: "path" | "query";
  readonly arg: ArgDecl;
};

/**
 * Every merged parameter this generator can express, in merged order.
 *
 * Continues past a refusal deliberately — the point of collecting is that an operation with a
 * header parameter AND an array parameter names both in one run.
 */
export function mapParameters(merged: readonly unknown[], c: Collected): MappedParameter[] {
  const out: MappedParameter[] = [];
  for (const raw of merged) {
    const mapped = mapOneParameter(raw, c);
    if (mapped !== undefined) out.push(mapped);
  }
  return out;
}

/**
 * One merged parameter, or `undefined` once it has been refused — every `continue` the loop above
 * used to carry, which is what put each of these guards a level deep for no reason: the decision
 * is about ONE parameter, and collecting the results is the loop's whole remaining job.
 */
function mapOneParameter(raw: unknown, c: Collected): MappedParameter | undefined {
  const parsed = OpenApiParameterSchema.safeParse(raw);
  if (!parsed.success) {
    refuse(c, "parameter-shape", `a parameter is not a parameter object (${issuesOf(parsed)}).`);
    return undefined;
  }
  const parameter = parsed.data;
  const where = `parameter "${parameter.name}"`;

  if (parameter.in !== "path" && parameter.in !== "query") {
    refuse(
      c,
      "parameter-location",
      `${where} is declared in: "${parameter.in}". A generated tool sends only path and query ` +
        "parameters — the fetch helper owns every header it sends, and no tool sends cookies.",
    );
    return undefined;
  }
  if (parameter.schema === undefined) {
    refuse(
      c,
      "parameter-shape",
      parameter.content === undefined
        ? `${where} declares no "schema", so its type is unknown.`
        : `${where} is content-encoded ("content" rather than "schema"), which serialises the ` +
            "value as a media type this generator does not build.",
    );
    return undefined;
  }

  const slug = slugifyArgName(parameter.name);
  if (slug === undefined) {
    refuse(
      c,
      "argument-name",
      `${where} cannot become a JS identifier, which a spec argument name must be. Rename it ` +
        "in the document, or add the argument by hand after generating.",
    );
    return undefined;
  }
  if (slug !== parameter.name) {
    note(
      c,
      `TODO: the argument "${slug}" is the document's "${parameter.name}", renamed because a ` +
        "spec argument name must be a valid JS identifier. The request is unchanged.",
    );
  }

  // A path parameter is required whatever the document says: the URL cannot be built without a
  // value, and an optional one would emit encodeURIComponent(string | undefined), which is a
  // TS2345 in the generated package rather than a runtime surprise.
  const required = parameter.in === "path" || parameter.required === true;
  if (parameter.in === "path" && parameter.required !== true) {
    note(
      c,
      `TODO: path parameter "${parameter.name}" is not marked required in the document; it is ` +
        "mapped as a required argument, because the URL cannot be built without a value.",
    );
  }

  const arg = mapScalarSchema(parameter.schema, where, required, undefined, c);
  if (arg === undefined) return undefined;
  return { slug, documentName: parameter.name, location: parameter.in, arg };
}

/**
 * One `query` entry per query parameter.
 *
 * `omitWhen` is set exactly when `canOmitQueryValue` says the value can genuinely be `undefined`,
 * and left off otherwise, where `ToolSchema` rejects it as a guard that can never fire. That
 * predicate is IMPORTED from `src/spec.ts` rather than restated: the schema uses the same function
 * to reject both a missing guard and a dead one, so a local copy here could drift into emitting a
 * spec those refines reject — or, worse, agree with them today and stop agreeing silently.
 *
 * `"absent"` rather than `"empty"`: the document says nothing about empty strings, and `"empty"`
 * is the strictly stronger claim (it drops `""` as well), so choosing it would assert something
 * the document does not.
 */
export function queryEntry(p: MappedParameter): Record<string, unknown> {
  return canOmitQueryValue(p.arg)
    ? { name: p.documentName, arg: p.slug, omitWhen: "absent" }
    : { name: p.documentName, arg: p.slug };
}
