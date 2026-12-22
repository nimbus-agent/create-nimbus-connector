/** recognizeFrame reading the contract-version handshake tail. */

import { beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initParser, parseModule } from "../../../src/derive/ast.ts";
import { createClaimSet } from "../../../src/derive/claims.ts";
import { deriveSpec } from "../../../src/derive/index.ts";
import { frameFailureKind, recognizeFrame } from "../../../src/derive/server/index.ts";
import { generate } from "../../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../../src/format.ts";
import { parseSpec } from "../../../src/spec.ts";
import { displayPath } from "../../../src/types.ts";
import { emitted, rewrite } from "../../support/standalone-server.ts";
import { FRAME } from "./frame-sources.ts";

beforeAll(async () => {
  await initFormatter();
  await initParser();
});

/** A raw spec's emitted standalone `src/server.ts` and `nimbus.extension.json`. */
function emittedRaw(raw: unknown): { server: string; manifest: string } {
  const files = formatAll(generate(parseSpec(raw), { target: "standalone" }));
  const read = (path: string): string => {
    const file = files.find((f) => displayPath(f.path) === path);
    if (file === undefined) throw new Error(`emitted no ${path}`);
    return file.content;
  };
  return { server: read("src/server.ts"), manifest: read("nimbus.extension.json") };
}

/** zzstandalonehand with the handshake declared: the hand-rolled half of the two connect sites. */
function handshakeHand(): { server: string; manifest: string } {
  const specPath = join(
    import.meta.dir,
    "..",
    "..",
    "..",
    "fixtures",
    "zzstandalonehand.spec.json",
  );
  const raw = JSON.parse(readFileSync(specPath, "utf8")) as Record<string, unknown>;
  return emittedRaw({ ...raw, contractVersions: ["1"] });
}

const HANDSHAKE_TAIL = [
  "const input = await openMcpInput();",
  "if (input !== undefined) {",
  "  const transport = new StdioServerTransport(input, process.stdout);",
  "  await mcp.connect(transport);",
  "}",
].join("\n");

const HANDSHAKE_IMPORT = 'import { openMcpInput } from "./handshake.js";';

/**
 * The handshake tail is a TWO-statement unit — the awaited `openMcpInput()` and the `undefined`
 * guard around the two-argument transport — and both statements, plus the `./handshake.js` import,
 * are claimed together or not at all. Every near miss below is surgery on this repository's own
 * output, and each must leave the frame unrecognized rather than claim a shape `connectLines`
 * (src/emit/server/index.ts) never writes.
 */
describe("recognizeFrame, the contract-version handshake tail", () => {
  it("reads the emitted handshake tail as handshake: true, claiming every statement (hand-rolled)", () => {
    const { server } = handshakeHand();
    expect(server).toContain(HANDSHAKE_TAIL);
    const statements = parseModule(server);
    const claims = createClaimSet();
    const frame = recognizeFrame(statements, claims);
    expect(frame?.style).toBe("hand-rolled");
    expect(frame?.handshake).toBe(true);
  });

  it("reads it on rest-kit too, whose McpServer binding is `server`", () => {
    const frame = recognizeFrame(parseModule(emitted("zzhandshake").server), createClaimSet());
    expect(frame?.style).toBe("rest-kit");
    expect(frame?.handshake).toBe(true);
  });

  it("reads the one-statement-pair tail as handshake: false", () => {
    const frame = recognizeFrame(parseModule(FRAME), createClaimSet());
    expect(frame?.handshake).toBe(false);
  });

  it("derives contractVersions from the manifest, and the spec re-emits the handshake", () => {
    const files = handshakeHand();
    const result = deriveSpec(files);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec["contractVersions"]).toEqual(["1"]);
    expect(emittedRaw(result.spec).server).toBe(files.server);
  });

  const refused: [string, (s: string) => string][] = [
    ["the import is missing", (s) => rewrite(s, `${HANDSHAKE_IMPORT}\n`, "")],
    [
      "the guard has an else branch",
      (s) =>
        rewrite(
          s,
          "  await mcp.connect(transport);\n}",
          "  await mcp.connect(transport);\n} else {\n}",
        ),
    ],
    [
      "the guard tests something else",
      (s) => rewrite(s, "if (input !== undefined) {", "if (input) {"),
    ],
    [
      "the guard compares against null",
      (s) => rewrite(s, "if (input !== undefined) {", "if (input !== null) {"),
    ],
    [
      "the transport takes stdin, not the handshake's stream",
      (s) =>
        rewrite(
          s,
          "new StdioServerTransport(input, process.stdout)",
          "new StdioServerTransport(process.stdin, process.stdout)",
        ),
    ],
    [
      "the transport writes stderr",
      (s) =>
        rewrite(
          s,
          "new StdioServerTransport(input, process.stdout)",
          "new StdioServerTransport(input, process.stderr)",
        ),
    ],
    [
      "the guarded block carries a third statement",
      (s) =>
        rewrite(
          s,
          "  await mcp.connect(transport);\n}",
          "  await mcp.connect(transport);\n  log();\n}",
        ),
    ],
    [
      "the stream is bound under another name",
      (s) =>
        rewrite(s, "const input = await openMcpInput();", "const stream = await openMcpInput();"),
    ],
    [
      "the open is not awaited",
      (s) => rewrite(s, "const input = await openMcpInput();", "const input = openMcpInput();"),
    ],
    [
      "the guard is not right after the open",
      (s) =>
        rewrite(
          s,
          "const input = await openMcpInput();\n",
          "const input = await openMcpInput();\nlog();\n",
        ),
    ],
  ];
  for (const [why, surgery] of refused) {
    it(`refuses the tail, claiming nothing, when ${why}`, () => {
      const source = surgery(handshakeHand().server);
      const claims = createClaimSet();
      expect(recognizeFrame(parseModule(source), claims)).toBeUndefined();
      expect(claims.claims()).toEqual([]);
    });
  }

  it("names a handshake tail without its import, rather than a missing transport", () => {
    const source = rewrite(handshakeHand().server, `${HANDSHAKE_IMPORT}\n`, "");
    expect(frameFailureKind(parseModule(source))).toBe("frame:no-handshake-import");
  });

  it("leaves a handshake import the plain tail never uses unclaimed, as a blocker", () => {
    const source = rewrite(
      emitted("zzstandalonehand").server,
      'import { z } from "zod";',
      `import { z } from "zod";\n${HANDSHAKE_IMPORT}`,
    );
    const result = deriveSpec({ ...emitted("zzstandalonehand"), server: source });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.blockers.map((b) => b.kind)).toContain("import-from:./handshake.js");
  });
});
