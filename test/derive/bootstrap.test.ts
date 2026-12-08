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
import { createClaimSet } from "../../src/derive/claims.ts";
import { deriveSpec } from "../../src/derive/index.ts";
import {
  bootstrapFailureKind,
  recognizeBootstrap,
  recognizeServersFrame,
  toolNamesConstFor,
} from "../../src/derive/server/bootstrap.ts";
import { toolNamesConst } from "../../src/emit/server/bootstrap.ts";
import { parseSpec } from "../../src/spec.ts";

beforeAll(async () => {
  await initParser();
});

const READ_ONLY_SERVER = [
  'import { runReadOnlyMcpConnector } from "../../../shared/run-read-only-mcp-connector.ts";',
  'import { registerAcmeTools } from "./tools.ts";',
  "",
  'await runReadOnlyMcpConnector("nimbus-acme", (reg) => registerAcmeTools(reg));',
  "",
].join("\n");

const CONNECTOR_SERVER = [
  'import { createConnectorServer } from "../../../shared/connector-server.ts";',
  'import { registerAcmeTools } from "./tools.ts";',
  "",
  'const { server, start } = createConnectorServer({ name: "nimbus-acme", version: "0.1.0" });',
  "",
  "registerAcmeTools(server);",
  "",
  "await start();",
  "",
].join("\n");

/** A manifest that derives, so the only blocker a case reports is the one it is about. */
const MANIFEST = JSON.stringify({
  id: "acme",
  displayName: "Acme",
  version: "0.1.0",
  description: "Query Acme.",
  author: "Nimbus",
  entrypoint: "dist/server.js",
  runtime: "bun",
  permissions: { network: ["api.acme.test"] },
  hitlRequired: [],
  syncInterval: 300,
  minNimbusVersion: "0.2.0",
});

const TYPE_IMPORT =
  'import type { ZodToolRegistrar } from "../../../shared/run-read-only-mcp-connector.ts";';
const NAMES = 'export const ACME_TOOL_NAMES = ["acme_list"] as const;';

/** A read-only `tools.ts` around a register function with `body`, after `prologue`. */
function readOnlyTools(body: readonly string[], prologue: readonly string[] = []): string {
  return [
    TYPE_IMPORT,
    ...prologue,
    NAMES,
    "export function registerAcmeTools(reg: ZodToolRegistrar): void {",
    ...body,
    "}",
    "",
  ].join("\n");
}

const TOOLS_OK = readOnlyTools([
  '  reg("acme_list", "List things.", {}, async () => ({ ok: true }));',
]);

function bootstrapOf(server: string) {
  const bootstrap = recognizeBootstrap(parseModule(server));
  if (bootstrap === undefined) throw new Error("test setup: bootstrap not recognized");
  return bootstrap;
}

/** The frame for `tools`, or the refusal, with the claim set it was built against. */
function frameOf(tools: string, server: string = READ_ONLY_SERVER) {
  const claims = createClaimSet();
  const statements = parseModule(tools);
  const frame = recognizeServersFrame(statements, claims, bootstrapOf(server), tools);
  return { frame, claims, statements };
}

/** The success case, narrowed: a refusal fails with its REASON rather than twenty lines later. */
function spliceOf(tools: string, server: string = READ_ONLY_SERVER) {
  const { frame, claims, statements } = frameOf(tools, server);
  if ("refused" in frame) throw new Error(`expected a frame, got refusal: ${frame.refused}`);
  return { frame, claims, statements };
}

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

describe("recognizeServersFrame", () => {
  it("splices the exported register function's body into the statements recognizers scan", () => {
    const { frame } = spliceOf(TOOLS_OK);
    // The registration is visible to the tool recognizers, and only it.
    expect(frame.toolStatements).toHaveLength(1);
    expect(frame.toolStatements.map((s) => s.type)).toEqual(["ExpressionStatement"]);
    expect(frame.toolNames).toEqual(["acme_list"]);
    expect(frame.style).toBe("read-only-kit");
    expect(frame.name).toBe("acme");
  });

  it("removes the register declaration from verifyStatements rather than claiming it", () => {
    // The splice rule, stated as an assertion: a spliced statement is REMOVED, never marked
    // claimed. Claiming it would be retroactive over the registrations it contains.
    const { frame, claims, statements } = spliceOf(TOOLS_OK);
    const declaration = statements.find((s) => !frame.verifyStatements.includes(s));
    expect(declaration?.type).toBe("ExportNamedDeclaration");
    expect(claims.covers(declaration!)).toBe(false);
    // The registration it held is unclaimed — the tool recognizers must claim it, or it blocks.
    expect(claims.covers(frame.toolStatements[0]!)).toBe(false);
  });

  it("keeps tools.ts's other module-scope statements in verifyStatements, claiming only the frame's", () => {
    // The safety property, carried over from the second-file reader's `foreign` statements: every
    // statement tools.ts holds outside the register function stays where the totality rule walks
    // it. Here that is the type import and the names const, both of which the frame claims.
    const { frame, claims, statements } = spliceOf(TOOLS_OK);
    const typeImport = statements.find((s) => s.type === "ImportDeclaration");
    const registration = frame.toolStatements[0];
    if (typeImport === undefined || registration === undefined) throw new Error("test setup");
    expect(frame.verifyStatements).toContain(typeImport);
    expect(claims.unclaimed(frame.verifyStatements)).toEqual([registration]);
  });

  it("refuses a register function bound as an arrow const rather than declared", () => {
    // Deliberately strict, and the reason is asserted, not just the refusal: "there is no such
    // export" and "there is one, in a shape this matcher does not accept" point at different work.
    const arrow = [
      TYPE_IMPORT,
      NAMES,
      "export const registerAcmeTools = (reg: ZodToolRegistrar) => {};",
      "",
    ].join("\n");
    expect(frameOf(arrow).frame).toEqual({ refused: "frame:registrar-not-a-declaration" });
  });

  it("refuses an async function declaration under the right name, on its signature", () => {
    // The declaration exists, so this is a SIGNATURE fault, not a missing export. (The pre-move
    // reader folded both signature faults into "registrar-not-a-declaration"; the servers frame
    // names the signature itself, which is the more specific of the two.)
    const asyncDecl = TOOLS_OK.replace("export function", "export async function");
    expect(frameOf(asyncDecl).frame).toEqual({ refused: "frame:register-signature" });
  });

  it("refuses a declaration whose registrar parameter is typed something else", () => {
    const wrongParam = TOOLS_OK.replace("(reg: ZodToolRegistrar)", "(reg: Registrar)");
    expect(frameOf(wrongParam).frame).toEqual({ refused: "frame:register-signature" });
  });

  it("refuses a connector-server register function whose parameter is typed something else", () => {
    const tools = [
      'import { createRegisterSimpleTool, createZodToolRegistrar } from "../../../shared/mcp-tool-kit.ts";',
      NAMES,
      "export function registerAcmeTools(server: unknown): void {",
      "  const reg = createZodToolRegistrar(createRegisterSimpleTool(server));",
      "}",
      "",
    ].join("\n");
    expect(frameOf(tools, CONNECTOR_SERVER).frame).toEqual({ refused: "frame:register-signature" });
    // The exact annotation the emitter writes is accepted, whitespace aside.
    const exact = tools.replace(
      "server: unknown",
      "server: {   tool: (...args: never) => unknown }",
    );
    expect("refused" in frameOf(exact, CONNECTOR_SERVER).frame).toBe(false);
  });

  it("refuses a connector-server register function whose first statement is not the registrar", () => {
    const tools = [
      'import { createRegisterSimpleTool, createZodToolRegistrar } from "../../../shared/mcp-tool-kit.ts";',
      NAMES,
      "export function registerAcmeTools(server: { tool: (...args: never) => unknown }): void {",
      "  const reg = createZodToolRegistrar(other);",
      "}",
      "",
    ].join("\n");
    expect(frameOf(tools, CONNECTOR_SERVER).frame).toEqual({ refused: "frame:register-signature" });
  });

  it("refuses when tools.ts exports no declaration under the imported name", () => {
    const other = TOOLS_OK.replace("registerAcmeTools", "registerSomethingElseTools");
    expect(frameOf(other).frame).toEqual({ refused: "frame:no-register-export" });
  });

  it("refuses two declarations of the imported name rather than picking one", () => {
    // As before the move, the parser rejects a duplicate module-scope binding before any
    // recognizer sees it, so through deriveSpec this lands on the parse error for tools.ts.
    const twice = `${TOOLS_OK}export function registerAcmeTools(reg: ZodToolRegistrar): void {}\n`;
    const result = deriveSpec({ server: READ_ONLY_SERVER, tools: twice, manifest: MANIFEST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["parse-error:src/tools.ts"]);
  });

  it("refuses a tools.ts with no names const, or one whose list is not a const string array", () => {
    for (const names of [
      "",
      'export const ACME_TOOL_NAMES = ["acme_list"];',
      "export const ACME_TOOL_NAMES = [NAME] as const;",
      'export const OTHER_TOOL_NAMES = ["acme_list"] as const;',
      "export const ACME_TOOL_NAMES = names() as const;",
    ]) {
      const tools = TOOLS_OK.replace(NAMES, names);
      expect(frameOf(tools).frame).toEqual({ refused: "frame:no-tool-names" });
    }
  });

  it("is inert for a single-file module: it is not a bootstrap, so no tools.ts is read for it", () => {
    // The pre-move "not-a-shim" refusal: supplying tools.ts beside a module that is not a
    // bootstrap must change nothing, because the reader never gets that far.
    const inline = [
      'import { runReadOnlyMcpConnector } from "../../../shared/run-read-only-mcp-connector.ts";',
      'await runReadOnlyMcpConnector("nimbus-acme", (reg) => {',
      '  reg("acme_list", "List things.", {}, async () => ({ ok: true }));',
      "});",
      "",
    ].join("\n");
    expect(recognizeBootstrap(parseModule(inline))).toBeUndefined();
  });

  it("reports unparseable tools.ts as a blocker rather than throwing", () => {
    const result = deriveSpec({ server: READ_ONLY_SERVER, tools: "const = ;", manifest: MANIFEST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["parse-error:src/tools.ts"]);
  });

  it("claims against tools.ts alone, so no other file's byte ranges can cover its statements", () => {
    // The pre-move reader needed a SECOND claim set, because a tools.ts node checked against
    // server.ts's set asks whether its offsets fall inside a range claimed in a different file.
    // The bootstrap is now read whole and claims nothing, so the one claim set holds tools.ts's
    // ranges only — and the trap stays shut: a helper declared there is unclaimed in it.
    const tools = readOnlyTools(
      ['  reg("acme_list", "List things.", {}, async () => ({ ok: shorten("xyz") }));'],
      ["function shorten(s: string) { return s.slice(0, 5); }"],
    );
    const { frame, claims } = spliceOf(tools);
    const helper = frame.verifyStatements.find((s) => s.type === "FunctionDeclaration");
    expect(helper).toBeDefined();
    expect(claims.unclaimed([helper!])).toHaveLength(1);
  });

  it("claims the registrar's type-only import so the histogram measures behaviour, not TypeScript's demands", () => {
    const { frame, claims } = spliceOf(TOOLS_OK);
    expect(
      claims.unclaimed(frame.verifyStatements.filter((s) => s.type === "ImportDeclaration")),
    ).toHaveLength(0);
  });

  it("refuses the inline `import { type X }` spelling, which this emitter never writes", () => {
    // Changed from the pre-move reader, which CLAIMED both spellings: it read a file the emitter
    // never wrote, so any type-only spelling was as good as another. The servers frame reads a
    // file the emitter DOES write, as `import type { … }`, and must not claim a spelling it would
    // re-emit differently.
    const tools = TOOLS_OK.replace(
      "import type { ZodToolRegistrar }",
      "import { type ZodToolRegistrar }",
    );
    expect(frameOf(tools).frame).toEqual({ refused: "frame:no-registrar-type-import" });
  });

  it("does NOT claim a value import, which is a real blocker", () => {
    const tools = readOnlyTools(
      ['  reg("acme_list", "List.", {}, async () => ({ ok: readFileSync !== undefined }));'],
      ['import { readFileSync } from "node:fs";'],
    );
    const { frame, claims } = spliceOf(tools);
    const imports = frame.verifyStatements.filter((s) => s.type === "ImportDeclaration");
    expect(claims.unclaimed(imports)).toHaveLength(1);
  });

  it("does NOT claim a bare side-effect import, which binds nothing but runs code", () => {
    const tools = readOnlyTools([], ['import "./polyfill.ts";']);
    const { frame, claims } = spliceOf(tools);
    const imports = frame.verifyStatements.filter((s) => s.type === "ImportDeclaration");
    expect(claims.unclaimed(imports)).toHaveLength(1);
  });

  it("reads the connector-server frame as hand-rolled, or rest-kit beside a rest-tool-kit import", () => {
    const tools = [
      'import { createRegisterSimpleTool, createZodToolRegistrar } from "../../../shared/mcp-tool-kit.ts";',
      NAMES,
      "export function registerAcmeTools(server: { tool: (...args: never) => unknown }): void {",
      "  const reg = createZodToolRegistrar(createRegisterSimpleTool(server));",
      "}",
      "",
    ].join("\n");
    const hand = spliceOf(tools, CONNECTOR_SERVER);
    expect(hand.frame.style).toBe("hand-rolled");
    // Hand-rolled scans the whole spliced module, as the single-file frame did.
    expect(hand.frame.toolStatements).toEqual(hand.frame.verifyStatements);
    expect(hand.claims.unclaimed(hand.frame.verifyStatements)).toEqual([]);

    const rest = spliceOf(
      `import { makeRestToolRegistrar } from "../../../shared/rest-tool-kit.ts";\n${tools}`,
      CONNECTOR_SERVER,
    );
    expect(rest.frame.style).toBe("rest-kit");
    expect(rest.claims.unclaimed(rest.frame.verifyStatements)).toEqual([]);

    // The pre-move depth is a module this emitter never writes: not the rest-kit signal, and
    // left unclaimed, so it blocks rather than deriving and re-emitting different bytes.
    const preMove = spliceOf(
      `import { makeRestToolRegistrar } from "../../shared/rest-tool-kit.ts";\n${tools}`,
      CONNECTOR_SERVER,
    );
    expect(preMove.frame.style).toBe("hand-rolled");
    expect(preMove.claims.unclaimed(preMove.frame.verifyStatements)).toHaveLength(1);
  });
});

describe("toolNamesConstFor", () => {
  // A copy of the emitter's `toolNamesConst` (recognizers import no emitter renderer), held to it
  // here so the two cannot drift.
  it("agrees with the emitter for a plain and a hyphenated id", () => {
    for (const name of ["newrelic", "google-meet"]) {
      const spec = parseSpec({
        name,
        displayName: "X",
        description: "X.",
        serviceLabel: "X",
        style: "hand-rolled",
        fetchHelper: { local: "xGet", base: "https://x.test", inlineHeaders: {} },
        tools: [],
      });
      expect(toolNamesConstFor(name)).toBe(toolNamesConst(spec));
    }
  });
});
