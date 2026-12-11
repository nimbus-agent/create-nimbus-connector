/**
 * Checks the emitted Gateway wiring skeleton against Nimbus's REAL sync interface.
 *
 * Why this exists as a separate, deliberately-run script rather than a test: like `acceptance`,
 * which needs a nimbus-mcp-servers checkout, it needs a checkout of the Nimbus monorepo (the
 * gateway and apps), which is a separate AGPL-3.0-only repository that CI does not have. A test
 * that silently skipped when the root is absent would be green in CI while asserting nothing — the
 * exact failure mode this project keeps removing — so it is a script you run before merging a
 * wiring change.
 *
 * What it covers that `test/emit/emitted-typecheck.test.ts` cannot. That test compiles the
 * emitted pair against a stand-in written HERE, because this repo is MIT and Nimbus is
 * AGPL-3.0-only, so the real file cannot be vendored. A locally-written stand-in proves the
 * skeleton is internally well-typed, and proves nothing at all about whether it still
 * matches Nimbus. That is not hypothetical: the stand-in shipped with `upserted`/`deleted`
 * while the real `SyncResult` spells them `itemsUpserted`/`itemsDeleted`.
 *
 * So this script reads the real interface and asserts two things:
 *
 *   1. The emitted skeleton supplies every member `Syncable` requires. If Nimbus adds a
 *      required member, every connector this generator wires stops compiling, and the first
 *      person to find out should not be a user.
 *   2. The stand-in in emitted-typecheck.test.ts agrees with the real member names. This is
 *      what converts that stand-in from an invention into a checked approximation.
 *
 * It reads Nimbus and writes nothing to it.
 */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { runWiringConformance } from "./_lib/wiring-driver.ts";

const scriptDir = dirname(fileURLToPath(import.meta.url));

// Guarded exactly as src/cli.ts is: importing this module used to demand a Nimbus checkout
// and throw without one, so no helper could be reached from a test. The run itself is in
// scripts/_lib/wiring-driver.ts. `bun scripts/wiring-conformance.ts` is unchanged.
if (import.meta.main) {
  runWiringConformance({
    argv: process.argv.slice(2),
    nimbusRootEnv: process.env.NIMBUS_ROOT,
    scriptDir,
    repoRoot: join(scriptDir, ".."),
    log: console.log,
    error: console.error,
  });
}
