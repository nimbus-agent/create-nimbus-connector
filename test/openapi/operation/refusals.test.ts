/** The operations mapOperation refuses, and why. */

import { describe, expect, it } from "bun:test";
import type { Operation } from "../../../src/openapi/document.ts";
import { mapOperation } from "../../../src/openapi/operation.ts";
import { detailOf, documentFor, kindsOf, onePath } from "../../support/openapi-doc.ts";
import { mustRefuse } from "./map-one.ts";

describe("refusals", () => {
  it("refuses a header parameter by name", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        parameters: [{ name: "X-Request-Id", in: "header", schema: { type: "string" } }],
      }),
    );
    expect(kindsOf(refusals)).toEqual(["parameter-location"]);
    expect(detailOf(refusals, "parameter-location")).toContain("header");
  });

  it("refuses a cookie parameter by name", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        parameters: [{ name: "session", in: "cookie", schema: { type: "string" } }],
      }),
    );
    expect(kindsOf(refusals)).toEqual(["parameter-location"]);
    expect(detailOf(refusals, "parameter-location")).toContain("cookie");
  });

  it("refuses a schema type the spec language has no equivalent for", () => {
    for (const type of ["array", "object"]) {
      const refusals = mustRefuse(
        onePath("/widgets", "get", {
          parameters: [{ name: "tags", in: "query", schema: { type } }],
        }),
      );
      expect(kindsOf(refusals)).toEqual(["schema-type"]);
      expect(detailOf(refusals, "schema-type")).toContain(type);
    }
  });

  it("refuses a type named after a member every object inherits, as it refuses any other", () => {
    // The scalar lookup is keyed by the document's own `type` string, so it must answer for the
    // table's own entries and nothing else. Read off a plain object, "toString" found
    // Object.prototype.toString: the parameter mapped as an argument with NO type, and the
    // command then failed at parseSpec with "tools[0].args.q.type: Invalid option … usually a
    // missing key" — a message about a key the document never left out.
    for (const type of ["toString", "constructor", "__proto__", "hasOwnProperty", "valueOf"]) {
      const refusals = mustRefuse(
        onePath("/widgets", "get", { parameters: [{ name: "q", in: "query", schema: { type } }] }),
      );
      expect(kindsOf(refusals), type).toEqual(["schema-type"]);
      expect(detailOf(refusals, "schema-type"), type).toContain(`declares type "${type}"`);
    }
  });

  it("refuses a parameter schema that declares no type at all", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", { parameters: [{ name: "anything", in: "query", schema: {} }] }),
    );
    expect(kindsOf(refusals)).toEqual(["schema-type"]);
  });

  it("refuses oneOf, anyOf and allOf in a parameter schema", () => {
    for (const keyword of ["oneOf", "anyOf", "allOf"]) {
      const refusals = mustRefuse(
        onePath("/widgets", "get", {
          parameters: [
            { name: "either", in: "query", schema: { [keyword]: [{ type: "string" }] } },
          ],
        }),
      );
      expect(kindsOf(refusals)).toEqual(["schema-composition"]);
      expect(detailOf(refusals, "schema-composition")).toContain(keyword);
    }
  });

  it("refuses allOf on a request body's root schema", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "post", {
        requestBody: {
          content: { "application/json": { schema: { allOf: [{ type: "object" }] } } },
        },
      }),
    );
    expect(kindsOf(refusals)).toEqual(["schema-composition"]);
  });

  it("refuses a nested request body by name", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "post", {
        requestBody: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                properties: { spec: { type: "object", properties: { name: { type: "string" } } } },
              },
            },
          },
        },
      }),
    );
    expect(kindsOf(refusals)).toEqual(["nested-request-body"]);
    expect(detailOf(refusals, "nested-request-body")).toContain("spec");
  });

  it("refuses a request body offering no JSON media type, naming what it does offer", () => {
    for (const mediaType of [
      "application/x-www-form-urlencoded",
      "multipart/form-data",
      "text/plain",
    ]) {
      const refusals = mustRefuse(
        onePath("/widgets", "post", {
          requestBody: {
            content: { [mediaType]: { schema: { properties: { note: { type: "string" } } } } },
          },
        }),
      );
      expect(kindsOf(refusals)).toEqual(["media-type"]);
      expect(detailOf(refusals, "media-type")).toContain(mediaType);
    }
  });

  it("refuses a path templating form other than {name}", () => {
    for (const path of ["/widgets/{+widgetId}", "/widgets/{?a,b}", "/widgets/{}"]) {
      expect(kindsOf(mustRefuse(onePath(path, "get", {})))).toContain("path-templating");
    }
  });

  it("refuses a brace that closes nothing, rather than reading past it", () => {
    expect(kindsOf(mustRefuse(onePath("/widgets/{widgetId", "get", {})))).toEqual([
      "path-templating",
    ]);
  });

  it("refuses an Express-style :name segment, which is not OpenAPI templating at all", () => {
    expect(kindsOf(mustRefuse(onePath("/widgets/:widgetId", "get", {})))).toEqual([
      "path-templating",
    ]);
  });

  it("refuses a path already carrying this generator's own ${...} form", () => {
    expect(kindsOf(mustRefuse(onePath("/widgets/${arg.widgetId}", "get", {})))).toEqual([
      "path-templating",
    ]);
  });

  it("refuses a template variable nothing declares, rather than inventing a type for it", () => {
    const refusals = mustRefuse(onePath("/widgets/{widgetId}", "get", {}));
    expect(kindsOf(refusals)).toEqual(["undeclared-path-parameter"]);
    expect(detailOf(refusals, "undeclared-path-parameter")).toContain("widgetId");
  });

  it("refuses a path parameter the template never mentions, rather than declaring a dead argument", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        parameters: [{ name: "widgetId", in: "path", required: true, schema: { type: "string" } }],
      }),
    );
    expect(kindsOf(refusals)).toEqual(["unused-path-parameter"]);
  });

  it("refuses a GET carrying a request body, which the spec language cannot express", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        requestBody: {
          content: { "application/json": { schema: { properties: { q: { type: "string" } } } } },
        },
      }),
    );
    expect(kindsOf(refusals)).toEqual(["body-on-get"]);
  });

  it("refuses a request body that is not a flat object", () => {
    for (const schema of [
      { type: "array", items: { type: "string" } },
      { type: "string" },
      { type: "object" },
    ]) {
      const refusals = mustRefuse(
        onePath("/widgets", "post", {
          requestBody: { content: { "application/json": { schema } } },
        }),
      );
      expect(kindsOf(refusals)).toEqual(["request-body-shape"]);
    }
  });

  it("refuses a requestBody with no content, and one whose media type declares no schema", () => {
    expect(kindsOf(mustRefuse(onePath("/widgets", "post", { requestBody: {} })))).toEqual([
      "media-type",
    ]);
    expect(
      kindsOf(
        mustRefuse(
          onePath("/widgets", "post", { requestBody: { content: { "application/json": {} } } }),
        ),
      ),
    ).toEqual(["request-body-shape"]);
  });

  it("refuses a requestBody that is not an object at all", () => {
    expect(kindsOf(mustRefuse(onePath("/widgets", "post", { requestBody: "yes" })))).toEqual([
      "request-body-shape",
    ]);
  });

  it("refuses a request body schema whose modelled field carries the wrong type", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "post", {
        requestBody: {
          content: {
            "application/json": {
              // `required` on a schema node is a list of property names, never one name.
              schema: {
                type: "object",
                required: "note",
                properties: { note: { type: "string" } },
              },
            },
          },
        },
      }),
    );
    expect(kindsOf(refusals)).toEqual(["schema-shape"]);
  });

  it("refuses a body property name no slug can turn into an identifier", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "post", {
        requestBody: {
          content: {
            "application/json": { schema: { properties: { "2fa": { type: "string" } } } },
          },
        },
      }),
    );
    expect(kindsOf(refusals)).toEqual(["argument-name"]);
    expect(detailOf(refusals, "argument-name")).toContain("2fa");
  });

  it("refuses an array body property, and one that is an object only by its properties", () => {
    for (const schema of [
      { type: "array", items: { type: "string" } },
      { properties: { deeper: { type: "string" } } },
    ]) {
      const refusals = mustRefuse(
        onePath("/widgets", "post", {
          requestBody: {
            content: { "application/json": { schema: { properties: { tags: schema } } } },
          },
        }),
      );
      expect(kindsOf(refusals)).toEqual(["nested-request-body"]);
      expect(detailOf(refusals, "nested-request-body")).toContain("tags");
    }
  });

  it("refuses a body property that is neither scalar nor nested as schema-type, not as a nested body", () => {
    // `nested-request-body` is the refusal for a property the mapper cannot FLATTEN. A property
    // with no type, or typed `null`, is flat and simply has no equivalent among the spec
    // language's types — the query-parameter case — so it earns `schema-type`, and the message
    // says which of the two it is. Before this, every body-property refusal under test was
    // nested, so nothing showed the two kinds stay apart once a caller passes `nestedKind`.
    for (const [schema, says] of [
      [{}, "declares no type"],
      [{ type: "null" }, 'declares type "null"'],
    ] as const) {
      const refusals = mustRefuse(
        onePath("/widgets", "post", {
          requestBody: {
            content: { "application/json": { schema: { properties: { note: schema } } } },
          },
        }),
      );
      expect(kindsOf(refusals)).toEqual(["schema-type"]);
      expect(detailOf(refusals, "schema-type")).toContain("note");
      expect(detailOf(refusals, "schema-type")).toContain(says);
    }
  });

  it("refuses a parameter that declares no schema, and one that uses content instead", () => {
    expect(
      kindsOf(mustRefuse(onePath("/widgets", "get", { parameters: [{ name: "q", in: "query" }] }))),
    ).toEqual(["parameter-shape"]);
    const withContent = mustRefuse(
      onePath("/widgets", "get", {
        parameters: [
          {
            name: "q",
            in: "query",
            content: { "application/json": { schema: { type: "string" } } },
          },
        ],
      }),
    );
    expect(kindsOf(withContent)).toEqual(["parameter-shape"]);
    expect(detailOf(withContent, "parameter-shape")).toContain("content");
  });

  it("refuses a parameter object that is not a parameter object", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", { parameters: ["not-a-parameter", { in: "query" }] }),
    );
    expect(kindsOf(refusals)).toEqual(["parameter-shape", "parameter-shape"]);
  });

  it('refuses an operation whose "parameters" is not an array', () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", { parameters: { widgetId: { in: "path" } } }),
    );
    expect(kindsOf(refusals)).toEqual(["parameter-shape"]);
  });

  it("refuses a default whose type does not match the argument's", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        parameters: [{ name: "limit", in: "query", schema: { type: "integer", default: "10" } }],
      }),
    );
    expect(kindsOf(refusals)).toEqual(["schema-default"]);
    expect(detailOf(refusals, "schema-default")).toContain("10");
  });

  it("refuses a default that is neither a string, a number nor a boolean", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        parameters: [{ name: "tags", in: "query", schema: { type: "string", default: null } }],
      }),
    );
    expect(kindsOf(refusals)).toEqual(["schema-default"]);
  });

  it("refuses a schema node whose modelled field carries the wrong type", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        parameters: [{ name: "limit", in: "query", schema: { type: "integer", minimum: "1" } }],
      }),
    );
    expect(kindsOf(refusals)).toEqual(["schema-shape"]);
  });

  it("refuses a malformed exclusive bound rather than shrugging where its sibling refuses", () => {
    // Modelled as `z.union([z.boolean(), z.number()])` — the two dialects and nothing else. Under
    // `z.unknown()` a string here was indistinguishable from ABSENT and was dropped in silence,
    // while `minimum: "1"` directly above earned a named refusal.
    for (const schema of [
      { type: "integer", exclusiveMinimum: "5" },
      { type: "integer", exclusiveMaximum: [5] },
    ]) {
      const refusals = mustRefuse(
        onePath("/widgets", "get", { parameters: [{ name: "limit", in: "query", schema }] }),
      );
      expect(kindsOf(refusals)).toEqual(["schema-shape"]);
    }
  });

  it("refuses a path that does not begin with a slash", () => {
    expect(kindsOf(mustRefuse({ widgets: { get: { operationId: "op" } } }))).toEqual([
      "path-not-absolute",
    ]);
  });

  it("says nothing about the path parameters of a path it could not read", () => {
    // An unreadable template names no variables, and reading that absence as "the template names
    // nothing" told the user that a correctly declared parameter was one "the path template never
    // names" — advice that deletes something right. Each case below declares `widgetId` properly.
    const declared = [{ name: "widgetId", in: "path", required: true, schema: { type: "string" } }];
    const cases: Record<string, string> = {
      "widgets/{widgetId}": "path-not-absolute",
      "/widgets/{+widgetId}": "path-templating",
      "/widgets/:widgetId": "path-templating",
      "/widgets/${arg.widgetId}": "path-templating",
      "/widgets/{widgetId": "path-templating",
    };
    for (const [path, kind] of Object.entries(cases)) {
      const refusals = mustRefuse(onePath(path, "get", { parameters: declared }));
      expect(kindsOf(refusals)).toEqual([kind]);
      expect(kindsOf(refusals)).not.toContain("unused-path-parameter");
    }
  });

  it("refuses an operation whose raw value is not an object", () => {
    // listOperations can never produce this — it parses each operation with
    // OpenApiOperationSchema first — but `Operation` is an exported type, so a hand-built one is
    // reachable, and a thrown TypeError here would not be a refusal.
    const op: Operation = {
      operationId: "op",
      method: "GET",
      path: "/widgets",
      raw: "not an object",
      pathParameters: [],
    };
    const result = mapOperation(op, documentFor(onePath("/widgets", "get", {})));
    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("unreachable");
    expect(kindsOf(result.refusals)).toEqual(["operation-shape"]);
  });
});
