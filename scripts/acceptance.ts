/**
 * `bun run acceptance --servers-root <path>` — the gate that proves generated connectors work
 * where they are meant to live: inside a nimbus-mcp-servers checkout, under that repository's own
 * `bun run check`.
 *
 * "Proven to work" is the bar, not "looks like the corpus". So the gate:
 *
 *   1. copies the checkout to a temp directory, without `node_modules` or `.git`, so the author's
 *      tree is never written (and checks afterwards that its `git status` did not move);
 *   2. generates every fixture in fixtures/ into the copy through the real CLI binary, with the
 *      copy as cwd and no `--out-dir`, so root discovery, the default `connectors/<id>/` path and
 *      the `exports` edit run exactly as they do for an author — a fixture whose id is taken is
 *      generated as `<id>-gen` (scripts/_lib/acceptance-plan.ts's `planFixtures`). The exception
 *      is a fixture that declares `contractVersions`: it is standalone-only, and is named in a
 *      printed note instead of generated (`serversEligible`);
 *   3. applies exactly the target-side edits the CLI prints and never makes (src/next-steps.ts:
 *      the connector count, the launcher doc's eligibility counts, the write-scope table), parsed
 *      back out of its output — a step printed as manual fails the gate — and then refuses the run
 *      unless the copy differs from the source only by the generated connectors, their `exports`
 *      keys and those printed edits;
 *   4. runs `bun install --frozen-lockfile`, then each step of the copy's `check` script in order,
 *      read from its package.json, so a failure is reported by the step's name with its last 40
 *      lines;
 *   5. checks each generated connector's `<ID>_TOOL_NAMES` against what it registers, itself —
 *      because the target's `audit:tool-names` prints no list of what it checked and skips some
 *      shapes silently, its PASS alone cannot show a generated connector was checked.
 *
 * It needs a nimbus-mcp-servers checkout (AGPL), so it cannot run in this repository's CI; it is
 * a `bun run preflight --servers-root <path>` gate. Every decision that needs no subprocess lives
 * in scripts/_lib/acceptance-plan.ts, under test.
 */

import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { registerToolsFn, toolNamesConst } from "../src/emit/server/bootstrap.ts";
import { initFormatter } from "../src/format.ts";
import { biomeFormatTs, parseNextSteps, planNextSteps } from "../src/next-steps.ts";
import { findServersRoot, samePath } from "../src/servers-root.ts";
import { type ConnectorSpec, parseSpec } from "../src/spec.ts";
import {
  applyEdits,
  auditSkipReasons,
  checkSteps,
  exportKeys,
  exportsOnlyAdded,
  type PrintedEdit,
  parseAcceptanceArgs,
  planFixtures,
  refusedEdits,
  serversEligible,
  toolNamesMismatch,
  unexpectedChanges,
} from "./_lib/acceptance-plan.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const cli = join(repoRoot, "src", "cli.ts");

const USAGE =
  "Usage: bun run acceptance --servers-root <path>\n" +
  "  <path> is a nimbus-mcp-servers checkout. It is copied to a temp directory and never written.";

/** Generous: a full `check` over ~127 connectors runs for minutes on a Windows machine. */
const STEP_TIMEOUT_MS = 30 * 60 * 1000;

const TAIL_LINES = 40;

type Ran = { ok: boolean; output: string };

function run(cmd: string[], cwd: string): Ran {
  const r = Bun.spawnSync(cmd, { cwd, stdout: "pipe", stderr: "pipe", timeout: STEP_TIMEOUT_MS });
  const output = `${r.stdout.toString()}${r.stderr.toString()}`.trim();
  // A killed or timed-out step has no exit code worth reading: it is a failure, whatever is there.
  return { ok: r.exitCode === 0 && r.signalCode === undefined, output };
}

function tail(text: string): string {
  return text.split(/\r?\n/).slice(-TAIL_LINES).join("\n");
}

/**
 * A failed step. Thrown rather than exiting on the spot, because `process.exit` runs no `finally`
 * and the temp copy — a whole checkout plus its node_modules — would be left behind on every red
 * run. `main` removes the copy first and prints this after.
 */
class StepFailed extends Error {
  constructor(
    readonly step: string,
    readonly output: string,
  ) {
    super(step);
  }
}

function fail(step: string, output: string): never {
  throw new StepFailed(step, output);
}

function gitStatus(dir: string): string | undefined {
  if (!existsSync(join(dir, ".git"))) return undefined;
  return run(["git", "status", "--porcelain"], dir).output;
}

function readOrUndefined(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

const SKIPPED = new Set(["node_modules", ".git"]);

/**
 * Every file under `dir` (relative, `/`-separated → content), skipping node_modules and .git at any
 * depth, as the copy does. Content is the UTF-8 text, or `base64:` + the bytes for a file that does
 * not round-trip, so a byte change in a binary file is never hidden by lossy decoding.
 */
function snapshot(dir: string, rel = "", out = new Map<string, string>()): Map<string, string> {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    if (SKIPPED.has(e.name)) continue;
    const child = rel === "" ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) snapshot(dir, child, out);
    else {
      const bytes = readFileSync(join(dir, child));
      const text = bytes.toString("utf8");
      out.set(
        child,
        Buffer.from(text, "utf8").equals(bytes) ? text : `base64:${bytes.toString("base64")}`,
      );
    }
  }
  return out;
}

/**
 * UTF-16 code-unit order, the order a bare `.sort()` gives, spelled out. `localeCompare` would
 * reorder names that differ by case or punctuation (`zz-a` against `zz_a`, `Z` against `a`), and
 * both lists this sorts are order-sensitive: the fixture order is the generation order, which
 * decides which fixture gets the `<id>-gen` fallback and the order the printed count edits build
 * on each other, and the edited-file list is printed in a PASS line.
 */
function byCodeUnit(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Every fixture spec, raw (to be written back with only name/title changed) and parsed. */
function readFixtures(): Fixture[] {
  const dir = join(repoRoot, "fixtures");
  return readdirSync(dir)
    .filter((f) => f.endsWith(".spec.json"))
    .sort(byCodeUnit)
    .map((f) => {
      const raw = JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, unknown>;
      return { raw, spec: parseSpec(raw) };
    });
}

/**
 * The gate's own `<ID>_TOOL_NAMES` check, in this process, against the copy's modules: the
 * target's capture harness (the one its audit uses) drives each generated register function in
 * the mode the audit sets. Imports are by absolute path, so each module resolves its own imports
 * from the copy's node_modules.
 */
async function checkToolNames(copy: string, planned: readonly Planned[]) {
  const mode = (await import(pathToFileURL(join(copy, "shared", "connector-mode.ts")).href)) as {
    setConnectorMode?: (m: string) => void;
    resetConnectorModeForTests?: () => void;
  };
  const harness = (await import(
    pathToFileURL(join(copy, "scripts", "connector-tool-harness.ts")).href
  )) as { captureTools?: (register: unknown) => { registrationOrder(): string[] } };
  const { setConnectorMode, resetConnectorModeForTests } = mode;
  const { captureTools } = harness;
  if (setConnectorMode === undefined || resetConnectorModeForTests === undefined) {
    fail("tool names", "shared/connector-mode.ts no longer exports setConnectorMode/reset…");
  }
  if (captureTools === undefined) {
    fail("tool names", "scripts/connector-tool-harness.ts no longer exports captureTools");
  }

  const failures: string[] = [];
  const notes: string[] = [];
  resetConnectorModeForTests();
  setConnectorMode("gateway");
  try {
    // Every import starts at once: each module only evaluates under the mode set above, and the
    // capture below — the part that touches shared state — stays one connector at a time, in plan
    // order, so notes and failures keep their order.
    const toolsPaths = planned.map(({ id }) => join(copy, "connectors", id, "src", "tools.ts"));
    const mods = await Promise.all(
      toolsPaths.map(async (p) => (await import(pathToFileURL(p).href)) as Record<string, unknown>),
    );
    for (const [i, { spec, id }] of planned.entries()) {
      const toolsPath = toolsPaths[i] as string;
      const mod = mods[i] as Record<string, unknown>;
      const namesConst = toolNamesConst(spec);
      const registerName = registerToolsFn(spec);
      for (const r of auditSkipReasons(readFileSync(toolsPath, "utf8"), namesConst, registerName)) {
        notes.push(`NOTE  audit:tool-names would skip ${id}: ${r}`);
      }
      const register = mod[registerName];
      if (typeof register !== "function") {
        failures.push(`${id}: tools.ts exports no function ${registerName}`);
        continue;
      }
      let registered: string[];
      try {
        registered = captureTools(register).registrationOrder();
      } catch (err) {
        failures.push(`${id}: ${registerName} threw under the capture harness: ${String(err)}`);
        continue;
      }
      const mismatch = toolNamesMismatch(id, mod[namesConst], registered);
      if (mismatch !== undefined) failures.push(mismatch);
    }
  } finally {
    resetConnectorModeForTests();
  }
  return { failures, notes };
}

/** The source checkout, refusing (exit 2, with usage) anything that is not one. */
function sourceRoot(argv: readonly string[]): string {
  let serversRoot: string | undefined;
  try {
    serversRoot = parseAcceptanceArgs(argv).serversRoot;
  } catch (err) {
    console.error(`${(err as Error).message}\n\n${USAGE}`);
    process.exit(2);
  }
  if (serversRoot === undefined) {
    console.error(USAGE);
    process.exit(2);
  }
  const source = resolve(serversRoot);
  const found = findServersRoot(source);
  if (found === undefined || !samePath(found, source)) {
    console.error(
      `${source} is not a nimbus-mcp-servers checkout (no shared/connector-server.ts beside a ` +
        `connectors/ directory).\n\n${USAGE}`,
    );
    process.exit(2);
  }
  return source;
}

type Fixture = { raw: Record<string, unknown>; spec: ConnectorSpec };
type Planned = { spec: ConnectorSpec; id: string };

/**
 * Copy the source checkout to `copy` without node_modules or .git. The target's biome.json enables
 * git VCS integration (it reads .gitignore through it), and `.git` is not copied, so an empty
 * repository restores that without carrying any history.
 */
function copyCheckout(source: string, copy: string): void {
  cpSync(source, copy, {
    recursive: true,
    filter: (src) => {
      const name = basename(src);
      return name !== "node_modules" && name !== ".git";
    },
  });
  const init = run(["git", "init", "-q"], copy);
  if (!init.ok) fail("git init (the copy)", init.output);
}

/** The connector directories the copy already holds, which the plan must not reuse. */
function existingConnectors(copy: string): Set<string> {
  return new Set(
    readdirSync(join(copy, "connectors"), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name),
  );
}

/**
 * Generate one planned fixture into the copy through the real CLI, then apply exactly what the CLI
 * printed, as an author following it would. Returns the printed edits it applied.
 */
function generateOne(
  copy: string,
  specDir: string,
  raw: Record<string, unknown>,
  { spec, id }: Planned,
): PrintedEdit[] {
  const pkgPath = join(copy, "package.json");
  // Written from the fixture's own JSON with only name and title replaced, so the CLI parses
  // exactly what an author's file would hold rather than this process's parsed form of it.
  const specPath = join(specDir, `${id}.spec.json`);
  writeFileSync(specPath, JSON.stringify({ ...raw, name: id, title: spec.title }, null, 2));
  const gen = run(["bun", cli, "--spec", specPath], copy);
  if (!gen.ok) fail(`generate ${id}`, gen.output);
  // The CLI chose the path and edited exports itself; confirm it did both where the gate
  // expects, so a CLI that wrote somewhere else cannot leave the check below checking nothing.
  if (!existsSync(join(copy, "connectors", id, "src", "tools.ts"))) {
    fail(`generate ${id}`, `connectors/${id}/src/tools.ts was not written\n${gen.output}`);
  }
  const after = exportKeys(JSON.parse(readFileSync(pkgPath, "utf8")));
  if (!after.has(`./${id}`)) {
    fail(`generate ${id}`, `package.json exports has no "./${id}"\n${gen.output}`);
  }
  // Apply exactly what the CLI printed before the next fixture: the CLI computes each edit from
  // the copy as it stands, so the next builds on it.
  let steps: ReturnType<typeof parseNextSteps>;
  try {
    steps = parseNextSteps(gen.output);
  } catch (err) {
    fail(`next steps printed for ${id}`, `${(err as Error).message}\n${gen.output}`);
  }
  if (steps.manual.length > 0) {
    fail(`next steps printed for ${id}`, `printed as manual:\n${steps.manual.join("\n")}`);
  }
  if (steps.edits.length === 0) fail(`next steps printed for ${id}`, `none\n${gen.output}`);
  // The CLI under test prints these, so it must not choose what they may touch: each is
  // checked against what next-steps computes for this spec from the copy as it stands now.
  const want = planNextSteps(spec, (rel) => readOrUndefined(join(copy, rel)), biomeFormatTs);
  if (want.manual.length > 0) {
    fail(`next steps for ${id}`, `next-steps computes manual steps:\n${want.manual.join("\n")}`);
  }
  const refused = refusedEdits(steps.edits, want.edits);
  if (refused.length > 0) fail(`next steps printed for ${id}`, refused.join("\n"));
  const files = new Map(steps.edits.map((e) => [e.file, readFileSync(join(copy, e.file), "utf8")]));
  let edited: Map<string, string>;
  try {
    edited = applyEdits(files, steps.edits);
  } catch (err) {
    fail(`next steps printed for ${id}`, (err as Error).message);
  }
  for (const [rel, text] of edited) writeFileSync(join(copy, rel), text, "utf8");
  return steps.edits;
}

/**
 * The copy may differ from the source only by what the CLI wrote and what it printed. The
 * expected content of each printed-step file is recomputed from the SOURCE, not read back from
 * the copy, so an edit that landed anywhere but where it was printed is caught.
 */
function checkDrift(
  before: ReadonlyMap<string, string>,
  copy: string,
  planned: readonly Planned[],
  editedFiles: readonly string[],
  printed: readonly PrintedEdit[],
): void {
  const expected = applyEdits(
    new Map(editedFiles.map((f) => [f, before.get(f) as string])),
    printed,
  );
  const drift = [
    ...unexpectedChanges(before, snapshot(copy), {
      generated: planned.map((p) => p.id),
      expected,
    }),
    ...exportsOnlyAdded(
      JSON.parse(before.get("package.json") as string),
      JSON.parse(readFileSync(join(copy, "package.json"), "utf8")),
      planned.map((p) => p.id),
    ),
  ];
  if (drift.length > 0)
    fail("copy differs only by the generation and the printed steps", drift.join("\n"));
}

/** `bun install --frozen-lockfile`, then each step of the copy's `check`, in order. */
function runCheck(copy: string, steps: readonly string[]): string[] {
  const passed: string[] = [];
  const install = run(["bun", "install", "--frozen-lockfile"], copy);
  if (!install.ok) fail("bun install --frozen-lockfile", install.output);
  passed.push("bun install --frozen-lockfile");
  for (const step of steps) {
    console.log(`$ bun run ${step}`);
    const r = run(["bun", "run", step], copy);
    if (!r.ok) fail(step, r.output);
    passed.push(step);
  }
  return passed;
}

/** Copy, generate, apply the printed steps, install, check. Returns PASS lines and steps run. */
async function gate(
  source: string,
  before: ReadonlyMap<string, string>,
): Promise<{ passed: string[]; steps: string[] }> {
  // Partitioned before planFixtures, which `planned[i]`/`fixtures[i]` below zip by index.
  const { eligible: fixtures, notes } = serversEligible(readFixtures());
  for (const note of notes) console.log(note);
  // The expected WRITES entry is Biome-formatted, as the CLI formats it.
  await initFormatter();
  const tmp = mkdtempSync(join(tmpdir(), "cnc-acceptance-"));
  const copy = join(tmp, "servers");
  const specDir = join(tmp, "specs");
  const passed: string[] = [];

  try {
    copyCheckout(source, copy);
    mkdirSync(specDir);

    const pkg: unknown = JSON.parse(readFileSync(join(copy, "package.json"), "utf8"));
    const steps = checkSteps(pkg);
    const planned = planFixtures(
      existingConnectors(copy),
      exportKeys(pkg),
      fixtures.map((f) => f.spec),
    );

    const printed: PrintedEdit[] = [];
    for (const [i, p] of planned.entries()) {
      printed.push(...generateOne(copy, specDir, (fixtures[i] as Fixture).raw, p));
    }
    passed.push(`generate ${planned.length} fixtures (${planned.map((p) => p.id).join(", ")})`);
    const editedFiles = [...new Set(printed.map((e) => e.file))].sort(byCodeUnit);
    passed.push(`apply the ${printed.length} edits the CLI printed, to ${editedFiles.join(", ")}`);

    checkDrift(before, copy, planned, editedFiles, printed);
    passed.push(
      "copy differs from the source only by the generation and the printed steps",
      ...runCheck(copy, steps),
    );

    const names = await checkToolNames(copy, planned);
    for (const n of names.notes) console.log(n);
    if (names.failures.length > 0) {
      fail("tool names (this gate's own check)", names.failures.join("\n"));
    }
    passed.push(`tool names (this gate's own check): ${planned.length} connectors`);
    return { passed, steps };
  } finally {
    // On success, on a FAIL (fail() throws, it does not exit) and on any other throw.
    // Bun's rmSync ignores maxRetries, so a Windows EBUSY can throw here. Thrown from `finally`,
    // it would replace the run's own outcome (a StepFailed or a PASS); warn instead and keep it.
    try {
      rmSync(tmp, { recursive: true, force: true });
    } catch (err) {
      console.warn(`warning: could not remove the temp copy ${tmp}: ${(err as Error).message}`);
    }
  }
}

/**
 * What the run did to the source checkout: its git status, when it is a repository, and every
 * file against the snapshot taken before. Empty when the checkout is untouched.
 */
function touchedSource(
  source: string,
  statusBefore: string | undefined,
  before: ReadonlyMap<string, string>,
): string[] {
  const touched: string[] = [];
  if (gitStatus(source) !== statusBefore) touched.push(`git status changed in ${source}`);
  const after = snapshot(source);
  const moved = [...new Set([...before.keys(), ...after.keys()])].filter(
    (rel) => before.get(rel) !== after.get(rel),
  );
  if (moved.length > 0)
    touched.push(`files changed in ${source}: ${moved.slice(0, 20).join(", ")}`);
  return touched;
}

async function main(argv: readonly string[]): Promise<void> {
  const source = sourceRoot(argv);
  // Two records of the source: its git status when it is a repository, and always a snapshot of
  // every file outside node_modules and .git — so "checkout untouched" is checked either way.
  const statusBefore = gitStatus(source);
  const before = snapshot(source);
  let result: { passed: string[]; steps: string[] } | undefined;
  let failed: StepFailed | undefined;
  let thrown: { err: unknown } | undefined;
  try {
    result = await gate(source, before);
  } catch (err) {
    if (err instanceof StepFailed) failed = err;
    else thrown = { err };
  }

  // Checked on every outcome, a crash included: a gate that wrote the author's tree is broken
  // whatever it reports.
  const touched = touchedSource(source, statusBefore, before);
  if (thrown !== undefined) {
    if (touched.length > 0) console.error(`\nFAIL  checkout untouched\n${touched.join("\n")}`);
    throw thrown.err;
  }
  if (touched.length > 0) failed ??= new StepFailed("checkout untouched", touched.join("\n"));

  if (failed !== undefined || result === undefined) {
    console.error(`\nFAIL  ${failed?.step ?? "acceptance"}`);
    if (failed !== undefined && failed.output !== "") console.error(tail(failed.output));
    process.exit(1);
  }

  const how =
    statusBefore === undefined ? "file snapshot; no .git" : "git status and file snapshot";
  console.log("");
  for (const p of [...result.passed, `checkout untouched (${how})`]) console.log(`PASS  ${p}`);
  console.log(
    `\nAll acceptance checks passed: every fixture, generated into a copy of ${source}, passes ` +
      `nimbus-mcp-servers' own check (${result.steps.join(", ")}).`,
  );
}

if (import.meta.main) {
  await main(process.argv.slice(2));
}
