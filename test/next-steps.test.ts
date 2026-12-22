/**
 * The target-side steps the CLI prints after generating into a nimbus-mcp-servers checkout, and
 * the parser `bun run acceptance` applies them with. "Proven to work" means an author who follows
 * the printed steps gets a green `bun run check`; these tests pin that every step is computed from
 * the SPEC and the checkout (never from generated code), that a step which cannot be computed
 * precisely is printed as manual rather than guessed, and that render and parse agree.
 */

import { beforeAll, describe, expect, it } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { initFormatter } from "../src/format.ts";
import {
  biomeFormatTs,
  bumpConnectorCount,
  CLI_BACKED_LIST,
  CLI_GUARDS_TEST,
  countEditPatterns,
  GATES_TEST,
  genericNextSteps,
  INSERT_ONLY_FILES,
  LAUNCHER_DOC,
  parseNextSteps,
  planNextSteps,
  renderNextSteps,
  WRITE_SCOPE_DIR,
  WRITE_SCOPE_TABLE,
} from "../src/next-steps.ts";
import { type ConnectorSpec, parseSpec } from "../src/spec.ts";

const fixture = (name: string): ConnectorSpec =>
  parseSpec(
    JSON.parse(readFileSync(join(import.meta.dir, "..", "fixtures", `${name}.spec.json`), "utf8")),
  );

const GATES = [
  '  test("sees them", () => {',
  "    expect(connectorDirs(ROOT)).toHaveLength(100);",
  "    expect(targetsFor(x)).toHaveLength(1);",
  "  });",
  "",
].join("\n");

const DOC = [
  "Today **all 100 are eligible** — 52 declare no mutating tools, and the other 48 have had",
  "their writes routed through the consent kit.",
  "",
].join("\n");

const WRITE_SCOPE = [
  "/** Mail, calendar, documents, chat and issue connectors. */",
  "",
  'import { registerAppleTools } from "../../connectors/apple/src/tools.ts";',
  'import { registerTeamsTools } from "../../connectors/teams/src/tools.ts";',
  'import { type ConnectorWrites, UNREACHABLE } from "./write-case.ts";',
  "",
  "export const WORK_WRITES: ConnectorWrites = {",
  "  apple: {",
  "    register: registerAppleTools,",
  "    cases: [],",
  "  },",
  "};",
  "",
].join("\n");

/** Stand-ins for the two CLI lists: the declaration lines next-steps anchors on, and entries. */
const TOOL_CONTRACT = [
  "export const CLI_BACKED = new Map<string, readonly string[]>([",
  '  ["alpha", ["alphactl"]],',
  "]);",
  "",
].join("\n");
const CLI_GUARDS = ["const EXPECTED_SPAWNING = [", '  "alpha",', '  "zzz",', "];", ""].join("\n");

const FILES: Record<string, string> = {
  [GATES_TEST]: GATES,
  [LAUNCHER_DOC]: DOC,
  [WRITE_SCOPE_TABLE]: WRITE_SCOPE,
  [CLI_BACKED_LIST]: TOOL_CONTRACT,
  [CLI_GUARDS_TEST]: CLI_GUARDS,
};
const read = (rel: string): string | undefined => FILES[rel];
const identity = (s: string): string => s;

/** Apply edits as the gate does: each old text must occur exactly once, in order. */
function apply(files: Record<string, string>, edits: ReturnType<typeof planNextSteps>["edits"]) {
  const out = { ...files };
  for (const e of edits) {
    const text = out[e.file] as string;
    expect(text.split(e.old)).toHaveLength(2);
    out[e.file] = text.replace(e.old, e.new);
  }
  return out;
}

describe("bumpConnectorCount", () => {
  it("raises the connector-directory count and leaves every other length alone", () => {
    const out = bumpConnectorCount(GATES, 18);
    expect(out).toContain("expect(connectorDirs(ROOT)).toHaveLength(118);");
    expect(out).toContain("expect(targetsFor(x)).toHaveLength(1);");
    expect(out.replace("118", "100")).toBe(GATES);
  });

  it("throws when the count expression is absent", () => {
    expect(() => bumpConnectorCount("expect(targetsFor(x)).toHaveLength(1);", 1)).toThrow(
      /connectorDirs\(ROOT\)/,
    );
  });

  it("throws when the count expression appears twice", () => {
    const twice = `${GATES}    expect(connectorDirs(ROOT)).toHaveLength(100);\n`;
    expect(() => bumpConnectorCount(twice, 1)).toThrow(/found 2/);
  });
});

describe("planNextSteps for a read-only connector", () => {
  const plan = planNextSteps(fixture("zzreadonly"), read, identity);

  it("bumps the count by one and the total and no-writes counts in the launcher doc", () => {
    expect(plan.manual).toEqual([]);
    const after = apply(FILES, plan.edits);
    expect(after[GATES_TEST]).toContain("toHaveLength(101)");
    expect(after[LAUNCHER_DOC]).toContain("all 101 are eligible");
    expect(after[LAUNCHER_DOC]).toContain("53 declare no mutating tools");
    expect(after[LAUNCHER_DOC]).toContain("other 48 have had");
  });

  it("does not touch the write-scope table", () => {
    expect(plan.edits.map((e) => e.file)).not.toContain(WRITE_SCOPE_TABLE);
  });
});

describe("planNextSteps for a cli connector", () => {
  const plan = planNextSteps(fixture("zzcli"), read, identity);
  const after = apply(FILES, plan.edits);

  it("lists it in CLI_BACKED with the binary its command line starts with", async () => {
    expect(plan.manual).toEqual([]);
    // Compiled and loaded, not searched: a substring would also match a commented-out entry.
    const dir = mkdtempSync(join(tmpdir(), "cnc-next-steps-"));
    try {
      const file = join(dir, "contract.ts");
      writeFileSync(file, after[CLI_BACKED_LIST] as string);
      const { CLI_BACKED } = (await import(file)) as { CLI_BACKED: Map<string, string[]> };
      expect([...CLI_BACKED]).toEqual([
        ["zzcli", ["zzctl"]],
        ["alpha", ["alphactl"]],
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("lists it in EXPECTED_SPAWNING in sorted position", () => {
    expect(after[CLI_GUARDS_TEST]).toBe(
      ["const EXPECTED_SPAWNING = [", '  "alpha",', '  "zzcli",', '  "zzz",', "];", ""].join("\n"),
    );
  });

  it("only inserts, so the gate can hold the edit to exactly what it computes", () => {
    const inserts = plan.edits.filter((x) => INSERT_ONLY_FILES.includes(x.file));
    expect(inserts.length).toBeGreaterThan(0);
    for (const e of inserts) {
      expect(e.new.includes(e.old)).toBe(true);
    }
  });

  it("prints a manual step, never a guess, when a list is not in the shape it reads", () => {
    const broken: Record<string, string> = {
      ...FILES,
      [CLI_GUARDS_TEST]: "const EXPECTED_SPAWNING = [...OTHERS];\n",
    };
    const p = planNextSteps(fixture("zzcli"), (rel) => broken[rel], identity);
    expect(p.manual).toEqual([
      `${CLI_GUARDS_TEST}: add "zzcli" to EXPECTED_SPAWNING in sorted position.`,
    ]);
    const missing = planNextSteps(
      fixture("zzcli"),
      (rel) => (rel === CLI_BACKED_LIST ? undefined : FILES[rel]),
      identity,
    );
    expect(missing.manual).toEqual([`${CLI_BACKED_LIST}: add ["zzcli", ["zzctl"]] to CLI_BACKED.`]);
  });

  it("prints neither edit for a connector with no cli tools", () => {
    const files = planNextSteps(fixture("zzreadonly"), read, identity).edits.map((e) => e.file);
    expect(files).not.toContain(CLI_BACKED_LIST);
    expect(files).not.toContain(CLI_GUARDS_TEST);
  });
});

describe("planNextSteps for a write connector", () => {
  const spec = fixture("zzwrite");
  const plan = planNextSteps(spec, read, identity);
  const after = apply(FILES, plan.edits);

  it("counts it as hardened, not as no-writes", () => {
    expect(plan.manual).toEqual([]);
    expect(after[LAUNCHER_DOC]).toContain("52 declare no mutating tools");
    expect(after[LAUNCHER_DOC]).toContain("other 49 have had");
  });

  it("imports the register function in sorted position among the connector imports", () => {
    const imports = (after[WRITE_SCOPE_TABLE] as string)
      .split("\n")
      .filter((l) => l.startsWith("import "));
    expect(imports).toEqual([
      'import { registerAppleTools } from "../../connectors/apple/src/tools.ts";',
      'import { registerTeamsTools } from "../../connectors/teams/src/tools.ts";',
      'import { registerZzwriteTools } from "../../connectors/zzwrite/src/tools.ts";',
      'import { type ConnectorWrites, UNREACHABLE } from "./write-case.ts";',
    ]);
  });

  it("adds a WORK_WRITES entry with one case per write tool, from the spec's own fields", () => {
    const text = after[WRITE_SCOPE_TABLE] as string;
    expect(text).toContain("  zzwrite: {\n    register: registerZzwriteTools,");
    expect(text).toContain(
      '["zzwrite_item_create", "item.create", { scope: "scope-z" }, "item:scope-z"]',
      // The value names the arg it fills, so a reader of the table sees where it came from.
    );
    expect(text).toContain(
      '["zzwrite_item_delete", "item.delete", { itemId: "itemId-z" }, "item:itemId-z"]',
    );
    // The read tool has no case: only write tools are gated by scope.
    expect(text).not.toContain("zzwrite_item_list");
  });

  it("inserts before an import that sorts after it, not only at the end", () => {
    const early = { ...spec, name: "aaa", title: "Aaa" } as ConnectorSpec;
    const out = apply(FILES, planNextSteps(early, read, identity).edits)[
      WRITE_SCOPE_TABLE
    ] as string;
    const lines = out.split("\n");
    expect(
      lines.indexOf('import { registerAaaTools } from "../../connectors/aaa/src/tools.ts";'),
    ).toBe(
      lines.indexOf('import { registerAppleTools } from "../../connectors/apple/src/tools.ts";') -
        1,
    );
  });

  it("quotes a hyphenated id as the table key", () => {
    const hyphen = { ...spec, name: "zz-write", title: "ZzWrite" } as ConnectorSpec;
    const out = apply(FILES, planNextSteps(hyphen, read, identity).edits)[
      WRITE_SCOPE_TABLE
    ] as string;
    expect(out).toContain('  "zz-write": {');
  });

  it("hands the entry to the formatter, so the printed text is what Biome would write", () => {
    const seen: string[] = [];
    planNextSteps(spec, read, (s) => {
      seen.push(s);
      return s;
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toContain("zzwrite: {");
  });

  it("sizes the scope value to the arg's min and max", () => {
    const tools = spec.tools.map((t) =>
      t.name === "zzwrite_item_delete"
        ? { ...t, args: { itemId: { ...t.args.itemId, min: 10, max: 12 } } }
        : t,
    );
    const sized = { ...spec, tools } as ConnectorSpec;
    const out = apply(FILES, planNextSteps(sized, read, identity).edits)[WRITE_SCOPE_TABLE];
    expect(out).toContain('{ itemId: "itemId-zzz" }, "item:itemId-zzz"');
    const short = spec.tools.map((t) =>
      t.name === "zzwrite_item_delete"
        ? { ...t, args: { itemId: { ...t.args.itemId, max: 3 } } }
        : t,
    );
    const out2 = apply(
      FILES,
      planNextSteps({ ...spec, tools: short } as ConnectorSpec, read, identity).edits,
    )[WRITE_SCOPE_TABLE];
    expect(out2).toContain('{ itemId: "ite" }, "item:ite"');
  });
});

describe("a step that cannot be computed precisely is manual, never guessed", () => {
  it("names each file that is missing", () => {
    const plan = planNextSteps(fixture("zzwrite"), () => undefined, identity);
    expect(plan.edits).toEqual([]);
    const manual = plan.manual.join("\n");
    for (const f of [GATES_TEST, LAUNCHER_DOC, WRITE_SCOPE_TABLE]) expect(manual).toContain(f);
  });

  it("refuses an anchor that is not exactly once", () => {
    const twice: Record<string, string> = {
      ...FILES,
      [LAUNCHER_DOC]: `${DOC}${DOC}`,
      [GATES_TEST]: `${GATES}${GATES}`,
    };
    const plan = planNextSteps(fixture("zzreadonly"), (r) => twice[r], identity);
    expect(plan.edits).toEqual([]);
    // The count, and both launcher-doc phrases a read-only connector moves.
    expect(plan.manual).toHaveLength(3);
  });

  it("refuses a write-scope file with no WORK_WRITES table or no connector imports", () => {
    const noTable: Record<string, string> = {
      ...FILES,
      [WRITE_SCOPE_TABLE]:
        'import { registerAppleTools } from "../../connectors/apple/src/tools.ts";\n',
    };
    expect(planNextSteps(fixture("zzwrite"), (r) => noTable[r], identity).manual.join()).toContain(
      "no single WORK_WRITES table",
    );
    const noImports: Record<string, string> = {
      ...FILES,
      [WRITE_SCOPE_TABLE]: WRITE_SCOPE.replace(/^import .*connectors.*\n/gm, ""),
    };
    expect(
      planNextSteps(fixture("zzwrite"), (r) => noImports[r], identity).manual.join(),
    ).toContain("no ../../connectors import");
  });

  it("refuses a write tool with no scopeTarget or mutates to derive a case from", () => {
    const spec = fixture("zzwrite");
    const tools = spec.tools.map((t) => (t.effect === "read" ? t : { ...t, mutates: undefined }));
    const plan = planNextSteps({ ...spec, tools } as ConnectorSpec, read, identity);
    expect(plan.manual.join()).toContain(WRITE_SCOPE_TABLE);
  });
});

describe("render and parse", () => {
  it("round-trips every edit, and counts them in the header", () => {
    const plan = planNextSteps(fixture("zzwrite"), read, identity);
    const printed = renderNextSteps(plan);
    expect(printed).toContain(`next-step 1/${plan.edits.length}:`);
    const parsed = parseNextSteps(`Created x/\n${printed}\nmore output\n`);
    expect(parsed.edits).toEqual(
      plan.edits.map(({ file, old, new: n }) => ({ file, old, new: n })),
    );
    expect(parsed.manual).toEqual([]);
  });

  it("carries manual steps through, so the gate can refuse them", () => {
    const plan = planNextSteps(fixture("zzwrite"), () => undefined, identity);
    const parsed = parseNextSteps(renderNextSteps(plan));
    expect(parsed.manual).toHaveLength(plan.manual.length);
    expect(parsed.manual.length).toBeGreaterThan(0);
  });

  it("refuses output whose step numbering has a gap or an unterminated block", () => {
    const printed = renderNextSteps(planNextSteps(fixture("zzreadonly"), read, identity));
    const lines = printed.split("\n");
    const dropFirst = lines.filter((l) => !l.startsWith("next-step 1/")).join("\n");
    expect(() => parseNextSteps(dropFirst)).toThrow(/next-step/);
    expect(() => parseNextSteps(printed.replace(/--- end\s*$/, ""))).toThrow(/--- end/);
  });

  it("refuses output that stops before its declared step count", () => {
    const printed = renderNextSteps(planNextSteps(fixture("zzreadonly"), read, identity));
    const cut = printed.slice(0, printed.lastIndexOf("next-step "));
    expect(() => parseNextSteps(cut)).toThrow(/count/);
  });

  it("says the edits must be applied before another connector is generated", () => {
    // Each count is read from the checkout and raised by one, so two connectors generated before
    // either's edits are applied would both print the same new number.
    const printed = renderNextSteps(planNextSteps(fixture("zzreadonly"), read, identity));
    expect(printed).toContain("before generating another connector");
  });

  it("prints nothing to apply when there is nothing", () => {
    expect(parseNextSteps("Created x/\n")).toEqual({ edits: [], manual: [] });
  });
});

describe("genericNextSteps, with no checkout to compute from", () => {
  it("names every file, and the exact WORK_WRITES entry for a write connector", () => {
    const text = genericNextSteps(fixture("zzwrite"), identity).join("\n");
    for (const f of [GATES_TEST, LAUNCHER_DOC, WRITE_SCOPE_TABLE]) expect(text).toContain(f);
    expect(text).toContain("registerZzwriteTools");
    expect(text).toContain('"item:scope-z"');
    expect(text).toContain("other <n> have had");
  });

  it("leaves out the write-scope table for a read-only connector", () => {
    const text = genericNextSteps(fixture("zzreadonly"), identity).join("\n");
    expect(text).not.toContain(WRITE_SCOPE_TABLE);
    expect(text).toContain("<n> declare no mutating tools");
  });
});

describe("countEditPatterns, the shapes the gate checks a printed count edit against", () => {
  it("matches each count edit planNextSteps prints, old and new, whole", () => {
    const plan = planNextSteps(fixture("zzwrite"), read, identity);
    const counts = plan.edits.filter((e) => e.file !== WRITE_SCOPE_TABLE);
    expect(counts).toHaveLength(3);
    for (const e of counts) {
      const patterns = countEditPatterns().get(e.file) ?? [];
      expect(patterns.some((p) => p.test(e.old))).toBe(true);
      expect(patterns.some((p) => p.test(e.new))).toBe(true);
    }
  });

  it("matches the whole text only, never a count inside a longer line", () => {
    const [gates] = countEditPatterns().get(GATES_TEST) ?? [];
    expect(gates?.test("    expect(connectorDirs(ROOT)).toHaveLength(100);")).toBe(false);
  });
});

describe("biomeFormatTs", () => {
  beforeAll(async () => {
    await initFormatter();
  });

  it("formats a snippet as Biome would", () => {
    expect(biomeFormatTs("const   x={a:1}")).toBe("const x = { a: 1 };\n");
  });
});

describe("planNextSteps for a replacement", () => {
  // A --force regeneration of an existing connector adds none: every count edit and the WORK_WRITES
  // insert assume an added connector, so following them would raise counts with no new directory
  // and list the connector twice.
  for (const name of ["zzreadonly", "zzwrite"]) {
    it(`${name}: prints no edit, only the manual replacement step`, () => {
      const spec = fixture(name);
      const plan = planNextSteps(spec, read, identity, { replacing: true });
      expect(plan.edits).toEqual([]);
      expect(plan.manual).toHaveLength(1);
      expect(plan.manual[0]).toContain(`replacement: ${name} already existed`);
      expect(plan.manual[0]).toContain("counts");
      // The connector's entry may be in any of the four tables, so the step names their folder.
      expect(plan.manual[0]).toContain(WRITE_SCOPE_DIR);

      // Printed and parsed back as the gate reads it: no edit to apply, one manual step.
      const rendered = renderNextSteps(plan);
      expect(rendered).not.toContain("Apply them before generating another connector");
      expect(parseNextSteps(rendered)).toEqual({ edits: [], manual: plan.manual });
    });
  }

  // Whether the OLD connector spawned a CLI, and which binary, is not in the spec, so the step
  // names both CLI lists either way: kept in step with this binary, or emptied of the connector.
  it("asks a cli replacement to keep both CLI lists in step with its binary", () => {
    const [step] = planNextSteps(fixture("zzcli"), read, identity, { replacing: true }).manual;
    expect(step).toContain(`It spawns zzctl: make sure ${CLI_BACKED_LIST}'s CLI_BACKED`);
    expect(step).toContain('["zzctl"] (replacing the binary there if it changed)');
    expect(step).toContain(`${CLI_GUARDS_TEST}'s EXPECTED_SPAWNING lists it`);
  });

  it("asks a replacement that spawns nothing to remove any CLI entries it had", () => {
    const [step] = planNextSteps(fixture("zzreadonly"), read, identity, { replacing: true }).manual;
    expect(step).toContain(
      `It spawns no CLI: if it did before, remove its entries from ${CLI_BACKED_LIST}'s CLI_BACKED`,
    );
  });
});

describe("planNextSteps for a directory not named after the spec", () => {
  it("points the WORK_WRITES import at the directory the connector is really in", () => {
    const plan = planNextSteps(fixture("zzwrite"), read, identity, { dir: "elsewhere" });
    const after = apply(FILES, plan.edits)[WRITE_SCOPE_TABLE] as string;
    expect(after).toContain(
      'import { registerZzwriteTools } from "../../connectors/elsewhere/src/tools.ts";',
    );
  });

  it("keys the WORK_WRITES entry by the directory, which the checkout holds equal to connectorDirs", () => {
    const plan = planNextSteps(fixture("zzwrite"), read, identity, { dir: "elsewhere" });
    const after = apply(FILES, plan.edits)[WRITE_SCOPE_TABLE] as string;
    expect(after).toMatch(/^ {2}elsewhere: \{$/m);
    expect(after).not.toMatch(/^ {2}zzwrite: \{$/m);
  });
});
