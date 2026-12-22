/** The real binary's --from-connector. */

import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import {
  CONNECTOR,
  repoRoot,
  runCli,
  runCliBare,
  specPath,
  tmp,
  withTempDir,
} from "../support/cli-process.ts";

afterAll(tmp.cleanup);

describe("--from-connector", () => {
  it("prints the spec derived from a connector this CLI just generated (servers target)", () => {
    withTempDir((dir) => {
      expect(runCli([], dir).exitCode).toBe(0);
      const connectorDir = join(dir, "connectors", CONNECTOR);

      const { exitCode, stdout, stderr } = runCliBare(["--from-connector", connectorDir], dir);
      expect(exitCode).toBe(0);
      expect(stderr).toBe("");
      const spec = JSON.parse(stdout);
      expect(spec.name).toBe(CONNECTOR);
    });
  });

  // I3 (final whole-branch review): src/derive/from-connector.ts recovers `target` and
  // src/cli.ts prints a stderr note when it is "standalone" — but nothing end-to-end reached
  // either the field or the branch that reads it. A prior fix-wave verification hardcoded
  // `target = "servers"` AND deleted this note branch entirely, and the full suite (525 tests)
  // still passed. This is the test that closes that gap: it drives the real binary through both
  // halves of the round trip (generate --standalone, then --from-connector on the result) and
  // pins the on-screen signal a user relies on to know which --target to regenerate with.
  it("notes the standalone target on stderr for a connector this CLI generated with --standalone", () => {
    withTempDir((dir) => {
      expect(runCli(["--standalone"], dir).exitCode).toBe(0);
      const connectorDir = join(dir, CONNECTOR);

      const { exitCode, stdout, stderr } = runCliBare(["--from-connector", connectorDir], dir);
      expect(exitCode).toBe(0);
      const spec = JSON.parse(stdout);
      expect(spec.name).toBe(CONNECTOR);
      expect(stderr).toContain(
        "note: read from a standalone package — generate with --standalone.",
      );
    });
  });

  // Standalone output carries no write-safety fields, so a standalone write connector cannot be
  // read back into a spec. The report printed to the user must name the fields to state — a bare
  // label told them nothing — and --partial must draft them as TODOs rather than drop the tools.
  it("names the write-safety fields a --standalone write connector lacks, and drafts them under --partial", () => {
    withTempDir((dir) => {
      const writeSpec = join(repoRoot, "fixtures", "zzwrite.spec.json");
      const generated = runCliBare(["--spec", writeSpec, "--standalone"], dir);
      expect(generated.exitCode).toBe(0);
      const connectorDir = join(dir, "zzwrite");

      const blocked = runCliBare(["--from-connector", connectorDir], dir);
      expect(blocked.exitCode).toBe(1);
      expect(blocked.stdout).toBe("");
      expect(blocked.stderr).toContain("standalone-write-safety");
      expect(blocked.stderr).toContain("writeScope.kinds");
      expect(blocked.stderr).toContain("zzwrite_item_delete: mutates, recoverable, scopeTarget");

      const drafted = runCliBare(["--from-connector", connectorDir, "--partial"], dir);
      expect(drafted.exitCode).toBe(0);
      const spec = JSON.parse(drafted.stdout);
      expect(spec.$partial.blockers).toEqual(["standalone-write-safety"]);
      expect(spec.tools.map((t: { name: string }) => t.name)).toContain("zzwrite_item_delete");
      expect(drafted.stdout).toContain('"TODO: ');
      expect(drafted.stderr).toContain("writeScope.kinds");
    });
  });

  it("prints a blocker report and exits 1 for a directory with no connector in it", () => {
    withTempDir((dir) => {
      const empty = join(dir, "not-a-connector");
      mkdirSync(empty, { recursive: true });

      const { exitCode, stdout, stderr } = runCliBare(["--from-connector", empty], dir);
      expect(exitCode).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toContain("cannot read");
      expect(stderr).toContain("src/server.ts");
      // Not mangled by the top-level single-line catcher: the multi-line report is printed by
      // main() itself, and only a short summary is thrown to carry the exit code.
      expect(stderr).not.toMatch(/create-nimbus-connector:.*\n.*missing-file/s);
    });
  });

  it("rejects --from-connector combined with --spec before touching the filesystem", () => {
    withTempDir((dir) => {
      const { exitCode, stdout, stderr } = runCliBare(
        ["--from-connector", dir, "--spec", specPath],
        dir,
      );
      expect(exitCode).toBe(1);
      expect(stdout).toBe("");
      expect(stderr).toContain("--from-connector");
      expect(stderr).toContain("--spec");
    });
  });
});
