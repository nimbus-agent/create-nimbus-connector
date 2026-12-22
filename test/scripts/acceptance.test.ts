/**
 * The decisions `bun run acceptance --servers-root <path>` makes before it spawns anything: which
 * id each fixture is generated under, how the target's pinned connector count moves, which steps
 * its `check` script runs, and whether a generated connector's `<ID>_TOOL_NAMES` agrees with what
 * it registers. The driver (scripts/acceptance.ts) needs a nimbus-mcp-servers checkout and cannot
 * run here; everything it decides lives in scripts/_lib/acceptance-plan.ts, where these reach it.
 */

import { describe, expect, it } from "bun:test";
import {
  applyEdits,
  auditSkipReasons,
  checkSteps,
  countEditProblem,
  exportKeys,
  exportsOnlyAdded,
  parseAcceptanceArgs,
  planFixtures,
  refusedEdits,
  serversEligible,
  toolNamesMismatch,
  unexpectedChanges,
} from "../../scripts/_lib/acceptance-plan.ts";
import { type ConnectorSpec, parseSpec } from "../../src/spec.ts";

const fixture = async (name: string): Promise<ConnectorSpec> =>
  parseSpec(
    JSON.parse(await Bun.file(`${import.meta.dir}/../../fixtures/${name}.spec.json`).text()),
  );

describe("planFixtures", () => {
  it("refuses an empty fixture list, which would pass while checking nothing", () => {
    expect(() => planFixtures(new Set(), new Set(), [])).toThrow(/no fixtures/);
  });

  it("renames a fixture whose id is an existing connectors/<id> directory", async () => {
    const specs = [await fixture("newrelic"), await fixture("zzwrite")];
    const plan = planFixtures(new Set(["newrelic"]), new Set(), specs);
    expect(plan.map((p) => p.id)).toEqual(["newrelic-gen", "zzwrite"]);
    expect(plan[0]?.spec.name).toBe("newrelic-gen");
    expect(plan[0]?.spec.title).toBe("NewrelicGen");
    // The kept fixture is the spec it was given, untouched.
    expect(plan[1]?.spec).toEqual(specs[1] as ConnectorSpec);
  });

  it("renames on the export key alone, with no directory present", async () => {
    // A key with no directory is a half-removed connector; generating into it would collide on
    // the exports edit, which the CLI refuses without --force.
    const plan = planFixtures(new Set(), new Set(["./newrelic"]), [await fixture("newrelic")]);
    expect(plan.map((p) => p.id)).toEqual(["newrelic-gen"]);
  });

  it("keeps every fixture, in order, and never two with one id", async () => {
    const specs = [await fixture("zzwrite"), await fixture("newrelic"), await fixture("datadog")];
    const plan = planFixtures(new Set(["newrelic", "datadog"]), new Set(), specs);
    expect(plan.map((p) => p.id)).toEqual(["zzwrite", "newrelic-gen", "datadog-gen"]);
  });

  it("refuses when the renamed id collides too, rather than overwriting", async () => {
    const spec = await fixture("newrelic");
    expect(() => planFixtures(new Set(["newrelic", "newrelic-gen"]), new Set(), [spec])).toThrow(
      /newrelic-gen/,
    );
  });

  it("refuses two fixtures that plan to the same id", async () => {
    const spec = await fixture("zzwrite");
    expect(() => planFixtures(new Set(), new Set(), [spec, spec])).toThrow(/zzwrite/);
  });
});

describe("checkSteps", () => {
  const CHECK =
    "bun run lint && bun run typecheck && bun run audit:connector-consent && " +
    "bun run audit:tool-names && bun run test";

  it("reads the target's check script into its sub-scripts, in order", () => {
    expect(checkSteps({ scripts: { check: CHECK } })).toEqual([
      "lint",
      "typecheck",
      "audit:connector-consent",
      "audit:tool-names",
      "test",
    ]);
  });

  it("refuses a check script it cannot split into bun run steps", () => {
    expect(() => checkSteps({ scripts: { check: "bun run lint || true" } })).toThrow(/check/);
    expect(() => checkSteps({ scripts: { check: "bun run lint && tsc" } })).toThrow(/tsc/);
  });

  it("refuses a package.json with no check script", () => {
    expect(() => checkSteps({ scripts: {} })).toThrow(/check/);
    expect(() => checkSteps({})).toThrow(/check/);
    expect(() => checkSteps(null)).toThrow(/check/);
  });
});

describe("exportKeys", () => {
  it("returns the keys of exports", () => {
    expect([...exportKeys({ exports: { ".": "./x", "./newrelic": "./y" } })]).toEqual([
      ".",
      "./newrelic",
    ]);
  });

  it("refuses a package.json without an exports object", () => {
    expect(() => exportKeys({})).toThrow(/exports/);
    expect(() => exportKeys({ exports: "./x" })).toThrow(/exports/);
  });
});

describe("toolNamesMismatch", () => {
  it("passes a declared list equal to the registration order", () => {
    expect(toolNamesMismatch("zz", ["a", "b"], ["a", "b"])).toBeUndefined();
  });

  it("names the connector when the order or the set differs", () => {
    expect(toolNamesMismatch("zz", ["b", "a"], ["a", "b"])).toContain("zz");
    expect(toolNamesMismatch("zz", ["a"], ["a", "b"])).toContain("zz");
  });

  it("refuses a missing or non-string declaration, and an empty registration", () => {
    expect(toolNamesMismatch("zz", undefined, ["a"])).toContain("zz");
    expect(toolNamesMismatch("zz", [1], ["a"])).toContain("zz");
    expect(toolNamesMismatch("zz", [], [])).toContain("no tools");
  });
});

describe("auditSkipReasons", () => {
  const ok = 'export const ZZ_TOOL_NAMES = [\n  "zz_a",\n  "zz_b",\n] as const;\n';

  it("finds nothing for a one-per-line list and a letters-only register name", () => {
    expect(auditSkipReasons(ok, "ZZ_TOOL_NAMES", "registerZzTools")).toEqual([]);
  });

  it("flags a list collapsed onto one line", () => {
    const collapsed = 'export const ZZ_TOOL_NAMES = ["zz_a"] as const;\n';
    expect(auditSkipReasons(collapsed, "ZZ_TOOL_NAMES", "registerZzTools")).toHaveLength(1);
  });

  it("flags a register name with a digit", () => {
    expect(auditSkipReasons(ok, "ZZ_TOOL_NAMES", "registerZz2Tools")).toHaveLength(1);
  });

  it("flags a missing declaration", () => {
    expect(auditSkipReasons("", "ZZ_TOOL_NAMES", "registerZzTools")).toHaveLength(1);
  });
});

describe("parseAcceptanceArgs", () => {
  it("reads --servers-root", () => {
    expect(parseAcceptanceArgs(["--servers-root", "/s"])).toEqual({ serversRoot: "/s" });
  });

  it("leaves it undefined when absent, so the driver can exit 2 with usage", () => {
    expect(parseAcceptanceArgs([]).serversRoot).toBeUndefined();
  });

  it("refuses a positional root, the old command shape", () => {
    expect(() => parseAcceptanceArgs(["/old/nimbus"])).toThrow(/--servers-root/);
  });

  it("refuses --nimbus-root, which this gate no longer takes", () => {
    expect(() => parseAcceptanceArgs(["--nimbus-root", "/n"])).toThrow(/--servers-root/);
  });
});

describe("applyEdits", () => {
  const files = new Map([["a.ts", "one\ntwo\n"]]);

  it("applies each edit in order, to text that occurs exactly once", () => {
    const out = applyEdits(files, [
      { file: "a.ts", old: "one", new: "uno" },
      { file: "a.ts", old: "uno\ntwo", new: "uno\ndos" },
    ]);
    expect(out.get("a.ts")).toBe("uno\ndos\n");
    // The input map is not mutated: the gate computes expected contents from the source snapshot.
    expect(files.get("a.ts")).toBe("one\ntwo\n");
  });

  it("refuses an edit whose old text is absent, repeated, or in a file it does not have", () => {
    expect(() => applyEdits(files, [{ file: "a.ts", old: "three", new: "x" }])).toThrow(/a.ts/);
    const twice = new Map([["a.ts", "x x"]]);
    expect(() => applyEdits(twice, [{ file: "a.ts", old: "x", new: "y" }])).toThrow(/2/);
    expect(() => applyEdits(files, [{ file: "b.ts", old: "one", new: "x" }])).toThrow(/b.ts/);
  });
});

describe("unexpectedChanges", () => {
  const before = new Map([
    ["package.json", "p0"],
    ["scripts/connector-gates.test.ts", "g0"],
    ["shared/x.ts", "s0"],
    ["connectors/real/src/server.ts", "r0"],
  ]);
  const ok = new Map([
    ["package.json", "p1"],
    ["scripts/connector-gates.test.ts", "g1"],
    ["shared/x.ts", "s0"],
    ["connectors/real/src/server.ts", "r0"],
    ["connectors/zzwrite/src/server.ts", "z"],
  ]);
  const expected = new Map([["scripts/connector-gates.test.ts", "g1"]]);
  const args = { generated: ["zzwrite"], expected };

  it("allows the generated connectors, the printed edits and package.json", () => {
    expect(unexpectedChanges(before, ok, args)).toEqual([]);
  });

  it("names a file changed outside them", () => {
    const touched = new Map(ok).set("shared/x.ts", "s1");
    expect(unexpectedChanges(before, touched, args)).toEqual(["shared/x.ts changed"]);
  });

  it("names a file added or removed outside them", () => {
    const added = new Map(ok).set("scripts/new.ts", "n");
    expect(unexpectedChanges(before, added, args)).toEqual(["scripts/new.ts added"]);
    const removed = new Map(ok);
    removed.delete("connectors/real/src/server.ts");
    expect(unexpectedChanges(before, removed, args)).toEqual([
      "connectors/real/src/server.ts removed",
    ]);
  });

  it("names a printed-step file whose content is not what the printed edits produce", () => {
    const off = new Map(ok).set("scripts/connector-gates.test.ts", "g2");
    expect(unexpectedChanges(before, off, args)).toEqual([
      "scripts/connector-gates.test.ts is not its printed edits applied to the source",
    ]);
  });

  it("refuses a generated id whose directory already existed in the source", () => {
    const over = { generated: ["real"], expected };
    const after = new Map(ok).set("connectors/real/src/server.ts", "r1");
    expect(unexpectedChanges(before, after, over)).toContain(
      "connectors/real/src/server.ts existed in the source, inside a generated connector",
    );
  });
});

describe("exportsOnlyAdded", () => {
  const before = {
    name: "x",
    exports: { ".": "./a", "./real": "./connectors/real/src/server.ts" },
  };
  const after = {
    name: "x",
    exports: { ...before.exports, "./zz": "./connectors/zz/src/server.ts" },
  };

  it("accepts exactly the planned keys, pointing at their server.ts", () => {
    expect(exportsOnlyAdded(before, after, ["zz"])).toEqual([]);
  });

  it("names a missing, extra or misdirected key, and any other field that moved", () => {
    expect(exportsOnlyAdded(before, after, ["zz", "yy"])).toEqual([
      'exports "./yy" is not "./connectors/yy/src/server.ts"',
    ]);
    expect(exportsOnlyAdded(before, after, [])).toEqual(['exports gained "./zz"']);
    const moved = { ...after, exports: { ...after.exports, "./real": "./other.ts" } };
    expect(exportsOnlyAdded(before, moved, ["zz"])).toEqual(['exports "./real" changed']);
    expect(exportsOnlyAdded(before, { ...after, name: "y" }, ["zz"])).toEqual([
      "package.json changed outside exports",
    ]);
  });
});

describe("refusedEdits", () => {
  const count = {
    file: "scripts/connector-gates.test.ts",
    old: "expect(connectorDirs(ROOT)).toHaveLength(100)",
    new: "expect(connectorDirs(ROOT)).toHaveLength(101)",
  };
  const doc = {
    file: "docs/standalone-launcher.md",
    old: "all 100 are eligible",
    new: "all 101 are eligible",
  };
  const wrapped = {
    file: "docs/standalone-launcher.md",
    old: "other 48 have\nhad",
    new: "other 49 have\nhad",
  };
  const header = "export const WORK_WRITES: ConnectorWrites = {";
  const entry = "  zz: {\n    register: registerZzTools,\n    cases: [],\n  },";
  const insert = {
    file: "scripts/connector-write-scope/work.ts",
    old: header,
    new: `${header}\n${entry}`,
  };
  const imp = {
    file: "scripts/connector-write-scope/work.ts",
    old: 'import { registerVercelTools } from "../../connectors/vercel/src/tools.ts";',
    new:
      'import { registerVercelTools } from "../../connectors/vercel/src/tools.ts";\n' +
      'import { registerZzTools } from "../../connectors/zz/src/tools.ts";',
  };
  /** What next-steps computes for the spec — the gate recomputes it and passes it in. */
  const expected = [count, doc, insert, imp];

  it("accepts the edits next-steps computes, a hard-wrapped doc phrase included", () => {
    expect(refusedEdits([count, doc, insert, imp], expected)).toEqual([]);
    expect(refusedEdits([wrapped], [wrapped])).toEqual([]);
  });

  it("refuses an edit to any other file, so the CLI under test cannot sanction its own edit", () => {
    const foreign = { file: "scripts/check-connector-consent.ts", old: "a", new: "b" };
    expect(refusedEdits([foreign], expected)).toContain(
      "scripts/check-connector-consent.ts is not a file the CLI prints edits for",
    );
  });

  it("refuses a no-op edit", () => {
    expect(refusedEdits([{ ...count, new: count.old }], expected)).toContain(
      "scripts/connector-gates.test.ts: a no-op edit",
    );
  });

  it("refuses a count that moves by anything but one", () => {
    const jump = { ...count, new: "expect(connectorDirs(ROOT)).toHaveLength(102)" };
    expect(refusedEdits([jump], expected)).toContain(
      "scripts/connector-gates.test.ts: a count edit must raise 100 to 101",
    );
    const down = { ...doc, new: "all 99 are eligible" };
    expect(refusedEdits([down], expected)).toContain(
      "docs/standalone-launcher.md: a count edit must raise 100 to 101",
    );
  });

  it("refuses a count edit to a number next-steps does not print", () => {
    const other = {
      ...count,
      old: "expect(targetsFor(x)).toHaveLength(1)",
      new: "expect(targetsFor(x)).toHaveLength(2)",
    };
    expect(refusedEdits([other], expected)).toContain(
      'scripts/connector-gates.test.ts: "expect(targetsFor(x)).toHaveLength(1)" is not a count next-steps prints',
    );
    const sentence = { ...doc, old: "since 2024 eligible", new: "since 2025 eligible" };
    expect(refusedEdits([sentence], expected)).toContain(
      'docs/standalone-launcher.md: "since 2024 eligible" is not a count next-steps prints',
    );
  });

  it("refuses a count or doc edit that changes anything but its number", () => {
    const words = { ...doc, new: "all 101 are eligible, give or take" };
    expect(refusedEdits([words], expected)).toContain(
      "docs/standalone-launcher.md: a count edit must raise 100 to 101",
    );
  });

  const NOT_COMPUTED =
    "scripts/connector-write-scope/work.ts: not the edit next-steps computes for the spec";

  it("refuses a write-scope edit that deletes text", () => {
    expect(refusedEdits([{ ...insert, new: "> = {}" }], expected)).toContain(
      "scripts/connector-write-scope/work.ts: an edit to this file may only insert",
    );
  });

  it("refuses an insert carrying extra code, such as an it.skip", () => {
    const extra = { ...insert, new: `${insert.new}\nit.skip("x", () => {});` };
    expect(refusedEdits([extra], expected)).toContain(NOT_COMPUTED);
  });

  it("refuses the computed insert placed at another anchor", () => {
    const moved = { ...insert, old: "};", new: `};\n${entry}` };
    expect(refusedEdits([moved], expected)).toContain(NOT_COMPUTED);
  });

  it("refuses a replacement that keeps the old text but changes the text beside it", () => {
    const beside = {
      ...insert,
      new: `${header}\n${entry.replace("cases: []", "cases: [] as never")}`,
    };
    expect(refusedEdits([beside], expected)).toContain(NOT_COMPUTED);
  });

  it("refuses a count edit valid in shape that next-steps did not compute", () => {
    // A second "all <n> are eligible" bumped by one: the right pattern, the right +1, but not an
    // edit next-steps computed, so the CLI under test cannot add it.
    const second = { ...doc, old: "all 7 are eligible", new: "all 8 are eligible" };
    expect(refusedEdits([...expected, second], expected)).toEqual([
      "docs/standalone-launcher.md: not the edit next-steps computes for the spec",
    ]);
  });

  it("refuses output that leaves out an edit next-steps computes", () => {
    expect(refusedEdits([count, doc, imp], expected)).toContain(
      "scripts/connector-write-scope/work.ts: next-steps computes an edit the CLI did not print",
    );
  });
});

describe("countEditProblem", () => {
  it("raises the captured number in place, not an equal digit run before it", () => {
    // Synthetic: the same digits appear ahead of the captured group. Replacing the first
    // occurrence of "100" would raise the wrong one.
    const pattern = /^(?:\d+) items, all (\d+) are eligible$/;
    const e = {
      file: "docs/standalone-launcher.md",
      old: "100 items, all 100 are eligible",
      new: "100 items, all 101 are eligible",
    };
    expect(countEditProblem(e, [pattern])).toEqual([]);
    expect(countEditProblem({ ...e, new: "101 items, all 100 are eligible" }, [pattern])).toEqual([
      "docs/standalone-launcher.md: a count edit must raise 100 to 101",
    ]);
  });
});

describe("serversEligible", () => {
  it("drops zzhandshake by name, with the note the gate prints, and keeps every other fixture in order", async () => {
    const names = ["newrelic", "zzhandshake", "zzwrite"];
    const fixtures = await Promise.all(
      names.map(async (name) => ({ name, spec: await fixture(name) })),
    );
    const { eligible, notes } = serversEligible(fixtures);
    expect(eligible.map((f) => f.name)).toEqual(["newrelic", "zzwrite"]);
    // The record passes through whole, so the raw spec stays paired with its parsed one.
    expect(eligible[0]).toBe(fixtures[0]!);
    expect(notes).toEqual([
      "zzhandshake: standalone-only (declares contractVersions), not generated into the servers checkout",
    ]);
  });

  it("prints no note when every fixture is eligible", async () => {
    const { eligible, notes } = serversEligible([{ spec: await fixture("newrelic") }]);
    expect(eligible).toHaveLength(1);
    expect(notes).toEqual([]);
  });

  it("refuses a run left with nothing, which would pass while checking nothing", async () => {
    const only = [{ spec: await fixture("zzhandshake") }];
    expect(() => serversEligible(only)).toThrow(/no servers-eligible fixtures/);
  });

  it("is the only fixture the gate drops: exactly zzhandshake declares contractVersions", async () => {
    const { readdirSync } = await import("node:fs");
    const all = readdirSync(`${import.meta.dir}/../../fixtures`)
      .filter((f) => f.endsWith(".spec.json"))
      .map((f) => f.replace(".spec.json", ""));
    const specs = await Promise.all(all.map(async (name) => ({ name, spec: await fixture(name) })));
    const kept = new Set(serversEligible(specs).eligible.map((f) => f.name));
    expect(all.filter((n) => !kept.has(n))).toEqual(["zzhandshake"]);
  });
});
