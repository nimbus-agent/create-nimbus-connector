/** The files in the target checkout that pin facts about the connector set, and what an edit to one is. */

/**
 * The edits a nimbus-mcp-servers checkout needs beside a new connector before its own
 * `bun run check` passes — the ones the CLI prints and never makes.
 *
 * The CLI writes the connector and its `exports` key. Other places pin facts about the set of
 * connectors, and each exists so that a change which silently drops a connector fails:
 *
 * - `scripts/connector-gates.test.ts` pins the connector-directory count;
 * - `docs/standalone-launcher.md` states the eligibility counts, which a launcher test recomputes;
 * - for a connector with write tools, a table under `scripts/connector-write-scope/` lists each
 *   write tool's scope target, and a test compares the tables with the tree;
 * - for a `cli` connector, `scripts/connector-tool-contract/exceptions.ts`'s `CLI_BACKED` names the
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
/** The write tools' scope targets, in one table per kind of connector: cloud, code, data, work. */
export const WRITE_SCOPE_DIR = "scripts/connector-write-scope/";
/**
 * `WORK_WRITES`, the table a new entry is printed for. The checkout's test joins the four and holds
 * the result to the tree, so any of them satisfies it; a spec does not say which kind a connector is.
 */
export const WRITE_SCOPE_TABLE = `${WRITE_SCOPE_DIR}work.ts`;
/** `CLI_BACKED`: each CLI connector and the binary it spawns, which moves it to the cli contract. */
export const CLI_BACKED_LIST = "scripts/connector-tool-contract/exceptions.ts";
/** `EXPECTED_SPAWNING`: the sorted ids of every connector that spawns a CLI. */
export const CLI_GUARDS_TEST = "scripts/cli-argument-guards.test.ts";

/**
 * The files whose edits only insert, and must equal what this module computes — as against a
 * count edit, which `countEditPatterns` describes by shape.
 */
export const INSERT_ONLY_FILES: readonly string[] = [
  WRITE_SCOPE_TABLE,
  CLI_BACKED_LIST,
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
