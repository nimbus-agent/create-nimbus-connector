import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { emitBootstrap } from "../../../src/emit/server/bootstrap.ts";
import { renderWriteRegistrar, renderWriteToolConfig } from "../../../src/emit/server/consent.ts";
import { emitServer, emitTools } from "../../../src/emit/server/index.ts";
import { type ConnectorSpec, parseSpec, type ToolSpec } from "../../../src/spec.ts";

/**
 * The servers target's write tools, registered through `createWriteToolRegistrar`.
 *
 * Every spec here goes through the REAL `parseSpec` — never `parseSpecSansWriteSafety`, which
 * strips exactly the fields under test. A write tool that came through that helper has no
 * `mutates` and no `writeScope`, so it cannot reach the consent path at all.
 */

const FIXTURES = join(import.meta.dir, "..", "..", "..", "fixtures");

function rawFixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.spec.json`), "utf8")) as Record<
    string,
    unknown
  >;
}

function fixture(name: string): ConnectorSpec {
  return parseSpec(rawFixture(name));
}

function tool(spec: ConnectorSpec, name: string): ToolSpec {
  const t = spec.tools.find((x) => x.name === name);
  if (t === undefined) throw new Error(`no tool ${name}`);
  return t;
}

/** A read-only-kit connector with one read tool and one write tool. */
function readOnlyKitWrite(tools?: unknown[]): ConnectorSpec {
  return parseSpec({
    name: "zzrok",
    displayName: "Zz Rok",
    description: "d.",
    serviceLabel: "Zz Rok",
    style: "read-only-kit",
    fetchHelper: {
      local: "zzrokGet",
      base: "https://api.zzrok.test",
      inlineHeaders: { Accept: "application/json" },
    },
    writeScope: { kinds: ["board"] },
    tools: tools ?? [
      { name: "zzrok_board_list", description: "List boards.", path: "/v1/boards" },
      {
        name: "zzrok_board_archive",
        description: "Archive a board.",
        method: "POST",
        effect: "write",
        mutates: "board.archive",
        recoverable: true,
        scopeTarget: { kind: "board", arg: "boardId" },
        args: { boardId: { type: "string", min: 1 } },
        path: "/v1/boards/${arg.boardId|enc}/archive",
      },
    ],
  });
}

const WRITE_FIXTURES = ["zzwrite", "zzwriteonly", "zzwriterest"] as const;

describe("renderWriteRegistrar", () => {
  it("builds the consent registrar from the connector id, the scope env and the scope kinds", () => {
    expect(renderWriteRegistrar(fixture("zzwrite"))).toBe(
      [
        "const registerWriteTool = createWriteToolRegistrar(server, {",
        '  connector: "zzwrite",',
        '  scopeEnv: "NIMBUS_MCP_ZZWRITE_WRITE_SCOPE",',
        '  scopeKinds: ["item"],',
        "});",
      ].join("\n"),
    );
  });

  it("upper-cases a hyphenated id into the scope env with underscores", () => {
    const raw: Record<string, unknown> = { ...rawFixture("zzwriteonly"), name: "zz-write-only" };
    const tools = (raw.tools as Record<string, unknown>[]).map((t) => ({
      ...t,
      name: String(t.name).replace("zzwriteonly", "zz_write_only"),
    }));
    const out = renderWriteRegistrar(parseSpec({ ...raw, tools }));
    expect(out).toContain('  connector: "zz-write-only",');
    expect(out).toContain('  scopeEnv: "NIMBUS_MCP_ZZ_WRITE_ONLY_WRITE_SCOPE",');
  });

  it("passes the server uncast on hand-rolled and rest-kit, cast on read-only-kit", () => {
    expect(renderWriteRegistrar(fixture("zzwriterest"))).toContain(
      "createWriteToolRegistrar(server, {",
    );
    expect(renderWriteRegistrar(readOnlyKitWrite())).toContain(
      "createWriteToolRegistrar(server as ConsentServer, {",
    );
  });

  it("is undefined for a connector with no write tool", () => {
    expect(renderWriteRegistrar(fixture("newrelic"))).toBeUndefined();
  });
});

describe("renderWriteToolConfig", () => {
  it("names the mutation, its recoverability and the scope target", () => {
    const spec = fixture("zzwriteonly");
    expect(renderWriteToolConfig(spec, tool(spec, "zzwriteonly_item_create"))).toBe(
      [
        "{",
        '  mutates: "item.create",',
        "  recoverable: true,",
        '  scopeTargetOf: (args) => ({ kind: "item", value: args.title }),',
        "}",
      ].join("\n"),
    );
  });

  it("fills a defaulted scope arg with its default, as the handler does", () => {
    const spec = fixture("zzwrite");
    expect(renderWriteToolConfig(spec, tool(spec, "zzwrite_item_create"))).toContain(
      '  scopeTargetOf: (args) => ({ kind: "item", value: args.scope ?? "all" }),',
    );
  });

  it("reads the before-state through the read helper on a hand-rolled connector", () => {
    const spec = fixture("zzwrite");
    const out = renderWriteToolConfig(spec, tool(spec, "zzwrite_item_delete"));
    expect(out).toContain("  recoverable: false,");
    expect(out).toContain(
      "  capturePreState: async (args) => ({ before: await zzwriteGet(`/v1/items/${encodeURIComponent(args.itemId)}`) }),",
    );
  });

  it("reads the before-state through the rest fetch on a rest-kit connector, and throws on !ok", () => {
    const spec = fixture("zzwriterest");
    const out = renderWriteToolConfig(spec, tool(spec, "zzwriterest_item_update"));
    expect(out).toContain(
      [
        "  capturePreState: async (args) => {",
        '    const res = await zzwriteRestFetch(requireProcessEnv("ZZWRITEREST_TOKEN"), `/v1/items/${encodeURIComponent(args.itemId)}`);',
        "    if (!res.ok) {",
        "      throw new Error(`ZZ Write Rest ${String(res.status)}: ${res.text.slice(0, 300)}`);",
        "    }",
        "    return { before: res.json };",
        "  },",
      ].join("\n"),
    );
  });

  it("refuses a tool with no write-safety declarations rather than registering it unscoped", () => {
    const spec = fixture("zzwrite");
    expect(() => renderWriteToolConfig(spec, tool(spec, "zzwrite_item_list"))).toThrow(
      /zzwrite_item_list: a write tool needs "mutates", "recoverable" and "scopeTarget"/,
    );
  });

  it("takes no parameter when the before-state path names no arg", () => {
    const raw = rawFixture("zzwriteonly");
    const tools = (raw.tools as Record<string, unknown>[]).map((t) => ({
      ...t,
      recoverable: false,
      preState: { path: "/v1/items" },
    }));
    const spec = parseSpec({ ...raw, tools });
    expect(renderWriteToolConfig(spec, spec.tools[0]!)).toContain(
      '  capturePreState: async () => ({ before: await zzGet("/v1/items") }),',
    );
  });

  it("inlines a defaulted or boolean arg the before-state path names", () => {
    const raw = rawFixture("zzwriteonly");
    const tools = (raw.tools as Record<string, unknown>[]).map((t) => ({
      ...t,
      args: { ...(t.args as object), view: { type: "string", optional: true, default: "full" } },
      recoverable: false,
      preState: { path: "/v1/items/${arg.title|enc}?view=${arg.view}&draft=${arg.draft}" },
    }));
    const spec = parseSpec({ ...raw, tools });
    expect(renderWriteToolConfig(spec, spec.tools[0]!)).toContain(
      '`/v1/items/${encodeURIComponent(args.title)}?view=${args.view ?? "full"}&draft=${args.draft === true ? "true" : "false"}`',
    );
  });
});

describe("the servers target registers every write tool through the consent registrar", () => {
  for (const name of WRITE_FIXTURES) {
    it(`${name}: a write tool through the consent registrar, a read tool never`, () => {
      const spec = fixture(name);
      const out = emitTools(spec).content;
      // rest-kit's write callee is the makeRestWriteToolRegistrar twin built over registerWriteTool.
      const rest = spec.style === "rest-kit";
      const readCallee = rest ? "registerZzwriterestTool" : "reg";
      const writeCallee = rest ? "registerZzwriterestWriteTool" : "registerWriteTool";
      for (const t of spec.tools) {
        const as = (callee: string) => new RegExp(`\\b${callee}\\(\\s*"${t.name}"`);
        if (t.effect === "read") {
          expect(out).toMatch(as(readCallee));
          expect(out).not.toMatch(as(writeCallee));
        } else {
          expect(out).toMatch(as(writeCallee));
          expect(out).not.toMatch(as("reg"));
          expect(out).not.toMatch(as(readCallee));
        }
      }
    });

    it(`${name}: types the server as the corpus does, ConsentServer & { tool }`, () => {
      expect(emitTools(fixture(name)).content).toContain(
        "(server: ConsentServer & { tool: (...args: never) => unknown }): void {",
      );
    });

    it(`${name}: imports the consent kit and builds the registrar inside the register function`, () => {
      const out = emitTools(fixture(name)).content;
      expect(out).toContain(
        'import { type ConsentServer, createWriteToolRegistrar } from "../../../shared/consent-kit.ts";',
      );
      expect(out).toContain(renderWriteRegistrar(fixture(name))!);
    });
  }

  it("passes the config second, then the description, schema and handler", () => {
    const out = emitTools(fixture("zzwriteonly")).content;
    expect(out).toContain(
      [
        "registerWriteTool(",
        '  "zzwriteonly_item_create",',
        "  {",
        '    mutates: "item.create",',
        "    recoverable: true,",
        '    scopeTargetOf: (args) => ({ kind: "item", value: args.title }),',
        "  },",
        '  "Create an item.",',
      ].join("\n"),
    );
  });

  it("imports no consent kit, and keeps the structural server type, for a read-only connector", () => {
    const out = emitTools(fixture("newrelic")).content;
    expect(out).not.toContain("consent-kit");
    expect(out).toContain("(server: { tool: (...args: never) => unknown }): void {");
  });

  it("builds no read registrar when every tool is a write", () => {
    const out = emitTools(fixture("zzwriteonly")).content;
    expect(out).not.toContain("const reg =");
    expect(out).not.toContain("createZodToolRegistrar");
    expect(out).not.toContain("createRegisterSimpleTool");
  });

  it("builds the rest-kit write registrar over registerWriteTool, as the corpus does", () => {
    const out = emitTools(fixture("zzwriterest")).content;
    expect(out).toContain(
      [
        "const registerZzwriterestWriteTool = makeRestWriteToolRegistrar({",
        "  registerWriteTool,",
        '  tokenEnv: "ZZWRITEREST_TOKEN",',
        '  serviceLabel: "ZZ Write Rest",',
        "  fetch: zzwriteRestFetch,",
        "});",
      ].join("\n"),
    );
    expect(out).toContain(
      'import { makeRestToolRegistrar, makeRestWriteToolRegistrar } from "../../../shared/rest-tool-kit.ts";',
    );
    // The same path and init callbacks the read factory takes, after the config.
    expect(out).toContain('  (parsed) => ({ method: "PATCH", body: JSON.stringify(');
    expect(out).not.toContain("mcpJsonResultIfOk");
  });

  it("builds no read factory when every rest-kit tool is a write", () => {
    const raw = rawFixture("zzwriterest");
    const tools = (raw.tools as Record<string, unknown>[]).filter((t) => t.effect === "write");
    const out = emitTools(parseSpec({ ...raw, tools })).content;
    expect(out).not.toContain("makeRestToolRegistrar,");
    expect(out).not.toContain("const registerZzwriterestTool =");
    expect(out).not.toContain("const reg =");
    expect(out).toContain(
      'import { makeRestWriteToolRegistrar } from "../../../shared/rest-tool-kit.ts";',
    );
    expect(out).toContain("async function zzwriteRestFetch(");
  });

  it("emits the read helper for a before-state read even with no GET tool", () => {
    const raw = rawFixture("zzwriteonly");
    const tools = (raw.tools as Record<string, unknown>[]).map((t) => ({
      ...t,
      recoverable: false,
      preState: { path: "/v1/items/${arg.title|enc}" },
    }));
    const spec = parseSpec({ ...raw, tools });
    expect(emitTools(spec).content).toContain("const zzGet = createJsonGetter(");
    // Standalone write emission is unchanged, so nothing there reads a before-state.
    expect(emitServer(spec, "standalone").content).not.toContain("async function zzGet(");
  });

  /** zzwriterest with its write tool replaced by `write`. */
  function restWith(write: Record<string, unknown>): string {
    const raw = rawFixture("zzwriterest");
    const base = {
      name: "zzwriterest_item_remove",
      description: "Remove.",
      method: "DELETE",
      effect: "delete",
      mutates: "item.remove",
      recoverable: true,
      scopeTarget: { kind: "item", arg: "itemId" },
      args: { itemId: { type: "string", min: 1 } },
    };
    const tools = [(raw.tools as unknown[])[0], { ...base, ...write }];
    return emitTools(parseSpec({ ...raw, tools })).content;
  }

  it("builds a rest-kit write tool's query URL in its path callback", () => {
    const out = restWith({
      path: "/v1/items",
      query: [{ name: "id", arg: "itemId" }],
    });
    expect(out).toContain("const u = new URL(`https://api.zzwriterest.test/v1/items`);");
    expect(out).toMatch(/registerZzwriterestWriteTool\(\s*"zzwriterest_item_remove"/);
    expect(out).toContain('  () => ({ method: "DELETE" }),');
  });

  it("sends no body for a rest-kit write whose args all ride the path", () => {
    const out = restWith({ path: "/v1/items/${arg.itemId|enc}" });
    expect(out).toContain("  (parsed) => `/v1/items/${encodeURIComponent(parsed.itemId)}`,");
    expect(out).toContain('  () => ({ method: "DELETE" }),');
  });

  it("takes no parameter when a rest-kit write's callbacks read no arg", () => {
    const out = restWith({ path: "/v1/items", body: {} });
    expect(out).toContain('  () => "/v1/items",');
    expect(out).toContain('  () => ({ method: "DELETE" }),');
  });

  it("registers a hand-rolled write stub through registerWriteTool with an async throwing handler", () => {
    const raw = rawFixture("zzwriteonly");
    const tools = [
      {
        name: "zzwriteonly_item_purge",
        description: "Purge.",
        impl: "stub",
        effect: "delete",
        mutates: "item.purge",
        recoverable: true,
        scopeTarget: { kind: "item", arg: "itemId" },
        args: { itemId: { type: "string" } },
      },
    ];
    const out = emitTools(parseSpec({ ...raw, tools })).content;
    expect(out).toMatch(/registerWriteTool\(\s*"zzwriteonly_item_purge"/);
    expect(out).toContain("  async () => {");
  });

  it("registers a rest-kit write stub through the rest write registrar, its path callback throwing", () => {
    const raw = rawFixture("zzwriterest");
    const tools = [
      {
        name: "zzwriterest_item_purge",
        description: "Purge.",
        impl: "stub",
        effect: "delete",
        mutates: "item.purge",
        recoverable: true,
        scopeTarget: { kind: "item", arg: "itemId" },
        args: { itemId: { type: "string" } },
      },
    ];
    const out = emitTools(parseSpec({ ...raw, tools })).content;
    expect(out).toMatch(/registerZzwriterestWriteTool\(\s*"zzwriterest_item_purge"/);
    expect(out).toContain('    throw new Error("zzwriterest_item_purge is not implemented");');
    // No before-state read, so nothing takes a token itself.
    expect(out).not.toContain("requireProcessEnv");
  });
});

describe("read-only-kit with a write tool", () => {
  it("hands the server to the register function as a second argument", () => {
    expect(emitBootstrap(readOnlyKitWrite()).content).toContain(
      'await runReadOnlyMcpConnector("nimbus-zzrok", (reg, server) => registerZzrokTools(reg, server));',
    );
  });

  it("takes the server as unknown and casts it for the registrar", () => {
    const out = emitTools(readOnlyKitWrite()).content;
    expect(out).toContain(
      "export function registerZzrokTools(reg: ZodToolRegistrar, server: unknown): void {",
    );
    expect(out).toContain("createWriteToolRegistrar(server as ConsentServer, {");
    expect(out).toMatch(/registerWriteTool\(\s*"zzrok_board_archive"/);
    expect(out).toMatch(/reg\(\s*"zzrok_board_list"/);
  });

  it("names the unused read registrar _reg when every tool is a write", () => {
    const spec = readOnlyKitWrite([
      {
        name: "zzrok_board_archive",
        description: "Archive a board.",
        method: "POST",
        effect: "write",
        mutates: "board.archive",
        recoverable: true,
        scopeTarget: { kind: "board", arg: "boardId" },
        args: { boardId: { type: "string", min: 1 } },
        path: "/v1/boards/${arg.boardId|enc}/archive",
      },
    ]);
    expect(emitTools(spec).content).toContain(
      "export function registerZzrokTools(_reg: ZodToolRegistrar, server: unknown): void {",
    );
  });

  it("leaves a read-only read-only-kit bootstrap on the one-argument callback", () => {
    const spec = parseSpec({
      name: "zzrok",
      displayName: "Zz Rok",
      description: "d.",
      serviceLabel: "Zz Rok",
      style: "read-only-kit",
      fetchHelper: { local: "zzrokGet", base: "https://api.zzrok.test", inlineHeaders: {} },
      tools: [{ name: "zzrok_board_list", description: "List boards.", path: "/v1/boards" }],
    });
    expect(emitBootstrap(spec).content).toContain("(reg) => registerZzrokTools(reg));");
  });
});

describe("the standalone target is unchanged", () => {
  for (const name of WRITE_FIXTURES) {
    it(`${name}: no consent registrar — the SDK has no equivalent to register through`, () => {
      const out = emitServer(fixture(name), "standalone").content;
      expect(out).not.toContain("registerWriteTool");
      expect(out).not.toContain("consent-kit");
    });
  }
});
