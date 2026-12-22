/**
 * The steps of `bun run standalone-acceptance` that decide something rather than only spawn: how a
 * fixture's install is reported, what the installed package must pass on its own, and how a
 * manifest-validator failure is reported.
 *
 * Kept out of scripts/standalone-acceptance.ts so a test reaches them. The install takes the
 * command runner as an argument, so a test shows the SKIP for an unpublished floor, the real
 * failure for any other install error, and the local-SDK rewrite, without a network or a registry.
 */

import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { run } from "../../src/golden/run.ts";
import { type Check, isUnpublishedFloorFailure } from "./checks.ts";
import { findEscapingImports } from "./escaping-imports.ts";
import {
  installedSdkVersion,
  manifestValidatorCheck,
  RFC0024_FIRST_RELEASE,
} from "./handshake-peer.ts";
import { withLocalSdk } from "./sdk-pkg.ts";

/** The two effects these steps have: running a command, and saying what is being installed. */
export type StepIo = {
  readonly run: (cmd: string[], cwd: string) => { ok: boolean; output: string };
  readonly log: (line: string) => void;
};

const DEFAULT_STEP_IO: StepIo = {
  run,
  log: console.log,
};

/**
 * The install step. With a local SDK it rewrites the package's dependency and installs with
 * `--force`; in `--registry` mode it installs exactly what the generator emitted, so a failure
 * is a real consumer's failure. The one exception, and only one: the fixture declares a floor
 * that is not published yet. Every later check needs node_modules, so without this a single
 * unresolvable dependency reports as nine further failures that say nothing — which is exactly
 * what Stage D's two search fixtures did while @nimbus-dev/sdk ^1.15.0 sat on an unmerged
 * branch. One SKIP naming the version is the honest report, and main() below refuses to call
 * the run green when it happens.
 */
export function installChecks(
  name: string,
  outDir: string,
  sdkPkg: string | undefined,
  declaredSdkDep: string,
  io: StepIo = DEFAULT_STEP_IO,
): Check[] {
  const pkgPath = join(outDir, "package.json");
  if (sdkPkg !== undefined) {
    writeFileSync(pkgPath, withLocalSdk(readFileSync(pkgPath, "utf8"), sdkPkg));

    // --force so a rebuilt SDK at the same path and version is not served from bun's cache.
    // The temp dir is fresh so node_modules is empty, but the cached *file:* package is not.
    return [{ name: "bun install", ...io.run(["bun", "install", "--force"], outDir) }];
  }
  io.log(`  ${name}: installing @nimbus-dev/sdk ${declaredSdkDep} as emitted`);
  const install = io.run(["bun", "install"], outDir);
  if (!install.ok && isUnpublishedFloorFailure(install.output, declaredSdkDep)) {
    return [
      {
        name: `bun install (@nimbus-dev/sdk ${declaredSdkDep})`,
        ok: true,
        skipped: true,
        output:
          `@nimbus-dev/sdk ${declaredSdkDep} is not on the registry yet, so this fixture's ` +
          "checks cannot run in --registry mode. Nothing is verified about it here. " +
          "Run the harness against a local SDK checkout to cover it before the release, " +
          "and re-run this mode after the release lands — it needs no edit to re-enable.",
      },
    ];
  }
  return [{ name: "bun install", ...install }];
}

/**
 * What the installed package has to pass by itself: the kit's build output is there, it
 * typechecks and lints, and nothing under `src/` imports from outside it.
 */
export function packageChecks(outDir: string, io: Pick<StepIo, "run"> = DEFAULT_STEP_IO): Check[] {
  // Prove the built kit actually landed. In local mode this catches a stale --force; in
  // registry mode it is the check that catches `dist` missing from the published tarball's
  // `files` array, which nothing else in this project can see.
  const installedKit = join(
    outDir,
    "node_modules",
    "@nimbus-dev",
    "sdk",
    "dist",
    "connector-kit",
    "index.js",
  );
  // Array elements evaluate in order, so each `run(...)` executes exactly as written:
  // install-time existence, then tsc, then the package's own scripts.
  const checks: Check[] = [
    {
      name: "connector-kit present in node_modules",
      ok: existsSync(installedKit),
      output: existsSync(installedKit)
        ? installedKit
        : `${installedKit} is missing — the SDK installed without the connector-kit build output`,
    },
    { name: "tsc --noEmit", ...io.run(["bunx", "tsc", "--noEmit"], outDir) },
    // Run the generated package's OWN scripts, not equivalents. Both were unrunnable in a
    // standalone package until the emitted devDependencies and biome.json landed, and this
    // harness did not notice: it resolves them through node_modules, exactly as a consumer
    // does. `bun run lint` additionally re-checks the emitted formatting and import order
    // against the emitted biome.json, so a drift between the two fails here.
    { name: "bun run typecheck", ...io.run(["bun", "run", "typecheck"], outDir) },
    { name: "bun run lint", ...io.run(["bun", "run", "lint"], outDir) },
  ];

  // Scoped to src/ specifically, not the whole package: the generated test/sandbox.test.ts
  // legitimately contains "../../" (it resolves from test/ up to the package root), so
  // scanning outDir as a whole would flag correct code. src/ is where an escaping relative
  // import would actually matter.
  const escaping = findEscapingImports(join(outDir, "src"));
  checks.push({
    name: "no relative import escapes the package",
    ok: escaping.trim() === "",
    output: escaping,
  });
  return checks;
}

/**
 * The manifest validator check, guarded: an unreadable installed version makes
 * validatorCheckMode throw (deliberately, rather than skip), and that is this fixture's FAIL row,
 * not main()'s crash. The later checks still run, since they do not depend on the manifest.
 */
export function manifestCheck(
  outDir: string,
  sdkPkg: string | undefined,
  validate: Parameters<typeof manifestValidatorCheck>[0]["validate"],
): Check {
  try {
    return manifestValidatorCheck({
      registry: sdkPkg === undefined,
      installedVersion: installedSdkVersion(outDir),
      firstRelease: RFC0024_FIRST_RELEASE,
      validate,
      manifestText: readFileSync(join(outDir, "nimbus.extension.json"), "utf8"),
    });
  } catch (error) {
    return {
      name: "validateManifest(nimbus.extension.json) returns []",
      ok: false,
      output: error instanceof Error ? error.message : String(error),
    };
  }
}
