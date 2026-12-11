import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import {
  initParser,
  parseModule,
  parserAvailable,
  parserUnavailableReason,
  resetParserForTests,
} from "../../src/derive/ast.ts";

// Reset on both sides: bun runs many test files in one process, and every other file expects the
// real parser loaded.
beforeEach(() => {
  resetParserForTests();
});

afterEach(async () => {
  resetParserForTests();
  await initParser();
});

describe("initParser when the parser cannot load", () => {
  it("reports an absent parser, and parseModule throws that reason", async () => {
    await initParser(() =>
      Promise.reject(
        Object.assign(new Error("not found"), {
          code: "ERR_MODULE_NOT_FOUND",
          specifier: "@babel/parser",
        }),
      ),
    );
    expect(parserAvailable()).toBe(false);
    const reason = parserUnavailableReason();
    expect(reason).toContain("bun add @babel/parser");
    expect(() => parseModule("const a = 1;\n")).toThrow(reason as string);
  });

  it("reports a broken install with the underlying error", async () => {
    await initParser(() => Promise.reject(new Error("wasm exploded")));
    expect(parserAvailable()).toBe(false);
    expect(parserUnavailableReason()).toContain("installed but failed to load");
    expect(parserUnavailableReason()).toContain("wasm exploded");
  });

  it("names initParser when called before init", () => {
    expect(() => parseModule("x")).toThrow(/initParser/);
  });
});
