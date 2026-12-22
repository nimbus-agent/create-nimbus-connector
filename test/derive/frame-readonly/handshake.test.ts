/** The read-only-kit frame's contract-version handshake. */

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
import { expectRejected, READ_ONLY } from "./read-only-module.ts";

beforeAll(async () => {
  await initFormatter();
  await initParser();
});

/** zzreadonly with the handshake declared: the read-only-kit connect site, inside the inlined helper. */
function handshakeReadOnly(): { server: string; manifest: string } {
  const specPath = join(import.meta.dir, "..", "..", "..", "fixtures", "zzreadonly.spec.json");
  const raw = JSON.parse(readFileSync(specPath, "utf8")) as Record<string, unknown>;
  const files = formatAll(
    generate(parseSpec({ ...raw, contractVersions: ["1"] }), { target: "standalone" }),
  );
  const read = (path: string): string => {
    const file = files.find((f) => displayPath(f.path) === path);
    if (file === undefined) throw new Error(`emitted no ${path}`);
    return file.content;
  };
  return { server: read("src/server.ts"), manifest: read("nimbus.extension.json") };
}

/**
 * read-only-kit connects inside `runReadOnlyMcpConnector`'s own body, which the frame claims by
 * name. The handshake is read off that body's last two statements, so the helper is still claimed
 * whole — and the `./handshake.js` import is claimed only once the body is seen to use it.
 */
describe("recognizeFrame, read-only-kit, the contract-version handshake", () => {
  it("reads the inlined helper's handshake tail as handshake: true", () => {
    const { server } = handshakeReadOnly();
    expect(server).toContain("const input = await openMcpInput();");
    const statements = parseModule(server);
    const claims = createClaimSet();
    const frame = recognizeFrame(statements, claims);
    expect(frame?.style).toBe("read-only-kit");
    expect(frame?.handshake).toBe(true);
  });

  it("reads the plain helper, and the empty-bodied one, as handshake: false", () => {
    expect(
      recognizeFrame(parseModule(emitted("zzreadonly").server), createClaimSet())?.handshake,
    ).toBe(false);
    expect(recognizeFrame(parseModule(READ_ONLY), createClaimSet())?.handshake).toBe(false);
  });

  it("derives contractVersions from the manifest (round-trip.test.ts re-emits it)", () => {
    const files = handshakeReadOnly();
    const result = deriveSpec(files);
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.spec["contractVersions"]).toEqual(["1"]);
  });

  it("refuses, claiming nothing, a helper that handshakes without the import", () => {
    const source = rewrite(
      handshakeReadOnly().server,
      'import { openMcpInput } from "./handshake.js";\n',
      "",
    );
    expectRejected(source);
    expect(frameFailureKind(parseModule(source))).toBe("frame:no-handshake-import");
  });
});

/**
 * The helper is claimed whole by name, so a near miss of its handshake tail is not refused by the
 * frame: it reads as `handshake: false`. What keeps that from deriving silently is everything
 * around it — the `./handshake.js` import is then never claimed, and the manifest still declares
 * `contractVersions` — so the derivation must FAIL, never report a handshake it did not verify.
 */
describe("recognizeFrame, read-only-kit, near misses of the helper's handshake tail", () => {
  const nearMisses: [string, (s: string) => string][] = [
    [
      "the undefined guard is removed",
      (s) =>
        rewrite(
          s,
          [
            "  if (input !== undefined) {",
            "    const transport = new StdioServerTransport(input, process.stdout);",
            "    await mcp.connect(transport);",
            "  }",
          ].join("\n"),
          [
            "  const transport = new StdioServerTransport(input, process.stdout);",
            "  await mcp.connect(transport);",
          ].join("\n"),
        ),
    ],
    [
      "the transport reads process.stdin instead of the handshake's stream",
      (s) =>
        rewrite(
          s,
          "new StdioServerTransport(input, process.stdout)",
          "new StdioServerTransport(process.stdin, process.stdout)",
        ),
    ],
  ];

  for (const [why, surgery] of nearMisses) {
    it(`does not report handshake: true, and does not derive, when ${why}`, () => {
      const files = handshakeReadOnly();
      const server = surgery(files.server);
      const frame = recognizeFrame(parseModule(server), createClaimSet());
      expect(frame?.handshake).not.toBe(true);

      const result = deriveSpec({ ...files, server });
      expect(result.ok).toBe(false);
      if (!result.ok)
        expect(result.blockers.map((b) => b.kind)).toEqual(["handshake:manifest-mismatch"]);

      // Without the manifest's field to disagree with, the unused import is what stops it.
      const { contractVersions: _cv, ...manifest } = JSON.parse(files.manifest) as Record<
        string,
        unknown
      >;
      const bare = deriveSpec({ server, manifest: JSON.stringify(manifest, null, 2) });
      expect(bare.ok).toBe(false);
      if (!bare.ok)
        expect(bare.blockers.map((b) => b.kind)).toContain("import-from:./handshake.js");
    });
  }
});
