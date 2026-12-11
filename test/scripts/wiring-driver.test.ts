/**
 * The driver behind `bun run wiring:conformance`, run against a hand-written miniature of a Nimbus
 * checkout built in a temp directory (this repo is MIT and Nimbus AGPL-3.0-only, so the real
 * `sync/types.ts` is never copied — the miniature carries only the member NAMES the checks read).
 *
 * `test/scripts/wiring-checks.test.ts` pins the checks; these pin the part around them: that a
 * conforming checkout prints PASS, that a checkout whose interface grew a required member is a
 * failure that names it, and that an unusable root is refused rather than guessed around.
 */

import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs, runWiringConformance } from "../../scripts/_lib/wiring-driver.ts";

const repoRoot = fileURLToPath(new URL("../..", import.meta.url));
const scriptDir = join(repoRoot, "scripts");

const TYPES = [
  "export interface SyncResult {",
  "  cursor: string | null;",
  "  itemsUpserted: number;",
  "  itemsDeleted: number;",
  "  bytesTransferred?: number;",
  "}",
  "export interface Syncable {",
  "  readonly serviceId: string;",
  "  readonly defaultIntervalMs: number;",
  "  sync(ctx: SyncContext, cursor: string | null): Promise<SyncResult>;",
  "  fetchOne?(ctx: SyncContext, url: string): Promise<FetchOneResult>;",
  "}",
].join("\n");

let root: string;

/** A checkout holding just the marker directory and `sync/types.ts`. */
function fakeCheckout(types: string): string {
  const dir = mkdtempSync(join(tmpdir(), "cnc-wiring-"));
  mkdirSync(join(dir, "packages", "gateway", "src", "connectors"), { recursive: true });
  mkdirSync(join(dir, "packages", "gateway", "src", "sync"), { recursive: true });
  writeFileSync(join(dir, "packages", "gateway", "src", "sync", "types.ts"), types);
  return dir;
}

function run(argv: string[], nimbusRootEnv?: string) {
  const out: string[] = [];
  const err: string[] = [];
  const go = () =>
    runWiringConformance({
      argv,
      nimbusRootEnv,
      scriptDir,
      repoRoot,
      log: (l) => out.push(l),
      error: (l) => err.push(l),
    });
  return { go, out, err };
}

beforeEach(() => {
  root = fakeCheckout(TYPES);
});
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("parseArgs", () => {
  it("reads --nimbus-root, and nothing else is accepted", () => {
    expect(parseArgs(["--nimbus-root", "/n"])).toEqual({ nimbusRoot: "/n" });
    expect(parseArgs([])).toEqual({ nimbusRoot: undefined });
    expect(() => parseArgs(["--other"])).toThrow("Unknown flag: --other");
  });
});

describe("runWiringConformance", () => {
  it("prints what the interface requires and PASS for a conforming checkout", () => {
    const r = run(["--nimbus-root", root]);
    r.go();
    const text = r.out.join("\n");
    expect(text).toContain("Syncable requires: serviceId, defaultIntervalMs, sync");
    expect(text).toContain("SyncResult fields:  cursor, itemsUpserted, itemsDeleted");
    expect(text).toContain("Optional, not required of the skeleton: Syncable.fetchOne");
    expect(text).toContain("PASS  emitted wiring conforms to");
    expect(r.err).toEqual([]);
  });

  it("takes the root from the environment value when no flag is given", () => {
    const r = run([], root);
    r.go();
    expect(r.out.join("\n")).toContain("PASS");
  });

  it("fails, naming the member, when the interface grew one the skeleton does not supply", () => {
    rmSync(root, { recursive: true, force: true });
    root = fakeCheckout(
      TYPES.replace("  fetchOne?(", "  readonly brandNew: string;\n  fetchOne?("),
    );
    const r = run(["--nimbus-root", root]);
    expect(r.go).toThrow("1 wiring conformance failure(s).");
    expect(r.err.join("\n")).toContain("FAIL  emitted skeleton does not supply Syncable.brandNew");
    expect(r.out.join("\n")).not.toContain("PASS");
  });

  it("refuses an explicit root that is not a Nimbus checkout instead of probing siblings", () => {
    const elsewhere = mkdtempSync(join(tmpdir(), "cnc-not-nimbus-"));
    try {
      expect(run(["--nimbus-root", elsewhere]).go).toThrow(/not a Nimbus checkout/);
    } finally {
      rmSync(elsewhere, { recursive: true, force: true });
    }
  });
});
