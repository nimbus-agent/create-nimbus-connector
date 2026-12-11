/**
 * The driver half of `bun run wiring:conformance`, kept out of scripts/wiring-conformance.ts so a
 * test reaches it. The checks themselves are in scripts/_lib/wiring-checks.ts; this reads the
 * three inputs they compare — Nimbus's real `sync/types.ts`, the emitted skeleton and the
 * stand-in in test/emit/emitted-typecheck.test.ts — and prints the verdict. Nothing here writes to
 * the checkout it reads.
 *
 * Everything the run touches is an argument (the environment value, the two directories, the
 * output sinks), so a test drives it against a hand-written miniature of the checkout.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { takeValue } from "../../src/cli-args.ts";
import { emitWiring } from "../../src/emit/wiring.ts";
import { resolveNimbusRoot } from "../../src/golden/resolve.ts";
import { parseSpec } from "../../src/spec.ts";
import { checkWiring, optionalReport } from "./wiring-checks.ts";

/** What one conformance run is handed: where it runs and where its output goes. */
export type WiringRun = {
  readonly argv: readonly string[];
  /** The value of `NIMBUS_ROOT`, if set. */
  readonly nimbusRootEnv: string | undefined;
  /** The scripts/ directory, from which a sibling Nimbus checkout is probed. */
  readonly scriptDir: string;
  /** This repository's root, where the fixture and the stand-in's test file are read. */
  readonly repoRoot: string;
  readonly log: (line: string) => void;
  readonly error: (line: string) => void;
};

export function parseArgs(argv: readonly string[]): { nimbusRoot?: string } {
  let nimbusRoot: string | undefined;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--nimbus-root") {
      nimbusRoot = takeValue(argv, ++i, "--nimbus-root");
    } else {
      throw new Error(`Unknown flag: ${argv[i]}`);
    }
  }
  return { nimbusRoot };
}

/** Throws, naming the failures, unless the emitted wiring conforms to the checkout's interface. */
export function runWiringConformance(run: WiringRun): void {
  const { argv, nimbusRootEnv, scriptDir, repoRoot, log, error } = run;
  const { nimbusRoot } = parseArgs(argv);
  const root = resolveNimbusRoot({
    flag: nimbusRoot,
    env: nimbusRootEnv,
    scriptDir,
  });
  const typesPath = join(root, "packages", "gateway", "src", "sync", "types.ts");
  const real = readFileSync(typesPath, "utf8");

  const spec = parseSpec(
    JSON.parse(readFileSync(join(repoRoot, "fixtures", "zzscratch.spec.json"), "utf8")),
  );
  const emitted = emitWiring(spec);
  const syncFile = emitted.find((f) => f.path.at(-1)?.endsWith("-sync.ts"));
  if (syncFile === undefined) throw new Error("emitWiring produced no *-sync.ts file");

  // The stand-in is read from its TEMPLATE LITERAL, not the whole file. Searching the file
  // passes vacuously: that test's own docstring discusses the real member names in prose, so
  // `itemsUpserted` is present as English whether or not the stand-in type declares it. Caught
  // by reverting the stand-in to its shipped `upserted`/`deleted` and watching it stay green.
  const standinFile = readFileSync(
    join(repoRoot, "test", "emit", "emitted-typecheck.test.ts"),
    "utf8",
  );
  const open = standinFile.indexOf("SYNC_TYPES_STANDIN = `");
  if (open === -1) throw new Error("SYNC_TYPES_STANDIN not found in emitted-typecheck.test.ts");
  const bodyStart = standinFile.indexOf("`", open) + 1;
  const bodyEnd = standinFile.indexOf("`", bodyStart);
  const standin = standinFile.slice(bodyStart, bodyEnd);
  if (standin.trim() === "") throw new Error("SYNC_TYPES_STANDIN parsed as empty");

  const verdict = checkWiring({
    realTypes: real,
    emittedSync: syncFile.content,
    standin,
    typesPath,
  });

  log(`Syncable requires: ${verdict.required.join(", ")}`);
  log(`SyncResult fields:  ${verdict.resultRequired.join(", ")}`);
  const optional = optionalReport(verdict);
  if (optional.length > 0) {
    log(`Optional, not required of the skeleton: ${optional.join(", ")}`);
  }
  if (verdict.failures.length > 0) {
    for (const f of verdict.failures) error(`FAIL  ${f}`);
    throw new Error(`${verdict.failures.length} wiring conformance failure(s).`);
  }
  log(`\nPASS  emitted wiring conforms to ${typesPath}`);
}
