/** The JSON request body's properties as arguments. */

import {
  OpenApiMediaTypeSchema,
  OpenApiRequestBodySchema,
  OpenApiSchemaNodeSchema,
} from "../schema.ts";
import { slugifyArgName } from "./arg-names.ts";
import { type Collected, issuesOf, note, refuse } from "./collected.ts";
import { type ArgDecl, mapScalarSchema } from "./scalar-schema.ts";

/* ------------------------------------------------------------------------------------------ *
 * The request body
 * ------------------------------------------------------------------------------------------ */

/** A media type with its parameters stripped, so `application/json; charset=utf-8` matches. */
function normalizeMediaType(raw: string): string {
  return (raw.split(";")[0] ?? "").trim().toLowerCase();
}

/**
 * The first `application/json` or `application/…+json` key, or `undefined`.
 *
 * Explicit selection, not first-wins: a body offering `application/x-www-form-urlencoded`,
 * `multipart/form-data` or `text/*` is a DIFFERENT REQUEST this generator cannot emit, not a
 * formatting difference. `renderBodyExpr` writes `JSON.stringify(...)` and the fetch helper
 * sends `Content-Type: application/json`, so taking the first key regardless would produce a
 * connector that sends JSON to an endpoint that parses form fields — a 400 at best.
 */
function selectJsonMediaType(keys: readonly string[]): string | undefined {
  return keys.find((key) => {
    const type = normalizeMediaType(key);
    return (
      type === "application/json" || (type.startsWith("application/") && type.endsWith("+json"))
    );
  });
}

type MappedProperty = {
  readonly slug: string;
  readonly documentName: string;
  readonly arg: ArgDecl;
};

/** The flat JSON request body's properties, in document order, or `[]` when there is no body. */
export function mapBody(requestBody: unknown, method: string, c: Collected): MappedProperty[] {
  if (requestBody === undefined) return [];
  if (method === "GET") {
    refuse(
      c,
      "body-on-get",
      'this GET declares a requestBody. "body" requires a non-GET method in the spec language, ' +
        "and the generated fetch helper sends no body on a read.",
    );
    return [];
  }

  const parsed = OpenApiRequestBodySchema.safeParse(requestBody);
  if (!parsed.success) {
    refuse(c, "request-body-shape", `the requestBody is unreadable (${issuesOf(parsed)}).`);
    return [];
  }
  const content = parsed.data.content ?? {};
  const offered = Object.keys(content);
  if (offered.length === 0) {
    refuse(c, "media-type", "the requestBody declares no content, so there is no body to send.");
    return [];
  }
  const mediaType = selectJsonMediaType(offered);
  if (mediaType === undefined) {
    refuse(
      c,
      "media-type",
      `the requestBody offers ${offered.join(", ")} and no JSON media type. A generated tool ` +
        "sends JSON.stringify(...) with Content-Type: application/json, so that is a different " +
        "request rather than a different spelling of this one.",
    );
    return [];
  }

  const media = OpenApiMediaTypeSchema.safeParse(content[mediaType]);
  if (!media.success || media.data.schema === undefined) {
    refuse(c, "request-body-shape", `the ${mediaType} body declares no schema.`);
    return [];
  }
  return mapBodyProperties(media.data.schema, c);
}

function mapBodyProperties(rootSchema: unknown, c: Collected): MappedProperty[] {
  const parsed = OpenApiSchemaNodeSchema.safeParse(rootSchema);
  if (!parsed.success) {
    refuse(c, "schema-shape", `the request body schema is unreadable (${issuesOf(parsed)}).`);
    return [];
  }
  const root = parsed.data;
  const composed = ["oneOf", "anyOf", "allOf"].filter(
    (k) => (root as Record<string, unknown>)[k] !== undefined,
  );
  if (composed.length > 0) {
    refuse(
      c,
      "schema-composition",
      `the request body uses ${composed.join("/")}. A tool sends one body of one shape, and ` +
        "there is no branch in the emitted JSON.stringify for a body that could be either.",
    );
    return [];
  }
  if (typeof root.type === "string" && root.type !== "object") {
    refuse(
      c,
      "request-body-shape",
      `the request body is type ${JSON.stringify(root.type)}. A generated tool sends an object ` +
        "built from its own arguments, so only an object body has fields to map arguments onto.",
    );
    return [];
  }
  if (root.properties === undefined) {
    refuse(
      c,
      "request-body-shape",
      "the request body declares no properties, so there are no fields to turn into arguments.",
    );
    return [];
  }

  const requiredNames = new Set(root.required ?? []);
  const out: MappedProperty[] = [];
  // Object.entries, because a request body's `properties` is an object and argument order is
  // emitted order — see the header of `../operation.ts`. `OpenApiSchemaNodeSchema` models it with z.record
  // for exactly this reason.
  for (const [documentName, node] of Object.entries(root.properties)) {
    const where = `request body property "${documentName}"`;
    const slug = slugifyArgName(documentName);
    if (slug === undefined) {
      refuse(
        c,
        "argument-name",
        `${where} cannot become a JS identifier, which a spec argument name must be.`,
      );
      continue;
    }
    if (slug !== documentName) {
      note(
        c,
        `TODO: the argument "${slug}" is the document's body field "${documentName}", renamed ` +
          'because a spec argument name must be a valid JS identifier. The tool\'s "body" ' +
          "mapping keeps the field name the API expects, so the request is unchanged.",
      );
    }
    const arg = mapScalarSchema(
      node,
      where,
      requiredNames.has(documentName),
      "nested-request-body",
      c,
    );
    if (arg === undefined) continue;
    out.push({ slug, documentName, arg });
  }
  return out;
}
