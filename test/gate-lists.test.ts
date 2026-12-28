/**
 * The prose gate lists, graded against `GATES` — because "a gate no checklist names is a gate
 * that silently stops being run" is this repository's own sentence, and it had already happened.
 *
 * `reach --baseline` was named in two canonical lists while four others described the local gate
 * set without it, and three separate places said *three* gates need a Nimbus checkout when there
 * are four. One of those three was `.github/pull_request_template.md` — the checklist a
 * contributor actually reads. It was all repaired by hand across eleven files, and nothing stopped
 * it recurring: `scripts/_lib/preflight.ts` holds the sequence as `GATES`, and the documents were
 * unrelated text that merely happened to agree with it.
 *
 * ## The rule, and where each half of it comes from
 *
 * **Expected content is derived, never transcribed.** Every name this file requires comes from
 * `GATES`, and the two scopes come from its `needsRoot` discriminant. A hand-copied list of gate
 * names here would be the same defect one level over: two lists that agree today and drift
 * tomorrow. (test/scripts/preflight.test.ts transcribes them deliberately, and the two choices are
 * not in tension — that file asks whether the module behaves as specified, where reading the list
 * back would only prove the module agrees with itself. This one asks whether two artifacts agree.)
 *
 * **The documents are enumerated, not listed.** `CANONICAL` below is a hardcoded set, which is
 * only acceptable if a document that belongs on it cannot stay off it — the property
 * test/coverage-gate.test.ts gets by reading the workflow *directory* rather than naming `ci.yml`.
 * Here it comes from `presentsAGateList`: a document that names every gate in either half of
 * `GATES` is a gate list, whoever wrote it and whenever it arrived, and the enumeration sweeps
 * every tracked Markdown file and every tracked YAML comment block in the repository. Re-measured
 * 2026-12-28: exactly the eight in `CANONICAL` qualify, and the next closest miss is `README.md`,
 * which names five of the six gates but not `bun test --coverage`, so not every gate CI can run.
 * What this does **not** catch is a new document listing a partial set like that one, which is a
 * real residual hole and the reason the halves are the threshold rather than a count.
 *
 * Both halves of that measurement are re-derived on every run rather than trusted from here: the
 * `CANONICAL` half is asserted by *every document presenting a gate list is declared* below, so it
 * cannot drift silently. **The counts of how many files were swept are deliberately not written
 * down** — an earlier revision of this comment recorded "38 such files (24 Markdown, 14 YAML)" and
 * "892 lines", and both were wrong one pull request later, because adding any Markdown file to the
 * repository moves them. Neither number carried the argument; the qualifying set and the closest
 * miss's gate count are the argument. A number that rots on an unrelated change is the defect this
 * file exists to catch, one level up.
 *
 * **A subset is expressed, not accommodated.** Two of the eight legitimately describe only the
 * gates that need a checkout: `docs/RELEASING.md`'s *Before you merge a release PR*, and
 * `.github/workflows/ci.yml`'s trailing comment, whose whole subject is the two gates CI cannot
 * run. Rather than weaken the rule for them, they declare `scope: "needs-root"` — and a
 * subset-scoped document must name **nothing outside its scope**, so the declaration cannot be
 * used to excuse a full list that lost a gate. Both name zero gates outside it today.
 *
 * ## Why the matching is fussy
 *
 * The distinction that was missing is `reach` versus `reach --baseline`, so a matcher that treats
 * a gate name as a substring reproduces the bug it is here to catch. `gatesNamedIn` takes the
 * LONGEST gate name at each position, so `bun test --coverage` does not credit the `bun test`
 * gate, and requires boundaries on both sides, so `standalone-acceptance`, `runtime:acceptance`
 * and `scripts/acceptance.ts` do not credit `acceptance`. `MATCHER_CASES` pins all of it against
 * an independent transcription, on test/source-hygiene.test.ts's reasoning: run only against
 * documents that already pass, a matcher proves the documents are tidy and says nothing about
 * whether it works. Task 4 hardened the coverage gate's matcher after `--coverage\b` turned out to
 * be satisfied by the hyphen in `--coverage-reporter=lcov`; that exact string is a case below.
 *
 * ## What is graded, and what is not
 *
 * The unit is the whole document, so the base rule asserts that a canonical list names every gate
 * in scope *somewhere in the file* — not, in general, that it names it inside the list. That is
 * the drift that actually happened (the gate was absent, not misfiled), and a section-scoped rule
 * would need heading text transcribed here, which is one more thing to drift.
 *
 * Two structural rules sharpen it where the structure is unambiguous, and both are applied
 * wherever their shape is found rather than to a named file:
 *
 *   - `gatesMissingABox`, for a document made of checkboxes. The boxes ARE the gate list there: a
 *     contributor ticks them and reports the result, so a gate in the surrounding prose with no
 *     box is a gate that will not be run.
 *   - `gatesMissingFromBlocks`, for a document whose fenced blocks are themselves a gate list. A
 *     reader copies the block. This one closes a hole this docstring used to disclose as open —
 *     deleting `bun test --coverage` from `.claude/commands/cnc-preflight.md`'s command block
 *     while leaving the paragraph beneath it that explains the gate failed nothing, because the
 *     document still NAMED the gate. It now fails, and only that assertion fails, which is the
 *     evidence that the two rules are not the same rule.
 *
 * A naive fenced-block rule *was* tried earlier and rejected, correctly: "any document whose
 * blocks name two or more gates must name all of them there" is refuted by `docs/ARCHITECTURE.md`,
 * whose blocks name three. Triggering on `presentsAGateList` — a complete HALF — rather than on a
 * count is what makes the rule pass ARCHITECTURE while still firing on the two documents that do
 * present a sequence. See `gatesMissingFromBlocks` for the per-document measurement.
 *
 * What remains open, deliberately: the partial-list hole above (`docs/RELEASING.md` is canonical
 * at two gates while `README.md` is not canonical at five, so no count threshold separates
 * them), and a gate named in the right document under the wrong heading.
 *
 * For YAML only comment lines count: a workflow's `run:` steps are it doing its job rather than
 * describing the gate set, and test/coverage-gate.test.ts, test/release-workflow-guard.test.ts and test/workflows/
 * already read those as code.
 */

import { describe, expect, it } from "bun:test";
import {
  blocksAreAGateList,
  CANONICAL,
  CI_RUNNABLE,
  checkboxLinesOf,
  commandBlockLinesOf,
  EVERY_GATE,
  gateOrderIn,
  gatesInScope,
  gatesMissingABox,
  gatesMissingFromBlocks,
  gatesNamedIn,
  NEEDS_ROOT,
  presentsInProse,
  proseOf,
  trackedProseFiles,
} from "./gate-lists/rule.ts";

describe("the canonical gate lists", () => {
  it("each names every gate in its scope", () => {
    const missing = CANONICAL.flatMap(({ path, scope }) => {
      const named = gatesNamedIn(proseOf(path));
      return gatesInScope(scope)
        .filter((gate) => !named.has(gate))
        .map((gate) => `${path} (scope "${scope}") never names \`${gate}\``);
    });
    expect(missing).toEqual([]);
  });

  it("keeps a subset-scoped list an honest subset rather than a full list with a hole", () => {
    // Without this, the fix for a canonical list that lost a gate would be to relabel the document
    // as a subset — turning the scope field from a description into an escape hatch, which is the
    // `expectations.json` failure mode (a since-deleted file that could be edited to hide a
    // mismatch) in another costume.
    const leaked = CANONICAL.filter((c) => c.scope !== "all").flatMap(({ path, scope }) => {
      const named = gatesNamedIn(proseOf(path));
      const inScope = new Set(gatesInScope(scope));
      return EVERY_GATE.filter((g) => !inScope.has(g) && named.has(g)).map(
        (g) => `${path} is scoped "${scope}" but also names \`${g}\`, so it is not a subset`,
      );
    });
    expect(leaked).toEqual([]);
  });

  it("gives every in-scope gate a box, in a list made of boxes", () => {
    // Applies wherever checkboxes are found rather than to a named file, so a second checklist
    // added later inherits it — the widening test/coverage-gate.test.ts made when it stopped
    // parsing `ci.yml` alone. `.github/pull_request_template.md` is the only member today.
    const boxless = CANONICAL.flatMap(({ path, scope }) =>
      gatesMissingABox(proseOf(path), scope).map(
        (gate) => `${path} is a checklist but gives \`${gate}\` no box`,
      ),
    );
    expect(boxless).toEqual([]);
  });

  it("gives every in-scope gate a command, in a document whose blocks are a gate list", () => {
    // The command-block counterpart of the checkbox rule, and for the same reason: where a
    // document presents a runnable sequence, the BLOCK is the gate list — a reader copies it and
    // never reads the paragraph beside it. Applied wherever the blocks qualify rather than to a
    // named file, so a second such page inherits it. `.claude/commands/cnc-preflight.md` and
    // `docs/RELEASING.md` are the two members today; `docs/ARCHITECTURE.md` names three gates in
    // its blocks, no complete half, and is skipped.
    const uncommanded = CANONICAL.flatMap(({ path, scope }) =>
      gatesMissingFromBlocks(proseOf(path), scope).map(
        (gate) => `${path}'s command blocks are a gate list but omit \`${gate}\``,
      ),
    );
    expect(uncommanded).toEqual([]);
  });

  it("is the complete set of documents that present a gate list", () => {
    // The assertion that makes the hardcoded set above safe, and the one that fails if the matcher
    // stops matching or the enumeration stops enumerating: both collapse `present` to fewer
    // entries than `CANONICAL` has.
    const present = trackedProseFiles().filter((path) => presentsInProse(proseOf(path)));
    expect(present.sort()).toEqual(CANONICAL.map((c) => c.path).sort());
  });
});

describe("the rule cannot pass vacuously", () => {
  it("has gates to require, in both halves, each named once", () => {
    // An empty `GATES` makes `gatesInScope` empty, `presentsAGateList` true for every file in the
    // repository, and every assertion above either trivially true or loudly wrong. This is the one
    // that says which.
    expect(EVERY_GATE.length).toBeGreaterThan(4);
    expect(NEEDS_ROOT.length).toBeGreaterThan(0);
    expect(CI_RUNNABLE.length).toBeGreaterThan(0);
    expect(new Set(EVERY_GATE).size).toBe(EVERY_GATE.length);
  });

  it("has documents to grade, of more than one scope", () => {
    expect(CANONICAL.filter((c) => c.scope === "all").length).toBeGreaterThan(0);
    expect(CANONICAL.filter((c) => c.scope !== "all").length).toBeGreaterThan(0);
  });

  it("enumerates the repository's prose rather than only the files it already agrees with", () => {
    // `git ls-files` exits 0 and prints nothing for a path that matches nothing, so an enumeration
    // that silently narrowed to the eight declared files would satisfy every assertion above while
    // discovering nothing — the exact shape test/coverage-gate.test.ts widened to a directory read
    // to escape.
    const files = trackedProseFiles();
    expect(files.length).toBeGreaterThan(20);
    expect(files).toEqual(expect.arrayContaining([...CANONICAL.map((c) => c.path)]));
  });

  it("finds the checkboxes the checkbox rule is applied to", () => {
    // The checkbox rule skips a document with no boxes, so a `checkboxLinesOf` that stopped
    // matching — a changed bullet character, a tightened regex — would make it a no-op over the
    // whole repository while still reporting green. It is the rule's only structural input, so it
    // is the one thing worth counting.
    const withBoxes = CANONICAL.map((c) => checkboxLinesOf(proseOf(c.path))).filter(
      (lines) => lines.length > 0,
    );
    expect(withBoxes.length).toBeGreaterThan(0);
    expect(Math.max(...withBoxes.map((l) => l.length))).toBeGreaterThan(EVERY_GATE.length);
  });

  it("finds the command blocks the block rule is applied to", () => {
    // The block rule skips a document whose blocks are not a gate list, so a `commandBlockLinesOf`
    // that stopped matching — a changed fence spelling, an off-by-one on the toggle — would make
    // it a no-op over the whole repository while still reporting green. Counts the documents the
    // rule actually FIRES on, which is the input it has no other way to lose.
    const firing = CANONICAL.filter(({ path, scope }) =>
      blocksAreAGateList(gatesNamedIn(commandBlockLinesOf(proseOf(path))), scope),
    ).map((c) => c.path);
    expect(firing.sort()).toEqual([".claude/commands/cnc-preflight.md", "docs/RELEASING.md"]);
  });

  it("reads real text from every canonical list, including the YAML comment block", () => {
    // Counts what was READ, not what was listed. A comment extractor that returned "" would leave
    // ci.yml graded against nothing; the assertions above would report it as missing two gates,
    // but only after someone worked out why.
    const empty = CANONICAL.filter((c) => proseOf(c.path).trim().length === 0).map((c) => c.path);
    expect(empty).toEqual([]);
    expect(CANONICAL.reduce((n, c) => n + proseOf(c.path).length, 0)).toBeGreaterThan(20_000);
  });
});

/**
 * A document that tells the reader the gates run *in a particular order* is making a second
 * claim beyond naming them, and nothing graded it. `CLAUDE.md` said "runs the eight gates
 * marked **P** below, in that order" over a table whose second row was `bun test --coverage`
 * — which `GATES` runs fourth, after the typecheck and the lint. `CONTRIBUTING.md` had the
 * correct sequence all along, so the repository shipped two canonical documents contradicting each
 * other about the order in which its own merge gate runs.
 *
 * The trigger is the claim itself: a document only comes under this rule if it says so, and
 * what is graded is the document's gate TABLE, not the whole file. Both claimants present
 * their sequence as a Markdown table, and reading the whole document instead is wrong in a
 * way that first showed up as a false failure here: `CLAUDE.md` discusses `acceptance` in
 * the licensing section, pages above its table, and a whole-document scan called that a
 * mis-ordered list. Keying on the table is the same structural move `gatesMissingABox` and
 * `gatesMissingFromBlocks` already make — the shape carries the claim, and no heading text
 * has to be transcribed here to find it.
 */
// `\s+`, not a literal space: CLAUDE.md's claim wraps as "in that\norder", and the
// space-matching first draft silently skipped the one document that was actually wrong.
const ORDER_CLAIM =
  /\bin\s+(?:that|the following|this)\s+order\b|\bin\s+the\s+order\s+it\s+runs\s+them\b/i;

/** A document's Markdown table rows, which is where both claimants put their sequence. */
function tableRowsOf(text: string): string {
  return text
    .split("\n")
    .filter((line) => line.trimStart().startsWith("|"))
    .join("\n");
}

describe("a document that claims an order states the real one", () => {
  const claimants = CANONICAL.filter(({ path }) => ORDER_CLAIM.test(proseOf(path)));

  it("finds the documents that make the claim", () => {
    // Non-vacuity. The rule is trigger-driven, so a regex that stopped matching would leave it
    // grading nothing while still reporting green — the exact failure mode this file exists to
    // eliminate, and one this rule hit during development: the first `ORDER_CLAIM` matched a
    // literal space and so missed CLAUDE.md, whose claim wraps across a line. It is the only
    // document the rule had anything to say about, so the rule graded nothing that mattered
    // and the other assertion passed.
    //
    // A floor rather than an equality: a third document may legitimately start making the
    // claim, and it should come under the rule rather than fail this one.
    const paths = claimants.map((c) => c.path);
    expect(paths).toContain("CLAUDE.md");
    expect(paths).toContain("CONTRIBUTING.md");
  });

  it.each(claimants.map((c) => [c.path] as const))("%s orders its gates as GATES does", (path) => {
    const named = gateOrderIn(tableRowsOf(proseOf(path)));
    // Second non-vacuity guard, per-document: a claimant whose table names nothing would
    // compare [] against [] and pass while grading no order at all.
    expect(named.length, `${path} claims an order but its table names no gate`).toBeGreaterThan(1);
    // Compare against GATES filtered to what this table actually names, so a document that
    // legitimately covers a subset is judged on its own subset — the same courtesy the scope
    // discriminant gives the two `needs-root` documents.
    const expected = EVERY_GATE.filter((g) => named.includes(g));
    expect(named, `${path} lists the gates in an order GATES does not run them in`).toEqual(
      expected,
    );
  });
});
