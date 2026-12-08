import { beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initParser } from "../../src/derive/ast.ts";
import { deriveSpec } from "../../src/derive/index.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import { parseSpec } from "../../src/spec.ts";
import { displayPath } from "../../src/types.ts";

/**
 * Enum arguments, a query `map` over them, and a `pathWhen` guard carrying its own query, read
 * back from THIS repository's emitted output. The round trip already proves the pristine output
 * derives (`bitrise`: a numeric map under a base const; `zzcond`: an all-string map and an
 * unmapped enum under a literal base). These are the near-misses: each mutates one byte-level
 * choice the emitter makes and requires the deriver to refuse rather than recover a spec that
 * would re-emit something else.
 */

beforeAll(async () => {
  await initFormatter();
  await initParser();
});

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(
    readFileSync(join(import.meta.dir, "..", "..", "fixtures", `${name}.spec.json`), "utf8"),
  );
}

function emitSpec(raw: unknown): Map<string, string> {
  return new Map(formatAll(generate(parseSpec(raw))).map((f) => [displayPath(f.path), f.content]));
}

/**
 * A fixture's output. `<name>+hand` is that fixture with `fetchHelper.handWritten`, so a row can
 * reach the hand-written helpers' `new URL` query run, which a servers-target spec otherwise
 * replaces with the shared client's `URLSearchParams` one.
 */
function emitted(name: string): Map<string, string> {
  const [base, hand] = name.split("+");
  const spec = fixture(base!);
  if (hand === "hand") {
    spec["fetchHelper"] = { ...(spec["fetchHelper"] as object), handWritten: true };
  }
  return emitSpec(spec);
}

function derive(files: Map<string, string>) {
  return deriveSpec({
    server: files.get("src/server.ts")!,
    manifest: files.get("nimbus.extension.json")!,
    tools: files.get("src/tools.ts"),
    filter: files.get("src/search-filter.ts"),
  });
}

/** One targeted change to src/tools.ts, failing loudly if the pattern no longer matches. */
function mutated(fixture: string, from: string, to: string): Map<string, string> {
  const files = emitted(fixture);
  const tools = files.get("src/tools.ts")!;
  expect(tools).toContain(from);
  files.set("src/tools.ts", tools.replace(from, to));
  return files;
}

describe("enum arguments and query maps, read back", () => {
  it("recovers values, the map and the guard's own query", () => {
    const result = derive(emitted("zzcond"));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const tools = result.spec["tools"] as Record<string, unknown>[];
    const list = tools.find((t) => t["name"] === "zzcond_list")!;
    expect(list["args"]).toEqual({
      appId: { type: "string", min: 1, optional: true },
      state: { type: "string", optional: true, values: ["open", "closed"] },
    });
    expect(list["query"]).toEqual([
      { name: "state", arg: "state", omitWhen: "absent", map: { open: "o", closed: "c" } },
    ]);
    expect(list["pathWhen"]).toEqual([
      {
        absent: "appId",
        path: "/builds",
        query: [{ name: "state", arg: "state", omitWhen: "absent" }],
      },
    ]);
  });

  it("re-emits a ladder that mixes a plain guard with a query guard", () => {
    // The plain guard has no base prefix to take off while its neighbour does — the one ladder
    // shape no fixture has, since each fixture's ladder is all of one kind.
    const spec = fixture("zzcond");
    const tools = spec["tools"] as Record<string, unknown>[];
    tools[1] = {
      ...tools[1],
      pathWhen: [{ absent: "owner", path: "/builds" }, ...(tools[1]!["pathWhen"] as unknown[])],
      args: {
        ...(tools[1]!["args"] as Record<string, unknown>),
        owner: { type: "string", optional: true },
      },
    };
    const files = emitSpec(spec);
    const result = derive(files);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(emitSpec(result.spec)).toEqual(files);
  });

  it.each([
    [
      "a guard's query URL on a base other than the fetch helper's",
      "zzcond+hand",
      "new URL(`https://api.zzcond.test/builds`)",
      "new URL(`https://api.elsewhere.test/builds`)",
    ],
    [
      "a map table in an order other than the arg's values",
      "zzcond",
      '{ open: "o", closed: "c" }[p.state]',
      '{ closed: "c", open: "o" }[p.state]',
    ],
    [
      "String(...) around an all-string map, which the emitter never writes",
      "zzcond+hand",
      'u.searchParams.set("state", { open: "o", closed: "c" }[p.state]);',
      'u.searchParams.set("state", String({ open: "o", closed: "c" }[p.state]));',
    ],
    [
      "String(...) around an all-string map in the shared client's search run",
      "zzcond",
      'search.set("state", { open: "o", closed: "c" }[p.state]);',
      'search.set("state", String({ open: "o", closed: "c" }[p.state]));',
    ],
    [
      "a numeric map without its String(...)",
      "bitrise",
      'String({ "not-finished": 0, successful: 1, failed: 2, aborted: 3 }[p.status])',
      '{ "not-finished": 0, successful: 1, failed: 2, aborted: 3 }[p.status]',
    ],
    [
      "a map missing one of the arg's values",
      "zzcond",
      '{ open: "o", closed: "c" }[p.state]',
      '{ open: "o" }[p.state]',
    ],
    [
      "an enum with a bound, which no spec can carry",
      "zzcond",
      'state: z.enum(["open", "closed"]).optional()',
      'state: z.enum(["open", "closed"]).min(1).optional()',
    ],
    [
      "a guard's query run that fetches something other than its path binding",
      "zzcond+hand",
      "const path = `${u}`;\n      return jsonResult(await zzcondGet(path));",
      "const path = `${u}`;\n      return jsonResult(await zzcondGet(`${u}`));",
    ],
    [
      "a guard's search run that fetches something other than its path binding",
      "zzcond",
      "return jsonResult(await zzcondGet(path));\n      }",
      'return jsonResult(await zzcondGet("/builds"));\n      }',
    ],
  ])("refuses %s", (_label, fixture, from, to) => {
    expect(derive(mutated(fixture, from, to)).ok).toBe(false);
  });
});
