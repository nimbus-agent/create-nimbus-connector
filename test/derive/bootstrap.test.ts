/**
 * The servers target's two files: `recognizeBootstrap` (src/server.ts) and
 * `recognizeServersFrame` (src/tools.ts), both in src/derive/server/bootstrap.ts.
 *
 * Ported from the pre-move second-file.test.ts, which pinned `applySecondFile` — the reader for a
 * single-file "shim" frame plus an optional `./tools.ts`. That layout is no longer read; every
 * case it held is asked again here of the layout that replaced it, with the reason it existed.
 * Where the answer changed, the case says so.
 */
import { beforeAll, describe, expect, it } from "bun:test";
import { initParser, parseModule } from "../../src/derive/ast.ts";
import {
  bootstrapFailureKind,
  recognizeBootstrap,
  toolNamesConstFor,
} from "../../src/derive/server/bootstrap.ts";
import { CONNECTOR_SERVER, READ_ONLY_SERVER } from "./bootstrap/bootstrap-sources.ts";

beforeAll(async () => {
  await initParser();
});

describe("recognizeBootstrap", () => {
  it("reads the read-only bootstrap's connector id and register function", () => {
    expect(recognizeBootstrap(parseModule(READ_ONLY_SERVER))).toEqual({
      name: "acme",
      register: "registerAcmeTools",
      entry: "read-only",
      passesServer: false,
    });
  });

  it("reads the read-only bootstrap that hands the server on, for a connector with a write tool", () => {
    const server = READ_ONLY_SERVER.replace(
      "(reg) => registerAcmeTools(reg)",
      "(reg, server) => registerAcmeTools(reg, server)",
    );
    expect(recognizeBootstrap(parseModule(server))).toEqual({
      name: "acme",
      register: "registerAcmeTools",
      entry: "read-only",
      passesServer: true,
    });
    // The same two names, passed in another order or not at all, is not that bootstrap.
    for (const variant of [
      "(reg, server) => registerAcmeTools(server, reg)",
      "(reg, server) => registerAcmeTools(reg)",
      "(server, reg) => registerAcmeTools(server, reg)",
    ]) {
      const other = READ_ONLY_SERVER.replace("(reg) => registerAcmeTools(reg)", variant);
      expect(recognizeBootstrap(parseModule(other))).toBeUndefined();
    }
  });

  it("reads the connector-server bootstrap's connector id and register function", () => {
    expect(recognizeBootstrap(parseModule(CONNECTOR_SERVER))).toEqual({
      name: "acme",
      register: "registerAcmeTools",
      entry: "connector-server",
      passesServer: false,
    });
  });

  // Case 2 (docs/GLOSSARY.md): two forms nimbus-mcp-servers writes and the emitter does not, each
  // read to exactly what the emitted form yields — the same id, register function and entry.
  it("reads a block-bodied read-only callback holding only the register call, as the emitted form", () => {
    const block = READ_ONLY_SERVER.replace(
      "=> registerAcmeTools(reg));",
      "=> {\n  registerAcmeTools(reg);\n});",
    );
    expect(block).not.toBe(READ_ONLY_SERVER);
    expect(recognizeBootstrap(parseModule(block))).toEqual(
      recognizeBootstrap(parseModule(READ_ONLY_SERVER)),
    );
  });

  it("reads a renamed server binding the register call passes, as the emitted form", () => {
    const renamed = CONNECTOR_SERVER.replace("{ server, start }", "{ server: mcp, start }").replace(
      "registerAcmeTools(server);",
      "registerAcmeTools(mcp);",
    );
    expect(recognizeBootstrap(parseModule(renamed))).toEqual(
      recognizeBootstrap(parseModule(CONNECTOR_SERVER)),
    );
  });

  // Every row: a single edit to an emitted bootstrap that this generator never writes, so the
  // module is not a bootstrap at all. All-or-nothing — a bootstrap is never partly recognized.
  it.each([
    [
      "a renamed tools import",
      READ_ONLY_SERVER.replace("{ registerAcmeTools }", "{ registerAcmeTools as r }"),
    ],
    ["a package tools import", READ_ONLY_SERVER.replace('"./tools.ts"', '"acme-tools"')],
    [
      "a type-only tools import",
      READ_ONLY_SERVER.replace("import { registerAcmeTools }", "import type { registerAcmeTools }"),
    ],
    [
      "a call to something the import does not bind",
      READ_ONLY_SERVER.replace("=> registerAcmeTools(reg)", "=> other(reg)"),
    ],
    [
      "a block-bodied callback with a second statement",
      READ_ONLY_SERVER.replace(
        "=> registerAcmeTools(reg));",
        "=> { registerAcmeTools(reg); extra(); });",
      ),
    ],
    [
      "a block-bodied callback that returns the call",
      READ_ONLY_SERVER.replace(
        "=> registerAcmeTools(reg));",
        "=> { return registerAcmeTools(reg); });",
      ),
    ],
    [
      "an empty block-bodied callback",
      READ_ONLY_SERVER.replace("=> registerAcmeTools(reg));", "=> {});"),
    ],
    [
      "a renamed server the register call does not pass",
      CONNECTOR_SERVER.replace("{ server, start }", "{ server: mcp, start }"),
    ],
    [
      "a renamed start",
      CONNECTOR_SERVER.replace("{ server, start }", "{ server, start: go }").replace(
        "await start();",
        "await go();",
      ),
    ],
    [
      "a server with a default",
      CONNECTOR_SERVER.replace("{ server, start }", "{ server = other, start }"),
    ],
    ["an async callback", READ_ONLY_SERVER.replace("(reg) =>", "async (reg) =>")],
    [
      "a callback parameter not named reg",
      READ_ONLY_SERVER.replace("(reg) => registerAcmeTools(reg)", "(r) => registerAcmeTools(r)"),
    ],
    ["a connector id with no nimbus- prefix", READ_ONLY_SERVER.replace('"nimbus-acme"', '"acme"')],
    ["an empty connector id", READ_ONLY_SERVER.replace('"nimbus-acme"', '"nimbus-"')],
    [
      "a renamed run-read-only import",
      READ_ONLY_SERVER.replace("{ runReadOnlyMcpConnector }", "{ runReadOnly }"),
    ],
    ["one statement more than the read-only bootstrap", `${READ_ONLY_SERVER}extra();\n`],
    ["one statement more than the connector-server bootstrap", `${CONNECTOR_SERVER}extra();\n`],
    [
      "a different entry import",
      CONNECTOR_SERVER.replace("connector-server.ts", "other-server.ts"),
    ],
    [
      "a server const destructuring other names",
      CONNECTOR_SERVER.replace("{ server, start }", "{ server, run }"),
    ],
    [
      "a server literal with a third property",
      CONNECTOR_SERVER.replace('version: "0.1.0" }', 'version: "0.1.0", x: 1 }'),
    ],
    [
      "a server literal with its keys reordered",
      CONNECTOR_SERVER.replace(
        '{ name: "nimbus-acme", version: "0.1.0" }',
        '{ version: "0.1.0", name: "nimbus-acme" }',
      ),
    ],
    ["a server literal with another version", CONNECTOR_SERVER.replace('"0.1.0"', '"2.0.0"')],
    [
      "a register call with another argument",
      CONNECTOR_SERVER.replace("registerAcmeTools(server);", "registerAcmeTools(other);"),
    ],
    ["a start that is not awaited", CONNECTOR_SERVER.replace("await start();", "start();")],
  ])("refuses %s", (_name, source) => {
    expect(source).not.toBe(READ_ONLY_SERVER);
    expect(source).not.toBe(CONNECTOR_SERVER);
    expect(recognizeBootstrap(parseModule(source))).toBeUndefined();
  });

  it("labels a module with an entry import but the wrong shape apart from one with none", () => {
    expect(bootstrapFailureKind(parseModule(`${CONNECTOR_SERVER}extra();\n`))).toBe(
      "bootstrap:unrecognized",
    );
    expect(bootstrapFailureKind(parseModule("const a = 1;\n"))).toBe("bootstrap:no-entry-import");
  });

  it("names the tool-names const from the id as the emitter does", () => {
    expect(toolNamesConstFor("google-meet")).toBe("GOOGLE_MEET_TOOL_NAMES");
  });
});
