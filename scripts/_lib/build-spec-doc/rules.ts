/** The constraints a field's subschema states, as short rules. */

import { isSchemaObject, type JsonSchema, RULE_KEYWORDS } from "./keywords.ts";

/** One constraint, as it prints: `minItems 1`, or `items minLength 1` under a nested one. */
function renderRule(keyword: string, value: unknown): string {
  if (keyword === "pattern") return `matches \`${String(value)}\``;
  if (keyword === "format") return `format \`${String(value)}\``;
  return `${keyword} ${JSON.stringify(value)}`;
}

/**
 * Every constraint a field carries, including the ones on its items, its record keys and values,
 * and each branch of a union — each labelled by where it applies.
 *
 * `stopAt` is the subschema that has a table of its own. Descent halts there, because that table
 * prints its fields' rules itself; without it, `tools[]`'s row on the root table would repeat
 * every rule in the whole tool schema.
 */
export function collectRules(
  schema: JsonSchema,
  stopAt: JsonSchema | undefined,
  label = "",
): string[] {
  const at = (text: string): string => (label === "" ? text : `${label} ${text}`);
  const out: string[] = [];

  for (const keyword of RULE_KEYWORDS) {
    if (keyword in schema) out.push(at(renderRule(keyword, schema[keyword])));
  }

  if (schema === stopAt) return out;

  const descend = (child: unknown, childLabel: string): void => {
    if (isSchemaObject(child)) out.push(...collectRules(child, stopAt, at(childLabel)));
  };

  const properties = schema["properties"];
  if (isSchemaObject(properties)) {
    for (const [key, sub] of Object.entries(properties)) descend(sub, `\`${key}\``);
  }
  descend(schema["items"], "items");
  descend(schema["propertyNames"], "keys");
  descend(schema["additionalProperties"], "values");
  const branches = schema["anyOf"];
  if (Array.isArray(branches)) {
    for (const [i, branch] of branches.entries()) descend(branch, `variant ${i + 1}`);
  }
  return out;
}
