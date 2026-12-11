import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseCliArgs } from "../src/cli-args.ts";
import {
  assertNimbusRoot,
  assertOutDirReplaceable,
  assertWiringTargetsAbsent,
  buildOutput,
  dryRunLines,
  type GenerationPlan,
  holdsFiles,
  noRootNote,
  parseSpecFile,
  planRootEdit,
  rangesNote,
  readRootPackage,
  readSpecFile,
  renderMisplacedSteps,
  renderTree,
  resolveOutDir,
  resolveWiringDir,
  unformattedNote,
  unregisteredSteps,
  wiringWrittenLines,
} from "../src/cli-plan.ts";
import { initFormatter } from "../src/format.ts";
import { NIMBUS_GATEWAY_MARKER, NIMBUS_GATEWAY_PACKAGE } from "../src/servers-root.ts";
import { parseSpec } from "../src/spec.ts";
import { tempDirs } from "./support/tmp.ts";

const tmp = tempDirs();
afterAll(tmp.cleanup);
// buildOutput formats, and formatAll throws before the formatter is initialised.
beforeAll(initFormatter);

const ROOT_PKG = [
  "{",
  '  "exports": {',
  '    "./alpha": "./connectors/alpha/src/server.ts"',
  "  }",
  "}",
  "",
].join("\n");

const SPEC = parseSpec(JSON.parse(await Bun.file("fixtures/zzreadonly.spec.json").text()));
const WIRED_SPEC = parseSpec({
  ...JSON.parse(await Bun.file("fixtures/zzreadonly.spec.json").text()),
  tools: [{ name: "zzreadonly_widget_list", description: "List widgets.", path: "/v1/widgets" }],
});

function opts(...argv: string[]) {
  return parseCliArgs(argv);
}

function checkout(): string {
  const root = tmp.make("cnc-plan-");
  mkdirSync(join(root, "shared"), { recursive: true });
  mkdirSync(join(root, "connectors"), { recursive: true });
  writeFileSync(join(root, "shared", "connector-server.ts"), "// marker\n", "utf8");
  writeFileSync(join(root, "package.json"), ROOT_PKG, "utf8");
  return root;
}

function plan(over: Partial<GenerationPlan> = {}): GenerationPlan {
  return {
    root: undefined,
    outDir: join("connectors", "zzreadonly"),
    dirExisted: false,
    ranges: undefined,
    rootEdit: undefined,
    wiringDir: undefined,
    ...over,
  };
}

describe("renderTree", () => {
  it("pads each path to a column and states the byte length, not the character count", () => {
    const out = renderTree([
      { path: ["src", "a.ts"], content: "abc" },
      { path: ["é.ts"], content: "é" },
    ]);
    expect(out).toBe(`  ${"src/a.ts".padEnd(28)} 3 bytes\n  ${"é.ts".padEnd(28)} 2 bytes`);
  });
});

describe("assertWiringTargetsAbsent", () => {
  it("refuses an existing target, and names the file and the way out", () => {
    const dir = tmp.make("cnc-wire-");
    writeFileSync(join(dir, "x-sync.ts"), "// hand-authored\n", "utf8");
    expect(() =>
      assertWiringTargetsAbsent(dir, [{ path: ["x-sync.ts"], content: "" }], false),
    ).toThrow(`${join(dir, "x-sync.ts")} already exists. --gateway-wiring refuses to overwrite`);
  });

  it("lets --force through, and lets an absent target through", () => {
    const dir = tmp.make("cnc-wire-");
    writeFileSync(join(dir, "x-sync.ts"), "// hand-authored\n", "utf8");
    const files = [{ path: ["x-sync.ts"], content: "" }];
    expect(() => assertWiringTargetsAbsent(dir, files, true)).not.toThrow();
    expect(() =>
      assertWiringTargetsAbsent(dir, [{ path: ["other.ts"], content: "" }], false),
    ).not.toThrow();
  });
});

describe("assertNimbusRoot", () => {
  it("returns a checkout that has both markers", () => {
    const root = tmp.make("cnc-nimbus-");
    mkdirSync(join(root, NIMBUS_GATEWAY_MARKER), { recursive: true });
    writeFileSync(join(root, NIMBUS_GATEWAY_PACKAGE), "{}\n", "utf8");
    expect(assertNimbusRoot(root)).toBe(root);
  });

  it("refuses a directory with only one marker", () => {
    const root = tmp.make("cnc-nimbus-");
    mkdirSync(join(root, NIMBUS_GATEWAY_MARKER), { recursive: true });
    expect(() => assertNimbusRoot(root)).toThrow("does not look like a Nimbus checkout");
  });

  it("resolveWiringDir is undefined without the flag and points under the gateway with it", () => {
    expect(resolveWiringDir(undefined)).toBeUndefined();
    const root = tmp.make("cnc-nimbus-");
    mkdirSync(join(root, NIMBUS_GATEWAY_MARKER), { recursive: true });
    writeFileSync(join(root, NIMBUS_GATEWAY_PACKAGE), "{}\n", "utf8");
    expect(resolveWiringDir(root)).toBe(join(root, "packages", "gateway", "src", "connectors"));
    expect(() => resolveWiringDir(tmp.make("cnc-nimbus-"))).toThrow("--gateway-wiring:");
  });
});

describe("reading a spec file", () => {
  it("names the flag and the file when it cannot be read", async () => {
    await expect(readSpecFile("nope-no-such.json")).rejects.toThrow(
      "--spec: cannot read nope-no-such.json. Check the path exists and is readable.",
    );
  });

  it("names the file when it is not JSON", async () => {
    const f = join(tmp.make("cnc-spec-"), "bad.json");
    writeFileSync(f, "{ not json", "utf8");
    await expect(readSpecFile(f)).rejects.toThrow(`--spec: ${f} is not valid JSON (`);
  });

  it("parses a valid spec, and appends the schema caveat when parseSpec refuses", async () => {
    const dir = tmp.make("cnc-spec-");
    const good = join(dir, "good.json");
    writeFileSync(good, await Bun.file("fixtures/zzreadonly.spec.json").text(), "utf8");
    expect((await parseSpecFile(good)).name).toBe("zzreadonly");

    const bad = join(dir, "bad.json");
    writeFileSync(bad, JSON.stringify({ name: "x" }), "utf8");
    await expect(parseSpecFile(bad)).rejects.toThrow(
      "The published JSON Schema checks STRUCTURE only",
    );
  });
});

describe("resolveOutDir", () => {
  it("prefers --out-dir, then the bare name for standalone, then the connectors directory", () => {
    expect(resolveOutDir(opts("x", "--out-dir", "o"), "x", "/r")).toBe("o");
    expect(resolveOutDir(opts("x", "--standalone"), "x", "/r")).toBe("x");
    expect(resolveOutDir(opts("x"), "x", undefined)).toBe(join("connectors", "x"));
    expect(resolveOutDir(opts("x"), "x", "/r")).toBe(join("/r", "connectors", "x"));
  });
});

describe("the output directory", () => {
  it("accepts an absent, empty or forced directory and refuses the rest", () => {
    const dir = tmp.make("cnc-out-");
    expect(() => assertOutDirReplaceable(join(dir, "absent"), false)).not.toThrow();
    expect(() => assertOutDirReplaceable(dir, false)).not.toThrow();
    writeFileSync(join(dir, "mine.ts"), "x", "utf8");
    expect(() => assertOutDirReplaceable(dir, false)).toThrow("already exists and is not empty");
    expect(() => assertOutDirReplaceable(dir, true)).not.toThrow();
    expect(() => assertOutDirReplaceable(join(dir, "mine.ts"), true)).toThrow(
      "exists and is not a directory. Nothing was written.",
    );
  });

  it("holdsFiles is true only for a non-empty directory", () => {
    const dir = tmp.make("cnc-out-");
    expect(holdsFiles(join(dir, "absent"))).toBe(false);
    expect(holdsFiles(dir)).toBe(false);
    writeFileSync(join(dir, "mine.ts"), "x", "utf8");
    expect(holdsFiles(dir)).toBe(true);
    expect(holdsFiles(join(dir, "mine.ts"))).toBe(false);
  });
});

describe("the root package.json", () => {
  it("reads it, and says nothing was written when it cannot", () => {
    const root = checkout();
    expect(readRootPackage(root)).toBe(ROOT_PKG);
    expect(() => readRootPackage(join(root, "connectors"))).toThrow(
      `${join(root, "connectors", "package.json")} could not be read (`,
    );
  });

  it("plans no edit without a checkout", () => {
    expect(planRootEdit(opts("x"), "x", undefined, "o")).toEqual({ edit: undefined });
  });

  it("plans the export when the output is the checkout's own connectors/<name>", () => {
    const root = checkout();
    const { edit, note } = planRootEdit(
      opts("beta"),
      "beta",
      { root, pkgText: ROOT_PKG },
      join(root, "connectors", "beta"),
    );
    expect(note).toBeUndefined();
    expect(edit?.line).toBe('"./beta": "./connectors/beta/src/server.ts"');
    expect(edit?.pkgPath).toBe(join(root, "package.json"));
    expect(edit?.replaced).toBe(false);
    const planned: unknown = JSON.parse(edit?.text ?? "");
    expect(planned).toEqual({
      exports: {
        "./alpha": "./connectors/alpha/src/server.ts",
        "./beta": "./connectors/beta/src/server.ts",
      },
    });
  });

  it("explains why it registered nothing when the output is somewhere else", () => {
    const root = checkout();
    const { edit, note } = planRootEdit(
      opts("beta"),
      "beta",
      { root, pkgText: ROOT_PKG },
      join(root, "elsewhere"),
    );
    expect(edit).toBeUndefined();
    expect(note).toBe(
      `note: ${join(root, "elsewhere")} is not ${join(root, "connectors", "beta")}, so the ` +
        `export in ${join(root, "package.json")} was not registered.`,
    );
  });

  it("refuses a duplicate key without --force and marks a forced one as a replacement", () => {
    const root = checkout();
    const target = join(root, "connectors", "alpha");
    expect(() => planRootEdit(opts("alpha"), "alpha", { root, pkgText: ROOT_PKG }, target)).toThrow(
      'exports "./alpha" already exists',
    );
    const forced = planRootEdit(
      opts("alpha", "--force"),
      "alpha",
      { root, pkgText: ROOT_PKG },
      target,
    );
    expect(forced.edit?.replaced).toBe(true);
  });

  it("rangesNote names the file and the three packages", () => {
    expect(rangesNote("/r")).toBe(
      `note: ${join("/r", "package.json")} does not declare all of @modelcontextprotocol/sdk, ` +
        "@nimbus-dev/sdk and zod under dependencies (or could not be parsed), so the pinned " +
        "default ranges are used and may not match the root's lockfile.",
    );
  });
});

describe("the notes about a run with no registered export", () => {
  it("noRootNote lists the generic steps behind a one-line reason", () => {
    const note = noRootNote(SPEC);
    expect(note.split("\n")[0]).toStartWith("note: no nimbus-mcp-servers checkout found");
    expect(note).toContain("\n  - ");
  });

  it("renderMisplacedSteps gives the exact steps for a directory under connectors/", () => {
    const root = checkout();
    const out = renderMisplacedSteps(SPEC, root, join(root, "connectors", "odd"), false);
    expect(out).toStartWith('Register "./odd": "./connectors/odd/src/server.ts"');
  });

  it("renderMisplacedSteps gives the generic steps anywhere else", () => {
    const root = checkout();
    const out = renderMisplacedSteps(SPEC, root, join(root, "elsewhere"), false);
    expect(out).toStartWith(`Once it is in ${join(root, "connectors")}, register it`);
  });

  it("unregisteredSteps is silent for standalone, the no-root note, or the misplaced steps", () => {
    const root = checkout();
    expect(unregisteredSteps(opts("x", "--standalone"), SPEC, plan())).toBeUndefined();
    expect(unregisteredSteps(opts("x"), SPEC, plan())).toBe(noRootNote(SPEC));
    const p = plan({ root, outDir: join(root, "elsewhere") });
    expect(unregisteredSteps(opts("x"), SPEC, p)).toBe(
      renderMisplacedSteps(SPEC, root, join(root, "elsewhere"), false),
    );
  });
});

describe("unformattedNote", () => {
  it("gives the reason, or a stock one, then the command to run", () => {
    expect(unformattedNote("out", "biome is missing")).toBe(
      "note: biome is missing\n      to format the output afterwards:\n\n" +
        "        cd out && bunx @biomejs/biome format --write .\n",
    );
    expect(unformattedNote("out", undefined)).toStartWith("note: the formatter is unavailable.\n");
  });
});

describe("buildOutput and the dry run", () => {
  it("builds the package for the chosen target, with no wiring unless asked", () => {
    const standalone = buildOutput(opts("x", "--standalone"), SPEC, plan());
    expect(standalone.wiring).toBeUndefined();
    expect(standalone.files.map((f) => f.path.join("/"))).toContain("package.json");
    const servers = buildOutput(opts("x"), SPEC, plan());
    expect(servers.files.map((f) => f.path.join("/"))).toContain("src/tools.ts");
  });

  it("emits wiring beside the package, and refuses to overwrite a file already there", () => {
    const dir = tmp.make("cnc-wiring-");
    const built = buildOutput(opts("x"), WIRED_SPEC, plan({ wiringDir: dir }));
    expect(built.wiring?.dir).toBe(dir);
    const first = built.wiring?.files[0];
    expect(first).toBeDefined();
    writeFileSync(join(dir, ...(first?.path ?? [])), "// mine\n", "utf8");
    expect(() => buildOutput(opts("x"), WIRED_SPEC, plan({ wiringDir: dir }))).toThrow(
      "already exists. --gateway-wiring refuses to overwrite",
    );
    expect(() =>
      buildOutput(opts("x", "--force"), WIRED_SPEC, plan({ wiringDir: dir })),
    ).not.toThrow();
  });

  it("a standalone dry run is the count line and the tree, nothing about a checkout", () => {
    const { files } = buildOutput(opts("x", "--standalone"), SPEC, plan({ outDir: "out" }));
    const lines = dryRunLines(
      opts("x", "--standalone"),
      SPEC,
      plan({ outDir: "out" }),
      files,
      undefined,
    );
    expect(lines).toEqual([`Would write ${files.length} files to out/\n`, renderTree(files)]);
  });

  it("a servers dry run with no checkout ends with the no-root note", () => {
    const { files } = buildOutput(opts("x"), SPEC, plan());
    const lines = dryRunLines(opts("x"), SPEC, plan(), files, undefined);
    expect(lines.at(-1)).toBe(`\n${noRootNote(SPEC)}`);
  });

  it("a servers dry run with a root edit says what it would add, then the steps", () => {
    const root = checkout();
    const outDir = join(root, "connectors", "zzreadonly");
    const { edit } = planRootEdit(opts("x"), "zzreadonly", { root, pkgText: ROOT_PKG }, outDir);
    const p = plan({ root, outDir, rootEdit: edit });
    const { files } = buildOutput(opts("x"), SPEC, p);
    const lines = dryRunLines(opts("x"), SPEC, p, files, undefined);
    expect(lines[2]).toBe(`\nWould add ${edit?.line} to ${edit?.pkgPath}`);
    expect(lines).toHaveLength(4);
  });

  it("a misplaced servers dry run prints the misplaced steps", () => {
    const root = checkout();
    const outDir = join(root, "elsewhere");
    const p = plan({ root, outDir });
    const { files } = buildOutput(opts("x"), SPEC, p);
    expect(dryRunLines(opts("x"), SPEC, p, files, undefined).at(-1)).toBe(
      `\n${renderMisplacedSteps(SPEC, root, outDir, false)}`,
    );
  });

  it("a dry run with wiring appends its count, its tree and its instructions", () => {
    const dir = tmp.make("cnc-wiring-");
    const p = plan({ wiringDir: dir });
    const { files, wiring } = buildOutput(opts("x"), WIRED_SPEC, p);
    const lines = dryRunLines(opts("x"), WIRED_SPEC, p, files, wiring);
    const n = wiring?.files.length ?? 0;
    expect(lines).toContain(`\nWould write ${n} Gateway wiring file(s) to ${dir}/\n`);
    expect(lines.at(-1)).toStartWith("\n");
    expect(wiringWrittenLines(WIRED_SPEC, wiring!)[0]).toBe(
      `\nWrote Gateway wiring for ${WIRED_SPEC.name} to ${dir}/`,
    );
  });
});
