/** How mapOperation names the arguments it builds. */

import { describe, expect, it } from "bun:test";
import { RESERVED_IDENTIFIERS } from "../../../src/validate.ts";
import { detailOf, kindsOf, onePath } from "../../support/openapi-doc.ts";
import { argsOf, mustMap, mustRefuse, PATH_STRING } from "./map-one.ts";

describe("argument names", () => {
  it("slugifies a name that is not a valid JS identifier, and says so in a note", () => {
    const mapped = mustMap(
      onePath("/widgets/{widget-id}", "get", {
        parameters: [{ name: "widget-id", in: "path", required: true, schema: { type: "string" } }],
      }),
    );
    expect(Object.keys(argsOf(mapped))).toEqual(["widgetId"]);
    expect(mapped.tool.path).toBe("/widgets/${arg.widgetId|enc}");
    expect(mapped.notes.join("\n")).toContain('"widget-id"');
  });

  it("keeps the API's spelling in the query entry, so the rename never reaches the wire", () => {
    const mapped = mustMap(
      onePath("/widgets", "get", {
        parameters: [{ name: "page[size]", in: "query", schema: { type: "integer" } }],
      }),
    );
    expect(Object.keys(argsOf(mapped))).toEqual(["pageSize"]);
    expect(mapped.tool.query).toEqual([
      { name: "page[size]", arg: "pageSize", omitWhen: "absent" },
    ]);
  });

  it("leaves a name that is already an identifier alone, and says nothing about it", () => {
    const mapped = mustMap(
      onePath("/widgets", "get", {
        parameters: [{ name: "widgetId", in: "query", schema: { type: "string" } }],
      }),
    );
    expect(Object.keys(argsOf(mapped))).toEqual(["widgetId"]);
    expect(mapped.notes.join("\n")).not.toContain("widgetId");
  });

  it("refuses two parameters that slugify onto one name rather than dropping one", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        parameters: [
          { name: "widget-id", in: "query", schema: { type: "string" } },
          { name: "widget.id", in: "query", schema: { type: "string" } },
        ],
      }),
    );
    expect(kindsOf(refusals)).toEqual(["argument-name-collision"]);
    expect(detailOf(refusals, "argument-name-collision")).toContain("widget.id");
    expect(detailOf(refusals, "argument-name-collision")).toContain("widget-id");
  });

  it("refuses a slug that lands on a name the document already spells as an identifier", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        parameters: [
          { name: "widgetId", in: "query", schema: { type: "string" } },
          { name: "widget-id", in: "query", schema: { type: "string" } },
        ],
      }),
    );
    expect(kindsOf(refusals)).toEqual(["argument-name-collision"]);
  });

  it("does not rename a name that is already an identifier, so two spellings stay two arguments", () => {
    // The brief offers `widget-id` and `widget_id` as a colliding pair. They only collide under a
    // slug rule that re-cases a name which is ALREADY a valid identifier — and that rule would
    // refuse a document this one maps, while renaming `widget_id` for no cause. The injectivity
    // rule it exists to demonstrate is proved by the two cases above instead.
    const mapped = mustMap(
      onePath("/widgets", "get", {
        parameters: [
          { name: "widget-id", in: "query", schema: { type: "string" } },
          { name: "widget_id", in: "query", schema: { type: "string" } },
        ],
      }),
    );
    expect(Object.keys(argsOf(mapped))).toEqual(["widgetId", "widget_id"]);
  });

  it("refuses a body property that collides with a parameter", () => {
    const refusals = mustRefuse(
      onePath("/widgets/{widgetId}", "post", {
        parameters: [PATH_STRING],
        requestBody: {
          content: {
            "application/json": { schema: { properties: { widgetId: { type: "string" } } } },
          },
        },
      }),
    );
    expect(kindsOf(refusals)).toEqual(["argument-name-collision"]);
  });

  it("refuses a name that slugifies onto a reserved emitter identifier", () => {
    // Not a name invented for this test: `url` is on the real list, with the reason written out
    // beside it in src/validate.ts.
    expect(RESERVED_IDENTIFIERS).toContain("url");
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        parameters: [{ name: "url", in: "query", schema: { type: "string" } }],
      }),
    );
    expect(kindsOf(refusals)).toEqual(["reserved-argument-name"]);
    expect(detailOf(refusals, "reserved-argument-name")).toContain("url");
  });

  it("refuses a parameter named for a JavaScript reserved word, where the document names it", () => {
    // `class` is already an identifier by slugifyArgName's regex, so it is returned UNTOUCHED and
    // reaches the spec as an args key. Before this refusal existed the document mapped, and the
    // failure arrived from parseSpec as `tools[0].args.class` — a path into an assembled spec the
    // author never wrote, with a remedy ("rename the argument") they cannot apply to it.
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        parameters: [{ name: "class", in: "query", schema: { type: "string" } }],
      }),
    );
    expect(kindsOf(refusals)).toEqual(["reserved-argument-name"]);
    expect(detailOf(refusals, "reserved-argument-name")).toContain("class");
    expect(detailOf(refusals, "reserved-argument-name")).toContain("reserved word");
  });

  it("still maps a parameter whose name is only a TypeScript soft keyword", () => {
    // The other side of the rule, and the one that costs reach if it is got wrong: `type` is a
    // perfectly ordinary parameter name and a perfectly ordinary identifier.
    const mapped = mustMap(
      onePath("/widgets", "get", {
        parameters: [{ name: "type", in: "query", schema: { type: "string" } }],
      }),
    );
    expect(Object.keys(argsOf(mapped))).toEqual(["type"]);
  });

  it("refuses a name no slug can turn into an identifier", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        parameters: [{ name: "2fa", in: "query", schema: { type: "string" } }],
      }),
    );
    expect(kindsOf(refusals)).toEqual(["argument-name"]);
    expect(detailOf(refusals, "argument-name")).toContain("2fa");
  });
});
