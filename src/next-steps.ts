import { registerToolsFn } from "./emit/server/bootstrap.ts";
import { formatAll } from "./format.ts";
import { type ConnectorSpec, consentWriteTools } from "./spec.ts";

/**
 * The edits a nimbus-mcp-servers checkout needs beside a new connector before its own
 * `bun run check` passes — the ones the CLI prints and never makes.
 *
 * The CLI writes the connector and its `exports` key. Other places pin facts about the set of
 * connectors, and each exists so that a change which silently drops a connector fails:
 *
 * - `scripts/connector-gates.test.ts` pins the connector-directory count;
 * - `docs/standalone-launcher.md` states the eligibility counts, which a launcher test recomputes;
 * - for a connector with write tools, `scripts/connector-write-scope.test.ts`'s `WRITES` table
 *   lists each write tool's scope target, and a test compares that table with the tree;
 * - for a `cli` connector, `scripts/connector-tool-contract.test.ts`'s `CLI_BACKED` names the
 *   binary it spawns, and `scripts/cli-argument-guards.test.ts`'s `EXPECTED_SPAWNING` lists it.
 *
 * A generator that edited them would defeat them, so the CLI prints each edit exactly — the text to
 * replace and its replacement — computed from the SPEC and the files in the checkout, never from
 * the generated code. `bun run acceptance` applies exactly what was printed. A step that cannot be
 * computed precisely (a file missing, an anchor that is not there exactly once) is printed as a
 * manual step and never guessed; the gate fails on one.
 */

/** The files, as paths relative to the checkout root, `/`-separated. */
export const GATES_TEST = "scripts/connector-gates.test.ts";
export const LAUNCHER_DOC = "docs/standalone-launcher.md";
export const WRITE_SCOPE_TEST = "scripts/connector-write-scope.test.ts";
/** `CLI_BACKED`: each CLI connector and the binary it spawns, which moves it to the cli contract. */
export const TOOL_CONTRACT_TEST = "scripts/connector-tool-contract.test.ts";
/** `EXPECTED_SPAWNING`: the sorted ids of every connector that spawns a CLI. */
export const CLI_GUARDS_TEST = "scripts/cli-argument-guards.test.ts";

/**
 * The files whose edits only insert, and must equal what this module computes — as against a
 * count edit, which `countEditPatterns` describes by shape.
 */
export const INSERT_ONLY_FILES: readonly string[] = [
  WRITE_SCOPE_TEST,
  TOOL_CONTRACT_TEST,
  CLI_GUARDS_TEST,
];

/** One printed edit: replace `old`, which occurs exactly once in `file`, with `new`. */
export type FileEdit = {
  readonly file: string;
  readonly why: string;
  readonly old: string;
  readonly new: string;
};

export type StepPlan = { readonly edits: FileEdit[]; readonly manual: string[] };

/** Read a checkout file by relative path; undefined when it is absent or unreadable. */
export type ReadFile = (rel: string) => string | undefined;

/** Format a TypeScript snippet as the checkout's Biome would; identity when unavailable. */
export type FormatTs = (source: string) => string;

const CONNECTOR_COUNT = /expect\(connectorDirs\(ROOT\)\)\.toHaveLength\((\d+)\)/g;

/**
 * Raise `scripts/connector-gates.test.ts`'s pinned connector count by `by`. Only
 * `expect(connectorDirs(ROOT)).toHaveLength(<n>)` moves; the file's other `toHaveLength` calls
 * stay. Throws unless that expression occurs exactly once.
 */
export function bumpConnectorCount(testSource: string, by: number): string {
  const found = [...testSource.matchAll(CONNECTOR_COUNT)];
  if (found.length !== 1) {
    throw new Error(
      `expected exactly one expect(connectorDirs(ROOT)).toHaveLength(<n>) in ${GATES_TEST}, ` +
        `found ${found.length}`,
    );
  }
  return testSource.replace(
    CONNECTOR_COUNT,
    (_, n: string) => `expect(connectorDirs(ROOT)).toHaveLength(${Number(n) + by})`,
  );
}

function once(text: string, needle: string): boolean {
  return text.split(needle).length === 2;
}

function countStep(read: ReadFile): FileEdit | string {
  const src = read(GATES_TEST);
  const found = src === undefined ? [] : [...src.matchAll(CONNECTOR_COUNT)];
  if (found.length !== 1) {
    return (
      `${GATES_TEST}: raise the connector-directory count, ` +
      "expect(connectorDirs(ROOT)).toHaveLength(<n>), by one."
    );
  }
  const old = (found[0] as RegExpMatchArray)[0];
  return {
    file: GATES_TEST,
    why: "raise the connector-directory count by one",
    old,
    new: bumpConnectorCount(old, 1),
  };
}

/** Whether the connector registers write tools — what the launcher calls "hardened". */
function writes(spec: ConnectorSpec): boolean {
  return spec.tools.some((t) => t.effect !== "read");
}

/**
 * The three phrases the launcher test reads, each matched with any whitespace between its words
 * (the doc is hard-wrapped, so a line break can fall inside one). `<n>` marks the number.
 */
const ELIGIBILITY_PHRASES = {
  total: ["all", "<n>", "are", "eligible"],
  noWrites: ["<n>", "declare", "no", "mutating", "tools"],
  hardened: ["other", "<n>", "have", "had"],
} as const;

/**
 * Each count edit next-steps prints, per file, as a pattern matching the WHOLE old or new text
 * with the number as group 1. Built from the very patterns the edits are computed with, so the
 * gate (scripts/_lib/acceptance-plan.ts) checks an edit against what this file prints rather
 * than against a copy that could drift from it.
 */
export function countEditPatterns(): ReadonlyMap<string, readonly RegExp[]> {
  const whole = (re: RegExp): RegExp => new RegExp(`^${re.source}$`);
  return new Map([
    [GATES_TEST, [whole(CONNECTOR_COUNT)]],
    [LAUNCHER_DOC, Object.values(ELIGIBILITY_PHRASES).map((w) => whole(phraseRegex(w)))],
  ]);
}

/** One TypeScript snippet through the same Biome the generated files go through. */
export function biomeFormatTs(source: string): string {
  return (
    formatAll([{ path: ["next-step.ts"], content: source }]).map((f) => f.content)[0] ?? source
  );
}

function phraseRegex(words: readonly string[]): RegExp {
  return new RegExp(
    words.map((w) => (w === "<n>" ? String.raw`(\d+)` : w)).join(String.raw`\s+`),
    "g",
  );
}

function eligibilitySteps(spec: ConnectorSpec, read: ReadFile): (FileEdit | string)[] {
  const doc = read(LAUNCHER_DOC);
  const which = writes(spec) ? "hardened" : "noWrites";
  const out: (FileEdit | string)[] = [];
  for (const key of ["total", which] as const) {
    const words = ELIGIBILITY_PHRASES[key];
    const found = doc === undefined ? [] : [...doc.matchAll(phraseRegex(words))];
    const old = found[0]?.[0];
    if (found.length !== 1 || old === undefined || !once(doc as string, old)) {
      out.push(`${LAUNCHER_DOC}: raise "${words.join(" ")}" by one.`);
      continue;
    }
    const n = Number((found[0] as RegExpMatchArray)[1]);
    out.push({
      file: LAUNCHER_DOC,
      why: `raise "${words.join(" ")}" by one`,
      old,
      new: old.replace(/\d+/, String(n + 1)),
    });
  }
  return out;
}

/**
 * A scope value the arg's own min/max accept: `<arg>-z`, padded with `z` or cut to fit. Synthetic
 * like the target's own cases, and named for the arg it fills so the table says where it came from.
 */
function sampleValue(arg: string, min: number | undefined, max: number | undefined): string {
  let v = `${arg}-z`;
  if (min !== undefined && v.length < min) v = v.padEnd(min, "z");
  if (max !== undefined && v.length > max) v = v.slice(0, Math.max(1, max));
  return v;
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const key = (k: string): string => (IDENT.test(k) ? k : JSON.stringify(k));

/**
 * The `WRITES` entry, from the spec alone: one case per write tool, naming its `mutates` action
 * and a scope target built from its `scopeTarget` kind and a value sized to the arg. Undefined when
 * a write tool lacks either field, so there is nothing exact to print.
 *
 * Keyed by the connector's DIRECTORY name, not the spec's: the checkout's write-scope test holds
 * `Object.keys(WRITES)` equal to the directories `connectorDirs` lists, so an entry for a
 * connector generated into a renamed directory must carry that directory's name.
 */
function writesEntry(
  spec: ConnectorSpec,
  format: FormatTs,
  dir: string = spec.name,
): string | undefined {
  const cases: string[] = [];
  for (const t of consentWriteTools(spec)) {
    if (t.scopeTarget === undefined || t.mutates === undefined) return undefined;
    const arg = t.args[t.scopeTarget.arg];
    const value = sampleValue(t.scopeTarget.arg, arg?.min, arg?.max);
    const target = `${t.scopeTarget.kind}:${value}`;
    cases.push(
      `[${JSON.stringify(t.name)}, ${JSON.stringify(t.mutates)}, ` +
        `{ ${key(t.scopeTarget.arg)}: ${JSON.stringify(value)} }, ${JSON.stringify(target)}],`,
    );
  }
  if (cases.length === 0) return undefined;
  const entry = [
    `  ${key(dir)}: {`,
    `    register: ${registerToolsFn(spec)},`,
    "    cases: [",
    ...cases.map((c) => `      ${c}`),
    "    ],",
    "  },",
  ].join("\n");
  // Formatted inside a stand-in object literal at the table's own depth, then unwrapped, so the
  // entry carries the indentation and line breaks the checkout's Biome would give it.
  const formatted = format(`const WRITES = {\n${entry}\n};\n`);
  const lines = formatted.trimEnd().split("\n");
  return lines.slice(1, -1).join("\n");
}

function importLine(
  spec: ConnectorSpec,
  dir: string = spec.name,
): { line: string; source: string } {
  const source = `../connectors/${dir}/src/tools.ts`;
  return { line: `import { ${registerToolsFn(spec)} } from "${source}";`, source };
}

const CONNECTOR_IMPORT = /^import \{ \w+ \} from "(\.\.\/connectors\/[^"]+)";$/;
const WRITES_HEADER = /const WRITES:[\s\S]*?= \{$/gm;

function writeScopeSteps(
  spec: ConnectorSpec,
  read: ReadFile,
  format: FormatTs,
  dir: string,
): (FileEdit | string)[] {
  const manual =
    `${WRITE_SCOPE_TEST}: add ${registerToolsFn(spec)}'s import and a WRITES entry with one ` +
    "case per write tool.";
  const src = read(WRITE_SCOPE_TEST);
  const entry = writesEntry(spec, format, dir);
  if (src === undefined || entry === undefined) return [manual];

  const { line, source } = importLine(spec, dir);
  const imports = src
    .split("\n")
    .map((l) => ({ l, m: CONNECTOR_IMPORT.exec(l) }))
    .filter((x): x is { l: string; m: RegExpExecArray } => x.m !== null);
  const headers = [...src.matchAll(WRITES_HEADER)];
  if (imports.length === 0) return [`${manual} (no ../connectors import to place it beside)`];
  if (headers.length !== 1) return [`${manual} (no single WRITES table found)`];

  // Biome's organizeImports orders by source; insert before the first that sorts after this one.
  const after = imports.find((x) => (x.m[1] as string) > source);
  const anchor = after ?? (imports.at(-1) as { l: string });
  const header = (headers[0] as RegExpMatchArray)[0];
  return [
    {
      file: WRITE_SCOPE_TEST,
      why: `import ${registerToolsFn(spec)}`,
      old: anchor.l,
      new: after === undefined ? `${anchor.l}\n${line}` : `${line}\n${anchor.l}`,
    },
    {
      file: WRITE_SCOPE_TEST,
      why: "list the write tools' scope targets in WRITES",
      old: header,
      new: `${header}\n${entry}`,
    },
  ];
}

const CLI_BACKED_HEADER = "const CLI_BACKED = new Map<string, readonly string[]>([";
const SPAWNING_HEADER = "const EXPECTED_SPAWNING = [";

/** The binary a `cli` connector spawns: the first word of its command line. */
function cliBinary(spec: ConnectorSpec): string | undefined {
  return spec.cli?.command[0];
}

/**
 * The two lists a nimbus-mcp-servers checkout keeps of its CLI connectors. `CLI_BACKED` moves a
 * connector out of the HTTP contract — which demands a credential from the environment, and a CLI
 * connector reads none: the CLI holds the session — into the cli contract, which checks it spawns
 * the binary named. `EXPECTED_SPAWNING` is the sorted list the argument-guard sweep holds the tree
 * to. Each edit anchors on its list's declaration line, which occurs once, and only inserts.
 */
function cliSteps(spec: ConnectorSpec, read: ReadFile, dir: string): (FileEdit | string)[] {
  const binary = cliBinary(spec);
  if (binary === undefined) return [];
  const out: (FileEdit | string)[] = [];

  const contract = read(TOOL_CONTRACT_TEST);
  if (contract === undefined || !once(contract, CLI_BACKED_HEADER)) {
    out.push(`${TOOL_CONTRACT_TEST}: add ["${dir}", ["${binary}"]] to CLI_BACKED.`);
  } else {
    out.push({
      file: TOOL_CONTRACT_TEST,
      why: `list ${dir} in CLI_BACKED, spawning ${binary}`,
      old: CLI_BACKED_HEADER,
      new: `${CLI_BACKED_HEADER}\n  [${JSON.stringify(dir)}, [${JSON.stringify(binary)}]],`,
    });
  }

  const guards = read(CLI_GUARDS_TEST);
  const manual = `${CLI_GUARDS_TEST}: add "${dir}" to EXPECTED_SPAWNING in sorted position.`;
  const lines = guards?.split("\n");
  const start = lines?.findIndex((l) => l === SPAWNING_HEADER) ?? -1;
  if (guards === undefined || lines === undefined || !once(guards, SPAWNING_HEADER)) {
    out.push(manual);
    return out;
  }
  // The entries, one quoted id per line, up to the closing `];`.
  const entries: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const m = /^ {2}"([^"]+)",$/.exec(line);
    if (m === null) break;
    entries.push(m[1] as string);
  }
  if (lines[start + 1 + entries.length] !== "];" || entries.includes(dir)) {
    out.push(manual);
    return out;
  }
  const before = entries.filter((e) => e < dir).length;
  const old = lines.slice(start, start + 1 + before).join("\n");
  out.push({
    file: CLI_GUARDS_TEST,
    why: `list ${dir} in EXPECTED_SPAWNING`,
    old,
    new: `${old}\n  ${JSON.stringify(dir)},`,
  });
  return out;
}

export type PlanOptions = {
  /**
   * The connector directory or its `exports` key already existed: this run replaced a connector
   * rather than adding one. Every edit above assumes an ADDED connector — a count raised by one, a
   * new `WRITES` key — so following them after a `--force` regeneration would raise the counts with
   * no new directory and insert a duplicate `WRITES` key. None of them is printed then; one manual
   * step says what a replacement may still need, because whether it does depends on what the old
   * connector was, which the spec cannot say.
   */
  readonly replacing?: boolean;
  /** The directory name under `connectors/`, when it is not the spec's name. */
  readonly dir?: string;
};

/**
 * What a replacement must do to the two CLI lists. Whether the old connector spawned a CLI, and
 * which binary, is not in the spec, so the step always names both outcomes: listed with this binary
 * when the new one spawns, removed from both when it does not.
 */
function cliReconciliation(spec: ConnectorSpec): string {
  const binary = cliBinary(spec);
  if (binary === undefined) {
    return (
      `It spawns no CLI: if it did before, remove its entries from ${TOOL_CONTRACT_TEST}'s ` +
      `CLI_BACKED and ${CLI_GUARDS_TEST}'s EXPECTED_SPAWNING.`
    );
  }
  return (
    `It spawns ${binary}: make sure ${TOOL_CONTRACT_TEST}'s CLI_BACKED lists it with ` +
    `["${binary}"] (replacing the binary there if it changed) and ${CLI_GUARDS_TEST}'s ` +
    "EXPECTED_SPAWNING lists it."
  );
}

/** The manual step a replacement prints in place of every count and `WRITES` edit. */
export function replacementStep(spec: ConnectorSpec): string {
  return (
    `replacement: ${spec.name} already existed, so the counts in ${GATES_TEST} and ` +
    `${LAUNCHER_DOC} are unchanged. Update its existing WRITES entry and import in ` +
    `${WRITE_SCOPE_TEST} by hand (add or remove them if it gained or lost write tools), and move ` +
    `it between ${LAUNCHER_DOC}'s eligibility counts if it changed between read-only and write.` +
    ` ${cliReconciliation(spec)}`
  );
}

/** Every step, computed from the spec and the checkout's files. */
export function planNextSteps(
  spec: ConnectorSpec,
  read: ReadFile,
  format: FormatTs,
  options: PlanOptions = {},
): StepPlan {
  if (options.replacing === true) return { edits: [], manual: [replacementStep(spec)] };
  const all: (FileEdit | string)[] = [countStep(read), ...eligibilitySteps(spec, read)];
  if (consentWriteTools(spec).length > 0) {
    all.push(...writeScopeSteps(spec, read, format, options.dir ?? spec.name));
  }
  all.push(...cliSteps(spec, read, options.dir ?? spec.name));
  return {
    edits: all.filter((s): s is FileEdit => typeof s !== "string"),
    manual: all.filter((s): s is string => typeof s === "string"),
  };
}

/** Without a checkout: what to edit, with every exact text the spec alone determines. */
export function genericNextSteps(spec: ConnectorSpec, format: FormatTs): string[] {
  const out = [
    `${GATES_TEST}: raise expect(connectorDirs(ROOT)).toHaveLength(<n>) by one.`,
    `${LAUNCHER_DOC}: raise "all <n> are eligible" by one, and "${
      writes(spec) ? "other <n> have had" : "<n> declare no mutating tools"
    }" by one.`,
  ];
  const entry = writesEntry(spec, format);
  if (consentWriteTools(spec).length > 0) {
    out.push(
      `${WRITE_SCOPE_TEST}: add \`${importLine(spec).line}\` in sorted position, and this entry ` +
        `to WRITES:\n${entry ?? "  (one case per write tool: name, mutates, args, kind:value)"}`,
    );
  }
  const binary = cliBinary(spec);
  if (binary !== undefined) {
    out.push(
      `${TOOL_CONTRACT_TEST}: add [${JSON.stringify(spec.name)}, [${JSON.stringify(binary)}]] to CLI_BACKED.`,
      `${CLI_GUARDS_TEST}: add ${JSON.stringify(spec.name)} to EXPECTED_SPAWNING in sorted position.`,
    );
  }
  return out;
}

const BEGIN = /^next-step (\d+)\/(\d+): (\S+) — (.*)$/;
const MANUAL = "next-step-manual: ";

/**
 * The printed form. Each edit is a numbered header and three marker lines around the exact old
 * and new text, so a person can copy it and `bun run acceptance` can parse it back.
 */
export function renderNextSteps(plan: StepPlan): string {
  const total = plan.edits.length;
  // Only manual steps (a replacement): no count to raise, so nothing to apply in order.
  if (total === 0) {
    return [
      "Next: nimbus-mcp-servers' `bun run check` may need edits the CLI cannot compute:",
      ...plan.manual.map((m) => `${MANUAL}${m}`),
    ].join("\n");
  }
  const lines: string[] = [
    `Next: nimbus-mcp-servers' \`bun run check\` needs ${total + plan.manual.length} edit(s) the ` +
      "CLI does not make. Each replaces text that occurs exactly once in the file.",
    // Each count is read from the checkout as it stands and raised by one (the connector count
    // too, by choice, rather than counted from connectors/: one rule for all three numbers), so
    // these must land before the next generation reads the same files.
    "Apply them before generating another connector: each count is read from the files as they " +
      "stand now.",
  ];
  plan.edits.forEach((e, i) => {
    lines.push(
      `next-step ${i + 1}/${total}: ${e.file} — ${e.why}`,
      "--- replace",
      e.old,
      "--- with",
      e.new,
      "--- end",
    );
  });
  for (const m of plan.manual) lines.push(`${MANUAL}${m}`);
  return lines.join("\n");
}

/** Read the edits back out of the CLI's output. Throws on a numbering gap or an open block. */
export function parseNextSteps(output: string): {
  edits: Omit<FileEdit, "why">[];
  manual: string[];
} {
  const lines = output.split(/\r?\n/);
  const edits: Omit<FileEdit, "why">[] = [];
  const manual: string[] = [];
  let expectedTotal: number | undefined;
  const block = (start: number, open: string, close: string): { text: string; next: number } => {
    if (lines[start] !== open) throw new Error(`expected "${open}" in the printed next steps`);
    const end = lines.indexOf(close, start + 1);
    if (end === -1) throw new Error(`a printed next step has no "${close}"`);
    return { text: lines.slice(start + 1, end).join("\n"), next: end };
  };
  // A while loop, not a for: a step consumes its replace and with blocks, so the cursor jumps past
  // the block's "--- end" rather than stepping one line.
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as string;
    i++;
    if (line.startsWith(MANUAL)) {
      manual.push(line.slice(MANUAL.length));
      continue;
    }
    const m = BEGIN.exec(line);
    if (m === null) continue;
    const [n, total] = [Number(m[1]), Number(m[2])];
    expectedTotal ??= total;
    if (n !== edits.length + 1 || total !== expectedTotal) {
      throw new Error(`next-step ${n}/${total} is out of sequence after ${edits.length} step(s)`);
    }
    const old = block(i, "--- replace", "--- with");
    const neu = block(old.next, "--- with", "--- end");
    edits.push({ file: m[3] as string, old: old.text, new: neu.text });
    i = neu.next + 1;
  }
  if (expectedTotal !== undefined && edits.length !== expectedTotal) {
    throw new Error(`printed next-step count ${expectedTotal}, found ${edits.length}`);
  }
  return { edits, manual };
}
