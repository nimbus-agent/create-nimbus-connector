/** Walks the spec's JSON Schema for every free-string position, and records which of them a document reaches. */

import { readFileSync } from "node:fs";
import { join } from "node:path";

/* ------------------------------------------------------------------------------------------ *
 * What bounds the census: the fields the fixtures happen to set.
 *
 * The sweep above splices its marker into every string leaf of every fixture DOCUMENT, so a
 * string-valued spec field no fixture writes is never probed at all — and "finds exactly the
 * fields the emitters are known to splice unquoted" reads exactly the same whether that field is
 * safe or is a carrier nobody looked at. Three such fields exist today (`id`,
 * `filesystem.read[]`, `filesystem.write[]`), and nothing said so.
 *
 * Closed in two halves rather than written down: the schema's own string positions are enumerated
 * and compared against what the fixtures reach, and every position that comes up short has to
 * carry its own probe below. A new string field added to the spec language therefore fails here
 * until someone either gives it a fixture or proves it is not a carrier.
 * ------------------------------------------------------------------------------------------ */

export const SCHEMA = JSON.parse(
  readFileSync(join(import.meta.dir, "..", "..", "schema", "connector-spec.schema.json"), "utf8"),
) as JsonSchema;

type JsonSchema = {
  type?: string;
  enum?: unknown[];
  properties?: Record<string, JsonSchema>;
  additionalProperties?: JsonSchema | boolean;
  items?: JsonSchema;
  anyOf?: JsonSchema[];
};

/**
 * Every position the published schema allows a FREE string in, as a dotted path with `[]` for an
 * array index and `*` for a record key — the same shape `fieldOf` produces, so the two sets can be
 * compared directly.
 *
 * An `enum` is excluded: its value set is fixed, so it cannot carry a terminator or an
 * interpolation whatever an emitter does with it. Only the keywords the generated schema actually
 * uses are handled (`properties`, `items`, `additionalProperties`, `anyOf`, `enum`), which
 * test/schema.test.ts's drift check pins.
 */
export function stringPositions(node: JsonSchema, path: string, out: Set<string>): void {
  if (node.anyOf !== undefined) {
    for (const b of node.anyOf) stringPositions(b, path, out);
    return;
  }
  if (node.type === "string") {
    if (node.enum === undefined) out.add(path);
    return;
  }
  if (node.items !== undefined) {
    stringPositions(node.items, `${path}[]`, out);
    return;
  }
  for (const [k, v] of Object.entries(node.properties ?? {})) {
    stringPositions(v, path === "" ? k : `${path}.${k}`, out);
  }
  if (typeof node.additionalProperties === "object") {
    stringPositions(node.additionalProperties, path === "" ? "*" : `${path}.*`, out);
  }
}

/** The same, for a fixture document: which schema positions its own string leaves land on. */
export function positionsReached(
  node: JsonSchema,
  doc: unknown,
  path: string,
  out: Set<string>,
): void {
  if (node.anyOf !== undefined) {
    for (const b of node.anyOf) positionsReached(b, doc, path, out);
    return;
  }
  if (node.type === "string") {
    if (node.enum === undefined && typeof doc === "string") out.add(path);
    return;
  }
  if (node.items !== undefined) {
    if (Array.isArray(doc)) for (const v of doc) positionsReached(node.items, v, `${path}[]`, out);
    return;
  }
  if (typeof doc !== "object" || doc === null) return;
  const obj = doc as Record<string, unknown>;
  for (const [k, v] of Object.entries(node.properties ?? {})) {
    if (Object.hasOwn(obj, k)) positionsReached(v, obj[k], path === "" ? k : `${path}.${k}`, out);
  }
  if (typeof node.additionalProperties === "object") {
    for (const k of Object.keys(obj)) {
      if (Object.hasOwn(node.properties ?? {}, k)) continue;
      positionsReached(node.additionalProperties, obj[k], path === "" ? "*" : `${path}.*`, out);
    }
  }
}
