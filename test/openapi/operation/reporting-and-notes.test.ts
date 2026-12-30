/** What mapOperation reports about a tool it built: the tool, its notes and resolved references. */

import { describe, expect, it } from "bun:test";
import { ToolSchema, WRITE_SAFETY_TOOL_FIELDS } from "../../../src/spec.ts";
import { detailOf, kindsOf, onePath } from "../../support/openapi-doc.ts";
import { argsOf, mapOne, mustMap, mustRefuse, PATH_STRING } from "./map-one.ts";

describe("reporting", () => {
  /** One operation with three independent problems, one per mapping stage. */
  const THREE_PROBLEMS = onePath("/widgets", "post", {
    parameters: [
      { name: "X-Request-Id", in: "header", schema: { type: "string" } },
      { name: "tags", in: "query", schema: { type: "array", items: { type: "string" } } },
    ],
    requestBody: {
      content: {
        "application/x-www-form-urlencoded": {
          schema: { properties: { note: { type: "string" } } },
        },
      },
    },
  });

  it("reports every refusal, not the first", () => {
    expect(kindsOf(mustRefuse(THREE_PROBLEMS))).toEqual([
      "parameter-location",
      "schema-type",
      "media-type",
    ]);
  });

  it("returns no tool at all when anything is refused — a partial map is never returned", () => {
    const result = mapOne(
      onePath("/widgets", "get", {
        parameters: [
          { name: "ok", in: "query", schema: { type: "string" } },
          { name: "bad", in: "header", schema: { type: "string" } },
        ],
      }),
    );
    expect(result.ok).toBe(false);
    expect(result).not.toHaveProperty("mapped");
  });

  it("names the operation in every refusal detail", () => {
    // Pointed at the three-refusal document deliberately. Against a one-refusal document the loop
    // body runs once, so the test would read as asserting a property of every refusal while
    // asserting it of one — the same "passes without checking what it says it checks" shape this
    // file is otherwise built against.
    const refusals = mustRefuse(THREE_PROBLEMS);
    expect(refusals).toHaveLength(3);
    for (const refusal of refusals) expect(refusal.detail).toContain("POST /widgets");
  });
});

describe("the tool", () => {
  it("names the tool after the operationId and describes it from the summary", () => {
    const mapped = mustMap(
      onePath("/widgets", "get", { operationId: "listWidgets", summary: "List widgets." }),
    );
    expect(mapped.tool.name).toBe("listWidgets");
    expect(mapped.tool.description).toBe("List widgets.");
  });

  it("leaves the description out when the operation has none, for Task 3 to fill", () => {
    expect(mustMap(onePath("/widgets", "get", {})).tool).not.toHaveProperty("description");
    expect(mustMap(onePath("/widgets", "get", { summary: "  " })).tool).not.toHaveProperty(
      "description",
    );
  });

  it("never declares an effect, which is a Nimbus convention the document cannot carry", () => {
    expect(mustMap(onePath("/widgets", "delete", {})).tool).not.toHaveProperty("effect");
  });
});

describe("the tool ToolSchema accepts", () => {
  /**
   * The contract one level below Task 3's "an assembled spec that does not parse is not a spec".
   * Every rule this mapper restates — omitWhen's three clauses, a `body` key naming a declared
   * arg, "body" requiring a non-GET method, a query tool's path beginning with "/" — is enforced
   * by `ToolSchema` itself, so running the real schema over the output is what proves the
   * restatements have not drifted from it.
   */
  function mustParse(paths: Record<string, unknown>): void {
    // The write-safety placeholders are removed first: a non-GET operation carries them, they are
    // refused by design, and the point here is every OTHER rule the mapped tool must satisfy.
    // That they ARE refused is pinned in test/openapi/spec/placeholders.test.ts.
    const tool = Object.fromEntries(
      Object.entries(mustMap(paths).tool).filter(
        ([k]) => !(WRITE_SAFETY_TOOL_FIELDS as readonly string[]).includes(k),
      ),
    );
    const parsed = ToolSchema.safeParse(tool);
    // Asserted as the issue LIST rather than as `success`, so a failure prints which rule the
    // mapped tool broke instead of `false !== true`.
    const issues = parsed.success
      ? []
      : parsed.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`);
    expect(issues).toEqual([]);
  }

  it("accepts a GET with a path parameter, a guarded query parameter and an unguarded one", () => {
    mustParse(
      onePath("/widgets/{widgetId}", "get", {
        summary: "Fetch one widget.",
        parameters: [
          PATH_STRING,
          { name: "cursor", in: "query", schema: { type: "string" } },
          { name: "limit", in: "query", schema: { type: "integer", default: 25 } },
          { name: "org", in: "query", required: true, schema: { type: "string" } },
        ],
      }),
    );
  });

  it("accepts a POST carrying a path parameter, a query parameter and a body at once", () => {
    // The combination is where the schema's cross-field rules bite: "body" needs a non-GET
    // method, "query" needs a path beginning with "/", and every "body" key must name a declared
    // argument — which the slugified `display-name` only does through the body mapping.
    mustParse(
      onePath("/widgets/{widgetId}", "post", {
        summary: "Update one widget.",
        parameters: [
          PATH_STRING,
          { name: "dry-run", in: "query", schema: { type: "boolean" } },
          { name: "reason", in: "query", schema: { type: "string" } },
        ],
        requestBody: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["display-name"],
                properties: { "display-name": { type: "string" }, archived: { type: "boolean" } },
              },
            },
          },
        },
      }),
    );
  });

  it("accepts a DELETE with nothing but a path parameter", () => {
    mustParse(
      onePath("/widgets/{widgetId}", "delete", {
        summary: "Delete one widget.",
        parameters: [PATH_STRING],
      }),
    );
  });
});

describe("notes", () => {
  function notesFor(paths: Record<string, unknown>): string {
    return mustMap(paths).notes.join("\n");
  }

  it("carries a string enum as the arg's values, with no note", () => {
    const mapped = mustMap(
      onePath("/widgets", "get", {
        parameters: [
          { name: "status", in: "query", schema: { type: "string", enum: ["open", "closed"] } },
        ],
      }),
    );
    expect(mapped.tool.args).toEqual({
      status: { type: "string", optional: true, values: ["open", "closed"] },
    });
    expect(mapped.notes.join("\n")).not.toContain("open");
  });

  it.each([
    ["a numeric enum", { type: "integer", enum: [1, 2] }],
    ["an enum with an empty member", { type: "string", enum: ["open", ""] }],
    ["an enum with a duplicate member", { type: "string", enum: ["open", "open"] }],
    ["a default outside the enum", { type: "string", enum: ["open"], default: "closed" }],
  ])("records %s rather than mapping one values would reject", (_label, schema) => {
    const mapped = mustMap(
      onePath("/widgets", "get", { parameters: [{ name: "status", in: "query", schema }] }),
    );
    expect(JSON.stringify(mapped.tool.args)).not.toContain("values");
    expect(mapped.notes.join("\n")).toContain("accepts only");
  });

  it("records a format, which the spec language does not carry", () => {
    const notes = notesFor(
      onePath("/widgets", "get", {
        parameters: [
          { name: "since", in: "query", schema: { type: "string", format: "date-time" } },
        ],
      }),
    );
    expect(notes).toContain("date-time");
  });

  it("records that a non-GET operation is mapped with no effect declared", () => {
    expect(notesFor(onePath("/widgets", "delete", {}))).toContain("effect");
    expect(notesFor(onePath("/widgets", "get", {}))).toBe("");
  });

  it("records a default dropped from a boolean argument, which the generated hoist ignores", () => {
    const paths = onePath("/widgets", "get", {
      parameters: [{ name: "deep", in: "query", schema: { type: "boolean", default: false } }],
    });
    expect(notesFor(paths)).toContain("deep");
    expect(argsOf(mustMap(paths))).toEqual({ deep: { type: "boolean", optional: true } });
  });

  it("records a default dropped from a required argument, which can never reach it", () => {
    const paths = onePath("/widgets", "get", {
      parameters: [
        { name: "org", in: "query", required: true, schema: { type: "string", default: "acme" } },
      ],
    });
    expect(notesFor(paths)).toContain("org");
    expect(argsOf(mustMap(paths))).toEqual({ org: { type: "string" } });
  });

  it("does not read an exclusive bound as an inclusive one in silence", () => {
    // OpenAPI 3.0: `minimum` + the BOOLEAN exclusiveMinimum. The document says > 5; the spec
    // language's "min" says >= 5, so the generated tool would accept a 5 the API rejects.
    const three = onePath("/widgets", "get", {
      parameters: [
        {
          name: "count",
          in: "query",
          schema: { type: "integer", minimum: 5, exclusiveMinimum: true },
        },
      ],
    });
    expect(argsOf(mustMap(three))).toEqual({
      count: { type: "number", optional: true, min: 5, int: true },
    });
    expect(notesFor(three)).toContain("exclusiveMinimum");
  });

  it("reads OpenAPI 3.1's numeric exclusive bounds, which are a different keyword shape", () => {
    // 3.1 spells `> 5` as the NUMBER exclusiveMinimum: 5, with no `minimum` at all —
    // assertSupportedVersion accepts any 3.x, so both dialects reach the mapper.
    const paths = onePath("/widgets", "get", {
      parameters: [
        {
          name: "count",
          in: "query",
          schema: { type: "number", exclusiveMinimum: 5, exclusiveMaximum: 20 },
        },
      ],
    });
    expect(argsOf(mustMap(paths))).toEqual({
      count: { type: "number", optional: true, min: 5, max: 20 },
    });
    const notes = notesFor(paths);
    expect(notes).toContain("exclusiveMinimum");
    expect(notes).toContain("exclusiveMaximum");
  });

  it("takes the tighter of a numeric exclusive bound and an inclusive one, per JSON Schema", () => {
    const paths = onePath("/widgets", "get", {
      parameters: [
        {
          name: "count",
          in: "query",
          schema: {
            type: "integer",
            minimum: 3,
            exclusiveMinimum: 5,
            maximum: 90,
            exclusiveMaximum: 40,
          },
        },
      ],
    });
    // Every keyword in a schema must hold, so the effective range is (5, 40).
    expect(argsOf(mustMap(paths))).toEqual({
      count: { type: "number", optional: true, min: 5, max: 40, int: true },
    });
    // The exclusive side won at both ends, so both are reported as widened.
    expect(notesFor(paths)).toContain("exclusiveMinimum and exclusiveMaximum");
  });

  it("says nothing when the INCLUSIVE side is the binding one, because nothing was widened", () => {
    // The mirror of the case above, and the one the first version got wrong: `x >= 10` already
    // implies `x > 5`, and `x <= 10` already implies `x < 20`, so `min(10).max(10)` is EXACT and a
    // note claiming the schema accepts a boundary value the document excludes would be false about
    // this document — inside the code added to fix a note that was false about a document.
    const paths = onePath("/widgets", "get", {
      parameters: [
        {
          name: "count",
          in: "query",
          schema: {
            type: "integer",
            minimum: 10,
            exclusiveMinimum: 5,
            maximum: 10,
            exclusiveMaximum: 20,
          },
        },
      ],
    });
    expect(argsOf(mustMap(paths))).toEqual({
      count: { type: "number", optional: true, min: 10, max: 10, int: true },
    });
    expect(notesFor(paths)).toBe("");
  });

  it("treats an equal exclusive bound as binding, since >= n and > n together are > n", () => {
    const paths = onePath("/widgets", "get", {
      parameters: [
        {
          name: "count",
          in: "query",
          schema: { type: "integer", minimum: 5, exclusiveMinimum: 5 },
        },
      ],
    });
    expect(argsOf(mustMap(paths))).toEqual({
      count: { type: "number", optional: true, min: 5, int: true },
    });
    expect(notesFor(paths)).toContain("exclusiveMinimum");
  });

  it("says nothing about a 3.0 exclusive flag with no minimum beside it to modify", () => {
    // `exclusiveMinimum: true` MODIFIES `minimum`; with none there it bounds nothing, so there is
    // no bound to emit and nothing widened to report.
    const paths = onePath("/widgets", "get", {
      parameters: [
        { name: "count", in: "query", schema: { type: "integer", exclusiveMinimum: true } },
      ],
    });
    expect(argsOf(mustMap(paths))).toEqual({
      count: { type: "number", optional: true, int: true },
    });
    expect(notesFor(paths)).toBe("");
  });

  it("still says nothing about that dangling flag when the OTHER end declares a real bound", () => {
    // The case the test above cannot reach, found by a RED mutation that produced ZERO failures.
    // With no bound at either end `applyBounds` returns before the note is considered at all, so
    // that test passes whatever `widened` says. A bound at the other end gets past the early
    // return — and a `widened` set from mere keyword presence then reports the widening of a lower
    // bound this document does not have.
    const paths = onePath("/widgets", "get", {
      parameters: [
        {
          name: "count",
          in: "query",
          schema: { type: "integer", exclusiveMinimum: true, maximum: 10 },
        },
      ],
    });
    expect(argsOf(mustMap(paths))).toEqual({
      count: { type: "number", optional: true, max: 10, int: true },
    });
    expect(notesFor(paths)).toBe("");
  });

  it("records the constraint keywords the spec language cannot carry", () => {
    const notes = notesFor(
      onePath("/widgets", "get", {
        parameters: [
          {
            name: "slug",
            in: "query",
            schema: { type: "string", pattern: "^[a-z]+$", minLength: 2, maxLength: 40 },
          },
        ],
      }),
    );
    for (const keyword of ["pattern", "minLength", "maxLength"]) {
      expect(notes).toContain(keyword);
    }
  });

  it("says outright that a readOnly body property cannot be sent", () => {
    const notes = notesFor(
      onePath("/widgets", "post", {
        requestBody: {
          content: {
            "application/json": {
              schema: { properties: { id: { type: "string", readOnly: true } } },
            },
          },
        },
      }),
    );
    expect(notes).toContain("readOnly");
    expect(notes).toContain("rejects it on a write");
  });

  it("records minimum/maximum dropped from a non-numeric argument", () => {
    const paths = onePath("/widgets", "get", {
      parameters: [{ name: "name", in: "query", schema: { type: "string", minimum: 3 } }],
    });
    expect(notesFor(paths)).toContain("name");
    expect(argsOf(mustMap(paths))).toEqual({ name: { type: "string", optional: true } });
  });

  it("records a path parameter the document forgot to mark required", () => {
    const mapped = mustMap(
      onePath("/widgets/{widgetId}", "get", {
        parameters: [{ name: "widgetId", in: "path", schema: { type: "string" } }],
      }),
    );
    // Mapped as required regardless: encodeURIComponent(string | undefined) does not typecheck,
    // and the URL cannot be built without a value.
    expect(argsOf(mapped)).toEqual({ widgetId: { type: "string" } });
    expect(mapped.notes.join("\n")).toContain("widgetId");
  });

  it("says nothing about an operation with nothing to say", () => {
    const mapped = mustMap(onePath("/widgets/{widgetId}", "get", { parameters: [PATH_STRING] }));
    expect(mapped.notes).toEqual([]);
  });
});

describe("resolved references", () => {
  it("maps a parameter reached through a $ref, which loadDocument has already resolved", () => {
    const mapped = mustMap(
      onePath("/widgets/{widgetId}", "get", {
        parameters: [{ $ref: "#/components/parameters/WidgetId" }],
      }),
      {
        components: {
          parameters: {
            WidgetId: { name: "widgetId", in: "path", required: true, schema: { type: "string" } },
          },
        },
      },
    );
    expect(argsOf(mapped)).toEqual({ widgetId: { type: "string" } });
  });
});

describe("detailOf, the shared refusal reader", () => {
  it("names the kinds it did see when the asked-for kind is absent", () => {
    // Every `detailOf(...)` assertion on the mapper and on assembleSpec depends on this message:
    // a case whose refusal kind changed should fail saying WHICH kinds arrived, not with an
    // undefined-property error three lines later. Asserted here rather than assumed, because the
    // helper moved out of both test files into test/support/ and a shared helper's diagnostics
    // are the thing that stops being obvious once nobody owns it.
    expect(() => detailOf([{ kind: "schema-type", detail: "d" }], "no-operation-id")).toThrow(
      'no "no-operation-id" refusal among [schema-type]',
    );
  });
});

function query(schema: unknown, required = false): Record<string, unknown> {
  return onePath("/widgets", "get", {
    parameters: [{ name: "q", in: "query", required, schema }],
  });
}

describe("nullable scalar schemas", () => {
  for (const schema of [
    { type: ["string", "null"] },
    { type: ["null", "string"] },
    { anyOf: [{ type: "string" }, { type: "null" }] },
    { oneOf: [{ type: "null" }, { type: "string" }] },
  ]) {
    it(`maps ${JSON.stringify(schema)} with requiredness unchanged`, () => {
      const optional = mustMap(query(schema));
      expect(argsOf(optional)).toEqual({ q: { type: "string", optional: true } });
      expect(optional.notes.join("\n")).toContain("cannot send null");
      expect(argsOf(mustMap(query(schema, true)))).toEqual({ q: { type: "string" } });
    });
  }

  it("retains scalar-branch constraints and sibling keywords", () => {
    const mapped = mustMap(
      query({
        anyOf: [{ type: "string", enum: ["a", "b"] }, { type: "null" }],
        format: "custom",
        default: "b",
      }),
    );
    expect(argsOf(mapped)).toEqual({
      q: { type: "string", optional: true, default: "b", values: ["a", "b"] },
    });
    expect(mapped.notes.join("\n")).toContain('format "custom"');
  });

  it("maps optional enum unions with distinct inner and outer annotations", () => {
    for (const keyword of ["anyOf", "oneOf"]) {
      const mapped = mustMap(
        query({
          [keyword]: [
            { type: "string", enum: ["a", "b"], title: "Color", description: "Enum values" },
            { type: "null" },
          ],
          title: "Q",
          description: "Selected color",
        }),
      );
      expect(argsOf(mapped)).toEqual({ q: { type: "string", optional: true, values: ["a", "b"] } });
      expect(mapped.notes.join("\n")).toContain("cannot send null");
    }
  });

  it("maps nullable integer body properties with preserved bounds and drops a null default", () => {
    const mapped = mustMap(
      onePath("/widgets", "post", {
        requestBody: {
          content: {
            "application/json": {
              schema: {
                type: "object",
                required: ["count"],
                properties: {
                  count: {
                    oneOf: [{ type: "integer", minimum: 2 }, { type: "null" }],
                    maximum: 10,
                    default: null,
                  },
                },
              },
            },
          },
        },
      }),
    );
    expect(argsOf(mapped)).toEqual({ count: { type: "number", int: true, min: 2, max: 10 } });
    expect(mapped.notes.join("\n")).toContain("default of null");
    expect(mapped.notes.join("\n")).toContain("cannot send null");
  });

  it("refuses non-null unions, nested types, multi-arm compositions and conflicting constraints", () => {
    for (const schema of [
      { type: ["string", "number"] },
      { type: ["object", "null"] },
      { type: ["array", "null"] },
    ]) {
      expect(kindsOf(mustRefuse(query(schema)))).toEqual(["schema-type"]);
    }
    for (const schema of [
      { anyOf: [{ type: "string" }, { type: "number" }] },
      { anyOf: [{ type: "object" }, { type: "null" }] },
      { anyOf: [{ type: "string" }, { type: "null" }, { type: "boolean" }] },
      { anyOf: [{ type: "string" }, { type: "null" }], allOf: [{ type: "string" }] },
      { anyOf: [{ type: "number", minimum: 3 }, { type: "null" }], minimum: 4 },
      { anyOf: [{ type: "string", anyOf: [{ type: "string" }] }, { type: "null" }] },
    ]) {
      expect(kindsOf(mustRefuse(query(schema)))).toEqual(["schema-composition"]);
    }
  });

  it("retains the non-null values of a nullable string enum", () => {
    for (const schema of [
      { type: ["string", "null"], enum: ["a", null, "b"] },
      {
        anyOf: [{ type: "string" }, { type: "null", description: "No value." }],
        enum: [null, "a", "b"],
      },
    ]) {
      const mapped = mustMap(query(schema));
      expect(argsOf(mapped)).toEqual({ q: { type: "string", optional: true, values: ["a", "b"] } });
      expect(mapped.notes.join("\n")).toContain("cannot send null");
    }
    expect(kindsOf(mustRefuse(query({ type: ["string", "null"], enum: [null] })))).toEqual([
      "schema-type",
    ]);
  });

  it("still refuses a null default when the schema does not allow null", () => {
    expect(kindsOf(mustRefuse(query({ type: "string", default: null })))).toEqual([
      "schema-default",
    ]);
  });
});
