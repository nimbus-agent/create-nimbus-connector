/** deriveSpec over the servers target's bootstrap and tools.ts pair. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import type { Blocker } from "../../../src/derive/blockers.ts";
import { deriveSpec } from "../../../src/derive/index.ts";
import { generate } from "../../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../../src/format.ts";
import { parseSpecSansWriteSafety } from "../../support/write-safety.ts";
import { MANIFEST, MANIFEST_SPEC_JSON, pick } from "./package-sources.ts";

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

describe("deriveSpec", () => {
  /**
   * The servers target's two files, read as a pair. Rewritten from the pre-move "shim" suite
   * (Task 10), which read a single-file frame plus an optional `./tools.ts`: that layout is no
   * longer read, and every case below is the same question asked of the layout that replaced it
   * — the bootstrap is read whole, and every tool, helper and import is read in `tools.ts` and
   * blocks THERE, under that file's name.
   */
  describe("the servers target's bootstrap + tools.ts pair", () => {
    const SHIM_SERVER = [
      'import { runReadOnlyMcpConnector } from "../../../shared/run-read-only-mcp-connector.ts";',
      'import { registerZzshimTools } from "./tools.ts";',
      "",
      'await runReadOnlyMcpConnector("nimbus-zzshim", (reg) => registerZzshimTools(reg));',
    ].join("\n");

    /** The read-only-kit `tools.ts` this repo's emitter writes for a one-tool "zzshim". */
    const SHIM_TOOLS = [
      'import { z } from "zod";',
      'import { mcpJsonResult as jsonResult } from "../../../shared/mcp-tool-kit.ts";',
      'import type { ZodToolRegistrar } from "../../../shared/run-read-only-mcp-connector.ts";',
      "",
      "function headers(): Record<string, string> {",
      '  const zzshimToken = process.env["ZZSHIM_TOKEN"]?.trim();',
      '  if (zzshimToken === undefined || zzshimToken === "") {',
      '    throw new Error("ZZSHIM_TOKEN is not set");',
      "  }",
      '  return { Authorization: `Bearer ${zzshimToken}`, Accept: "application/json" };',
      "}",
      "",
      "async function zzGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.zzshim.test${path}`, { headers: headers() });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`ZZ Shim ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
      "",
      'export const ZZSHIM_TOOL_NAMES = ["zzshim_list"] as const;',
      "",
      "export function registerZzshimTools(reg: ZodToolRegistrar): void {",
      '  reg("zzshim_list", "List things.", z.object({}), async () =>',
      '    jsonResult(await zzGet("/v1/things")),',
      "  );",
      "}",
      "",
    ].join("\n");

    /** A `tools.ts` frame around `body`: the type import, the names const and the register function. */
    function toolsAround(body: readonly string[], prologue: readonly string[] = []): string {
      return [
        'import type { ZodToolRegistrar } from "../../../shared/run-read-only-mcp-connector.ts";',
        ...prologue,
        'export const ZZSHIM_TOOL_NAMES = ["zzshim_list"] as const;',
        "export function registerZzshimTools(reg: ZodToolRegistrar): void {",
        ...body,
        "}",
        "",
      ].join("\n");
    }

    it("blocks a bootstrap whose tools.ts was not supplied, naming the missing file", () => {
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["missing-file:src/tools.ts"]);
    });

    it("refuses a bootstrap whose call names something the import does not bind", () => {
      const server = SHIM_SERVER.replace("registerZzshimTools(reg));", "somethingElse(reg));");
      const result = deriveSpec({ server, tools: SHIM_TOOLS, manifest: MANIFEST });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["bootstrap:unrecognized"]);
    });

    it("refuses a bootstrap whose tools import is not ./tools.ts", () => {
      const server = SHIM_SERVER.replace('"./tools.ts"', '"some-package"');
      const result = deriveSpec({ server, tools: SHIM_TOOLS, manifest: MANIFEST });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["bootstrap:unrecognized"]);
    });

    it("refuses a bootstrap with one statement more than the emitter writes", () => {
      const server = `${SHIM_SERVER}\nextraCall();`;
      const result = deriveSpec({ server, tools: SHIM_TOOLS, manifest: MANIFEST });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["bootstrap:unrecognized"]);
    });

    it("ignores a supplied tools.ts entirely for a standalone connector, which is one file", () => {
      // The standalone target never reads a second file. SHIM_TOOLS is deliberately a tools.ts
      // that WOULD derive beside a bootstrap, so a regression that read it would show up as a
      // difference rather than as "nothing happened either way". Deep equality, not just `ok`.
      const files = formatAll(
        generate(parseSpecSansWriteSafety(JSON.parse(MANIFEST_SPEC_JSON)), {
          target: "standalone",
        }),
      );
      const server = pick(files, "src/server.ts");
      const manifest = pick(files, "nimbus.extension.json");
      const withTools = deriveSpec({ server, manifest, tools: SHIM_TOOLS });
      const without = deriveSpec({ server, manifest });
      expect(withTools).toEqual(without);
      // Non-vacuity: two identical failures would also be equal.
      expect(without.ok).toBe(true);
    });

    it("feeds tools.ts to the tool recognizers, deriving the pair end-to-end", () => {
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools: SHIM_TOOLS });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      // The tool itself, not merely `ok` — the registration lives in the OTHER file, so its
      // presence is the whole claim being made.
      expect((result.spec["tools"] as { name: string }[]).map((t) => t.name)).toEqual([
        "zzshim_list",
      ]);
    });

    it("blocks a registration whose fetch helper is nowhere, in tools.ts", () => {
      // With no helper recognized `recognizeTools` refuses before claiming anything, so the
      // registration reaches the totality rule as its own blocker — in the file it is in.
      const tools = toolsAround([
        '  reg("zzshim_list", "List things.", {}, async () => ({ ok: true }));',
      ]);
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["call:reg"]);
      expect(result.blockers[0]?.file).toBe("src/tools.ts");
    });

    it("blocks on a statement inside the register function that is not a registration", () => {
      // recognizeTools SKIPS a statement that is not a reg() call; the register function's body is
      // spliced into what the totality rule walks, so this hoisted const is still verified.
      const tools = SHIM_TOOLS.replace(
        "export function registerZzshimTools(reg: ZodToolRegistrar): void {",
        [
          "export function registerZzshimTools(reg: ZodToolRegistrar): void {",
          '  const prefix = "/v1";',
        ].join("\n"),
      );
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      const [blocker] = result.blockers;
      expect(blocker?.file).toBe("src/tools.ts");
      expect(blocker?.detail).toContain('const prefix = "/v1"');
    });

    it("blocks on a helper tools.ts declares, and says which file it is in", () => {
      // Claiming is NOT transitive: a helper called from a claimed registration is still unclaimed.
      const tools = toolsAround(
        ['  reg("zzshim_list", "List things.", {}, async () => ({ ok: shorten("xyz") }));'],
        ["function shorten(s: string) { return s.slice(0, 5); }"],
      );
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools });

      expect(result.ok).toBe(false);
      const blocker = (result as { blockers: Blocker[] }).blockers.find((b) =>
        b.kind.startsWith("function:"),
      );
      expect(blocker).toBeDefined();
      expect(blocker!.file).toBe("src/tools.ts");
      // Content, not merely presence: a blocker built against the WRONG source still has a
      // non-empty detail, which is what would let a byte-offset bug survive this test.
      expect(blocker!.detail).toContain("function shorten");
    });

    it("blocks on an import tools.ts makes, rather than treating an external one as free", () => {
      const tools = toolsAround(
        [
          '  reg("zzshim_list", "List things.", {}, async () => ({ ok: readFileSync !== undefined }));',
        ],
        ['import { readFileSync } from "node:fs";'],
      );
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools });
      expect(result.ok).toBe(false);
      expect(
        (result as { blockers: Blocker[] }).blockers.some((b) => b.file === "src/tools.ts"),
      ).toBe(true);
    });

    it("says tools.ts was read and refused when the register function is arrow-bound", () => {
      const arrow = "export const registerZzshimTools = (reg: ZodToolRegistrar) => {};\n";
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools: arrow });
      const [blocker] = (result as { blockers: Blocker[] }).blockers;

      expect(blocker!.kind).toBe("frame:registrar-not-a-declaration");
      expect(blocker!.detail).toContain("read and refused");
      expect(blocker!.detail).not.toContain("not supplied");
    });

    it("says tools.ts was not supplied when it was not, rather than that it was refused", () => {
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST });
      const [blocker] = (result as { blockers: Blocker[] }).blockers;
      expect(blocker!.kind).toBe("missing-file:src/tools.ts");
      expect(blocker!.detail).toContain("not supplied");
    });

    it("blocks when the exported tool names disagree with the registrations", () => {
      const tools = SHIM_TOOLS.replace('["zzshim_list"]', '["zzshim_other"]');
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["frame:tool-names-mismatch"]);
    });

    it("refuses a tools.ts with no exported tool names", () => {
      const tools = SHIM_TOOLS.replace(
        'export const ZZSHIM_TOOL_NAMES = ["zzshim_list"] as const;',
        "",
      );
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["frame:no-tool-names"]);
    });

    it("reports an unparseable tools.ts as a blocker rather than throwing", () => {
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools: "const = ;" });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers[0]?.kind).toBe("parse-error:src/tools.ts");
    });
  });
});
