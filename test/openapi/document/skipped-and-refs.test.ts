/** listSkippedOperations and resolveRefs. */

import { describe, expect, it } from "bun:test";
import {
  listOperations,
  listSkippedOperations,
  loadDocument,
  resolveRefs,
} from "../../../src/openapi/document.ts";
import { mapOperation } from "../../../src/openapi/operation.ts";
import { assembleSpec } from "../../../src/openapi/spec.ts";
import { documentFor } from "../../support/openapi-doc.ts";
import { YAML_DOC } from "./yaml-documents.ts";

/**
 * YAML_DOC with a `$ref` hung off the last operation's request body and a `components.schemas`
 * block behind it.
 *
 * `refScalar` is the raw YAML scalar rather than a string, because one of the cases under test
 * is a `$ref` whose value is not a string at all — quoting it here would make that case
 * unwritable.
 */
function withRef(refScalar: string, schemaLines: readonly string[]): string {
  return [
    YAML_DOC.trimEnd(),
    "      requestBody:",
    "        content:",
    "          application/json:",
    "            schema:",
    `              $ref: ${refScalar}`,
    "components:",
    "  schemas:",
    ...schemaLines,
    "",
  ].join("\n");
}

/** The plain `Widget` schema — no reference of its own, so it resolves and stops. */
const WIDGET_SCHEMA = [
  "    Widget:",
  "      type: object",
  "      properties:",
  "        name:",
  "          type: string",
];

/** `Widget` referring back to itself: the cycle `resolveRefs` must refuse rather than recurse. */
const CIRCULAR_WIDGET_SCHEMA = [
  "    Widget:",
  "      type: object",
  "      properties:",
  "        parent:",
  '          $ref: "#/components/schemas/Widget"',
];

function mapSelected(text: string, id: string) {
  const { doc } = loadDocument(text);
  const operation = listOperations(doc).find((op) => op.operationId === id);
  if (operation === undefined) throw new Error(`missing test operation: ${id}`);
  return mapOperation(operation, doc);
}

/**
 * Reported, not refused — and that distinction is the point. Every refusal in this reader fires
 * on a document that is broken, foreign or unreadable; these two fire on a document that is valid
 * and otherwise entirely mappable. `--list-operations` exists to pick one operation out of many,
 * so refusing a whole file over one HEAD sitting beside forty usable operations would defeat the
 * command it is part of.
 */
describe("listSkippedOperations", () => {
  it("is empty for a document whose every method key is expressible", () => {
    expect(listSkippedOperations(loadDocument(YAML_DOC).doc)).toEqual([]);
  });

  it("reports an unsupported method by name and leaves the rest of the document listable", () => {
    const head = YAML_DOC.replace("    post:", "    head:");
    expect(head).not.toBe(YAML_DOC);
    const { doc } = loadDocument(head);

    expect(listSkippedOperations(doc)).toEqual([
      {
        reason: "unsupported-method",
        method: "head",
        path: "/widgets",
        // The name `--op` selects on. Without it, a caller can report THAT something was skipped
        // but cannot tell whether the operation a user just named is the skipped one — and
        // "no such operation" for an operation sitting in their document is a wrong diagnosis.
        operationId: "createWidget",
        detail: expect.stringContaining("GET, POST, PUT, PATCH or DELETE"),
      },
    ]);
    // The refusal-shaped failure this replaced took the other two operations down with it.
    expect(listOperations(doc).map((o) => o.operationId)).toEqual(["listWidgets", "getWidget"]);
  });

  /**
   * `operationId` is optional on a skipped operation, and the key is absent rather than
   * `undefined` when there is none.
   *
   * A skipped operation is NOT validated against `OpenApiOperationSchema` the way a listed one
   * is — an unreadable `head:` must not refuse a document whose other forty operations are fine —
   * so the id is read defensively, and an operation with none simply cannot be named by `--op`.
   */
  it("omits operationId for a skipped operation that declares none, or a blank one", () => {
    const post = [
      "    post:",
      "      operationId: createWidget",
      "      summary: Create a widget.",
    ].join("\n");
    for (const replacement of [
      ["    head:", "      summary: Probe the collection."],
      // Blank, for the reason `collect` refuses a blank one on a LISTED operation: `--op` selects
      // on this string, and whitespace is not a name it can be given.
      ["    head:", '      operationId: "   "'],
    ]) {
      const head = YAML_DOC.replace(post, replacement.join("\n"));
      expect(head).not.toBe(YAML_DOC);
      const [skipped] = listSkippedOperations(loadDocument(head).doc);
      expect(skipped?.reason).toBe("unsupported-method");
      expect(skipped).not.toHaveProperty("operationId");
    }
  });

  // The likelier hand-authored mistake, and the one that used to vanish into the same bucket as
  // an `x-` extension: the listing just came up short, with no line saying which key was ignored.
  it("reports a mis-cased method key and says what to write instead", () => {
    const miscased = YAML_DOC.replace("    post:", "    POST:");
    expect(miscased).not.toBe(YAML_DOC);
    const { doc } = loadDocument(miscased);

    const [skipped] = listSkippedOperations(doc);
    expect(skipped?.reason).toBe("mis-cased-method");
    expect(skipped?.method).toBe("POST");
    expect(skipped?.path).toBe("/widgets");
    expect(skipped?.operationId).toBe("createWidget");
    expect(skipped?.detail).toContain('"post:"');
    expect(listOperations(doc).map((o) => o.operationId)).toEqual(["listWidgets", "getWidget"]);
  });

  it("says nothing about path-item keys that were never operations", () => {
    // `parameters`, `summary`, `servers` and every `x-` extension are ordinary path-item fields.
    // Reporting them as skipped operations would bury the two reports that matter.
    const noisy = YAML_DOC.replace(
      "  /widgets:",
      ["  /widgets:", "    summary: The widget collection.", "    x-internal: true"].join("\n"),
    );
    expect(noisy).not.toBe(YAML_DOC);
    expect(listSkippedOperations(loadDocument(noisy).doc)).toEqual([]);
  });
});

describe("resolveRefs", () => {
  it("resolves a selected request body's reference only when mapping", () => {
    const doc = documentFor(
      {
        "/widgets": {
          post: {
            operationId: "createWidget",
            requestBody: {
              content: { "application/json": { schema: { $ref: "#/components/schemas/Widget" } } },
            },
          },
        },
      },
      {
        components: {
          schemas: {
            Widget: {
              type: "object",
              properties: { responses: { $ref: "#/components/schemas/Text" } },
            },
            Text: { type: "string" },
          },
        },
      },
    );
    const mapped = mapOperation(listOperations(doc)[0]!, doc);
    expect(mapped).toMatchObject({
      ok: true,
      mapped: { tool: { args: { responses: { type: "string", optional: true } } } },
    });
  });

  it("lists and generates an unrelated operation despite recursive schemas and external responses", () => {
    const doc = documentFor(
      {
        "/widgets": {
          get: { operationId: "listWidgets", responses: { "200": { $ref: "./response.yaml" } } },
        },
        "/tree": {
          post: {
            operationId: "createTree",
            requestBody: {
              content: { "application/json": { schema: { $ref: "#/components/schemas/Node" } } },
            },
          },
        },
      },
      {
        components: {
          securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
          schemas: {
            Node: {
              type: "object",
              properties: {
                children: { type: "array", items: { $ref: "#/components/schemas/Node" } },
              },
            },
          },
        },
      },
    );
    const operations = listOperations(doc);
    expect(operations.map((op) => op.operationId)).toEqual(["listWidgets", "createTree"]);
    expect(assembleSpec(doc, [operations[0]!])).toMatchObject({ ok: true });
    expect(mapOperation(operations[1]!, doc)).toMatchObject({
      ok: false,
      refusals: [{ kind: "$ref-circular", detail: expect.stringContaining("POST /tree") }],
    });
    expect(mapOperation(operations[0]!, doc)).toMatchObject({ ok: true });
  });

  it("resolves path item, server, security scheme and path parameter references", () => {
    const doc = documentFor(
      { "/widgets/{widgetId}": { $ref: "#/components/pathItems/Widget" } },
      {
        servers: [{ $ref: "#/x-server" }],
        "x-server": { url: "https://api.zzwidgets.test/v1" },
        components: {
          securitySchemes: { bearer: { $ref: "#/x-bearer" } },
          pathItems: {
            Widget: {
              parameters: [{ $ref: "#/components/parameters/WidgetId" }],
              get: { operationId: "getWidget", responses: { "200": { $ref: "./response.yaml" } } },
            },
          },
          parameters: {
            WidgetId: { name: "widgetId", in: "path", required: true, schema: { type: "string" } },
          },
        },
        "x-bearer": { type: "http", scheme: "bearer" },
      },
    );
    const [op] = listOperations(doc);
    expect(op?.operationId).toBe("getWidget");
    expect(mapOperation(op!, doc)).toMatchObject({
      ok: true,
      mapped: { tool: { args: { widgetId: { type: "string" } } } },
    });
    expect(assembleSpec(doc, [op!])).toMatchObject({ ok: true });
  });

  /** A path item whose `limit` parameter has a schema that is not there, and one GET beside it. */
  function withDanglingPathParameter(own: readonly unknown[]) {
    const doc = documentFor(
      {
        "/widgets": {
          parameters: [{ $ref: "#/components/parameters/Limit" }],
          get: { operationId: "listWidgets", parameters: own },
        },
      },
      {
        components: {
          parameters: {
            Limit: { name: "limit", in: "query", schema: { $ref: "#/components/schemas/Gone" } },
          },
        },
      },
    );
    return mapOperation(listOperations(doc)[0]!, doc);
  }

  it("does not read the schema of a path-level parameter that the operation overrides", () => {
    expect(
      withDanglingPathParameter([{ name: "limit", in: "query", schema: { type: "string" } }]),
    ).toMatchObject({
      ok: true,
      mapped: { tool: { args: { limit: { type: "string", optional: true } } } },
    });
  });

  it("still refuses a path-level parameter that only shares its name with an own one", () => {
    const mapped = withDanglingPathParameter([
      { name: "limit", in: "header", schema: { type: "string" } },
    ]);
    expect(mapped).toMatchObject({
      ok: false,
      refusals: [{ kind: "$ref-dangling", detail: expect.stringContaining("Gone") }],
    });
  });

  it("names a path-level reference that is not there once", () => {
    const doc = documentFor({
      "/widgets": {
        parameters: [{ $ref: "#/components/parameters/Gone" }],
        get: { operationId: "listWidgets" },
      },
    });
    const mapped = mapOperation(listOperations(doc)[0]!, doc);
    expect(mapped.ok ? [] : mapped.refusals.map((r) => r.kind)).toEqual(["$ref-dangling"]);
  });

  it("leaves no $ref key behind anywhere in the resolved document", () => {
    const resolved = resolveRefs({
      components: { schemas: { Widget: { type: "object" } } },
      here: { $ref: "#/components/schemas/Widget" },
    });
    expect(JSON.stringify(resolved)).not.toContain("$ref");
    expect(resolved).toMatchObject({ here: { type: "object" } });
  });

  it("resolves a pointer whose segment carries an RFC 6901 escape", () => {
    // `application/json` as a key: `/` is `~1` in a JSON Pointer, and a reader that does not
    // decode it splits the segment in two and reports a dangling reference for a target that
    // is right there.
    const resolved = resolveRefs({
      components: { schemas: { "application/json": { type: "string" } } },
      here: { $ref: "#/components/schemas/application~1json" },
    });
    expect(resolved).toMatchObject({ here: { type: "string" } });
  });

  it("refuses an external $ref by name, naming the reference", () => {
    const external = withRef('"./other.yaml#/Widget"', WIDGET_SCHEMA);
    expect(external).not.toBe(YAML_DOC);
    expect(mapSelected(external, "getWidget")).toMatchObject({
      ok: false,
      refusals: [
        { kind: "$ref-not-internal", detail: expect.stringContaining("./other.yaml#/Widget") },
      ],
    });
  });

  it("refuses a $ref whose value is not a string by name", () => {
    const notAString = withRef("42", WIDGET_SCHEMA);
    expect(notAString).not.toBe(YAML_DOC);
    expect(mapSelected(notAString, "getWidget")).toMatchObject({
      ok: false,
      refusals: [
        { kind: "$ref-not-a-string", detail: expect.stringContaining("GET /widgets/{widgetId}") },
      ],
    });
  });

  it("refuses a circular $ref by name rather than recursing forever", () => {
    const circular = withRef('"#/components/schemas/Widget"', CIRCULAR_WIDGET_SCHEMA);
    expect(circular).not.toBe(YAML_DOC);
    expect(mapSelected(circular, "getWidget")).toMatchObject({
      ok: false,
      refusals: [
        { kind: "$ref-circular", detail: expect.stringContaining("#/components/schemas/Widget") },
      ],
    });
  });

  /**
   * The one that fails quietly if unhandled. A missing lookup yields `undefined`, which flows
   * into a downstream mapper as an ABSENT field rather than an error — the operation then maps
   * with a silently missing schema. So the refusal has to happen at resolution, while the
   * reference itself is still in hand to name.
   */
  it("refuses a dangling internal $ref by name, naming the reference that missed", () => {
    const dangling = withRef('"#/components/schemas/NoSuchThing"', WIDGET_SCHEMA);
    expect(dangling).not.toBe(YAML_DOC);
    expect(mapSelected(dangling, "getWidget")).toMatchObject({
      ok: false,
      refusals: [{ kind: "$ref-dangling", detail: expect.stringContaining("NoSuchThing") }],
    });
  });

  it("does not mistake a resolved null for a dangling reference", () => {
    // YAML's `key:` with no value is null, which is a PRESENT node. Only `undefined` — which
    // no JSON or YAML document can produce — means the lookup missed.
    const resolved = resolveRefs({
      components: { schemas: { Widget: null } },
      here: { $ref: "#/components/schemas/Widget" },
    });
    expect(resolved).toEqual({
      components: { schemas: { Widget: null } },
      here: null,
    });
  });

  it("resolves the same reference twice without calling the second one circular", () => {
    // Two siblings pointing at one schema is not a cycle: the resolution STACK is per-branch,
    // and a shared `seen` set would refuse this perfectly ordinary document.
    const resolved = resolveRefs({
      components: { schemas: { Widget: { type: "object" } } },
      a: { $ref: "#/components/schemas/Widget" },
      b: { $ref: "#/components/schemas/Widget" },
    });
    expect(resolved).toMatchObject({ a: { type: "object" }, b: { type: "object" } });
  });
});
