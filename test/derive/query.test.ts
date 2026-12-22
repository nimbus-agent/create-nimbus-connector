import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../src/derive/ast.ts";
import { recognizeQueryBlock, recognizeQueryLines } from "../../src/derive/server/query.ts";
import { initFormatter } from "../../src/format.ts";
import {
  corrupt,
  emittedServer,
  HOISTED_BASE_SPEC,
  queryCall,
  queryLinesOf,
  SPEC,
  sectionOf,
} from "./query/query-specs.ts";

let PRISTINE: string;
let HOISTED_BASE: string;

beforeAll(async () => {
  await initFormatter();
  await initParser();
  PRISTINE = emittedServer(SPEC);
  HOISTED_BASE = emittedServer(HOISTED_BASE_SPEC);
});

describe("recognizeQueryLines", () => {
  it("recovers every entry renderQueryLines writes, in order", () => {
    const section = sectionOf(PRISTINE);
    expect(recognizeQueryLines(section.rest.slice(1, -1), "u", section.locals)).toEqual([
      { name: "q", arg: "q", wrapped: false },
      { name: "after", arg: "after", omitWhen: "absent", wrapped: false },
      { name: "filter", arg: "filter", omitWhen: "empty", wrapped: false },
      { name: "page", arg: "page", omitWhen: "absent", wrapped: true },
      { name: "limit", arg: "limit", wrapped: true },
    ]);
  });

  it("refuses searchParams.append — repeated keys, not the `set` the emitter writes", () => {
    const source = corrupt(PRISTINE, 'u.searchParams.set("q"', 'u.searchParams.append("q"');
    expect(
      recognizeQueryLines(queryLinesOf(source), "u", sectionOf(source).locals),
    ).toBeUndefined();
  });

  it("refuses a receiver other than the new URL const", () => {
    const source = corrupt(PRISTINE, 'u.searchParams.set("q"', 'other.searchParams.set("q"');
    expect(
      recognizeQueryLines(queryLinesOf(source), "u", sectionOf(source).locals),
    ).toBeUndefined();
  });

  it("refuses a guard of a third shape", () => {
    const source = corrupt(PRISTINE, "parsed.after !== undefined)", "parsed.after !== null)");
    expect(
      recognizeQueryLines(queryLinesOf(source), "u", sectionOf(source).locals),
    ).toBeUndefined();
  });

  it("refuses a guard naming a different value from the set call it wraps", () => {
    const source = corrupt(PRISTINE, "parsed.after !== undefined)", "parsed.page !== undefined)");
    expect(
      recognizeQueryLines(queryLinesOf(source), "u", sectionOf(source).locals),
    ).toBeUndefined();
  });
});

/** Mutations of PRISTINE that recognizeQueryBlock must refuse: name, the text to replace, its replacement. */
const REFUSED_BLOCKS: ReadonlyArray<readonly [string, string, string]> = [
  [
    "String(...) around a string-typed arg — a shape wrapsInString cannot write",
    'set("q", parsed.q)',
    'set("q", String(parsed.q))',
  ],
  [
    "a bare number-typed arg — wrapsInString always wraps one",
    'set("limit", String(limit))',
    'set("limit", limit)',
  ],
  [
    "the corpus's `u.toString()` tail — renderTool writes the template form",
    "return `${u}`;",
    "return u.toString();",
  ],
  [
    "the corpus's `${u.pathname}${u.search}` tail",
    "return `${u}`;",
    "return `${u.pathname}${u.search}`;",
  ],
];

describe("recognizeQueryBlock", () => {
  it("keeps a literal base on the recovered path, and hands back the whole leading quasi", () => {
    const { body, args } = queryCall(PRISTINE);
    const block = recognizeQueryBlock(body, args, "returns-url");
    expect(block?.path).toBe("https://api.zzqueryunit.test/v1/items");
    // The quasi is base + the path's first literal segment, fused — NOT the base, which is
    // exactly why the caller does the split. See BasePrefix.
    expect(block?.basePrefix).toEqual({
      kind: "literal",
      leadingQuasi: "https://api.zzqueryunit.test/v1/items",
    });
    expect(block?.query).toEqual([
      { name: "q", arg: "q" },
      { name: "after", arg: "after", omitWhen: "absent" },
      { name: "filter", arg: "filter", omitWhen: "empty" },
      { name: "page", arg: "page", omitWhen: "absent" },
      { name: "limit", arg: "limit" },
    ]);
  });

  it("drops a hoisted base const from the path and names it as the prefix", () => {
    const { body, args } = queryCall(HOISTED_BASE);
    const block = recognizeQueryBlock(body, args, "returns-url");
    expect(block?.path).toBe("/v1/items");
    expect(block?.basePrefix).toEqual({ kind: "const", name: "ZZ_BASE" });
  });

  it("recovers the hoist's own Gap A / Gap B metadata", () => {
    const { body, args } = queryCall(PRISTINE);
    expect(recognizeQueryBlock(body, args, "returns-url")?.hoistMeta.get("limit")).toEqual({
      local: "limit",
      default: 50,
    });
  });

  // One assertion over a table of mutations, in the shape the other refusal suites here use
  // (REFUSED_STUBS in tools-rest.test.ts, REFUSED_BODIES in body.test.ts). Each row still names
  // what it refuses and why, which is the part worth keeping; the three-line body is not.
  it.each(REFUSED_BLOCKS)("refuses %s", (_name, from, to) => {
    const { body, args } = queryCall(corrupt(PRISTINE, from, to));
    expect(recognizeQueryBlock(body, args, "returns-url")).toBeUndefined();
  });

  it("has rows to refuse", () => {
    // `it.each` over an empty table runs no test and reports no failure, so deleting rows from
    // REFUSED_BLOCKS quietly shrinks what this suite covers. The same guard test/gate-lists.test.ts
    // puts on `MATCHER_CASES`, for the same reason.
    expect(REFUSED_BLOCKS.length).toBeGreaterThan(3);
  });

  it("refuses a URL const under any name but `u`", () => {
    const renamed = corrupt(PRISTINE, "const u = new URL(", "const v = new URL(")
      .replaceAll("u.searchParams", "v.searchParams")
      .replace("return `${u}`;", "return `${v}`;");
    const { body, args } = queryCall(renamed);
    expect(recognizeQueryBlock(body, args, "returns-url")).toBeUndefined();
  });

  it("refuses a block with no query lines — renderTool would not have written the trio", () => {
    const source = corrupt(
      PRISTINE,
      /(const u = new URL\(`[^`]*`\);\n)[\s\S]*?(\s*return `\$\{u\}`;)/,
      "$1$2",
    );
    const { body, args } = queryCall(source);
    expect(recognizeQueryBlock(body, args, "returns-url")).toBeUndefined();
  });
});
