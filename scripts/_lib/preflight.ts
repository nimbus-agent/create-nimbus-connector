/**
 * The local gate sequence, as a decision rather than a script: which gate runs, in what order,
 * whether the run may call itself fully verified, and which of PASS/FAIL/SKIP each gate is
 * printed as.
 *
 * ## Why an aggregator is the most dangerous thing in this repository
 *
 * Every gate here exists because something passed while asserting nothing, and several of them
 * were rewritten more than once as the next hole opened. A *preflight* inherits all of that and
 * adds a new failure mode one level up: two of the six gates each need a checkout of another
 * AGPL repository — `wiring:conformance` a Nimbus checkout, `acceptance` a nimbus-mcp-servers
 * one — which most machines and every CI runner lack, so the obvious implementation —
 * run what you can, print "preflight passed" — reports a HALF run in the words of a whole one.
 * That would not be a gate with a hole in it; it would be a gate that manufactures false greens
 * for every gate it skipped at once.
 *
 * Two things prevent it, and both are asserted in test/scripts/preflight.test.ts rather than
 * trusted:
 *
 *   1. **A missing root SKIPS loudly, by name.** A gate whose own root was not given stays in the
 *      report with `status: "skip"` and a reason naming the flag that would run it. Neither root
 *      stands in for the other: `--servers-root` alone leaves `wiring:conformance` skipped. They
 *      are never dropped from the
 *      results — a gate that vanishes is one nobody notices is missing — and never folded into
 *      the pass count. `scripts/_lib/checks.ts` draws the same three-state distinction for the
 *      same reason, and `scripts/standalone-acceptance.ts` is where the pattern was set.
 *   2. **`fullyVerified` is true only when every gate has `status === "pass"`.** It is the sole
 *      thing `verdict` below is allowed to gate its success sentence on, so "skip" can never
 *      reach a sentence that means "everything ran". Computing it as "nothing failed" would be
 *      the bug: a skip is not a failure, which is exactly why it must not read as a pass either.
 *
 * ## Why the root is not sniffed for
 *
 * `resolveNimbusRoot` finds a sibling `Nimbus/` checkout without being told, and
 * `wiring:conformance` uses it. Preflight deliberately does not: it runs each root-taking gate
 * only when the caller names that gate's root. Otherwise the same command means six gates on one
 * machine and five on the next, and the sentence it prints would mean two different things
 * depending on what happens to sit beside the checkout. An explicit flag makes "preflight is fully
 * verified" one claim.
 *
 * ## Why the driver is a driver
 *
 * Everything decidable from the arguments alone lives here, where a test reaches it with an
 * injected `run` and nothing spawns; `scripts/preflight.ts` keeps only the parts that need a
 * subprocess. That is this directory's standing convention — `scripts/_lib/build-schema.ts`'s
 * header states it, and gives the drift reason a `_lib` split carries there. The second reason,
 * the one that applies here, is `scripts/_lib/build-spec-doc.ts`'s: a driver no test imports never
 * enters the coverage report at all, so logic left inline behind an `import.meta.main` guard is
 * logic no per-file floor is measuring.
 *
 * The rule is easier to state than to hold to. `verdict` was moved here on it and `toCheck` was
 * left behind, which put the whole PASS/FAIL/SKIP label mapping — the six lines a reader
 * actually scans — back in the driver where nothing could reach it. See `toCheck`'s docstring for
 * what that cost when it was measured.
 */

import type { Check } from "./checks.ts";
import { parseRootArgs, type RootFlag, type Roots } from "./nimbus-root-args.ts";

export type GateStatus = "pass" | "fail" | "skip";

/** One gate's verdict. `reason` is required in practice for anything that is not a pass. */
export type GateResult = { name: string; status: GateStatus; reason?: string };

export type PreflightReport = { results: GateResult[]; fullyVerified: boolean };

/** The one thing this module cannot decide for itself, injected so tests need no subprocess. */
export type RunGate = (cmd: string[]) => { exitCode: number };

/** Which checkout a root-taking gate needs: a Nimbus one, or a nimbus-mcp-servers one. */
export type RootKind = "nimbus" | "servers";

/**
 * A gate, split on which root it needs — the discriminant, not a boolean beside an
 * always-present root, so the type system enforces that only a root-taking gate can ask for one
 * and that it cannot be handed an empty placeholder when there is none.
 */
export type Gate =
  | { name: string; root: undefined; command: () => string[] }
  | { name: string; root: RootKind; command: (root: string) => string[] };

/** Per root kind: the flag that supplies it, the `Roots` field it lands in, and what it is. */
export const ROOTS: Record<RootKind, { flag: RootFlag; field: keyof Roots; what: string }> = {
  nimbus: { flag: "--nimbus-root", field: "nimbusRoot", what: "a Nimbus checkout" },
  servers: {
    flag: "--servers-root",
    field: "serversRoot",
    what: "a nimbus-mcp-servers checkout",
  },
};

/**
 * The sequence, in the order it runs. Order is not cosmetic here:
 *
 * - The three CI gates come first because they are the ones a change breaks most often and the
 *   cheapest to run; a broken typecheck should not cost a corpus regeneration to discover.
 * - `bun test --coverage` is separate from `bun test` rather than replacing it, because the two
 *   fail for different reasons and a single line saying "tests" would conflate them. Bun only
 *   evaluates `bunfig.toml`'s per-file `coverageThreshold` when the run carries `--coverage`
 *   (test/coverage-gate.test.ts pins that), so this entry is the coverage floor and the one
 *   above it is the suite. When this fails and that passed, no test broke — a file dropped below
 *   its floor.
 * - The root-taking gates come last because they are the slow ones and the ones that can be
 *   skipped, so a run that will skip them still reports the rest at full speed.
 * - `acceptance` comes last of all: it is by far the slowest gate (it runs nimbus-mcp-servers'
 *   whole `bun run check` over a copy of the checkout), and it never writes the checkout it is
 *   given.
 *
 * Each root-taking gate takes its root as its own flag, and the command shapes are pinned by name
 * in test/scripts/preflight.test.ts.
 *
 * **Exported because the prose gate lists are graded against it.** Seven Markdown documents and
 * one workflow comment enumerate these gates for a reader, and until test/gate-lists.test.ts
 * existed they were unrelated text that merely happened to agree with this array — which is how
 * one gate came to be named in two canonical lists while four others described the local gate
 * set without it. That test derives what each document must name from this array, and
 * from the `root` split, rather than transcribing the names a second time.
 *
 * Note that test/scripts/preflight.test.ts deliberately does the OPPOSITE and transcribes them
 * independently. The two are not in tension: that file is asking whether this module behaves as
 * specified, where reading the list back would only prove the module agrees with itself, while
 * the docs gate is asking whether two artifacts agree, where a third transcription is just one
 * more thing to drift.
 */
export const GATES: readonly Gate[] = [
  { name: "bun test", root: undefined, command: () => ["bun", "test"] },
  { name: "tsc --noEmit", root: undefined, command: () => ["bunx", "tsc", "--noEmit"] },
  {
    name: "biome check",
    root: undefined,
    command: () => ["bunx", "biome", "check", "src/", "test/", "scripts/"],
  },
  { name: "bun test --coverage", root: undefined, command: () => ["bun", "test", "--coverage"] },
  {
    name: "wiring:conformance",
    root: "nimbus",
    command: (root) => ["bun", "run", "wiring:conformance", "--nimbus-root", root],
  },
  {
    name: "acceptance",
    root: "servers",
    command: (root) => ["bun", "run", "acceptance", "--servers-root", root],
  },
];

/** The number of gates, for a driver that wants to say how much of the sequence it ran. */
export const GATE_COUNT = GATES.length;

/** How many of them need a checkout of another repository, derived so no sentence hard-codes it. */
export const NEEDS_ROOT_COUNT = GATES.filter((g) => g.root !== undefined).length;

function noRootReason(kind: RootKind): string {
  const { flag, what } = ROOTS[kind];
  return (
    `needs ${what}, which this run was not given. Pass ${flag} <path> to run it. Nothing ` +
    "about this gate is verified by this run."
  );
}

/**
 * Run the sequence and report every gate, whatever happened to it.
 *
 * Stops at the first failure — a broken typecheck makes the corpus gates meaningless, and
 * running them anyway buys minutes of output nobody will read — but the gates it did not reach
 * stay in the results as skips naming the gate that stopped them, rather than disappearing. The
 * report is total: six gates in, six verdicts out, always.
 */
export function runPreflight(opts: Roots & { run: RunGate }): PreflightReport {
  const results: GateResult[] = [];
  let stoppedBy: string | undefined;

  for (const gate of GATES) {
    if (stoppedBy !== undefined) {
      results.push({
        name: gate.name,
        status: "skip",
        reason: `not run: ${stoppedBy} failed, and preflight stops at the first failure`,
      });
      continue;
    }

    let cmd: string[];
    if (gate.root !== undefined) {
      const root = opts[ROOTS[gate.root].field];
      if (root === undefined) {
        results.push({ name: gate.name, status: "skip", reason: noRootReason(gate.root) });
        continue;
      }
      cmd = gate.command(root);
    } else {
      cmd = gate.command();
    }

    const { exitCode } = opts.run(cmd);
    if (exitCode === 0) {
      results.push({ name: gate.name, status: "pass" });
    } else {
      results.push({
        name: gate.name,
        status: "fail",
        reason: `\`${cmd.join(" ")}\` exited ${exitCode}`,
      });
      stoppedBy = gate.name;
    }
  }

  // Not "nothing failed". A skip is not a failure — the question it asks was never put — but it
  // is emphatically not a pass, and this is the single value the driver's success sentence hangs
  // on. Written the other way, `bun run preflight` with no root would print the sentence that
  // means all six gates are green while one or two of them had not run.
  return { results, fullyVerified: results.every((r) => r.status === "pass") };
}

/**
 * The closing paragraph — which is to say, the one sentence in this whole command that a reader
 * will actually quote back as evidence.
 *
 * It lives here rather than in the driver for exactly that reason. Choosing between "fully
 * verified" and "skipped some" IS the false-green decision this module exists to make, and left
 * inline behind the driver's `import.meta.main` guard it would be a decision no test could reach
 * and no coverage floor could see — scripts/_lib/build-spec-doc.ts's header makes that argument
 * for the same reason. Written here, `test/scripts/preflight.test.ts` can assert the thing that
 * matters most: that the success sentence is unreachable from any report that is not
 * `fullyVerified`, whatever the reason.
 *
 * Total over all three shapes a run can end in, so there is no report the driver could hold for
 * which this returns nothing and the run ends silently.
 */
export function verdict(report: PreflightReport): string {
  const failed = report.results.filter((r) => r.status === "fail");
  if (failed.length > 0) {
    const notRun = report.results.filter((r) => r.status === "skip").length;
    return (
      `Preflight FAILED at ${failed.map((r) => r.name).join(", ")}. ` +
      `${notRun} later gate(s) were not run, so nothing is known about them either.`
    );
  }

  // The `fullyVerified` branch, and the reason the field exists. A run with skips exits 0 — the
  // questions it did not ask are unanswerable here, not failed — and it must never print the
  // sentence a complete run prints. Naming the skipped gates is the point: "preflight passed"
  // over a silently reduced gate set is precisely how a gate stops gating without anyone noticing,
  // which is the wording scripts/standalone-acceptance.ts's own skip path settled on.
  if (!report.fullyVerified) {
    const skipped = report.results.filter((r) => r.status === "skip").map((r) => r.name);
    // Only the flags of the gates that skipped: a run given --nimbus-root that skipped acceptance
    // is told about --servers-root, not about a flag it already passed.
    const kinds = GATES.filter((g) => skipped.includes(g.name)).flatMap((g) =>
      g.root === undefined ? [] : [g.root],
    );
    const how = [...new Set(kinds)].map((k) => `${ROOTS[k].flag} <path> to ${ROOTS[k].what}`);
    return (
      `Preflight passed every gate it could run, and SKIPPED ${skipped.length}: ${skipped.join(", ")}.` +
      `\nThose gates are NOT verified by this run. Re-run with ${how.join(" and ")} to cover them.`
    );
  }

  return (
    `Preflight fully verified: all ${GATE_COUNT} gates ran and passed, including the ` +
    `${NEEDS_ROOT_COUNT} that need a checkout of another repository.`
  );
}

/**
 * The other half of the false-green decision: which of PASS / FAIL / SKIP a gate's result is
 * PRINTED as.
 *
 * `verdict` above decides the closing sentence; this decides the six lines above it, which is
 * what a reader scans and what gets pasted into a pull request. The two are computed from the
 * report independently — nothing makes the list agree with the sentence — so leaving this in the
 * driver left the aggregator's per-gate report on the untested side of the seam this file's header
 * draws. It was measured, not supposed: rewriting `skipped` to a constant `false` printed
 * `PASS  acceptance` for two gates that never ran, with the whole suite green, because a skip
 * deliberately carries `ok: true` (see `Check`'s docstring) so the exit gate does not fail the
 * run. `formatCheckLines` reads `skipped` before `ok` for exactly that reason, and this is the
 * function that has to hand it something true.
 *
 * Reuses scripts/_lib/checks.ts's three-state record rather than printing a second one, so a SKIP
 * looks the same here as it does in the acceptance harnesses.
 */
export function toCheck(r: GateResult): Check {
  return {
    name: r.name,
    ok: r.status !== "fail",
    output: r.reason ?? "",
    skipped: r.status === "skip",
  };
}

/**
 * `bun run preflight`'s argument parsing, here rather than in the driver, for the same reason as
 * the other scripts/_lib modules: `main()` cannot be reached by a test without spawning every
 * gate, so parsing left there is parsing nothing measures.
 *
 * An unrecognised argument is refused rather than ignored, and that is the point of the function
 * existing at all. Silently dropping `--nimbus_root` would produce a run that skips a root-taking
 * gate while the caller believes they asked for it — a loud skip is only honest when the caller
 * meant to skip.
 */
export function parseArgs(argv: readonly string[]): Roots {
  return parseRootArgs(
    argv,
    "preflight",
    ["--nimbus-root", "--servers-root"],
    "Without them the gates that need a checkout are skipped by name, and the run does not " +
      "report itself as fully verified.",
  );
}
