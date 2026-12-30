import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONNECTOR, runCli, specPath, tmp, withTempDir } from "./support/cli-process.ts";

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

afterAll(tmp.cleanup);

/**
 * A directory that passes --gateway-wiring's checkout test. The CLI refuses to scaffold a
 * Gateway tree into a directory that is not a Nimbus checkout, so a bare temp dir is no
 * longer a valid target — which is the point: these tests now model the real destination
 * rather than any writable path.
 */
function makeFakeNimbusRoot(dir: string): string {
  const root = join(dir, "fake-nimbus-root");
  mkdirSync(join(root, "packages", "gateway", "src", "connectors"), { recursive: true });
  writeFileSync(join(root, "packages", "gateway", "package.json"), "{}\n", "utf8");
  return root;
}

describe("bun src/cli.ts (the real binary)", () => {
  it("--standalone writes a package that imports the published kit", () => {
    withTempDir((dir) => {
      const { exitCode, output } = runCli(["--standalone"], dir);
      expect(output).not.toContain("create-nimbus-connector:");
      expect(exitCode).toBe(0);

      const server = join(dir, CONNECTOR, "src", "server.ts");
      expect(existsSync(server)).toBe(true);
      const src = readFileSync(server, "utf8");
      expect(src).toContain('from "@nimbus-dev/sdk/connector-kit"');
      expect(src).not.toContain("../../shared/");
      // biome.json is standalone-only, so its presence is a second, independent witness
      // that main() actually selected target: "standalone".
      expect(existsSync(join(dir, CONNECTOR, "biome.json"))).toBe(true);
    });
  });

  it("without --standalone writes a servers-target package with relative shared imports", () => {
    withTempDir((dir) => {
      const { exitCode, output } = runCli([], dir);
      expect(output).not.toContain("create-nimbus-connector:");
      expect(exitCode).toBe(0);

      const server = join(dir, "connectors", CONNECTOR, "src", "server.ts");
      expect(existsSync(server)).toBe(true);
      const src = readFileSync(server, "utf8");
      expect(src).toContain('from "../../../shared/');
      expect(existsSync(join(dirname(server), "tools.ts"))).toBe(true);
      expect(src).not.toContain("@nimbus-dev/sdk/connector-kit");
      expect(existsSync(join(dir, "connectors", CONNECTOR, "biome.json"))).toBe(false);
    });
  });

  it("defaults the out-dir to <name>/ for standalone and connectors/<name>/ otherwise", () => {
    withTempDir((dir) => {
      expect(runCli(["--standalone"], dir).exitCode).toBe(0);
      // The standalone run must not have created the servers tree...
      expect(existsSync(join(dir, CONNECTOR, "package.json"))).toBe(true);
      expect(existsSync(join(dir, "packages"))).toBe(false);
    });

    withTempDir((dir) => {
      expect(runCli([], dir).exitCode).toBe(0);
      // ...and the servers run must not have created the standalone one.
      expect(existsSync(join(dir, "connectors", CONNECTOR, "package.json"))).toBe(true);
      expect(existsSync(join(dir, CONNECTOR))).toBe(false);
    });
  });

  it("stamps standalone output UNLICENSED by default, not the servers target's AGPL", () => {
    withTempDir((dir) => {
      expect(runCli(["--standalone"], dir).exitCode).toBe(0);
      const pkg = JSON.parse(readFileSync(join(dir, CONNECTOR, "package.json"), "utf8"));
      expect(pkg.license).toBe("UNLICENSED");
      const readme = readFileSync(join(dir, CONNECTOR, "README.md"), "utf8");
      expect(readme).toContain("UNLICENSED");
      expect(readme).not.toContain("AGPL");
    });
  });

  it("--license lands in both package.json and the README", () => {
    withTempDir((dir) => {
      expect(runCli(["--standalone", "--license", "MIT"], dir).exitCode).toBe(0);
      expect(JSON.parse(readFileSync(join(dir, CONNECTOR, "package.json"), "utf8")).license).toBe(
        "MIT",
      );
      expect(readFileSync(join(dir, CONNECTOR, "README.md"), "utf8")).toContain(
        "## License\n\nMIT\n",
      );
    });
  });

  it("leaves servers output on AGPL-3.0-only", () => {
    withTempDir((dir) => {
      expect(runCli([], dir).exitCode).toBe(0);
      const base = join(dir, "connectors", CONNECTOR);
      expect(JSON.parse(readFileSync(join(base, "package.json"), "utf8")).license).toBe(
        "AGPL-3.0-only",
      );
      expect(readFileSync(join(base, "README.md"), "utf8")).toContain("## License\n\nAGPL-3.0\n");
    });
  });

  it("fails loudly on --license without --standalone, writing nothing", () => {
    withTempDir((dir) => {
      const { exitCode, output } = runCli(["--license", "MIT"], dir);
      expect(exitCode).toBe(1);
      expect(output).toContain("--license applies to --standalone output only");
      expect(output).toContain("AGPL-3.0-only");
      // Not silently ignored, and nothing was written before the error.
      expect(existsSync(join(dir, "packages"))).toBe(false);
    });
  });

  it("rejects a malformed --license value before anything is written", () => {
    withTempDir((dir) => {
      const { exitCode, output } = runCli(["--standalone", "--license", "MIT or Apache-2.0"], dir);
      expect(exitCode).toBe(1);
      expect(output).toMatch(/uppercase/);
      expect(existsSync(join(dir, CONNECTOR))).toBe(false);
    });
  });

  it("--gateway-wiring writes the two wiring files and prints the paste-able registration lines", () => {
    withTempDir((dir) => {
      const nimbusRoot = makeFakeNimbusRoot(dir);
      const { exitCode, output } = runCli(["--gateway-wiring", nimbusRoot], dir);
      expect(exitCode).toBe(0);

      const connectorsDir = join(nimbusRoot, "packages", "gateway", "src", "connectors");
      const syncFile = join(connectorsDir, "zzstandalone-sync.ts");
      const mappingFile = join(connectorsDir, "zzstandalone-mapping.ts");
      expect(existsSync(syncFile)).toBe(true);
      expect(existsSync(mappingFile)).toBe(true);

      const sync = readFileSync(syncFile, "utf8");
      expect(sync).toContain("export function createZzstandaloneSyncable(): Syncable");
      expect(sync).toContain('"zzstandalone_item_list"');

      const mapping = readFileSync(mappingFile, "utf8");
      expect(mapping).toContain("throw new Error(");

      // The normal connector package is still written — wiring is additive, not a replacement.
      expect(existsSync(join(dir, "connectors", CONNECTOR, "package.json"))).toBe(true);

      // The two lines to paste, plus the corrected second-file guidance (see wiring.ts's doc
      // comment: the original brief named gateway-syncable-ids.ts, which is wrong).
      expect(output).toContain(
        'import { createZzstandaloneSyncable } from "../connectors/zzstandalone-sync.ts";',
      );
      expect(output).toContain("syncScheduler.register(createZzstandaloneSyncable());");
      expect(output).toContain("connector-catalog.ts");
      expect(output).not.toContain("GATEWAY_SYNCABLE_SERVICE_IDS");
    });
  });

  it("without --gateway-wiring writes nothing outside outDir and prints no wiring instructions", () => {
    withTempDir((dir) => {
      const { exitCode, output } = runCli([], dir);
      expect(exitCode).toBe(0);
      expect(output).not.toContain("Gateway wiring");
      expect(output).not.toContain("assemble-sync-registrations.ts");
      // Outside any checkout the default out-dir is connectors/<name>/ under the cwd, and it is
      // the only thing the run may leave behind.
      expect(readdirSync(dir)).toEqual(["connectors"]);
      expect(readdirSync(join(dir, "connectors"))).toEqual([CONNECTOR]);
    });
  });

  it("--gateway-wiring refuses to overwrite an existing target file, and writes nothing else", () => {
    withTempDir((dir) => {
      const nimbusRoot = makeFakeNimbusRoot(dir);
      const connectorsDir = join(nimbusRoot, "packages", "gateway", "src", "connectors");
      mkdirSync(connectorsDir, { recursive: true });
      // Stand in for a hand-authored real connector (or previously filled-in wiring) sitting
      // where this run would write — exactly the newrelic-sync.ts / datadog-sync.ts collision
      // CRITICAL 2 named.
      const preexisting = join(connectorsDir, "zzstandalone-sync.ts");
      writeFileSync(preexisting, "// hand-authored, do not touch\n", "utf8");

      const { exitCode, output } = runCli(["--gateway-wiring", nimbusRoot], dir);
      expect(exitCode).toBe(1);
      expect(output).toContain("zzstandalone-sync.ts");
      expect(output).toContain("already exists");
      expect(output).toContain("--force");
      // Untouched — refusal happens before any write, including the connector package itself.
      expect(readFileSync(preexisting, "utf8")).toBe("// hand-authored, do not touch\n");
      expect(existsSync(join(connectorsDir, "zzstandalone-mapping.ts"))).toBe(false);
      expect(existsSync(join(dir, "connectors", CONNECTOR))).toBe(false);
    });
  });

  it("--gateway-wiring --force overwrites an existing target file", () => {
    withTempDir((dir) => {
      const nimbusRoot = makeFakeNimbusRoot(dir);
      const connectorsDir = join(nimbusRoot, "packages", "gateway", "src", "connectors");
      mkdirSync(connectorsDir, { recursive: true });
      const preexisting = join(connectorsDir, "zzstandalone-sync.ts");
      writeFileSync(preexisting, "// stale content\n", "utf8");

      const { exitCode } = runCli(["--gateway-wiring", nimbusRoot, "--force"], dir);
      expect(exitCode).toBe(0);
      const rewritten = readFileSync(preexisting, "utf8");
      expect(rewritten).not.toBe("// stale content\n");
      expect(rewritten).toContain("export function createZzstandaloneSyncable(): Syncable");
    });
  });

  it("rejects --standalone with --gateway-wiring, writing nothing anywhere", () => {
    withTempDir((dir) => {
      const nimbusRoot = makeFakeNimbusRoot(dir);
      const { exitCode, output } = runCli(["--standalone", "--gateway-wiring", nimbusRoot], dir);
      expect(exitCode).toBe(1);
      expect(output).toContain("servers target only");
      // The root itself now pre-exists (it has to, to pass the checkout test), so the
      // meaningful assertion is that no Gateway tree was scaffolded inside it.
      expect(
        existsSync(
          join(nimbusRoot, "packages", "gateway", "src", "connectors", "zzstandalone-sync.ts"),
        ),
      ).toBe(false);
      expect(existsSync(join(dir, CONNECTOR))).toBe(false);
    });
  });

  it("a second --standalone run keeps an edited package, and --force replaces it", () => {
    withTempDir((dir) => {
      const server = join(dir, CONNECTOR, "src", "server.ts");
      expect(runCli(["--standalone"], dir).exitCode).toBe(0);
      const generated = readFileSync(server, "utf8");
      writeFileSync(server, "// my own handlers\n", "utf8");

      for (const args of [["--standalone"], ["--standalone", "--dry-run"]]) {
        const { exitCode, output } = runCli(args, dir);
        expect(exitCode).toBe(1);
        expect(output).toContain("--force");
        expect(output).not.toContain("Created");
        expect(output).not.toContain("Would write");
        expect(readFileSync(server, "utf8")).toBe("// my own handlers\n");
      }

      const preview = runCli(["--standalone", "--force", "--dry-run"], dir);
      expect(preview.exitCode).toBe(0);
      expect(preview.output).toContain("Would write");
      expect(readFileSync(server, "utf8")).toBe("// my own handlers\n");

      expect(runCli(["--standalone", "--force"], dir).exitCode).toBe(0);
      expect(readFileSync(server, "utf8")).toBe(generated);
    });
  });

  it("--standalone generates into an empty directory that already exists", () => {
    withTempDir((dir) => {
      mkdirSync(join(dir, CONNECTOR), { recursive: true });
      expect(runCli(["--standalone"], dir).exitCode).toBe(0);
    });
  });

  it("--out-dir overrides the default for both targets, without changing the target", () => {
    withTempDir((dir) => {
      const explicit = join(dir, "elsewhere");
      expect(runCli(["--standalone", "--out-dir", explicit], dir).exitCode).toBe(0);
      expect(readFileSync(join(explicit, "src", "server.ts"), "utf8")).toContain(
        "@nimbus-dev/sdk/connector-kit",
      );
      expect(existsSync(join(dir, CONNECTOR))).toBe(false);
    });
  });
});

describe("CLI surface", () => {
  it("--version prints the package version", () => {
    withTempDir((dir) => {
      const { exitCode, output } = runCli(["--version"], dir);
      expect(exitCode).toBe(0);
      expect(output.trim()).toMatch(/^\d+\.\d+\.\d+/);
    });
  });

  it("suggests the intended flag on a near-miss typo", () => {
    withTempDir((dir) => {
      const { exitCode, output } = runCli(["--standlone"], dir);
      expect(exitCode).toBe(1);
      expect(output).toContain("Did you mean --standalone?");
    });
  });

  it("points a wildly wrong flag at --help rather than guessing", () => {
    // A suggestion that is merely the closest of a short list, rather than actually close,
    // sends people to the wrong flag with confidence.
    withTempDir((dir) => {
      const { output } = runCli(["--xyzzy-nonsense"], dir);
      expect(output).toContain("--help");
      expect(output).not.toContain("Did you mean");
    });
  });

  it("names the flag and the file when --spec cannot be read", () => {
    withTempDir((dir) => {
      const { exitCode, output } = runCli(["--spec", "no-such-file.json"], dir);
      expect(exitCode).toBe(1);
      expect(output).toContain("--spec: cannot read");
      expect(output).not.toContain("ENOENT");
    });
  });

  it("names the file when --spec is not valid JSON", () => {
    withTempDir((dir) => {
      writeFileSync(join(dir, "bad.json"), "{ not json", "utf8");
      const { exitCode, output } = runCli(["--spec", join(dir, "bad.json")], dir);
      expect(exitCode).toBe(1);
      expect(output).toContain("bad.json is not valid JSON");
    });
  });

  /**
   * The published JSON Schema's false green, stated where the user meets it.
   *
   * It is documented in the schema document's own `description`, in docs/SPEC-RULES.md's
   * *Editor support* section and in ROADMAP-LIMITATIONS — all three of which require the reader to already be
   * looking. The moment they are not looking is this one: the CLI has just refused a file their
   * editor called clean, and `parseSpec`'s message says nothing about a schema.
   */
  it("tells a rejected --spec that the published schema cannot check the rule it broke", () => {
    withTempDir((dir) => {
      // `default` without `optional: true` — one of the three cases docs/SPEC-RULES.md names as
      // green in an editor and refused here, because it is a refinement JSON Schema cannot express.
      const spec = JSON.parse(readFileSync(specPath, "utf8")) as {
        tools: { args?: Record<string, unknown> }[];
      };
      spec.tools[0]!.args = { limit: { type: "number", default: 20 } };
      writeFileSync(join(dir, "bad-spec.json"), JSON.stringify(spec), "utf8");

      const { exitCode, output } = runCli(["--spec", join(dir, "bad-spec.json")], dir);
      expect(exitCode).toBe(1);
      // The refusal itself is unchanged — parseSpec's message is one line per issue and
      // test/spec.test.ts pins that count, which is why the sentence is appended out here.
      expect(output).toContain('an argument declaring "default"');
      expect(output).toContain("STRUCTURE only");
      expect(output).toContain("Editor support");
    });
  });

  it("says nothing about the schema when --spec is merely unreadable", () => {
    // The sentence is about a spec the schema ACCEPTED and the CLI refused. Attaching it to
    // "cannot read" or "not valid JSON" would be noise on two failures it does not explain.
    withTempDir((dir) => {
      const { output } = runCli(["--spec", "no-such-file.json"], dir);
      expect(output).not.toContain("STRUCTURE only");
    });
  });

  it("refuses --gateway-wiring at a directory that is not a Nimbus checkout", () => {
    // The whole point: a typo'd path used to silently scaffold packages/gateway/src/
    // connectors/ inside whatever directory was named, and report success.
    withTempDir((dir) => {
      const notNimbus = join(dir, "not-nimbus");
      mkdirSync(notNimbus, { recursive: true });
      const { exitCode, output } = runCli(["--gateway-wiring", notNimbus], dir);
      expect(exitCode).toBe(1);
      expect(output).toContain("does not look like a Nimbus checkout");
      expect(output).toContain(join("packages", "gateway", "src", "connectors"));
      expect(existsSync(join(notNimbus, "packages"))).toBe(false);
    });
  });
});
