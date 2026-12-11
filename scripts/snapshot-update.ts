/**
 * `bun run snapshot:update` — regenerates the checked-in snapshot trees of every write fixture,
 * one per target in SNAPSHOT_TARGETS (`fixtures/snapshots/` standalone,
 * `fixtures/snapshots-servers/` servers).
 *
 * The driver only: what each fixture's update is, the report lines, the deletion of files the
 * generator stopped emitting, the closing tally, the refusal to run without the formatter and the
 * order (every fixture's plan is printed before that fixture is written) all live in
 * scripts/_lib/snapshot-update.ts, where test/scripts/snapshot-update.test.ts reaches them against
 * temp directories. What stays here is naming the real fixtures directory and the real formatter.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { formatterAvailable, formatterUnavailableReason, initFormatter } from "../src/format.ts";
import { runSnapshotUpdate } from "./_lib/snapshot-update.ts";

const scriptDir = dirname(fileURLToPath(import.meta.url));
const fixturesDir = join(scriptDir, "..", "fixtures");

export async function main(
  dir: string = fixturesDir,
  log: (line: string) => void = console.log,
): Promise<void> {
  await runSnapshotUpdate(
    dir,
    {
      init: initFormatter,
      available: formatterAvailable,
      unavailableReason: formatterUnavailableReason,
    },
    log,
  );
}

// Guarded exactly as src/cli.ts is. Importing this module used to rewrite every checked-in
// snapshot tree; now it only defines. `bun scripts/snapshot-update.ts` is unchanged.
if (import.meta.main) {
  await main();
}
