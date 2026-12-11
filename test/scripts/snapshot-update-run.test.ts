import { afterAll, describe, expect, it } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { runSnapshotUpdate } from "../../scripts/_lib/snapshot-update.ts";
import { main } from "../../scripts/snapshot-update.ts";
import { initFormatter } from "../../src/format.ts";
import { tempDirs } from "../support/tmp.ts";

/**
 * The whole snapshot:update run, against a throwaway fixtures directory so nothing checked in is
 * touched: the order it prints and writes in, what it writes, and its refusals.
 */

const tmp = tempDirs();
afterAll(tmp.cleanup);

const realFixtures = join(import.meta.dir, "..", "..", "fixtures");
const available = {
  init: initFormatter,
  available: () => true,
  unavailableReason: () => undefined,
};

/** A fixtures directory holding the named real specs, copied, and nothing else. */
function fixturesWith(...names: string[]): string {
  const dir = tmp.make("cnc-snaprun-");
  for (const n of names)
    copyFileSync(join(realFixtures, `${n}.spec.json`), join(dir, `${n}.spec.json`));
  return dir;
}

describe("runSnapshotUpdate", () => {
  it("prints each fixture's plan, writes its tree, and closes with the tally", async () => {
    const dir = fixturesWith("zzwrite", "zzstandalone");
    const log: string[] = [];
    await runSnapshotUpdate(dir, available, (l) => log.push(l));

    // zzstandalone has no write tool, so it has no snapshot at all.
    expect(existsSync(join(dir, "snapshots", "zzstandalone"))).toBe(false);
    expect(existsSync(join(dir, "snapshots", "zzwrite", "src", "server.ts"))).toBe(true);
    expect(existsSync(join(dir, "snapshots-servers", "zzwrite", "src", "tools.ts"))).toBe(true);

    expect(log[0]).toBe("fixtures/snapshots/ (standalone target):");
    expect(log[1]).toBe("zzwrite:");
    expect(log).toContain("fixtures/snapshots-servers/ (servers target):");
    // The plan is on screen before the tree it describes was written, and the tally closes the run.
    expect(log.at(-1)).toMatch(/^\n2 snapshot tree\(s\): \d+ added, 0 changed, 0 removed\.$/);
  });

  it("a second run changes nothing, and removes a file the generator stopped emitting", async () => {
    const dir = fixturesWith("zzwrite");
    await runSnapshotUpdate(dir, available, () => {});
    const stale = join(dir, "snapshots", "zzwrite", "src", "stale.ts");
    writeFileSync(stale, "// the generator no longer emits this\n");
    const server = join(dir, "snapshots", "zzwrite", "src", "server.ts");
    const before = readFileSync(server, "utf8");

    const log: string[] = [];
    await runSnapshotUpdate(dir, available, (l) => log.push(l));

    expect(existsSync(stale)).toBe(false);
    expect(readFileSync(server, "utf8")).toBe(before);
    expect(log.at(-1)).toBe("\n2 snapshot tree(s): 0 added, 0 changed, 1 removed.");
    expect(log).toContain("  - src/stale.ts");
  });

  it("says so, and writes nothing, when no fixture has a write tool", async () => {
    const dir = fixturesWith("zzstandalone");
    const log: string[] = [];
    await runSnapshotUpdate(dir, available, (l) => log.push(l));
    expect(log).toEqual([
      "No write fixtures found (a write fixture is a spec with at least one non-read-effect " +
        "tool). Nothing to update.",
    ]);
    expect(existsSync(join(dir, "snapshots"))).toBe(false);
  });

  it("refuses to run without the formatter, naming why, before reading any fixture", async () => {
    const dir = tmp.make("cnc-snaprun-");
    mkdirSync(join(dir, "nothing"));
    await expect(
      runSnapshotUpdate(
        join(dir, "does-not-exist"),
        { init: async () => {}, available: () => false, unavailableReason: () => "no biome here" },
        () => {},
      ),
    ).rejects.toThrow(/^@biomejs\/biome is required here .* no biome here$/);
  });
});

describe("snapshot-update's driver", () => {
  it("runs with the real formatter against the directory it is given", async () => {
    const dir = fixturesWith("zzwrite");
    const log: string[] = [];
    await main(dir, (l) => log.push(l));
    expect(existsSync(join(dir, "snapshots", "zzwrite", "package.json"))).toBe(true);
    expect(log.at(-1)).toContain("snapshot tree(s)");
  });
});
