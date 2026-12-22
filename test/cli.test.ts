import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderTree, USAGE } from "../src/cli.ts";
import { parseCliArgs } from "../src/cli-args.ts";

describe("parseCliArgs", () => {
  it("reads a positional name", () => {
    expect(parseCliArgs(["slack"])).toEqual({
      name: "slack",
      dryRun: false,
      standalone: false,
      force: false,
      partial: false,
      listOperations: false,
      ops: [],
    });
  });

  it("reads --spec and --dry-run", () => {
    expect(parseCliArgs(["--spec", "fixtures/sentry.spec.json", "--dry-run"])).toEqual({
      specPath: "fixtures/sentry.spec.json",
      dryRun: true,
      standalone: false,
      force: false,
      partial: false,
      listOperations: false,
      ops: [],
    });
  });

  it("reads --out-dir", () => {
    expect(parseCliArgs(["x", "--out-dir", "/tmp/x"])).toEqual({
      name: "x",
      outDir: "/tmp/x",
      dryRun: false,
      standalone: false,
      force: false,
      partial: false,
      listOperations: false,
      ops: [],
    });
  });

  it("rejects an unknown flag", () => {
    expect(() => parseCliArgs(["--nope"])).toThrow(/--nope/);
  });

  it("rejects --spec with no following value", () => {
    expect(() => parseCliArgs(["--spec"])).toThrow(/--spec/);
  });

  it("rejects --out-dir with no following value", () => {
    expect(() => parseCliArgs(["--out-dir"])).toThrow(/--out-dir/);
  });

  it("rejects one of its own flags as --out-dir's value instead of writing into a directory of that name", () => {
    // `acme --out-dir --dry-run` took --dry-run as the directory: no dry run, and the package
    // written into ./--dry-run/ with exit 0. The flags are read off USAGE, which the --help tests
    // below hold to the parser, rather than copied here, where a new flag would be left out.
    const flags = [...USAGE.matchAll(/^ {2}(--[a-z-]+)/gm)].map((m) => m[1]!);
    expect(flags.length).toBeGreaterThan(5);
    for (const flag of flags) {
      expect(() => parseCliArgs(["acme", "--out-dir", flag]), flag).toThrow(
        `--out-dir requires a directory, and ${flag} is one of this CLI's flags`,
      );
    }
  });

  it("still takes a hyphen-leading --out-dir value that is not one of its flags", () => {
    // Refusing every leading hyphen would be the over-correction: -preview is a valid relative
    // directory. The refusal's own advice for a directory really named after a flag, ./--dry-run,
    // has to parse too — advice that is itself refused is worse than none.
    expect(parseCliArgs(["acme", "--out-dir", "-preview"]).outDir).toBe("-preview");
    expect(parseCliArgs(["acme", "--out-dir", "./--dry-run"]).outDir).toBe("./--dry-run");
  });

  it("rejects a positional name combined with --spec", () => {
    expect(() => parseCliArgs(["slack", "--spec", "x.json"])).toThrow(/--spec/);
  });

  it("rejects two positional names instead of silently keeping the last one", () => {
    // `acme crm` used to generate `crm` and drop `acme` without a word. The message names both,
    // and suggests the hyphenated name, which is the likely intent.
    expect(() => parseCliArgs(["acme", "crm"])).toThrow(
      'The connector name was given twice: "acme" and "crm" — pass one (for example "acme-crm").',
    );
  });

  it("still accepts a bare positional name", () => {
    expect(() => parseCliArgs(["slack"])).not.toThrow();
  });

  it("still accepts --spec alone with a value", () => {
    expect(() => parseCliArgs(["--spec", "x.json"])).not.toThrow();
  });

  describe("--standalone", () => {
    it("defaults to false", () => {
      expect(parseCliArgs(["acme"]).standalone).toBe(false);
    });

    it("is set by the flag", () => {
      expect(parseCliArgs(["acme", "--standalone"]).standalone).toBe(true);
    });

    it("carries --license through when standalone", () => {
      expect(parseCliArgs(["acme", "--standalone", "--license", "MIT"]).license).toBe("MIT");
    });

    it("leaves license undefined when the flag is absent", () => {
      expect(parseCliArgs(["acme", "--standalone"]).license).toBeUndefined();
    });

    it("rejects --license without --standalone rather than ignoring it", () => {
      expect(() => parseCliArgs(["acme", "--license", "MIT"])).toThrow(/--standalone/);
      expect(() => parseCliArgs(["acme", "--license", "MIT"])).toThrow(/AGPL-3\.0-only/);
    });

    it("rejects --license with no following value", () => {
      expect(() => parseCliArgs(["acme", "--standalone", "--license"])).toThrow(/--license/);
    });

    it("rejects a malformed --license at parse time, before any file is emitted", () => {
      expect(() => parseCliArgs(["acme", "--standalone", "--license", "  "])).toThrow(/non-empty/i);
      expect(() => parseCliArgs(["acme", "--standalone", "--license", "MIT!"])).toThrow(/"!"/);
    });

    it("combines with --spec and --out-dir", () => {
      expect(parseCliArgs(["--spec", "x.json", "--standalone", "--out-dir", "/tmp/x"])).toEqual({
        specPath: "x.json",
        outDir: "/tmp/x",
        standalone: true,
        dryRun: false,
        force: false,
        partial: false,
        listOperations: false,
        ops: [],
      });
    });
  });

  describe("--gateway-wiring", () => {
    it("is undefined by default", () => {
      expect(parseCliArgs(["acme"]).gatewayWiring).toBeUndefined();
    });

    it("is set by the flag", () => {
      expect(parseCliArgs(["acme", "--gateway-wiring", "C:/gitrep/Nimbus"]).gatewayWiring).toBe(
        "C:/gitrep/Nimbus",
      );
    });

    it("rejects --gateway-wiring with no following value", () => {
      expect(() => parseCliArgs(["acme", "--gateway-wiring"])).toThrow(/--gateway-wiring/);
    });

    // Final fix wave, MINOR 2. The README calls this flag servers-target only, and every
    // other conflict in this CLI already errors; this pairing was the one silently accepted.
    it("rejects --gateway-wiring with --standalone rather than accepting it silently", () => {
      expect(() => parseCliArgs(["acme", "--standalone", "--gateway-wiring", "C:/x"])).toThrow(
        /servers target only/,
      );
      // Order-independent: the check runs after the whole argv is parsed.
      expect(() => parseCliArgs(["acme", "--gateway-wiring", "C:/x", "--standalone"])).toThrow(
        /servers target only/,
      );
    });

    it("still accepts --gateway-wiring on its own", () => {
      expect(() => parseCliArgs(["acme", "--gateway-wiring", "C:/x"])).not.toThrow();
    });
  });

  describe("--force", () => {
    it("defaults to false", () => {
      expect(parseCliArgs(["acme"]).force).toBe(false);
    });

    it("is set by the flag when combined with --gateway-wiring", () => {
      expect(parseCliArgs(["acme", "--gateway-wiring", "C:/gitrep/Nimbus", "--force"]).force).toBe(
        true,
      );
    });

    it("is accepted on its own for the servers target, where it governs the export key", () => {
      expect(parseCliArgs(["acme", "--force"]).force).toBe(true);
    });

    it("rejects --force with --standalone and no --gateway-wiring rather than ignoring it", () => {
      expect(() => parseCliArgs(["acme", "--standalone", "--force"])).toThrow(/--gateway-wiring/);
    });
  });
});

describe("renderTree", () => {
  it("lists every file with its byte count", () => {
    const out = renderTree([
      { path: ["src", "server.ts"], content: "abc" },
      { path: ["README.md"], content: "hello" },
    ]);
    expect(out).toContain("src/server.ts");
    expect(out).toContain("3 bytes");
    expect(out).toContain("README.md");
    expect(out).toContain("5 bytes");
  });
});

describe("--help", () => {
  // parseFlags lives in src/cli-args.ts, USAGE in src/cli.ts: the two are compared across files.
  const cliSource = readFileSync(join(import.meta.dir, "..", "src", "cli-args.ts"), "utf8");

  /**
   * Usage text that drifts from the parser is worse than no usage text: it documents flags
   * that do not exist, or omits ones that do, and nothing fails. parseFlags is the source of
   * truth, so the flags it compares against are extracted from the source and required to
   * appear in USAGE.
   *
   * The extraction reads parseFlags' `case` labels. It read `a === "--flag"` while that function
   * was an else-if chain, and this assertion is what failed when the chain became a switch — which
   * is the guard working: an extraction that silently matched nothing would have left `parsed`
   * empty and passed every loop below it vacuously. The `toBeGreaterThan` is what stops that,
   * and it is why the pattern may be re-aimed but must never be widened to "match anything".
   */
  it("documents every flag parseFlags accepts", () => {
    const parsed = [...cliSource.matchAll(/^\s*case "(--[a-z-]+)":/gm)].map((m) => m[1]!);
    expect(parsed.length).toBeGreaterThan(5);
    for (const flag of parsed) {
      expect(USAGE).toContain(flag);
    }
  });

  it("documents no flag parseFlags would reject", () => {
    // The reverse direction: a line in USAGE for a flag that does not exist sends the user
    // to "Unknown flag", which is exactly the experience --help is here to prevent.
    const documented = [...USAGE.matchAll(/^ {2}(--[a-z-]+)/gm)];
    expect(documented.length).toBeGreaterThan(5);
    for (const m of documented) {
      const flag = m[1]!;
      // Handled before parseCliArgs by design, so the parser never sees them.
      if (flag === "--help" || flag === "--version") continue;
      expect(() => parseCliArgs([flag, "x"])).not.toThrow(/Unknown flag/);
    }
  });

  it("names the path-template syntax, the one thing that fails silently without it", () => {
    expect(USAGE).toContain("${arg.NAME}");
    expect(USAGE).toMatch(/\{id\}.*rejected|rejected.*\{id\}/s);
  });
});
