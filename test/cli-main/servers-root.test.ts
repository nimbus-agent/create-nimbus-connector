/** The real binary writing into a nimbus-mcp-servers checkout. */

import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { CONNECTOR, runCli, tmp, withTempDir } from "../support/cli-process.ts";

afterAll(tmp.cleanup);

/** A hand-built nimbus-mcp-servers root: the two marker files and a root package.json. */
function makeServersRoot(dir: string, exportsLines: readonly string[] = []): string {
  const root = join(dir, "servers-root");
  mkdirSync(join(root, "shared"), { recursive: true });
  mkdirSync(join(root, "connectors"), { recursive: true });
  writeFileSync(join(root, "shared", "connector-server.ts"), "// marker\n", "utf8");
  const lines = [
    '    ".": "./standalone/src/bin.ts"',
    '    "./package.json": "./package.json"',
    '    "./airflow": "./connectors/airflow/src/server.ts"',
    '    "./zotero": "./connectors/zotero/src/server.ts"',
    ...exportsLines,
  ];
  writeFileSync(
    join(root, "package.json"),
    `{\n  "name": "@nimbus-dev/connectors",\n  "dependencies": {\n` +
      `    "@modelcontextprotocol/sdk": "7.7.7",\n    "@nimbus-dev/sdk": "^7.0.0",\n    "zod": "^7.1.0"\n  },\n` +
      `  "exports": {\n${lines.join(",\n")}\n  }\n}\n`,
    "utf8",
  );
  return root;
}

describe("writing into a nimbus-mcp-servers checkout", () => {
  it("writes connectors/<name>/, registers the export, reads the ranges and names the count step", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      const { exitCode, output } = runCli([], root);
      expect(exitCode).toBe(0);
      const pkg = JSON.parse(
        readFileSync(join(root, "connectors", CONNECTOR, "package.json"), "utf8"),
      );
      expect(pkg.private).toBe(true);
      expect(pkg.dependencies).toEqual({
        "@modelcontextprotocol/sdk": "7.7.7",
        "@nimbus-dev/sdk": "^7.0.0",
        zod: "^7.1.0",
      });
      const rootPkg = readFileSync(join(root, "package.json"), "utf8");
      expect(Object.keys(JSON.parse(rootPkg).exports)).toEqual([
        ".",
        "./package.json",
        "./airflow",
        "./zotero",
        "./zzstandalone",
      ]);
      expect(rootPkg).toContain(`"./zzstandalone": "./connectors/zzstandalone/src/server.ts"`);
      expect(output).toContain("scripts/connector-gates.test.ts");
    });
  });

  it("applies the root edits when --out-dir points into the root", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      const out = join(root, "connectors", CONNECTOR);
      const { exitCode } = runCli(["--out-dir", out], dir);
      expect(exitCode).toBe(0);
      expect(existsSync(join(out, "package.json"))).toBe(true);
      expect(readFileSync(join(root, "package.json"), "utf8")).toContain('"./zzstandalone"');
    });
  });

  it("outside any root writes connectors/<name>/ under cwd, skips root edits and says so", () => {
    withTempDir((dir) => {
      const { exitCode, output } = runCli([], dir);
      expect(exitCode).toBe(0);
      expect(existsSync(join(dir, "connectors", CONNECTOR, "package.json"))).toBe(true);
      expect(output).toContain("root edits skipped");
      expect(output).toContain("default dependency ranges");
      const pkg = JSON.parse(
        readFileSync(join(dir, "connectors", CONNECTOR, "package.json"), "utf8"),
      );
      expect(pkg.dependencies["@nimbus-dev/sdk"]).not.toBe("^7.0.0");
    });
  });

  it("prints each target-side edit exactly, and makes none of them", () => {
    // The three files nimbus-mcp-servers pins the connector set in. The CLI computes each edit
    // from the spec and these files and prints it; it never writes them (src/next-steps.ts).
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      const files: Record<string, string> = {
        "scripts/connector-gates.test.ts": "    expect(connectorDirs(ROOT)).toHaveLength(100);\n",
        "docs/standalone-launcher.md":
          "Today **all 100 are eligible** — 52 declare no mutating tools, and the other 48 have had\n",
      };
      for (const [rel, text] of Object.entries(files)) {
        mkdirSync(dirname(join(root, rel)), { recursive: true });
        writeFileSync(join(root, rel), text, "utf8");
      }
      const { exitCode, output } = runCli([], root);
      expect(exitCode).toBe(0);
      expect(output).toContain(
        "next-step 1/3: scripts/connector-gates.test.ts — raise the connector-directory count by one\n" +
          "--- replace\nexpect(connectorDirs(ROOT)).toHaveLength(100)\n" +
          "--- with\nexpect(connectorDirs(ROOT)).toHaveLength(101)\n--- end",
      );
      expect(output).toContain("--- replace\nall 100 are eligible\n--- with\nall 101 are eligible");
      expect(output).toContain("--- replace\n52 declare no mutating tools\n--- with\n53 declare");
      expect(output).not.toContain("next-step-manual");
      for (const [rel, text] of Object.entries(files)) {
        expect(readFileSync(join(root, rel), "utf8")).toBe(text);
      }
    });
  });

  // A --force regeneration replaces a connector; it adds none. Following the add-a-connector steps
  // after one would raise the counts with no new directory and insert a duplicate WRITES key, so
  // they are withheld and one manual step says what a replacement may still need.
  it("prints no count edits for a --force replacement, of the directory or of the export key", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      const files: Record<string, string> = {
        "scripts/connector-gates.test.ts": "    expect(connectorDirs(ROOT)).toHaveLength(100);\n",
        "docs/standalone-launcher.md":
          "Today **all 100 are eligible** — 52 declare no mutating tools, and the other 48 have had\n",
      };
      for (const [rel, text] of Object.entries(files)) {
        mkdirSync(dirname(join(root, rel)), { recursive: true });
        writeFileSync(join(root, rel), text, "utf8");
      }
      const first = runCli([], root);
      expect(first.exitCode).toBe(0);
      expect(first.output).toContain("next-step 1/3:");

      // The directory and the export key both exist now.
      for (const args of [["--force"], ["--force", "--dry-run"]]) {
        const again = runCli(args, root);
        expect(again.exitCode).toBe(0);
        expect(again.output).not.toContain("next-step 1/");
        expect(again.output).not.toContain("--- replace");
        expect(again.output).toContain(
          "next-step-manual: replacement: zzstandalone already existed",
        );
      }

      // The export key alone: the directory is gone, but the key says the connector was there.
      rmSync(join(root, "connectors", CONNECTOR), { recursive: true });
      const keyOnly = runCli(["--force"], root);
      expect(keyOnly.exitCode).toBe(0);
      expect(keyOnly.output).toContain("next-step-manual: replacement:");
      expect(keyOnly.output).not.toContain("--- replace");
    });
  });

  // A root was found but --out-dir is not <root>/connectors/<name>: the export is not registered,
  // and the user still needs the steps — exact ones while the directory is under connectors/.
  it("prints next steps when --out-dir is not <root>/connectors/<name>", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      mkdirSync(join(root, "scripts"), { recursive: true });
      writeFileSync(
        join(root, "scripts", "connector-gates.test.ts"),
        "    expect(connectorDirs(ROOT)).toHaveLength(100);\n",
        "utf8",
      );

      const under = runCli(["--out-dir", join(root, "connectors", "elsewhere")], dir);
      expect(under.exitCode).toBe(0);
      expect(under.output).toContain("was not registered");
      expect(under.output).toContain('"./elsewhere": "./connectors/elsewhere/src/server.ts"');
      expect(under.output).toContain("--- with\nexpect(connectorDirs(ROOT)).toHaveLength(101)");

      const outside = runCli(["--out-dir", join(root, "not-connectors", CONNECTOR)], dir);
      expect(outside.exitCode).toBe(0);
      expect(outside.output).toContain("was not registered");
      expect(outside.output).toContain("scripts/connector-gates.test.ts: raise");
      expect(outside.output).not.toContain("--- replace");
    });
  });

  it("prints the steps as manual when the checkout lacks the files they edit", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      const { output } = runCli([], root);
      expect(output).toContain("next-step-manual: scripts/connector-gates.test.ts");
      expect(output).toContain("next-step-manual: docs/standalone-launcher.md");
    });
  });

  it("outside any root, lists the edits generically", () => {
    withTempDir((dir) => {
      const { output } = runCli([], dir);
      expect(output).toContain("scripts/connector-gates.test.ts: raise");
      expect(output).toContain('"<n> declare no mutating tools"');
    });
  });

  it("--dry-run writes nothing and prints the export line", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      const before = readFileSync(join(root, "package.json"), "utf8");
      const { exitCode, output } = runCli(["--dry-run"], root);
      expect(exitCode).toBe(0);
      expect(output).toContain(`"./zzstandalone": "./connectors/zzstandalone/src/server.ts"`);
      expect(existsSync(join(root, "connectors", CONNECTOR))).toBe(false);
      expect(readFileSync(join(root, "package.json"), "utf8")).toBe(before);
    });
  });

  it("refuses an export key that already exists, writing nothing; --force replaces it", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir, ['    "./zzstandalone": "./old.ts"']);
      const refused = runCli([], root);
      expect(refused.exitCode).toBe(1);
      expect(refused.output).toContain('"./zzstandalone" already exists');
      expect(existsSync(join(root, "connectors", CONNECTOR))).toBe(false);

      expect(runCli(["--force"], root).exitCode).toBe(0);
      const exports = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).exports;
      expect(Object.keys(exports)).toHaveLength(5);
      expect(exports["./zzstandalone"]).toBe("./connectors/zzstandalone/src/server.ts");
    });
  });

  it("notes the pinned-range fallback when the root declares no ranges", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      const pkgPath = join(root, "package.json");
      writeFileSync(pkgPath, readFileSync(pkgPath, "utf8").replace('"zod"', '"zodx"'), "utf8");
      const { exitCode, output } = runCli([], root);
      expect(exitCode).toBe(0);
      expect(output).toContain(pkgPath);
      for (const k of ["@modelcontextprotocol/sdk", "@nimbus-dev/sdk", "zod"]) {
        expect(output).toContain(k);
      }
      expect(output).toContain("pinned");
    });
  });

  it("refuses a root with no readable package.json, writing nothing", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      rmSync(join(root, "package.json"));
      const { exitCode, output } = runCli([], root);
      expect(exitCode).toBe(1);
      expect(output).toContain("package.json could not be read");
      expect(output).not.toContain("pinned");
      expect(existsSync(join(root, "connectors", CONNECTOR))).toBe(false);
    });
  });

  it("refuses a non-empty connector directory without --force, writing nothing", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      const target = join(root, "connectors", CONNECTOR);
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, "mine.ts"), "// mine\n", "utf8");
      const before = readFileSync(join(root, "package.json"), "utf8");
      const { exitCode, output } = runCli([], root);
      expect(exitCode).toBe(1);
      expect(output).toContain(target);
      expect(output).toContain("--force");
      expect(readdirSync(target)).toEqual(["mine.ts"]);
      expect(readFileSync(join(root, "package.json"), "utf8")).toBe(before);

      expect(runCli(["--force"], root).exitCode).toBe(0);
      expect(existsSync(join(target, "package.json"))).toBe(true);
      expect(readFileSync(join(root, "package.json"), "utf8")).toContain('"./zzstandalone"');
    });
  });

  it("refuses an out-dir that is a regular file, clearly", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      const target = join(root, "connectors", CONNECTOR);
      writeFileSync(target, "x", "utf8");
      const { exitCode, output } = runCli(["--force"], root);
      expect(exitCode).toBe(1);
      expect(output).toContain("is not a directory");
      expect(output).not.toContain("ENOTDIR");
    });
  });

  it("--dry-run refuses a non-empty connector directory without --force, writing nothing", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      const target = join(root, "connectors", CONNECTOR);
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, "mine.ts"), "// mine\n", "utf8");
      const before = readFileSync(join(root, "package.json"), "utf8");
      const { exitCode, output } = runCli(["--dry-run"], root);
      expect(exitCode).toBe(1);
      expect(output).toContain("--force");
      expect(readdirSync(target)).toEqual(["mine.ts"]);
      expect(readFileSync(join(root, "package.json"), "utf8")).toBe(before);
    });
  });

  it("accepts an empty existing connector directory", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      mkdirSync(join(root, "connectors", CONNECTOR), { recursive: true });
      expect(runCli([], root).exitCode).toBe(0);
    });
  });

  it("applies the non-empty rule with no checkout too, and --force overrides it", () => {
    withTempDir((dir) => {
      const target = join(dir, "connectors", CONNECTOR);
      mkdirSync(target, { recursive: true });
      writeFileSync(join(target, "mine.ts"), "// mine\n", "utf8");
      const refused = runCli([], dir);
      expect(refused.exitCode).toBe(1);
      expect(refused.output).toContain("--force");
      expect(runCli(["--force"], dir).exitCode).toBe(0);
    });
  });

  it.skipIf(process.platform !== "win32" && process.platform !== "darwin")(
    "registers the export when --out-dir differs from the root only by case",
    () => {
      withTempDir((dir) => {
        const root = makeServersRoot(dir);
        const out = join(root.toUpperCase(), "connectors", CONNECTOR);
        const { exitCode } = runCli(["--out-dir", out], dir);
        expect(exitCode).toBe(0);
        expect(readFileSync(join(root, "package.json"), "utf8")).toContain('"./zzstandalone"');
      });
    },
  );

  it("--standalone inside a root registers nothing", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      const before = readFileSync(join(root, "package.json"), "utf8");
      expect(runCli(["--standalone"], root).exitCode).toBe(0);
      expect(readFileSync(join(root, "package.json"), "utf8")).toBe(before);
    });
  });

  it("--gateway-wiring refuses a directory without the gateway marker, naming it", () => {
    withTempDir((dir) => {
      const root = makeServersRoot(dir);
      const { exitCode, output } = runCli(["--gateway-wiring", root], dir);
      expect(exitCode).toBe(1);
      expect(output).toContain(join("packages", "gateway", "src", "connectors"));
    });
  });
});
