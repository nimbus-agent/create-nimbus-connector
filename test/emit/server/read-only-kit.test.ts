import { describe, expect, it } from "bun:test";
import { emitServer, emitTools } from "../../../src/emit/server/index.ts";
import { parseSpec } from "../../../src/spec.ts";

function make(style: string, tools: unknown[] = []) {
  return parseSpec({
    name: "mercury",
    displayName: "Mercury",
    description: "d.",
    serviceLabel: "Mercury",
    style,
    fetchHelper: {
      local: "mercuryGet",
      base: "https://api.mercury.com",
      inlineHeaders: { Accept: "application/json" },
    },
    tools,
  });
}

const LIST = [{ name: "mercury_list", description: "List accounts.", path: "/api/v1/accounts" }];

describe("emitServer, style read-only-kit", () => {
  it("wraps the register function in runReadOnlyMcpConnector and emits no manual wiring", () => {
    // Servers target: the bootstrap hands `reg` to the register function, and tools.ts holds the
    // registrations inside it. Neither file writes the wiring the helper owns.
    const server = emitServer(make("read-only-kit", LIST), "servers").content;
    const tools = emitTools(make("read-only-kit", LIST)).content;
    expect(server).toContain(
      'await runReadOnlyMcpConnector("nimbus-mercury", (reg) => registerMercuryTools(reg));',
    );
    expect(tools).toContain("export function registerMercuryTools(reg: ZodToolRegistrar): void {");
    for (const out of [server, tools]) {
      expect(out).not.toContain("new McpServer(");
      expect(out).not.toContain("new StdioServerTransport()");
      expect(out).not.toContain("createZodToolRegistrar");
    }
  });

  it("imports the helper, and its registrar type, from the shared path for the servers target", () => {
    expect(emitServer(make("read-only-kit", LIST), "servers").content).toContain(
      'import { runReadOnlyMcpConnector } from "../../../shared/run-read-only-mcp-connector.ts";',
    );
    expect(emitTools(make("read-only-kit", LIST)).content).toContain(
      'import type { ZodToolRegistrar } from "../../../shared/run-read-only-mcp-connector.ts";',
    );
  });

  it("leaves hand-rolled output on the connector-server bootstrap", () => {
    const server = emitServer(make("hand-rolled", LIST), "servers").content;
    const tools = emitTools(make("hand-rolled", LIST)).content;
    expect(server).toContain("createConnectorServer(");
    expect(server).toContain("await start();");
    expect(tools).toContain(
      "const reg = createZodToolRegistrar(createRegisterSimpleTool(server));",
    );
    expect(server).not.toContain("runReadOnlyMcpConnector");
    expect(tools).not.toContain("runReadOnlyMcpConnector");
  });
});

describe("emitServer, style read-only-kit, standalone target", () => {
  it("defines the helper locally instead of importing it", () => {
    const out = emitServer(make("read-only-kit", LIST), "standalone").content;
    expect(out).not.toContain("../../shared/");
    expect(out).toContain("async function runReadOnlyMcpConnector(");
    expect(out).toContain('import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";');
    expect(out).toContain(
      'import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";',
    );
  });

  it("registers the identical calls on both targets", () => {
    // The call SITE differs now (the servers bootstrap calls the register function; standalone
    // keeps the inline callback), so what is held equal is what both register: the reg() call.
    const call = 'reg("mercury_list", "List accounts.", z.object({}), async () =>';
    expect(emitTools(make("read-only-kit", LIST)).content).toContain(call);
    expect(emitServer(make("read-only-kit", LIST), "standalone").content).toContain(call);
    expect(emitServer(make("read-only-kit", LIST), "standalone").content).toContain(
      'await runReadOnlyMcpConnector("nimbus-mercury", (reg) => {',
    );
  });
});

describe("emitServer, encodeBasicAuthHeader import gating", () => {
  function basicSpec(auth: string) {
    return parseSpec({
      name: "zendesk",
      displayName: "Zendesk",
      description: "d.",
      serviceLabel: "Zendesk",
      style: "read-only-kit",
      env: [
        auth === "basic"
          ? {
              vars: ["ZENDESK_EMAIL", "ZENDESK_API_TOKEN"],
              local: "authHeader",
              bindings: ["email", "token"],
              auth: "basic",
            }
          : {
              vars: ["ZENDESK_API_TOKEN"],
              local: "authHeader",
              bindings: ["t"],
              auth: "bearer",
            },
      ],
      fetchHelper: { local: "zendeskGet", base: "https://z.test", headers: "authHeader" },
      tools: [{ name: "zendesk_list", description: "List tickets.", path: "/api/v2/tickets.json" }],
    });
  }

  it('imports encodeBasicAuthHeader for an auth: "basic" accessor', () => {
    const out = emitTools(basicSpec("basic")).content;
    expect(out).toContain(
      'import { encodeBasicAuthHeader, mcpJsonResult as jsonResult } from "../../../shared/mcp-tool-kit.ts";',
    );
  });

  it("does not import it for a connector that never calls it — an unused import fails tsc there", () => {
    const out = emitTools(basicSpec("bearer")).content;
    expect(out).not.toContain("encodeBasicAuthHeader");
  });
});
