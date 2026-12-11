import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  formatAll,
  formatterAvailable,
  formatterUnavailableReason,
  initFormatter,
  resetFormatterForTests,
} from "../src/format.ts";
import type { GeneratedFile } from "../src/types.ts";

// Reset on both sides: bun runs many test files in one process, and every other file expects the
// real formatter loaded.
beforeEach(() => {
  resetFormatterForTests();
});

afterEach(async () => {
  resetFormatterForTests();
  await initFormatter();
});

const FILES: readonly GeneratedFile[] = [{ path: ["src", "a.ts"], content: "const   a=1\n" }];

describe("initFormatter when Biome cannot load", () => {
  it("degrades to unformatted output and reports an absent dependency", async () => {
    await initFormatter(() =>
      Promise.reject(
        Object.assign(new Error("not found"), {
          code: "ERR_MODULE_NOT_FOUND",
          specifier: "@biomejs/js-api/nodejs",
        }),
      ),
    );
    expect(formatterAvailable()).toBe(false);
    expect(formatterUnavailableReason()).toContain("is not installed");
    expect(formatAll(FILES)).toEqual([{ path: ["src", "a.ts"], content: "const   a=1\n" }]);
  });

  it("reports a broken install with the underlying error", async () => {
    await initFormatter(() => Promise.reject(new Error("wasm exploded")));
    expect(formatterUnavailableReason()).toContain("installed but failed to load");
    expect(formatterUnavailableReason()).toContain("wasm exploded");
  });

  it("throws a programming error when formatAll runs before initFormatter", () => {
    expect(() => formatAll(FILES)).toThrow(/before initFormatter\(\) resolved/);
  });
});
