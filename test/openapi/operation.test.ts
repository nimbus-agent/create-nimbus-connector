import { describe, expect, it } from "bun:test";
import { parsePathTemplate } from "../../src/spec.ts";
import { kindsOf, onePath } from "../support/openapi-doc.ts";
import { argsOf, mustMap, mustRefuse, PATH_STRING } from "./operation/map-one.ts";

/**
 * Every document below is SYNTHETIC — invented here, not transcribed from any published API.
 * `test/support/openapi-doc.ts` holds Task 1's shared constant and the two builders this file and
 * `spec.test.ts` share; the documents themselves are built per case, because a mapper test's point
 * is that its operation differs from a passing one by exactly the construct under test. One shared
 * constant with fifty variants hung off it would make each case's difference the thing a reader has
 * to reconstruct by hand.
 */

describe("the path-item / operation parameter merge", () => {
  // The first three tests ARE this contract. Task 1 carries the path item's own `parameters` on
  // `Operation.pathParameters`, and nothing in this repository fails if a mapper never reads the
  // field — so a merge rule that is documented but untested is a merge rule that silently is not
  // implemented.
  it("inherits a path-level parameter into an operation that declares none", () => {
    const mapped = mustMap(
      onePath("/widgets/{widgetId}", "get", {}, { parameters: [PATH_STRING] }),
    );
    expect(argsOf(mapped)).toEqual({ widgetId: { type: "string" } });
    expect(mapped.tool.path).toBe("/widgets/${arg.widgetId|enc}");
  });

  it("lets an operation-level parameter override a path-level one, rather than declaring both", () => {
    const mapped = mustMap(
      onePath(
        "/widgets",
        "get",
        { parameters: [{ name: "limit", in: "query", schema: { type: "integer", maximum: 100 } }] },
        { parameters: [{ name: "limit", in: "query", schema: { type: "string" } }] },
      ),
    );
    // One argument, not two — and the OPERATION's declaration is the one that survived.
    expect(argsOf(mapped)).toEqual({
      limit: { type: "number", optional: true, max: 100, int: true },
    });
    expect(mapped.tool.query).toEqual([{ name: "limit", arg: "limit", omitWhen: "absent" }]);
  });

  it("matches on name AND in, so one name in two locations stays two parameters", () => {
    const refusals = mustRefuse(
      onePath(
        "/widgets/{widgetId}",
        "get",
        { parameters: [{ name: "widgetId", in: "query", schema: { type: "string" } }] },
        { parameters: [PATH_STRING] },
      ),
    );
    // Both parameters reach the argument map and collapse onto one name, which is a refusal.
    expect(kindsOf(refusals)).toEqual(["argument-name-collision"]);
    // Matching on `name` alone would have REPLACED the path-level declaration with the query
    // one, leaving `{widgetId}` in the template with nothing declaring it. That is a different
    // refusal, and its absence is what makes this test discriminate between the two rules.
    expect(kindsOf(refusals)).not.toContain("undeclared-path-parameter");
  });

  it("keeps the path item's parameters ahead of the operation's, because argument order is emitted order", () => {
    const mapped = mustMap(
      onePath(
        "/widgets",
        "get",
        { parameters: [{ name: "cursor", in: "query", schema: { type: "string" } }] },
        { parameters: [{ name: "limit", in: "query", schema: { type: "integer" } }] },
      ),
    );
    expect(Object.keys(argsOf(mapped))).toEqual(["limit", "cursor"]);
  });

  it("replaces an overridden parameter in place, so adding an override does not reorder the arguments", () => {
    const mapped = mustMap(
      onePath(
        "/widgets",
        "get",
        {
          parameters: [
            { name: "beta", in: "query", schema: { type: "integer" } },
            { name: "gamma", in: "query", schema: { type: "string" } },
          ],
        },
        {
          parameters: [
            { name: "alpha", in: "query", schema: { type: "string" } },
            { name: "beta", in: "query", schema: { type: "string" } },
          ],
        },
      ),
    );
    expect(Object.keys(argsOf(mapped))).toEqual(["alpha", "beta", "gamma"]);
    // `beta` kept the path item's POSITION and took the operation's TYPE.
    expect(argsOf(mapped).beta).toEqual({ type: "number", optional: true, int: true });
  });
});

describe("path", () => {
  it("rewrites every {name} into ${arg.name|enc}, keeping the literal segments", () => {
    const mapped = mustMap(
      onePath("/orgs/{orgId}/widgets/{widgetId}", "get", {
        parameters: [
          { name: "orgId", in: "path", required: true, schema: { type: "string" } },
          PATH_STRING,
        ],
      }),
    );
    expect(mapped.tool.path).toBe("/orgs/${arg.orgId|enc}/widgets/${arg.widgetId|enc}");
  });

  it("leaves a path with no template expression alone", () => {
    expect(mustMap(onePath("/widgets", "get", {})).tool.path).toBe("/widgets");
  });

  it("emits a path the real parsePathTemplate reads, which is the whole point of the rewrite", () => {
    const mapped = mustMap(onePath("/widgets/{widgetId}", "get", { parameters: [PATH_STRING] }));
    // src/emit/server/path-template.ts REJECTS a literal `{widgetId}` by name — its
    // FOREIGN_PLACEHOLDER check calls out OpenAPI's form specifically — so this assertion is
    // what proves the substitution is a bridge between two conventions rather than a rename.
    expect(parsePathTemplate(mapped.tool.path as string)).toEqual([
      { kind: "literal", text: "/widgets/" },
      { kind: "arg", name: "widgetId", mode: "enc" },
    ]);
  });

  it("reuses one argument for a variable that appears twice", () => {
    const mapped = mustMap(
      onePath("/widgets/{widgetId}/parent/{widgetId}", "get", { parameters: [PATH_STRING] }),
    );
    expect(Object.keys(argsOf(mapped))).toEqual(["widgetId"]);
    expect(mapped.tool.path).toBe("/widgets/${arg.widgetId|enc}/parent/${arg.widgetId|enc}");
  });
});

describe("method", () => {
  it("omits GET so ToolSchema's default applies", () => {
    expect(mustMap(onePath("/widgets", "get", {})).tool).not.toHaveProperty("method");
  });

  it("carries every other method through upper-cased", () => {
    for (const method of ["post", "put", "patch", "delete"]) {
      expect(mustMap(onePath("/widgets", method, {})).tool.method).toBe(method.toUpperCase());
    }
  });
});

describe("args", () => {
  it("maps the four scalar schema types the spec language has", () => {
    const mapped = mustMap(
      onePath("/widgets", "get", {
        parameters: [
          { name: "label", in: "query", required: true, schema: { type: "string" } },
          { name: "ratio", in: "query", required: true, schema: { type: "number" } },
          { name: "count", in: "query", required: true, schema: { type: "integer" } },
          { name: "flag", in: "query", required: true, schema: { type: "boolean" } },
        ],
      }),
    );
    expect(argsOf(mapped)).toEqual({
      label: { type: "string" },
      ratio: { type: "number" },
      count: { type: "number", int: true },
      flag: { type: "boolean" },
    });
  });

  it('declares "optional" for a parameter that is not required, and omits it for one that is', () => {
    const mapped = mustMap(
      onePath("/widgets", "get", {
        parameters: [
          { name: "needed", in: "query", required: true, schema: { type: "string" } },
          { name: "spare", in: "query", required: false, schema: { type: "string" } },
          { name: "unstated", in: "query", schema: { type: "string" } },
        ],
      }),
    );
    expect(argsOf(mapped)).toEqual({
      needed: { type: "string" },
      spare: { type: "string", optional: true },
      unstated: { type: "string", optional: true },
    });
  });

  it("carries minimum, maximum and default onto an optional numeric argument", () => {
    const mapped = mustMap(
      onePath("/widgets", "get", {
        parameters: [
          {
            name: "limit",
            in: "query",
            schema: { type: "integer", minimum: 1, maximum: 200, default: 50 },
          },
        ],
      }),
    );
    expect(argsOf(mapped)).toEqual({
      limit: { type: "number", optional: true, default: 50, min: 1, max: 200, int: true },
    });
  });

  it("guards an optional query parameter with omitWhen, and an always-present one without", () => {
    const mapped = mustMap(
      onePath("/widgets", "get", {
        parameters: [
          { name: "cursor", in: "query", schema: { type: "string" } },
          { name: "org", in: "query", required: true, schema: { type: "string" } },
          { name: "page", in: "query", schema: { type: "integer", default: 1 } },
        ],
      }),
    );
    // Exactly ToolSchema's own rule: omitWhen is required when the value can genuinely be
    // undefined, and rejected when it cannot.
    expect(mapped.tool.query).toEqual([
      { name: "cursor", arg: "cursor", omitWhen: "absent" },
      { name: "org", arg: "org" },
      { name: "page", arg: "page" },
    ]);
  });

  it("declares no query at all when the operation has no query parameter", () => {
    const mapped = mustMap(onePath("/widgets/{widgetId}", "get", { parameters: [PATH_STRING] }));
    expect(mapped.tool).not.toHaveProperty("query");
  });
});

describe("request body", () => {
  /** A POST whose JSON body declares `properties` verbatim as given. */
  function postWithBody(
    properties: Record<string, unknown>,
    rest: Record<string, unknown> = {},
  ): Record<string, unknown> {
    return onePath("/widgets", "post", {
      requestBody: {
        content: { "application/json": { schema: { type: "object", properties, ...rest } } },
      },
    });
  }

  it("keeps the document's property order, because argument order is emitted order", () => {
    const mapped = mustMap(postWithBody({ zebra: { type: "string" }, alpha: { type: "string" } }));
    // A zod object schema with DECLARED keys silently reorders its input to schema order, and
    // src/emit/server/args.ts iterates Object.entries(args) — so a reordering schema here would
    // change the emitted z.object({ … }) and JSON.stringify({ … }) field order alike.
    // Alphabetical is exactly what that failure looks like.
    expect(Object.keys(argsOf(mapped))).toEqual(["zebra", "alpha"]);
    expect(Object.keys(mapped.tool.body as object)).toEqual(["zebra", "alpha"]);
  });

  it("maps each argument back to the property name the API spells", () => {
    const mapped = mustMap(postWithBody({ "widget-name": { type: "string" } }));
    expect(argsOf(mapped)).toEqual({ widgetName: { type: "string", optional: true } });
    expect(mapped.tool.body).toEqual({ widgetName: "widget-name" });
  });

  it('reads the root "required" list to decide which properties are optional', () => {
    const mapped = mustMap(
      postWithBody({ name: { type: "string" }, note: { type: "string" } }, { required: ["name"] }),
    );
    expect(argsOf(mapped)).toEqual({
      name: { type: "string" },
      note: { type: "string", optional: true },
    });
  });

  it("puts body properties after the operation's parameters", () => {
    const mapped = mustMap(
      onePath("/widgets/{widgetId}", "post", {
        parameters: [PATH_STRING],
        requestBody: {
          content: { "application/json": { schema: { properties: { note: { type: "string" } } } } },
        },
      }),
    );
    expect(Object.keys(argsOf(mapped))).toEqual(["widgetId", "note"]);
    expect(mapped.tool.body).toEqual({ note: "note" });
  });

  it("accepts a +json suffix media type", () => {
    const mapped = mustMap(
      onePath("/widgets", "post", {
        requestBody: {
          content: {
            "application/merge-patch+json": {
              schema: { properties: { note: { type: "string" } } },
            },
          },
        },
      }),
    );
    expect(argsOf(mapped)).toEqual({ note: { type: "string", optional: true } });
  });

  it("accepts a media type carrying parameters, such as a charset", () => {
    const mapped = mustMap(
      onePath("/widgets", "post", {
        requestBody: {
          content: {
            "application/json; charset=utf-8": {
              schema: { properties: { note: { type: "string" } } },
            },
          },
        },
      }),
    );
    expect(argsOf(mapped)).toEqual({ note: { type: "string", optional: true } });
  });

  it("declares no body for a POST that declares no requestBody", () => {
    const mapped = mustMap(onePath("/widgets", "post", {}));
    expect(mapped.tool).not.toHaveProperty("body");
    expect(argsOf(mapped)).toEqual({});
  });
});
