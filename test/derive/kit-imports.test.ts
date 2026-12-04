/**
 * `expectedKitImports` reads a RAW spec, where an absent `effect` means a read and an absent
 * `impl` means a rest tool. Those are `parseSpec`'s defaults, restated in the deriver because the
 * deriver's spec has not been parsed yet. This pins them to `parseSpec` itself, so changing a
 * default there fails here instead of silently changing which imports the deriver expects.
 */
import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expectedKitImports } from "../../src/derive/server/kit-imports.ts";
import { parseSpec } from "../../src/spec.ts";

const base = {
  name: "kitdefaults",
  displayName: "Kit Defaults",
  description: "Kit defaults connector.",
  serviceLabel: "Kit Defaults",
  style: "hand-rolled",
  network: ["api.example.com"],
  env: [{ vars: ["KIT_TOKEN"], local: "authHeader", bindings: ["t"], auth: "bearer" }],
  fetchHelper: { local: "kitGet", base: "https://api.example.com", headers: "authHeader" },
  tools: [{ name: "kitdefaults_item_list", description: "List items.", path: "/v1/items" }],
};

describe("expectedKitImports reads a raw spec the way parseSpec defaults it", () => {
  it("parseSpec defaults a tool to a read, rest tool", () => {
    const tool = parseSpec(base).tools[0];
    expect(tool?.effect).toBe("read");
    expect(tool?.impl).toBe("rest");
  });

  it("gives an undefined effect and impl the same imports as the parsed defaults", () => {
    const parsed = parseSpec(base);
    const raw = expectedKitImports(base as never);
    const defaulted = expectedKitImports(parsed as never);
    expect([...raw]).toEqual([...defaulted]);
    // A rest tool imports the JSON-result alias; an unreadable default would drop it.
    const names = raw.get("../../../shared/mcp-tool-kit.ts")?.map((n) => n.local);
    expect(names).toContain("jsonResult");
  });

  // `isWrite(effect)` is only consulted when `writeScope` is set, so the default is exercised
  // only by a spec that has one: these carry a write tool beside a tool with NO `effect`. If an
  // undefined effect were counted as a write, `needsRead` would flip and the registrar imports
  // would differ from the parsed spec's.
  for (const fixture of ["zzwrite", "zzwriterest"]) {
    it(`reads an undefined effect as a read beside a write tool (${fixture})`, () => {
      const raw = JSON.parse(
        readFileSync(join(import.meta.dir, "..", "..", "fixtures", `${fixture}.spec.json`), "utf8"),
      );
      expect(raw.writeScope).toBeDefined();
      expect(raw.tools.some((t: { effect?: string }) => t.effect === undefined)).toBe(true);
      expect(raw.tools.some((t: { effect?: string }) => t.effect === "write")).toBe(true);
      const parsed = parseSpec(raw);
      expect([...expectedKitImports(raw as never)]).toEqual([
        ...expectedKitImports(parsed as never),
      ]);
    });
  }
});
