/** Which schema keywords the page renders, and the refusal of any it would drop. */

export type JsonSchema = Record<string, unknown>;

export function isSchemaObject(value: unknown): value is JsonSchema {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Keywords this renderer consumes structurally — they become a type, a column or a section rather
 * than a rule. `title` and `description` are the document's own metadata at the root; a spec field
 * named `title` is a key under `properties`, not a keyword, so the two never collide.
 */
const STRUCTURAL_KEYWORDS: ReadonlySet<string> = new Set([
  "$schema",
  "$id",
  "title",
  "description",
  "type",
  "enum",
  "anyOf",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "propertyNames",
  "default",
]);

/**
 * Keywords that become the *Rules* column, in the order they are printed — fixed, so the page's
 * bytes do not depend on the order zod happened to emit its keys in.
 */
export const RULE_KEYWORDS = [
  "pattern",
  "format",
  "minLength",
  "maxLength",
  "minItems",
  "maxItems",
  "minimum",
  "exclusiveMinimum",
  "maximum",
  "exclusiveMaximum",
] as const;

const RULE_KEYWORD_SET: ReadonlySet<string> = new Set(RULE_KEYWORDS);

/** The keywords of one subschema that this renderer neither prints nor deliberately consumes. */
export function unrenderedKeywords(schema: JsonSchema): string[] {
  return Object.keys(schema).filter((k) => !STRUCTURAL_KEYWORDS.has(k) && !RULE_KEYWORD_SET.has(k));
}

/**
 * Every subschema in the document, paired with the path it sits at — the descent is by
 * schema-valued position only, exactly as test/schema.test.ts's own sweep is, and for the same
 * reason: `enum`, `required` and `default` hold DATA, and walking into an `enum` member would
 * report a spec author's string as a keyword.
 */
function allSubschemas(schema: JsonSchema, where: string): Array<readonly [string, JsonSchema]> {
  const found: Array<readonly [string, JsonSchema]> = [[where, schema]];
  const descend = (child: unknown, at: string): void => {
    if (isSchemaObject(child)) found.push(...allSubschemas(child, at));
  };

  const properties = schema["properties"];
  if (isSchemaObject(properties)) {
    for (const [key, sub] of Object.entries(properties)) descend(sub, `${where}.${key}`);
  }
  descend(schema["items"], `${where}[]`);
  descend(schema["additionalProperties"], `${where}.<value>`);
  descend(schema["propertyNames"], `${where}.<key>`);
  const branches = schema["anyOf"];
  if (Array.isArray(branches)) {
    for (const [i, branch] of branches.entries()) descend(branch, `${where} variant ${i + 1}`);
  }
  return found;
}

/**
 * Throw if the document carries a keyword this renderer would print nowhere.
 *
 * The failure it prevents is a page that is silently incomplete: a constraint added to
 * `ConnectorSpecSchema` in a keyword nothing here reads would leave the row it belongs to looking
 * finished. Model it, or add it to `STRUCTURAL_KEYWORDS` deliberately.
 */
export function assertEveryKeywordRendered(doc: JsonSchema): void {
  for (const [where, sub] of allSubschemas(doc, "(root)")) {
    const unrendered = unrenderedKeywords(sub)[0];
    if (unrendered !== undefined) {
      throw new Error(
        `build-spec-doc: nothing renders ${JSON.stringify(unrendered)} at ${where}. The spec ` +
          "language grew a construct this page does not print; render it, or add it to " +
          "STRUCTURAL_KEYWORDS deliberately, rather than shipping a reference that omits it.",
      );
    }
  }
}
