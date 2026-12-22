/** The frame recognizeFrame accepts and the variants of it that it refuses. */

export const FRAME = [
  'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
  'import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";',
  'import { z } from "zod";',
  'import { createRegisterSimpleTool, createZodToolRegistrar, mcpJsonResult as jsonResult } from "@nimbus-dev/sdk/connector-kit";',
  'const mcp = new McpServer({ name: "nimbus-newrelic", version: "0.1.0" });',
  "const reg = createZodToolRegistrar(createRegisterSimpleTool(mcp));",
  "const transport = new StdioServerTransport();",
  "await mcp.connect(transport);",
].join("\n");

// Every module recognizeFrame must refuse, each with the reason it exists. One row per case:
// the assertions are identical in all of them — no frame recognized, and nothing claimed — so
// only the source and its rationale differ.
export const REFUSED_FRAMES = [
  [
    "returns undefined and claims nothing for a read-only-kit module",
    'import { runReadOnlyMcpConnector } from "../../shared/x.ts";',
  ],
  [
    "rejects partial frames: McpServer with unrelated connect call",
    [
      'const mcp = new McpServer({ name: "nimbus-otherstyle", version: "0.1.0" });',
      "function somethingCompletelyDifferent() { return 1; }",
      "await socket.connect(other);",
    ].join("\n"),
  ],

  // Final fix wave, Fix 2: claims.claim(s, "frame") claims each of these statements' whole byte
  // range at the top level, so a mutation to what is INSIDE one of them was previously invisible
  // to the totality rule — the statement was still claimed, mutation and all. isConstFrom and
  // getMcpServerInfo now verify the interior instead of only the callee/key names.
  [
    "rejects createZodToolRegistrar called with an extra argument",
    FRAME.replace(
      "const reg = createZodToolRegistrar(createRegisterSimpleTool(mcp));",
      "const reg = createZodToolRegistrar(createRegisterSimpleTool(mcp), { strict: true });",
    ),
  ],
  [
    'rejects a McpServer literal whose version does not match the emitted "0.1.0"',
    FRAME.replace(
      'const mcp = new McpServer({ name: "nimbus-newrelic", version: "0.1.0" });',
      'const mcp = new McpServer({ name: "nimbus-newrelic", version: "2.4.1" });',
    ),
  ],
  [
    "rejects frame where connect receiver is not the mcp variable",
    [
      'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
      'import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";',
      'import { z } from "zod";',
      'import { createRegisterSimpleTool, createZodToolRegistrar, mcpJsonResult as jsonResult } from "@nimbus-dev/sdk/connector-kit";',
      'const mcp = new McpServer({ name: "nimbus-newrelic", version: "0.1.0" });',
      "const reg = createZodToolRegistrar(createRegisterSimpleTool(mcp));",
      "const transport = new StdioServerTransport();",
      "await other.connect(transport);",
    ].join("\n"),
  ],

  // Over-claiming defect: isConstFrom(node, "createZodToolRegistrar", 1) checked only the outer
  // callee and argument COUNT, so createZodToolRegistrar(unrelated) — a single-argument call to
  // the right name whose argument is not createRegisterSimpleTool(mcp) at all — matched anyway.
  // isRegistrarConst now verifies the argument's own identity down to the mcp binding it must
  // close over.
  [
    "rejects createZodToolRegistrar called with an argument that is not createRegisterSimpleTool(mcp)",
    FRAME.replace(
      "const reg = createZodToolRegistrar(createRegisterSimpleTool(mcp));",
      "const reg = createZodToolRegistrar(unrelated);",
    ),
  ],

  // Over-claiming defect: isConnect checked only the receiver (`mcp`) and the property name
  // (`connect`), never the call's argument — `await mcp.connect(other)` matched just as readily
  // as `await mcp.connect(transport)`. isConnect now requires exactly one argument matching the
  // transport const's own variable name.
  [
    "rejects await mcp.connect(other) where other is not the transport variable",
    FRAME.replace("await mcp.connect(transport);", "await mcp.connect(other);"),
  ],

  // Fix 2: `let`/`var` both produce a VariableDeclaration node, same as `const` — only
  // node["kind"] tells them apart. Before this fix, isRegistrarConst never read `kind`, so a
  // `let reg = ...` registrar passed every other check and was claimed as the documented
  // `const` frame.
  [
    "rejects a `let` registrar instead of claiming it as the documented `const` frame",
    FRAME.replace(
      "const reg = createZodToolRegistrar(createRegisterSimpleTool(mcp));",
      "let reg = createZodToolRegistrar(createRegisterSimpleTool(mcp));",
    ),
  ],

  // Fix 3: a computed MemberExpression (`mcp[connect](transport)`) can have an Identifier
  // `property` too — the KEY variable's name, not a property name. Before this fix, isConnect
  // never checked `computed`, so this was accepted as `mcp.connect(transport)` whenever the
  // index variable happened to be named "connect".
  [
    "rejects a computed mcp[connect](transport) instead of establishing mcp.connect",
    FRAME.replace("await mcp.connect(transport);", "await mcp[connect](transport);"),
  ],

  // Same class as Fix 2 above, but for getMcpServerInfo: before this fix it never read `kind`,
  // so `let mcp = new McpServer(...)` passed every check below and was claimed as the documented
  // `const` frame.
  [
    "rejects a `let` McpServer const instead of claiming it as the documented `const` frame",
    FRAME.replace(
      'const mcp = new McpServer({ name: "nimbus-newrelic", version: "0.1.0" });',
      'let mcp = new McpServer({ name: "nimbus-newrelic", version: "0.1.0" });',
    ),
  ],

  // Same class as Fix 2 above, but for isConstFrom (the transport const's own matcher): before
  // this fix it never read `kind`, so `let transport = new StdioServerTransport()` passed every
  // check below and was claimed as the documented `const` frame.
  [
    "rejects a `let` transport const instead of claiming it as the documented `const` frame",
    FRAME.replace(
      "const transport = new StdioServerTransport();",
      "let transport = new StdioServerTransport();",
    ),
  ],

  // The split-registrar axis is a CLAIM now (both consts), not the label it used to be, so the
  // linkage between the two statements has to be structural: the second const's argument must be
  // the identifier the FIRST one binds. Without that check `createZodToolRegistrar(<anything>)`
  // beside an unrelated `createRegisterSimpleTool(mcp)` const would claim two statements whose
  // relationship was never established — the same over-claim `isRegistrarConst` closed for the
  // inlined form (see the argument-identity row above).
  [
    "rejects a split registrar whose second const passes an identifier the first does not bind",
    FRAME.replace(
      "const reg = createZodToolRegistrar(createRegisterSimpleTool(mcp));",
      [
        "const registerSimpleTool = createRegisterSimpleTool(mcp);",
        "const reg = createZodToolRegistrar(somethingElse);",
      ].join("\n"),
    ),
  ],

  // The inlined-transport axis, likewise promoted from label to claim: the connect call's sole
  // argument must be `new StdioServerTransport()` specifically. `new SomethingElse()` is a
  // transport this generator can neither emit nor describe, and claiming the tail on the strength
  // of the receiver and the property name alone is exactly what `isConnect`'s own argument check
  // exists to prevent on the two-statement form.
  [
    "rejects an inlined transport whose argument is not new StdioServerTransport()",
    FRAME.replace(
      "const transport = new StdioServerTransport();\nawait mcp.connect(transport);",
      "await mcp.connect(new SomethingElse());",
    ),
  ],

  // Key SPELLING, the same class as the interior checks above and invisible in the same way:
  // `wiring()` (src/emit/server/index.ts) writes `{ name: …, version: … }` with both keys bare,
  // and the underlying objectProps parse resolves `{ "name": … }` to the same `key`. So the
  // quoted form recovered the IDENTICAL connectorName and varName and re-emitted the bare form —
  // a claimed frame whose spec provably regenerates different bytes, which neither the
  // since-retired diff:golden (it emitted what it read) nor the totality rule (the statement WAS
  // claimed) can see. `bareKeyedProps` (src/derive/read.ts) is the pin.
  [
    "rejects a quoted `name` key in the McpServer literal",
    FRAME.replace('{ name: "nimbus-newrelic"', '{ "name": "nimbus-newrelic"'),
  ],
  [
    "rejects a quoted `version` key in the McpServer literal",
    FRAME.replace('version: "0.1.0" });', '"version": "0.1.0" });'),
  ],
];
