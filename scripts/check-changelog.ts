/**
 * `bun scripts/check-changelog.ts` — refuse a release whose `## Unreleased` section still holds
 * notes.
 *
 * The driver only. The rule and the verdict — every line printed, and the exit code — are
 * scripts/_lib/changelog-gate.ts's `changelogVerdict`, where test/scripts/changelog-gate.test.ts
 * reaches them with no file and no subprocess; what stays here is reading the file, printing, and
 * exiting with the code the verdict chose.
 *
 * Reads CHANGELOG.md relative to the repository root rather than to the process's cwd, so the
 * check cannot silently grade a different file — or no file — depending on where it was invoked
 * from. `.github/workflows/release.yml` runs it directly after Bun is installed and before the
 * ten minutes of typecheck/lint/test/pack below it, and long before `npm publish`: npm cannot
 * unpublish after 72 hours, so a check that runs afterwards reports damage instead of preventing
 * it. That ordering is asserted in test/release-workflow-guard.test.ts.
 *
 * It needs no `bun install`: the only imports are node builtins and one local module.
 */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { printChangelogVerdict } from "./_lib/changelog-gate.ts";

const CHANGELOG_PATH = join(dirname(fileURLToPath(import.meta.url)), "..", "CHANGELOG.md");

/**
 * Grades `path`, printing through `log`, and returns the exit code. Parameters with the real file
 * and `console.log` as defaults so a test can grade a temp file; the `process.exit` stays in the
 * guard below, where a test never reaches it.
 */
export function main(
  path: string = CHANGELOG_PATH,
  log: (line: string) => void = console.log,
): 0 | 1 {
  return printChangelogVerdict(readFileSync(path, "utf8"), log);
}

// Guarded as every other driver here is, so importing this file neither reads CHANGELOG.md nor
// sets an exit code.
// The exit code is set rather than passed to process.exit: nothing else is pending in this
// process, so it ends at once with that code, and the guard stays one line.
if (import.meta.main) process.exitCode = main();
