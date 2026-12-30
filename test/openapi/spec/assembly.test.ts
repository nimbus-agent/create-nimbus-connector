/** The assembled spec parses, and what cannot be assembled at all. */

import { describe, expect, it } from "bun:test";
import { listOperations, type Operation } from "../../../src/openapi/document.ts";
import { assembleSpec } from "../../../src/openapi/spec.ts";
import { parseSpec } from "../../../src/spec.ts";
import { RESERVED_IDENTIFIERS, validateSpec } from "../../../src/validate.ts";
import { detailOf, documentFor, kindsOf, onePath } from "../../support/openapi-doc.ts";
import {
  fillWriteSafety,
  HTTP_BEARER,
  LIST_WIDGETS,
  LOOSENED,
  mustAssemble,
  mustRefuse,
  schemesExtra,
  toolsOf,
} from "./assemble.ts";

/* ------------------------------------------------------------------------------------------ *
 * The contract
 * ------------------------------------------------------------------------------------------ */

describe("the assembled spec is a spec", () => {
  it("passes the real parseSpec and the real validateSpec", () => {
    const { spec } = mustAssemble(LOOSENED);
    const parsed = parseSpec(spec);
    validateSpec(parsed);
    expect(parsed.name).toBe("zz-widgets");
    expect(parsed.style).toBe("hand-rolled");
    expect(parsed.tools).toHaveLength(1);
    expect(parsed.tools[0]?.name).toBe("zz_widgets_list_widgets");
    expect(parsed.fetchHelper!.headers).toBe(parsed.env[0]?.local);
  });

  it.each([
    ["listWidgets", "zz_widgets_list_widgets"],
    ["repos/list-for-user", "zz_widgets_repos_list_for_user"],
    ["List all widgets", "zz_widgets_list_all_widgets"],
    ["getAPIKeyV2", "zz_widgets_get_api_key_v2"],
    ["zz-widgets.list", "zz_widgets_list"],
    ["zzWidgetsList", "zz_widgets_list"],
    ["ZZWidgets", "zz_widgets_zz_widgets"],
  ])("names the tool of operation %p %p, and says so in a note", (operationId, name) => {
    const { spec, notes } = mustAssemble(
      onePath("/widgets", "get", { operationId, summary: "L." }),
    );
    expect(toolsOf(spec)[0]?.name).toBe(name);
    expect(name).toMatch(/^[a-z][a-z0-9_]*$/);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toStartWith(`${name}: TODO: the tool "${name}" is the document's operation `);
    expect(notes[0]).toContain(JSON.stringify(operationId));
  });

  it("passes both for every auth mode, since each one builds a different env entry", () => {
    const schemes = [
      HTTP_BEARER,
      { type: "http", scheme: "basic" },
      { type: "apiKey", in: "header", name: "X-Widget-Key" },
    ];
    for (const scheme of schemes) {
      const { spec } = mustAssemble(LIST_WIDGETS, schemesExtra({ a: scheme }));
      expect(() => validateSpec(parseSpec(spec))).not.toThrow();
    }
  });

  it("passes both for a write tool, whose body mapping and method are a different emitted shape", () => {
    const { spec } = mustAssemble(
      onePath("/widgets", "post", {
        operationId: "createWidget",
        summary: "Create.",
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
    // The printed spec is refused (see "write-safety placeholders" below); what must hold here is
    // that nothing ELSE about a write is wrong, so the placeholders are replaced first.
    const parsed = parseSpec(fillWriteSafety(spec));
    validateSpec(parsed);
    expect(parsed.tools[0]?.method).toBe("POST");
    expect(parsed.tools[0]?.body).toEqual({ displayName: "display-name", archived: "archived" });
  });

  // The backstop, and it is not decoration: `validateSpec` checks every hoisted argument's local
  // against the module scope, so a defaulted parameter named after a module-scope name — here
  // `authHeaders`, the env accessor this document's bearer auth produces — would shadow it inside
  // its handler. A rule no single-operation mapper can see, and one this file would otherwise
  // have to restate to catch. (It used to be two operations each declaring a defaulted `limit`,
  // until hoisted locals were scoped per tool: that spec is valid now, and generates.)
  it("refuses rather than emitting a spec the generator's own identifier rules reject", () => {
    const refusals = mustRefuse({
      "/widgets": {
        get: {
          operationId: "listWidgets",
          parameters: [
            { name: "authHeaders", in: "query", schema: { type: "string", default: "x" } },
          ],
        },
      },
    });
    expect(kindsOf(refusals)).toEqual(["spec-rejected"]);
    expect(detailOf(refusals, "spec-rejected")).toContain("Identifier collision");
    expect(detailOf(refusals, "spec-rejected")).toContain("authHeaders");
  });
});

/* ------------------------------------------------------------------------------------------ *
 * What cannot be assembled
 * ------------------------------------------------------------------------------------------ */

describe("what cannot be assembled at all", () => {
  it("refuses a document with no mappable operation rather than emitting tools: []", () => {
    const refusals = mustRefuse({});
    expect(kindsOf(refusals)).toEqual(["no-operations"]);
  });

  it("reports every refusing operation, not the first", () => {
    const header = { name: "X-Trace", in: "header", schema: { type: "string" } };
    const refusals = mustRefuse({
      "/widgets": { get: { operationId: "listWidgets", parameters: [header] } },
      "/gadgets": { get: { operationId: "listGadgets", parameters: [header] } },
    });
    expect(kindsOf(refusals)).toEqual(["parameter-location", "parameter-location"]);
    expect(refusals.map((r) => r.detail).join(" ")).toContain("GET /gadgets");
  });

  it("reports a document-level refusal alongside the operations', not instead of them", () => {
    const refusals = mustRefuse(
      {
        "/widgets": {
          get: {
            operationId: "listWidgets",
            parameters: [{ name: "X-Trace", in: "header", schema: { type: "string" } }],
          },
        },
      },
      { servers: [] },
    );
    expect(kindsOf(refusals)).toEqual(["empty-servers", "parameter-location"]);
  });

  // Reachable from the CLI, not only from a hand-built list: `--op` is repeatable, so the same
  // operationId twice hands `assembleSpec` the same operation twice. `validateSpec` rejects the
  // duplicate tool name, and a refusal that names it is a better diagnosis than that rejection.
  it("refuses two selected operations that map onto one tool name", () => {
    const doc = documentFor(LIST_WIDGETS, {
      components: { securitySchemes: { bearerAuth: HTTP_BEARER } },
    });
    const op = listOperations(doc)[0];
    if (op === undefined) throw new Error("the test document declares no operation");
    const result = assembleSpec(doc, [op, op]);
    if (result.ok) throw new Error("expected refusals");
    expect(kindsOf(result.refusals)).toEqual(["duplicate-tool-name"]);
    expect(detailOf(result.refusals, "duplicate-tool-name")).toContain("listWidgets");
  });

  it("refuses two operationIds that become one tool name, naming both", () => {
    const refusals = mustRefuse({
      "/widgets": { get: { operationId: "listWidgets" } },
      "/v2/widgets": { get: { operationId: "list-widgets" } },
    });
    expect(kindsOf(refusals)).toEqual(["duplicate-tool-name"]);
    const detail = detailOf(refusals, "duplicate-tool-name");
    for (const part of ['"listWidgets"', '"list-widgets"', '"zz_widgets_list_widgets"']) {
      expect(detail).toContain(part);
    }
  });

  it("refuses an operationId with no letter or digit, which leaves no tool name", () => {
    const refusals = mustRefuse(onePath("/widgets", "get", { operationId: "--/--" }));
    expect(kindsOf(refusals)).toEqual(["tool-name"]);
    expect(detailOf(refusals, "tool-name")).toContain('"--/--"');
  });

  it("refuses a title that slugifies to nothing a connector name can hold", () => {
    const refusals = mustRefuse(LIST_WIDGETS, { info: { title: "!!!", version: "1.0.0" } });
    expect(kindsOf(refusals)).toEqual(["connector-name"]);
    expect(detailOf(refusals, "connector-name")).toContain("!!!");
  });

  // The security scheme is read whether or not the title produced a name, because nothing about
  // reading it depends on one — so two independent faults are two refusals. The fetch helper's
  // local is the opposite case and is deliberately NOT reported here: it is DERIVED from the name,
  // so a second refusal about it would describe a value this generator invented.
  it("reports a nameless title and a missing security scheme as the two faults they are", () => {
    const refusals = mustRefuse(LIST_WIDGETS, {
      info: { title: "!!!", version: "1.0.0" },
      components: undefined,
    });
    expect(kindsOf(refusals)).toEqual(["connector-name", "no-security-scheme"]);
  });

  it("refuses a title whose derived fetch-helper local is not a JS identifier", () => {
    const refusals = mustRefuse(LIST_WIDGETS, { info: { title: "42 Widgets", version: "1.0.0" } });
    expect(kindsOf(refusals)).toEqual(["derived-identifier"]);
    expect(detailOf(refusals, "derived-identifier")).toContain("42widgetsFetch");
  });

  // The reserved arm of that same check cannot be reached from any document today, because the
  // only identifiers this file derives are `<name>Fetch`, its `Send` sibling and the fixed
  // `authHeaders`. That is a property of RESERVED_IDENTIFIERS, not of the derivation, so it is
  // pinned here: if the list ever grows into that space, this fails and points at the derivation
  // rather than at a generated package that fails its own validateSpec.
  it("pins the invariant that keeps a derived local off RESERVED_IDENTIFIERS", () => {
    expect(RESERVED_IDENTIFIERS.filter((r) => r.endsWith("Fetch"))).toEqual([]);
    expect(RESERVED_IDENTIFIERS.filter((r) => r.endsWith("FetchSend"))).toEqual([]);
    expect(RESERVED_IDENTIFIERS).not.toContain("authHeaders");
  });

  it("names the operation in every refusal a mapped operation contributes", () => {
    const refusals = mustRefuse(
      onePath("/widgets", "get", {
        operationId: "listWidgets",
        parameters: [{ name: "X-Trace", in: "header", schema: { type: "string" } }],
      }),
    );
    expect(refusals).toHaveLength(1);
    for (const r of refusals) expect(r.detail).toContain("GET /widgets");
  });

  it("accepts a hand-built operation list, which is what the CLI hands it", () => {
    const doc = documentFor(LIST_WIDGETS, {
      components: { securitySchemes: { bearerAuth: HTTP_BEARER } },
    });
    const op: Operation = {
      operationId: "listWidgets",
      method: "GET",
      path: "/widgets",
      raw: { operationId: "listWidgets" },
      pathParameters: [],
    };
    const result = assembleSpec(doc, [op]);
    if (!result.ok) throw new Error("expected an assembled spec");
    expect(toolsOf(result.spec)).toHaveLength(1);
  });
});
