/**
 * Everything `bun run acceptance --servers-root <path>` decides without spawning a process.
 *
 * The driver (scripts/acceptance.ts) copies a nimbus-mcp-servers checkout, generates every
 * fixture into the copy through the real CLI and runs the target's own `bun run check` there. It
 * needs that checkout, so no test reaches it. What it decides — which id each fixture is generated
 * under, how the CLI's printed steps apply, what the copy may differ by, which steps `check` runs,
 * and whether a generated connector's names constant agrees with what it registers — lives here,
 * where test/scripts/acceptance.test.ts reaches it and the per-file coverage floor measures it.
 *
 * The target is AGPL and this repository is MIT. Nothing here is copied from it: it is read at
 * run time, from the checkout the caller names, as scripts/wiring-conformance.ts reads Nimbus.
 */

import { countEditPatterns, INSERT_ONLY_FILES } from "../../src/next-steps.ts";
import type { ConnectorSpec } from "../../src/spec.ts";
import { parseRootArgs } from "./nimbus-root-args.ts";

/**
 * The fixtures the servers checkout can take, and a printed note naming each one it cannot.
 *
 * A fixture that declares `contractVersions` is standalone-only: the servers target refuses the
 * field (src/emit/index.ts), so the CLI would fail on it inside the copy. It is dropped here, by
 * name and with a note, rather than skipped silently — and BEFORE `planFixtures`, because the
 * driver zips `planned[i]` with `fixtures[i]` by index, so filtering one list and not the other
 * would generate each fixture's raw spec under its neighbour's plan. Generic over the fixture
 * record so the raw spec travels with the parsed one through the same filter.
 *
 * Refuses a run with nothing left, for `planFixtures`' reason: it would pass while checking
 * nothing.
 */
export function serversEligible<T extends { spec: ConnectorSpec }>(
  fixtures: readonly T[],
): { eligible: T[]; notes: string[] } {
  const eligible: T[] = [];
  const notes: string[] = [];
  for (const fixture of fixtures) {
    if (fixture.spec.contractVersions === undefined) {
      eligible.push(fixture);
      continue;
    }
    notes.push(
      `${fixture.spec.name}: standalone-only (declares contractVersions), not generated into the servers checkout`,
    );
  }
  if (eligible.length === 0) {
    throw new Error("no servers-eligible fixtures: an empty run would pass while checking nothing");
  }
  return { eligible, notes };
}

/**
 * Which id each fixture is generated under, so the gate never writes over a real connector.
 *
 * A fixture whose id is taken — as a `connectors/<id>` directory **or** as a `./<id>` exports key —
 * becomes `<id>-gen`, titled `<Title>Gen`, so the manifest id, the server name and every
 * title-built identifier move with it. Either one alone is a collision: the CLI refuses a non-empty
 * directory and an existing export key without `--force`, and the gate never passes `--force`.
 *
 * Refuses rather than inventing a second suffix when `<id>-gen` is taken too, and refuses two
 * fixtures planned to one id: either would have the second generation replace the first, and the
 * gate would then check one connector while reporting two.
 */
export function planFixtures(
  rootConnectors: ReadonlySet<string>,
  exportKeys: ReadonlySet<string>,
  fixtures: readonly ConnectorSpec[],
): { spec: ConnectorSpec; id: string }[] {
  if (fixtures.length === 0) {
    throw new Error("no fixtures to generate: an empty run would pass while checking nothing");
  }
  const taken = (id: string): boolean => rootConnectors.has(id) || exportKeys.has(`./${id}`);
  const planned = new Set<string>();
  return fixtures.map((spec) => {
    const collides = taken(spec.name);
    const id = collides ? `${spec.name}-gen` : spec.name;
    if (collides && taken(id)) {
      throw new Error(
        `fixture "${spec.name}" collides with the checkout, and so does its renamed id "${id}". ` +
          "Remove the stale connector or export from the checkout.",
      );
    }
    if (planned.has(id)) throw new Error(`two fixtures plan to generate "${id}"`);
    planned.add(id);
    return { spec: collides ? { ...spec, name: id, title: `${spec.title}Gen` } : spec, id };
  });
}

/** One printed next step, as parseNextSteps (src/next-steps.ts) reads it back. */
export type PrintedEdit = { readonly file: string; readonly old: string; readonly new: string };

/**
 * Which printed edits the gate refuses before applying any. The CLI under test prints them, so it
 * must not be able to sanction an edit of its choosing. `expected` is what src/next-steps.ts
 * computes for the same spec against the same checkout, recomputed by the gate.
 *
 * - Only the files next-steps names may be edited, and never with a no-op.
 * - A count edit (the connector count, a launcher-doc phrase) must be, whole, one of the
 *   expressions next-steps prints (`countEditPatterns`, imported, not restated), raising its
 *   number N to exactly N+1 and changing nothing else.
 * - An edit to an insert-only file (the write-scope table, the two CLI lists) must only insert,
 *   and must equal the edit next-steps computes — the insert, its text and its anchor — so no
 *   extra code (an `it.skip`, a changed case) rides in.
 * - Every edit next-steps computes must have been printed.
 */
export function refusedEdits(
  edits: readonly PrintedEdit[],
  expected: readonly PrintedEdit[],
): string[] {
  const same = (a: PrintedEdit, b: PrintedEdit): boolean =>
    a.file === b.file && a.old === b.old && a.new === b.new;
  const patterns = countEditPatterns();
  const problems = edits.flatMap((e): string[] => {
    const insertOnly = INSERT_ONLY_FILES.includes(e.file);
    if (!insertOnly && !patterns.has(e.file)) {
      return [`${e.file} is not a file the CLI prints edits for`];
    }
    if (e.new === e.old) return [`${e.file}: a no-op edit`];
    if (insertOnly) {
      if (!e.new.includes(e.old)) return [`${e.file}: an edit to this file may only insert`];
      return expected.some((x) => same(x, e))
        ? []
        : [`${e.file}: not the edit next-steps computes for the spec`];
    }
    const shape = countEditProblem(e, patterns.get(e.file) as readonly RegExp[]);
    if (shape.length > 0) return shape;
    // Right in shape is not enough: a second matching sentence bumped by one is too. Every
    // count edit must also be one next-steps computed.
    return expected.some((x) => same(x, e))
      ? []
      : [`${e.file}: not the edit next-steps computes for the spec`];
  });
  for (const x of expected) {
    if (!edits.some((e) => same(e, x))) {
      problems.push(`${x.file}: next-steps computes an edit the CLI did not print`);
    }
  }
  return problems;
}

/**
 * Whether a count edit has the shape next-steps prints: its whole old text matches one of
 * `patterns`, and its new text is the old with the captured number (group 1) raised by one. The
 * number is replaced at its match index (the `d` flag), never by searching for its digits, so a
 * pattern with other digits before the group cannot have the wrong run raised.
 */
export function countEditProblem(e: PrintedEdit, patterns: readonly RegExp[]): string[] {
  const match = patterns
    .map((p) => new RegExp(p.source, `${p.flags.replace("g", "")}d`).exec(e.old))
    .find((m) => m !== null);
  const span = match?.indices?.[1];
  if (match === undefined || match === null || span === undefined) {
    return [`${e.file}: "${e.old}" is not a count next-steps prints`];
  }
  const n = Number(match[1]);
  const want = `${e.old.slice(0, span[0])}${n + 1}${e.old.slice(span[1])}`;
  return e.new === want ? [] : [`${e.file}: a count edit must raise ${n} to ${n + 1}`];
}

/**
 * Apply the CLI's printed next steps to `files` (relative path → content), in order, returning a
 * new map. Each `old` text must occur exactly once in its file at the moment it is applied — the
 * contract the CLI prints them under — so an edit the CLI computed against a different file fails
 * here instead of landing somewhere else.
 */
export function applyEdits(
  files: ReadonlyMap<string, string>,
  edits: readonly PrintedEdit[],
): Map<string, string> {
  const out = new Map(files);
  for (const e of edits) {
    const text = out.get(e.file);
    if (text === undefined) throw new Error(`a printed step edits ${e.file}, which is not there`);
    const count = text.split(e.old).length - 1;
    if (count !== 1) {
      throw new Error(`a printed step's text occurs ${count} times in ${e.file}, not once`);
    }
    out.set(
      e.file,
      text.replace(e.old, () => e.new),
    );
  }
  return out;
}

/**
 * What changed in the copy that the gate may not change. The only sanctioned differences from the
 * source checkout are: files under each generated `connectors/<id>/` (which must not have existed),
 * `package.json` (checked separately by {@link exportsOnlyAdded}), and each file a printed step
 * edits — whose content must equal the source with exactly the printed steps applied (`expected`).
 * Every other file must be byte-for-byte the source's; anything else is a target test or audit the
 * gate edited, and a PASS after that would not be a claim about the target's own check.
 */
export function unexpectedChanges(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
  opts: { generated: readonly string[]; expected: ReadonlyMap<string, string> },
): string[] {
  const generatedDir = (rel: string): boolean =>
    opts.generated.some((id) => rel.startsWith(`connectors/${id}/`));
  const problems: string[] = [];
  for (const [rel, text] of after) {
    if (rel === "package.json") continue;
    const problem = generatedDir(rel)
      ? generatedFileProblem(rel, before)
      : sourceFileProblem(rel, text, before, opts.expected);
    if (problem !== undefined) problems.push(problem);
  }
  for (const rel of before.keys()) {
    if (!after.has(rel)) problems.push(`${rel} removed`);
  }
  return problems;
}

/** A file under a generated `connectors/<id>/` must not have existed in the source. */
function generatedFileProblem(
  rel: string,
  before: ReadonlyMap<string, string>,
): string | undefined {
  return before.has(rel) ? `${rel} existed in the source, inside a generated connector` : undefined;
}

/**
 * Any other file must be the source's bytes, or for a printed-step file the source with exactly
 * the printed steps applied.
 */
function sourceFileProblem(
  rel: string,
  text: string,
  before: ReadonlyMap<string, string>,
  expected: ReadonlyMap<string, string>,
): string | undefined {
  const want = expected.get(rel) ?? before.get(rel);
  if (want === undefined) return `${rel} added`;
  if (want === text) return undefined;
  return expected.has(rel)
    ? `${rel} is not its printed edits applied to the source`
    : `${rel} changed`;
}

/**
 * The copy's package.json may differ from the source's only by one new `exports` key per generated
 * connector, each pointing at that connector's `src/server.ts`. Returns each difference otherwise.
 */
export function exportsOnlyAdded(
  before: unknown,
  after: unknown,
  generated: readonly string[],
): string[] {
  const rest = (pkg: unknown): string => {
    const { exports: _, ...others } = pkg as Record<string, unknown>;
    return JSON.stringify(others);
  };
  const problems: string[] = [];
  if (rest(before) !== rest(after)) problems.push("package.json changed outside exports");
  const was = (before as { exports: Record<string, unknown> }).exports;
  const now = (after as { exports: Record<string, unknown> }).exports;
  const planned = new Set(generated.map((id) => `./${id}`));
  for (const id of generated) {
    const want = `./connectors/${id}/src/server.ts`;
    if (now[`./${id}`] !== want) problems.push(`exports "./${id}" is not "${want}"`);
  }
  for (const k of Object.keys(now)) {
    if (planned.has(k)) continue;
    if (!(k in was)) problems.push(`exports gained "${k}"`);
    else if (was[k] !== now[k]) problems.push(`exports "${k}" changed`);
  }
  for (const k of Object.keys(was)) {
    if (!(k in now)) problems.push(`exports lost "${k}"`);
  }
  return problems;
}

const STEP = /^bun run ([A-Za-z0-9:_-]+)$/;

/**
 * The target's `check` script, as the ordered `bun run <script>` steps it chains with `&&`.
 *
 * Read from the checkout at run time rather than listed here, so a step the target adds is run
 * without a change to this repository. Running the steps one at a time is what lets the gate name
 * the one that failed. Any other shape — a `||`, a bare command, a missing script — is refused
 * loudly: a parser that guessed would run a different sequence than `bun run check` does, and the
 * gate's PASS would then be a claim about a check nobody runs.
 */
export function checkSteps(pkg: unknown): string[] {
  const scripts =
    typeof pkg === "object" && pkg !== null ? (pkg as { scripts?: unknown }).scripts : undefined;
  const check =
    typeof scripts === "object" && scripts !== null
      ? (scripts as Record<string, unknown>).check
      : undefined;
  if (typeof check !== "string") {
    throw new TypeError('the checkout\'s package.json has no "check" script');
  }
  return check.split("&&").map((part) => {
    const m = STEP.exec(part.trim());
    if (m === null) {
      throw new Error(
        `the checkout's "check" script has a step this gate cannot run alone: "${part.trim()}". ` +
          'Expected only "bun run <script>" steps joined by "&&".',
      );
    }
    return m[1] as string;
  });
}

/** The keys of the root package.json's `exports`, refusing a manifest without that object. */
export function exportKeys(pkg: unknown): Set<string> {
  const exportsField =
    typeof pkg === "object" && pkg !== null ? (pkg as { exports?: unknown }).exports : undefined;
  if (typeof exportsField !== "object" || exportsField === null) {
    throw new Error('the checkout\'s package.json has no "exports" object');
  }
  return new Set(Object.keys(exportsField));
}

/**
 * The gate's own `<ID>_TOOL_NAMES` check for one generated connector: the declared list must equal
 * what the register function registers, in registration order. Returns the failure, or undefined.
 *
 * It exists because the target's `audit:tool-names` prints only "tool names: ok" and silently
 * skips a connector it cannot read (see {@link auditSkipReasons}), so its PASS does not show it
 * checked a generated connector at all. A registrar that registers nothing fails here too: an
 * empty list equal to an empty registration is the vacuous pass.
 */
export function toolNamesMismatch(
  id: string,
  declared: unknown,
  registered: readonly string[],
): string | undefined {
  if (!Array.isArray(declared) || declared.some((n) => typeof n !== "string")) {
    return `${id}: its tools.ts exports no string-array names constant`;
  }
  if (registered.length === 0) return `${id}: its register function registered no tools`;
  if (declared.join(" ") !== registered.join(" ")) {
    return `${id}: declares [${declared.join(", ")}] but registers [${registered.join(", ")}]`;
  }
  return undefined;
}

/**
 * Why the target's `audit:tool-names` would skip this connector without saying so, read from the
 * generated `tools.ts`. Empty when it would check it.
 *
 * Two shapes are known (measured 2026-12-03 against nimbus-mcp-servers 413f9b7's sync-tool-names):
 * the audit only reads a names list written one entry per line, each with a trailing comma, and
 * only finds a register function named `register` + letters + `Tools`. Both are restated here in
 * this file's own words, not copied; if the target changes either, this goes stale — which costs
 * only a report line, since {@link toolNamesMismatch} is the check that decides the gate.
 */
export function auditSkipReasons(
  toolsSource: string,
  namesConst: string,
  registerName: string,
): string[] {
  const reasons: string[] = [];
  const open = toolsSource.indexOf(`export const ${namesConst} = [`);
  const close = open === -1 ? -1 : toolsSource.indexOf("] as const;", open);
  if (close === -1) {
    reasons.push(`no "export const ${namesConst} = [ ... ] as const;" declaration`);
  } else {
    const body = toolsSource.slice(toolsSource.indexOf("[", open) + 1, close);
    const lines = body.split(/\r?\n/).filter((l) => l.trim() !== "");
    if (lines.length === 0 || lines.some((l) => !/^\s*"[a-z0-9_]+",$/.test(l))) {
      reasons.push(`${namesConst} is not one "name", per line with a trailing comma`);
    }
  }
  if (!/^register[A-Za-z]+Tools$/.test(registerName)) {
    reasons.push(`${registerName} has a character other than a letter between register and Tools`);
  }
  return reasons;
}

/** `bun run acceptance`'s command line: `--servers-root <path>` and nothing else. */
export function parseAcceptanceArgs(argv: readonly string[]): { serversRoot?: string } {
  const { serversRoot } = parseRootArgs(
    argv,
    "acceptance",
    ["--servers-root"],
    "Pass --servers-root <path> to a nimbus-mcp-servers checkout.",
  );
  return serversRoot === undefined ? {} : { serversRoot };
}
