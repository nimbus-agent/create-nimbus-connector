/** The SDK a generated package installed: its version, parser and manifest validator. */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Check } from "../checks.ts";

/**
 * The first @nimbus-dev/sdk release whose `validateManifest` accepts the object-form
 * `permissions` (RFC-0024) the generator emits. 3.0.0 predates it and reports every emitted
 * manifest as a violation, so under `--registry` an installed SDK older than this skips the check
 * by name rather than failing it; a local checkout always runs it. The type keeps `undefined` because `validatorCheckMode` still handles "no release
 * yet", the state this was in until 3.1.0; test/scripts/handshake-peer.test.ts pins the value.
 */
export const RFC0024_FIRST_RELEASE: string | undefined = "3.1.0";

/** What the harness needs of the SDK under test's `parseHello`. */
export type HelloParser = (
  frame: string,
) => { readonly ok: true; readonly contractVersions: readonly string[] } | { readonly ok: false };

/** What the harness needs of the SDK under test's `validateManifest`. */
export type ManifestValidator = (manifest: unknown) => readonly unknown[];

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Whether `--registry` can run the manifest check against the installed SDK.
 *
 * A skip exits 0, so a version this cannot read is refused rather than skipped on: an
 * unparseable version quietly skipping is a gate that stops gating without saying so.
 */
export function validatorCheckMode(
  installedVersion: string,
  firstRelease: string | undefined,
): { mode: "run" } | { mode: "skip"; reason: string } {
  if (!SEMVER.test(installedVersion)) {
    throw new Error(
      `installed @nimbus-dev/sdk version "${installedVersion}" is not a semver version`,
    );
  }
  if (firstRelease === undefined) {
    return {
      mode: "skip",
      reason:
        `@nimbus-dev/sdk ${installedVersion} is installed, and no released version carries ` +
        "RFC-0024's object-form permissions yet, so its validateManifest would reject every " +
        "emitted manifest. Nothing is verified about the manifest here. Run the harness against " +
        "a local SDK checkout of that branch to cover it, and set RFC0024_FIRST_RELEASE in " +
        "scripts/_lib/handshake-peer.ts when the release ships.",
    };
  }
  if (Bun.semver.order(installedVersion, firstRelease) < 0) {
    return {
      mode: "skip",
      reason:
        `@nimbus-dev/sdk ${installedVersion} is installed, older than ${firstRelease}, the first ` +
        "release that accepts RFC-0024's object-form permissions. Nothing is verified about the " +
        "manifest here.",
    };
  }
  return { mode: "run" };
}

/**
 * The manifest check: the SDK under test's `validateManifest` on an emitted
 * nimbus.extension.json must return `[]`. In `--registry` mode it goes through
 * validatorCheckMode, and a skip is a named SKIP — standaloneReport then withholds the sentence a
 * fully-verified run prints.
 */
export function manifestValidatorCheck(opts: {
  registry: boolean;
  installedVersion: string;
  firstRelease: string | undefined;
  validate: ManifestValidator;
  manifestText: string;
}): Check {
  const name = "validateManifest(nimbus.extension.json) returns []";
  if (opts.registry) {
    const mode = validatorCheckMode(opts.installedVersion, opts.firstRelease);
    if (mode.mode === "skip") return { name, ok: true, skipped: true, output: mode.reason };
  }
  const violations = opts.validate(JSON.parse(opts.manifestText));
  return {
    name,
    ok: violations.length === 0,
    output: violations.length === 0 ? "[]" : JSON.stringify(violations, undefined, 2),
  };
}

/** The version of the @nimbus-dev/sdk installed in a generated package. */
export function installedSdkVersion(pkgDir: string): string {
  const pkg = JSON.parse(
    readFileSync(join(pkgDir, "node_modules", "@nimbus-dev", "sdk", "package.json"), "utf8"),
  ) as { version?: unknown };
  if (typeof pkg.version !== "string") {
    throw new TypeError(`${pkgDir}'s installed @nimbus-dev/sdk declares no version`);
  }
  return pkg.version;
}

/**
 * `validateManifest` (root export) and `parseHello` (`/ipc`) from the SDK installed in a
 * generated package — resolved from that package exactly as its own code resolves them, so they
 * are the SDK under test in both modes, never a copy this repository carries.
 */
export async function loadSdkUnderTest(
  pkgDir: string,
): Promise<{ validateManifest: ManifestValidator; parseHello: HelloParser }> {
  const root = (await import(Bun.resolveSync("@nimbus-dev/sdk", pkgDir))) as {
    validateManifest?: unknown;
  };
  const ipc = (await import(Bun.resolveSync("@nimbus-dev/sdk/ipc", pkgDir))) as {
    parseHello?: unknown;
  };
  if (typeof root.validateManifest !== "function" || typeof ipc.parseHello !== "function") {
    throw new TypeError(
      `the @nimbus-dev/sdk installed in ${pkgDir} exports no validateManifest (root) or no ` +
        "parseHello (/ipc)",
    );
  }
  return {
    validateManifest: root.validateManifest as ManifestValidator,
    parseHello: ipc.parseHello as HelloParser,
  };
}
