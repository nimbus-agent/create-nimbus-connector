import { describe, expect, it } from "bun:test";

// A fresh module instance per test (query-string import), because initParser() is idempotent and
// the shared instance has already loaded the real parser.
async function freshAst(tag: string): Promise<typeof import("../../src/derive/ast.ts")> {
  return (await import(
    `../../src/derive/ast.ts?${tag}`
  )) as typeof import("../../src/derive/ast.ts");
}

describe("initParser when the parser cannot load", () => {
  it("reports an absent parser, and parseModule throws that reason", async () => {
    const ast = await freshAst("absent");
    await ast.initParser(() =>
      Promise.reject(
        Object.assign(new Error("not found"), {
          code: "ERR_MODULE_NOT_FOUND",
          specifier: "@babel/parser",
        }),
      ),
    );
    expect(ast.parserAvailable()).toBe(false);
    const reason = ast.parserUnavailableReason();
    expect(reason).toContain("bun add @babel/parser");
    expect(() => ast.parseModule("const a = 1;\n")).toThrow(reason as string);
  });

  it("reports a broken install with the underlying error", async () => {
    const ast = await freshAst("broken");
    await ast.initParser(() => Promise.reject(new Error("wasm exploded")));
    expect(ast.parserAvailable()).toBe(false);
    expect(ast.parserUnavailableReason()).toContain("installed but failed to load");
    expect(ast.parserUnavailableReason()).toContain("wasm exploded");
  });

  it("names initParser when called before init", async () => {
    const ast = await freshAst("uninitialised");
    expect(() => ast.parseModule("x")).toThrow(/initParser/);
  });
});
