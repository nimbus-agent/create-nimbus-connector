import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { renderTree, USAGE } from "../src/cli.ts";
import { parseCliArgs } from "../src/cli-args.ts";
import { emitReadme } from "../src/emit/readme.ts";
import { buildSpec, type PromptAnswers } from "../src/prompt-spec.ts";
import { registrarName } from "../src/spec.ts";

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

  describe("--from-connector", () => {
    it("is undefined by default", () => {
      expect(parseCliArgs(["acme"]).fromConnector).toBeUndefined();
    });

    it("is set by the flag", () => {
      expect(parseCliArgs(["--from-connector", "/tmp/some-connector"]).fromConnector).toBe(
        "/tmp/some-connector",
      );
    });

    it("rejects --from-connector with no following value", () => {
      expect(() => parseCliArgs(["--from-connector"])).toThrow(/--from-connector/);
    });

    it("still accepts --from-connector on its own", () => {
      expect(() => parseCliArgs(["--from-connector", "/tmp/x"])).not.toThrow();
    });

    it("rejects --from-connector combined with --spec, naming both flags", () => {
      expect(() => parseCliArgs(["--from-connector", "/tmp/x", "--spec", "x.json"])).toThrow(
        /--from-connector/,
      );
      expect(() => parseCliArgs(["--from-connector", "/tmp/x", "--spec", "x.json"])).toThrow(
        /--spec/,
      );
    });

    it("rejects --from-connector combined with a positional name", () => {
      expect(() => parseCliArgs(["acme", "--from-connector", "/tmp/x"])).toThrow(
        /--from-connector/,
      );
    });

    it("rejects --from-connector combined with --gateway-wiring", () => {
      expect(() =>
        parseCliArgs(["--from-connector", "/tmp/x", "--gateway-wiring", "C:/gitrep/Nimbus"]),
      ).toThrow(/--gateway-wiring/);
    });

    // I4 (final whole-branch review): --out-dir, --standalone, --license and --dry-run were
    // accepted alongside --from-connector with zero effect — silently ignored, which
    // assertFlagCombination's own docstring calls a worse outcome than a loud rejection. Each
    // is checked the same way the three refusals above already are.
    it("rejects --from-connector combined with --out-dir, since it writes nothing to redirect", () => {
      expect(() => parseCliArgs(["--from-connector", "/tmp/x", "--out-dir", "/tmp/y"])).toThrow(
        /--out-dir/,
      );
    });

    it("rejects --from-connector combined with --standalone, since the target comes from the directory read", () => {
      expect(() => parseCliArgs(["--from-connector", "/tmp/x", "--standalone"])).toThrow(
        /--standalone/,
      );
    });

    // The worst pair the review named: BOTH flags are dead here, and --license exists only to
    // be gated on --standalone — so this must fail on --from-connector's own rule, not on the
    // generic "--license needs --standalone" one two flags away from what the user actually
    // typed. Asserted on the exact combination, not just --license alone, in case a future edit
    // reorders the checks and this pair starts throwing the wrong message again.
    it("rejects --from-connector --standalone --license MIT — the worst pair, both flags dead", () => {
      expect(() =>
        parseCliArgs(["--from-connector", "/tmp/x", "--standalone", "--license", "MIT"]),
      ).toThrow(/--from-connector/);
    });

    it("rejects --from-connector combined with --license alone (no --standalone)", () => {
      expect(() => parseCliArgs(["--from-connector", "/tmp/x", "--license", "MIT"])).toThrow(
        /--from-connector/,
      );
    });

    it("rejects --from-connector combined with --dry-run, since it never writes files either way", () => {
      expect(() => parseCliArgs(["--from-connector", "/tmp/x", "--dry-run"])).toThrow(/--dry-run/);
    });

    // Previously this fell through to "--force only applies to --gateway-wiring. Add it, or drop
    // --force." — and --from-connector with --gateway-wiring is refused, so the first half of
    // that advice led nowhere. It must fail on --from-connector's own rule.
    it("rejects --from-connector combined with --force on its own rule, not --gateway-wiring's", () => {
      expect(() => parseCliArgs(["--from-connector", "/tmp/x", "--force"])).toThrow(
        /--from-connector/,
      );
      expect(() => parseCliArgs(["--from-connector", "/tmp/x", "--force"])).not.toThrow(
        /Add it, or drop --force/,
      );
    });
  });

  describe("--partial", () => {
    it("defaults to false", () => {
      expect(parseCliArgs(["acme"]).partial).toBe(false);
    });

    it("is set by the flag when combined with --from-connector", () => {
      expect(parseCliArgs(["--from-connector", "/tmp/x", "--partial"]).partial).toBe(true);
    });

    it("rejects --partial without --from-connector rather than ignoring it", () => {
      expect(() => parseCliArgs(["acme", "--partial"])).toThrow(/--from-connector/);
    });
  });

  describe("--from-openapi and --list-operations", () => {
    it("are undefined and false by default", () => {
      expect(parseCliArgs(["acme"]).fromOpenapi).toBeUndefined();
      expect(parseCliArgs(["acme"]).listOperations).toBe(false);
    });

    it("are set by their flags", () => {
      const opts = parseCliArgs(["--from-openapi", "widgets.yaml", "--list-operations"]);
      expect(opts.fromOpenapi).toBe("widgets.yaml");
      expect(opts.listOperations).toBe(true);
    });

    it("rejects --from-openapi with no following value", () => {
      expect(() => parseCliArgs(["--from-openapi"])).toThrow(/--from-openapi/);
    });

    it("rejects --list-operations alone, naming the flag that is missing", () => {
      expect(() => parseCliArgs(["--list-operations"])).toThrow(/--from-openapi/);
    });

    it("rejects --from-openapi combined with --from-connector, naming both", () => {
      const argv = ["--from-openapi", "w.yaml", "--from-connector", "/tmp/x"];
      expect(() => parseCliArgs(argv)).toThrow(/--from-openapi/);
      expect(() => parseCliArgs(argv)).toThrow(/--from-connector/);
    });

    it("rejects --from-openapi combined with --spec, naming both", () => {
      const argv = ["--from-openapi", "w.yaml", "--spec", "x.json"];
      expect(() => parseCliArgs(argv)).toThrow(/--from-openapi/);
      expect(() => parseCliArgs(argv)).toThrow(/--spec/);
    });

    it("rejects --from-openapi combined with a positional name", () => {
      expect(() => parseCliArgs(["acme", "--from-openapi", "w.yaml"])).toThrow(/info\.title/);
    });

    // The write-shaping flags are all dead here for one reason, and they are reported in one
    // message rather than one run each — and on --from-openapi's own rule, not on the generic
    // "--license needs --standalone" one, which would send the user to an equally dead flag.
    it("rejects every write-shaping flag in one message that names each of them", () => {
      const argv = [
        "--from-openapi",
        "w.yaml",
        "--list-operations",
        "--standalone",
        "--license",
        "MIT",
        "--out-dir",
        "/tmp/x",
        "--dry-run",
        "--gateway-wiring",
        "C:/x",
      ];
      for (const flag of [
        "--standalone",
        "--license",
        "--out-dir",
        "--dry-run",
        "--gateway-wiring",
      ]) {
        expect(() => parseCliArgs(argv)).toThrow(flag);
      }
      expect(() => parseCliArgs(argv)).toThrow(/--from-openapi/);
    });

    // --force and --partial are each gated on a flag that is itself refused alongside
    // --from-openapi, so their own messages ("add --gateway-wiring", "add --from-connector")
    // point at commands this CLI would also reject. They belong in the group, not after it.
    it("rejects --force and --partial too, rather than sending the user to a refused flag", () => {
      const withForce = ["--from-openapi", "w.yaml", "--list-operations", "--force"];
      expect(() => parseCliArgs(withForce)).toThrow(/--force/);
      expect(() => parseCliArgs(withForce)).toThrow(/--from-openapi/);

      const withPartial = ["--from-openapi", "w.yaml", "--list-operations", "--partial"];
      expect(() => parseCliArgs(withPartial)).toThrow(/--partial/);
      expect(() => parseCliArgs(withPartial)).toThrow(/--from-openapi/);
    });

    it("still accepts --from-openapi with --list-operations on their own", () => {
      expect(() => parseCliArgs(["--from-openapi", "w.yaml", "--list-operations"])).not.toThrow();
    });
  });

  describe("--op", () => {
    it("is an empty list by default and collects every occurrence in order", () => {
      expect(parseCliArgs(["acme"]).ops).toEqual([]);
      const opts = parseCliArgs(["--from-openapi", "w.yaml", "--op", "b", "--op", "a"]);
      // Selection order, not document order: it is what the printed spec's tool order follows.
      expect(opts.ops).toEqual(["b", "a"]);
    });

    it("rejects --op with no following value", () => {
      expect(() => parseCliArgs(["--from-openapi", "w.yaml", "--op"])).toThrow(/--op/);
    });

    it("rejects --op without --from-openapi, naming the flag that is missing", () => {
      expect(() => parseCliArgs(["acme", "--op", "listWidgets"])).toThrow(/--from-openapi/);
    });

    // Both flags read the same document and only one of them can produce output, so accepting
    // the pair would silently discard whichever lost.
    it("rejects --op combined with --list-operations, naming both", () => {
      const argv = ["--from-openapi", "w.yaml", "--list-operations", "--op", "listWidgets"];
      expect(() => parseCliArgs(argv)).toThrow(/--op/);
      expect(() => parseCliArgs(argv)).toThrow(/--list-operations/);
    });

    /**
     * The pinned answer to Task 1's provisional one: a bare `--from-openapi` is an error naming
     * both flags that give it something to do. Checked at parse time rather than in main(), so it
     * is a flag-combination rule like every other one in this file.
     */
    it("rejects a bare --from-openapi, naming both --op and --list-operations", () => {
      expect(() => parseCliArgs(["--from-openapi", "w.yaml"])).toThrow(/--op/);
      expect(() => parseCliArgs(["--from-openapi", "w.yaml"])).toThrow(/--list-operations/);
    });

    it("accepts --from-openapi with one or more --op", () => {
      const argv = ["--from-openapi", "w.yaml", "--op", "listWidgets", "--op", "getWidget"];
      expect(() => parseCliArgs(argv)).not.toThrow();
    });

    /**
     * The wrong-advice trap this file closes twice elsewhere. On their own, `--list-operations`
     * and `--op` say "Add --from-openapi <doc>" — a command that is itself refused alongside
     * `--spec` and `--from-connector`, so the message must name the real conflict instead.
     */
    it("names the flag that already supplies a spec, rather than sending the user to --from-openapi", () => {
      for (const [argv, conflicting] of [
        [["--from-connector", "/tmp/x", "--list-operations"], "--from-connector"],
        [["--from-connector", "/tmp/x", "--op", "listWidgets"], "--from-connector"],
        [["--spec", "x.json", "--op", "listWidgets"], "--spec"],
      ] as const) {
        expect(() => parseCliArgs(argv)).toThrow(conflicting);
        expect(() => parseCliArgs(argv)).not.toThrow(/Add --from-openapi/);
      }
    });

    it("names both OpenAPI-only flags at once rather than one refusal per run", () => {
      const argv = ["--spec", "x.json", "--list-operations", "--op", "listWidgets"];
      expect(() => parseCliArgs(argv)).toThrow(/--list-operations and --op/);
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

describe("buildSpec (promptForSpec's spec-construction logic)", () => {
  const base: Omit<PromptAnswers, "authKind" | "headerName"> = {
    name: "acme",
    displayName: "Acme",
    serviceLabel: "Acme",
    description: "Acme connector. Read-focused.",
    baseUrl: "https://api.acme.com",
    envVar: "ACME_TOKEN",
    toolNames: ["acme_list"],
  };

  it("maps auth: bearer to style: rest-kit with a single auth: bearer env entry", () => {
    const spec = buildSpec({ ...base, authKind: "bearer", headerName: "" });
    expect(spec.style).toBe("rest-kit");
    expect(spec.env).toHaveLength(1);
    expect(spec.env[0]?.auth).toBe("bearer");
    expect(spec.env[0]?.vars).toEqual(["ACME_TOKEN"]);
    expect(spec.fetchHelper!.headers).toBeUndefined();
  });

  it("maps auth: token to style: hand-rolled with a single auth: headers env entry", () => {
    const spec = buildSpec({ ...base, authKind: "token", headerName: "X-Api-Key" });
    expect(spec.style).toBe("hand-rolled");
    expect(spec.env).toHaveLength(1);
    expect(spec.env[0]?.auth).toBe("headers");
    expect(spec.env[0]?.headerNames).toEqual(["X-Api-Key"]);
    expect(spec.fetchHelper!.headers).toBe("headers");
  });

  it("maps auth: basic to style: hand-rolled with a single auth: headers env entry", () => {
    const spec = buildSpec({ ...base, authKind: "basic", headerName: "Authorization" });
    expect(spec.style).toBe("hand-rolled");
    expect(spec.env).toHaveLength(1);
    expect(spec.env[0]?.auth).toBe("headers");
    expect(spec.env[0]?.headerNames).toEqual(["Authorization"]);
    expect(spec.fetchHelper!.headers).toBe("headers");
  });

  it("emits every requested tool as impl: stub", () => {
    const spec = buildSpec({
      ...base,
      authKind: "bearer",
      headerName: "",
      toolNames: ["acme_list", "acme_get"],
    });
    expect(spec.tools).toHaveLength(2);
    expect(spec.tools.every((t) => t.impl === "stub")).toBe(true);
  });

  it("sets title from displayName for a hyphenated name (F1)", () => {
    const spec = buildSpec({
      ...base,
      name: "google-meet",
      displayName: "Google Meet",
      authKind: "bearer",
      headerName: "",
    });
    expect(spec.title).toBe("Google Meet");
    expect(emitReadme(spec, "servers").content).toContain("# Google Meet Connector");
    expect(registrarName(spec)).toBe("registerGoogleMeetTool");
  });

  it("throws a message naming the base URL field and value when it is not a valid URL", () => {
    expect(() =>
      buildSpec({ ...base, authKind: "bearer", headerName: "", baseUrl: "not-a-url" }),
    ).toThrow(/not-a-url/);
    try {
      buildSpec({ ...base, authKind: "bearer", headerName: "", baseUrl: "not-a-url" });
      throw new Error("expected buildSpec to throw");
    } catch (e) {
      expect((e as Error).message).toContain("not-a-url");
      expect((e as Error).message).toMatch(/base api url/i);
    }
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
    for (const m of USAGE.matchAll(/^ {2}(--[a-z-]+)/gm)) {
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
