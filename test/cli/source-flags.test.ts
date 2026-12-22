/** Parsing the flags that name where a spec comes from: --from-connector, --partial, --from-openapi and --op. */

import { describe, expect, it } from "bun:test";
import { parseCliArgs } from "../../src/cli-args.ts";

describe("parseCliArgs", () => {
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
