/** Spawns the real CLI binary and builds the checkout-shaped temp folders it is run against. */

import { rmSync } from "node:fs";
import { join } from "node:path";
import { tempDirs } from "./tmp.ts";

// withTempDir already removes each directory in a finally; this is the backstop for a
// directory that outlives it (a rmSync that lost a race with a still-open handle).
export const tmp = tempDirs();

/**
 * End-to-end coverage for main() in src/cli.ts — specifically the two lines where
 * --standalone stops being a parsed boolean and becomes behaviour:
 *
 *   const target = opts.standalone ? "standalone" : "servers";
 *   const outDir = opts.outDir ?? (opts.standalone ? spec.name : join("packages", ...));
 *
 * Nothing else reaches them. test/cli.test.ts imports parseCliArgs and renderTree only,
 * and both acceptance scripts import writeFiles/generate and pass {target} themselves.
 * So these tests spawn the real binary and assert on the bytes it puts on disk.
 *
 * Every expected path below is written out literally rather than derived from the
 * expression under test — a helper that recomputed `join("packages", ...)` would pass
 * just as happily with the ternary inverted.
 */

export const repoRoot = join(import.meta.dir, "..", "..");
const cliPath = join(repoRoot, "src", "cli.ts");
/** A rest-kit spec whose "name" field is "zzstandalone" — the default out-dir depends on it. */
export const specPath = join(repoRoot, "fixtures", "zzstandalone.spec.json");
export const CONNECTOR = "zzstandalone";

export function runCli(args: readonly string[], cwd: string): { exitCode: number; output: string } {
  // process.execPath is the bun binary already running this test — no PATH assumption.
  const r = Bun.spawnSync([process.execPath, cliPath, "--spec", specPath, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  return {
    exitCode: r.exitCode,
    output: `${r.stdout.toString()}${r.stderr.toString()}`.trim(),
  };
}

/**
 * runCli always passes --spec, which --from-connector refuses to combine with — so this is a
 * bare sibling rather than an extension. Kept as two separate streams (not merged the way
 * runCli's `output` is) because --from-connector's stdout is a JSON spec meant to be parsed on
 * its own; interleaving stderr notes into it would make every caller re-split them back apart.
 */
export function runCliBare(
  args: readonly string[],
  cwd: string,
): { exitCode: number; stdout: string; stderr: string } {
  const r = Bun.spawnSync([process.execPath, cliPath, ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  return { exitCode: r.exitCode, stdout: r.stdout.toString().trim(), stderr: r.stderr.toString() };
}

export function withTempDir<T>(fn: (dir: string) => T): T {
  const dir = tmp.make("cnc-cli-");
  try {
    return fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
