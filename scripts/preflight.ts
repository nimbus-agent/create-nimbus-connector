/**
 * `bun run preflight` — the local gate sequence, in one command.
 *
 * The gates were always separate commands, two of them each need a checkout of another AGPL
 * repository (`--nimbus-root`, `--servers-root`), and their order matters. That is a sequence a
 * person runs from memory or a list, which means the failure mode is not a gate going red but a
 * gate quietly not being run at all.
 *
 * This is the driver only. Which gate runs, in what order, whether the run may call itself fully
 * verified, and which of PASS/FAIL/SKIP each gate is printed as are all decided in
 * scripts/_lib/preflight.ts, where a test reaches them with an injected `run` and nothing spawns
 * — read that file's header for why an AGGREGATOR is the most dangerous shape in this repository,
 * and what stops it printing a whole run's words over a half run. `toCheck` in particular used to
 * live here, which put the SKIP-vs-PASS label on the untested side of that seam.
 *
 * What stays here is only the wiring: the repository root and the process exit. The run itself,
 * and the spawn of each gate with inherited stdio, live in scripts/_lib/preflight-driver.ts, where
 * a test reaches them.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { preflightMain, spawnGate } from "./_lib/preflight-driver.ts";

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), "..");

// Guarded as every other driver here is, so importing this file does not run every gate
// and call process.exit. `bun scripts/preflight.ts [--nimbus-root <p>] [--servers-root <p>]`
// is unaffected — import.meta.main is true for the entry point.
if (import.meta.main) {
  const status = preflightMain(process.argv.slice(2), {
    log: console.log,
    run: spawnGate(repoRoot),
  });
  if (status !== 0) process.exit(status);
}
