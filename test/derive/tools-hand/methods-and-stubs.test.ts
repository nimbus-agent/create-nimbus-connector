/** recognizeTools recovering the HTTP method and the stub handler, and toolColumns. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { createClaimSet } from "../../../src/derive/claims.ts";
import { recognizeTools, toolColumns } from "../../../src/derive/server/tools-hand.ts";
import { initFormatter } from "../../../src/format.ts";
import { emitServers, moduleStatements, serversFrame } from "../../support/servers-layout.ts";
import { CONCISE, run } from "./run-recognize-tools.ts";

beforeAll(async () => {
  await initFormatter();
  await initParser();
});

const WRITE_SPEC = {
  name: "zzmethod",
  displayName: "Zz Method",
  description: "Fixture for method recovery.",
  serviceLabel: "ZzMethod",
  style: "hand-rolled",
  env: [{ vars: ["ZZMETHOD_TOKEN"], local: "headers", auth: "bearer", required: true }],
  fetchHelper: { local: "zzGet", base: "https://api.zzmethod.test", headers: "headers" },
  tools: [
    {
      name: "zzmethod_item_create",
      description: "Create an item.",
      impl: "rest",
      method: "POST",
      effect: "write",
      path: "/v1/items",
      args: { title: { type: "string", min: 1 } },
    },
  ],
};

describe("recognizeTools recovers the HTTP method", () => {
  it("reads POST from the write helper's second argument", () => {
    const body = moduleStatements(WRITE_SPEC);
    const result = recognizeTools(body, createClaimSet(), "zzGet");
    expect(result?.tools[0]?.method).toBe("POST");
    expect(result?.tools[0]?.path).toBe("/v1/items");
  });

  it("omits `method` entirely for a GET tool, so the schema default applies", () => {
    const readSpec = {
      ...WRITE_SPEC,
      tools: [
        {
          name: "zzmethod_item_list",
          description: "List items.",
          impl: "rest",
          path: "/v1/items",
          args: {},
        },
      ],
    };
    const body = moduleStatements(readSpec);
    const result = recognizeTools(body, createClaimSet(), "zzGet");
    expect(result?.tools[0]).not.toHaveProperty("method");
  });

  it("refuses a fetch call whose callee is not the recognized helper", () => {
    // The landmine this task removes: args[0] was read as the path with no check that the
    // function producing it was the connector's own fetch helper.
    const body = moduleStatements(WRITE_SPEC);
    expect(recognizeTools(body, createClaimSet(), "somethingElse")).toBeUndefined();
  });

  it("refuses every reg() call when no fetch helper was recognized at all", () => {
    // The ordering hazard: recognizeTools is handed fetchHelper?.local, which is undefined
    // whenever recognizeFetchHelper itself found nothing. It must refuse rather than guess.
    const body = moduleStatements(WRITE_SPEC);
    expect(recognizeTools(body, createClaimSet(), undefined)).toBeUndefined();
  });
});

// The block `renderTool`'s stub branch writes, whatever the connector's style — the shape
// `recognizeStubShape` reads (`renderTool`'s `impl === "stub"` branch,
// src/emit/server/tools-hand.ts). "newrelic_" prefix and
// "nrGet" helper match CONCISE/BLOCK/BLOCK_NO_HOIST above, so this composes with them directly.
const STUB_CALL = [
  "reg(",
  '  "newrelic_stub_tool",',
  '  "Not yet implemented.",',
  "  z.object({}),",
  "  async () => {",
  '    throw new Error("newrelic_stub_tool is not implemented");',
  "  },",
  ");",
].join("\n");

const STUB_SPEC = {
  name: "zzstub",
  displayName: "Zz Stub",
  description: "Fixture for stub tool recovery.",
  serviceLabel: "ZzStub",
  style: "hand-rolled",
  env: [{ vars: ["ZZSTUB_TOKEN"], local: "headers", auth: "bearer", required: true }],
  fetchHelper: { local: "zzGet", base: "https://api.zzstub.test", headers: "headers" },
  tools: [
    {
      name: "zzstub_list",
      description: "List items (not yet implemented).",
      impl: "stub",
      args: { scope: { type: "string", optional: true } },
    },
    {
      name: "zzstub_get",
      description: "Get an item.",
      path: "/v1/items",
    },
  ],
};

describe("recognizeTools recognizes the stub tool handler", () => {
  it("recovers a stub tool as { name, description, args, impl: 'stub' } — no path, no method — beside a real tool", () => {
    const body = moduleStatements(STUB_SPEC);
    const result = recognizeTools(body, createClaimSet(), "zzGet");
    expect(result?.tools).toEqual([
      {
        name: "zzstub_list",
        description: "List items (not yet implemented).",
        args: { scope: { type: "string", optional: true } },
        impl: "stub",
      },
      {
        name: "zzstub_get",
        description: "Get an item.",
        args: {},
        path: "/v1/items",
      },
    ]);
  });

  it("does not let a stub tool vote 'block' against a concise tool", () => {
    // renderTool's stub branch writes the block form unconditionally (see ToolShape's own
    // docstring), so without votesHandlerStyle: false this pair would be refused outright — a
    // block with no hoists beside a concise handler matches neither connector-wide handlerStyle
    // (recognizeTools' own mixed-shape rule, exercised directly by the test just above it).
    const { result } = run(`${CONCISE}\n${STUB_CALL}`);
    expect(result?.handlerStyle).toBeUndefined();
    expect(result?.tools.map((t) => t.name)).toEqual([
      "newrelic_application_list",
      "newrelic_stub_tool",
    ]);
  });

  it("recovers STUB_CALL on its own — the base every REFUSED_STUBS row below corrupts", () => {
    const { result } = run(STUB_CALL);
    expect(result?.tools).toEqual([
      { name: "newrelic_stub_tool", description: "Not yet implemented.", args: {}, impl: "stub" },
    ]);
  });

  // Every mutation the recognizer must refuse outright — the brief's own four cases, plus the
  // async guard (renderTool's hand-rolled stub always writes `async`, so a non-async one is a
  // shape it cannot have written either), an arity-5 call (recognizeStubShape's own regCallParts
  // pins arity 4 — nothing else here refuses the extra argument), and a single statement that is
  // not a throw at all (distinct from "a thrown value that is not new Error(...)": that row still
  // has a ThrowStatement, so `throwArgument` succeeds and `newOf` is what refuses it; this row has
  // no throw at all, so `throwArgument` itself returns undefined first).
  //
  // Each row is a corruption of STUB_CALL — the same base the test just above pins as recognized
  // — so a row is never vacuously "refused" by starting from an already-broken shape; the row
  // above proves the base recovers, and `expect(corrupted).not.toBe(pristine)` proves each edit
  // actually changed something.
  const REFUSED_STUBS: ReadonlyArray<readonly [string, string, string]> = [
    [
      "a throw message that does not match `${name} is not implemented` exactly",
      'throw new Error("newrelic_stub_tool is not implemented");',
      'throw new Error("something else went wrong");',
    ],
    [
      "a thrown value that is not new Error(...)",
      'throw new Error("newrelic_stub_tool is not implemented");',
      'throw "newrelic_stub_tool is not implemented";',
    ],
    [
      "a single statement that is not a throw at all",
      'throw new Error("newrelic_stub_tool is not implemented");',
      "return undefined;",
    ],
    [
      "a block with a statement before the throw",
      '  async () => {\n    throw new Error("newrelic_stub_tool is not implemented");',
      '  async () => {\n    const x = 1;\n    throw new Error("newrelic_stub_tool is not implemented");',
    ],
    [
      "a stub handler taking a parameter — renderTool writes async () always",
      "async () => {",
      "async (p) => {",
    ],
    [
      "a non-async stub handler — renderTool's hand-rolled stub is always async",
      "async () => {",
      "() => {",
    ],
    [
      "a fifth argument — recognizeStubShape's regCallParts pins arity 4 like recognizeOne's own",
      "  },\n);",
      '  },\n  "extra",\n);',
    ],
  ];

  it.each(REFUSED_STUBS)("refuses %s", (_name, from, to) => {
    const pristine = STUB_CALL;
    const corrupted = pristine.replace(from, to);
    expect(corrupted).not.toBe(pristine);

    const { result, claims } = run(corrupted);
    expect(result).toBeUndefined();
    expect(claims.claims()).toEqual([]);
  });

  it("refuses a corrupted throw message on a REAL emitted stub — not just a hand-typed one", () => {
    const files = emitServers(STUB_SPEC);
    const pristine = files.get("src/tools.ts")!;
    const corrupted = pristine.replace(
      'throw new Error("zzstub_list is not implemented");',
      'throw new Error("zzstub_list is broken");',
    );
    expect(corrupted).not.toBe(pristine);
    // Through the frame, so the registrations are spliced out of register<X>Tools exactly as
    // deriveSpec splices them — a bare parse would find no reg() call and refuse vacuously.
    const statements = serversFrame(files.get("src/server.ts")!, corrupted).verifyStatements;
    expect(recognizeTools(statements, createClaimSet(), "zzGet")).toBeUndefined();
  });
});

/**
 * `toolColumns` builds the per-tool columns BOTH registration styles return — this file's
 * `recognizeTools` and tools-rest.ts's `recognizeRestTools` — so index.ts can read `tools[i]`
 * beside `staticPathStyles[i]`, `schemaShapes[i]` and `basePrefixes[i]` from either.
 */
describe("toolColumns", () => {
  it("keeps every column parallel to the shapes, an absent per-tool fact included", () => {
    const columns = toolColumns([
      {
        fields: "a",
        staticStyle: "quoted",
        schemaShape: { propertyCount: 0, oneLine: true },
      },
      {
        fields: "b",
        schemaShape: { propertyCount: 2, oneLine: false },
        basePrefix: { kind: "const", name: "BASE" },
      },
    ]);
    expect(columns).toEqual({
      tools: ["a", "b"],
      staticPathStyles: ["quoted", undefined],
      schemaShapes: [
        { propertyCount: 0, oneLine: true },
        { propertyCount: 2, oneLine: false },
      ],
      basePrefixes: [undefined, { kind: "const", name: "BASE" }],
    });
    // Index-for-index, not just member-for-member: an absent fact must still hold its slot, or
    // every later tool's evidence would be read against the wrong tool.
    expect(columns.staticPathStyles).toHaveLength(2);
    expect(columns.basePrefixes).toHaveLength(2);
  });

  it("gives four empty columns for no shapes", () => {
    expect(toolColumns([])).toEqual({
      tools: [],
      staticPathStyles: [],
      schemaShapes: [],
      basePrefixes: [],
    });
  });
});
