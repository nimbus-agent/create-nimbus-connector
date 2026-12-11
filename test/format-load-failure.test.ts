import { describe, expect, it } from "bun:test";
import type { GeneratedFile } from "../src/types.ts";

// A fresh module instance per test (query-string import), because initFormatter() is idempotent
// and the shared instance has already loaded the real Biome.
async function freshFormat(tag: string): Promise<typeof import("../src/format.ts")> {
  return (await import(`../src/format.ts?${tag}`)) as typeof import("../src/format.ts");
}

const FILES: readonly GeneratedFile[] = [{ path: ["src", "a.ts"], content: "const   a=1\n" }];

describe("initFormatter when Biome cannot load", () => {
  it("degrades to unformatted output and reports an absent dependency", async () => {
    const fmt = await freshFormat("absent");
    await fmt.initFormatter(() =>
      Promise.reject(
        Object.assign(new Error("not found"), {
          code: "ERR_MODULE_NOT_FOUND",
          specifier: "@biomejs/js-api/nodejs",
        }),
      ),
    );
    expect(fmt.formatterAvailable()).toBe(false);
    expect(fmt.formatterUnavailableReason()).toContain("is not installed");
    expect(fmt.formatAll(FILES)).toEqual([{ path: ["src", "a.ts"], content: "const   a=1\n" }]);
  });

  it("reports a broken install with the underlying error", async () => {
    const fmt = await freshFormat("broken");
    await fmt.initFormatter(() => Promise.reject(new Error("wasm exploded")));
    expect(fmt.formatterUnavailableReason()).toContain("installed but failed to load");
    expect(fmt.formatterUnavailableReason()).toContain("wasm exploded");
  });

  it("throws a programming error when formatAll runs before initFormatter", async () => {
    const fmt = await freshFormat("uninitialised");
    expect(() => fmt.formatAll(FILES)).toThrow(/before initFormatter\(\) resolved/);
  });
});
