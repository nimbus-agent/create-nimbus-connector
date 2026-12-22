/** deriveSpec holds the contract-version handshake against the manifest. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { deriveSpec } from "../../../src/derive/index.ts";
import { generate } from "../../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../../src/format.ts";
import { parseSpecSansWriteSafety } from "../../support/write-safety.ts";
import { MANIFEST, pick, SERVER, TOOLS } from "./package-sources.ts";

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

/**
 * The handshake lives in two files that are read apart: `src/server.ts` connects through
 * `./handshake.js` or does not, and `nimbus.extension.json` declares `contractVersions` or does
 * not. `recognizeFrame` never sees the manifest, so the agreement is checked where both meet, and
 * either disagreement is a module this generator cannot have written.
 */
describe("deriveSpec holds the handshake against the manifest", () => {
  const fixture = async (name: string): Promise<Record<string, unknown>> =>
    JSON.parse(await Bun.file(`${import.meta.dir}/../../../fixtures/${name}.spec.json`).text());

  async function emittedStandalone(name: string): Promise<{ server: string; manifest: string }> {
    const files = formatAll(
      generate(parseSpecSansWriteSafety(await fixture(name)), { target: "standalone" }),
    );
    return { server: pick(files, "src/server.ts"), manifest: pick(files, "nimbus.extension.json") };
  }

  function withoutContractVersions(manifest: string): string {
    const { contractVersions: _dropped, ...rest } = JSON.parse(manifest) as Record<string, unknown>;
    expect(_dropped).toEqual(["1"]);
    return JSON.stringify(rest, null, 2);
  }

  it("blocks a server that handshakes under a manifest that declares no contractVersions", async () => {
    const files = await emittedStandalone("zzhandshake");
    const result = deriveSpec({ ...files, manifest: withoutContractVersions(files.manifest) });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["handshake:manifest-mismatch"]);
    expect(result.blockers[0]?.detail).toContain("src/server.ts");
    expect(result.blockers[0]?.detail).toContain("nimbus.extension.json");
  });

  it("blocks a manifest that declares contractVersions over a server that never handshakes", async () => {
    const files = await emittedStandalone("zzstandalone");
    const manifest = JSON.stringify({ ...JSON.parse(files.manifest), contractVersions: ["1"] });
    const result = deriveSpec({ ...files, manifest });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.blockers.map((b) => b.kind)).toEqual(["handshake:manifest-mismatch"]);
  });

  it("blocks a servers-target manifest that declares contractVersions — that bootstrap cannot handshake", () => {
    const manifest = JSON.stringify({ ...JSON.parse(MANIFEST), contractVersions: ["1"] });
    const result = deriveSpec({ server: SERVER, tools: TOOLS, manifest });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.blockers.map((b) => b.kind)).toEqual(["handshake:manifest-mismatch"]);
  });
});
