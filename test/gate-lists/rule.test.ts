/** The gate-list rule run against documents that are deliberately right or wrong. */

import { describe, expect, it } from "bun:test";
import {
  commandBlockLinesOf,
  EVERY_GATE,
  gatesMissingABox,
  gatesMissingFromBlocks,
  gatesNamedIn,
} from "./rule.ts";

/**
 * What the matcher must and must not see, transcribed INDEPENDENTLY of the documents.
 *
 * Every case is a string that appears in this repository's prose, or one line away from it. The
 * negatives are the ones that matter: each is a near-miss that a substring search reports as a
 * mention, which would let a document satisfy a gate it never names.
 */
const MATCHER_CASES: readonly { readonly text: string; readonly names: readonly string[] }[] = [
  // The two retired byte gates are no longer gates, so a document that still mentions them
  // (prose is rewritten separately) must not credit anything.
  { text: "bun run diff:golden --nimbus-root <path>", names: [] },
  { text: "bun run reach --baseline --nimbus-root <path>", names: [] },

  // Task 4's hyphen trap, one level over: `--coverage` followed by `-` is a different flag.
  { text: "bun test --coverage", names: ["bun test --coverage"] },
  { text: "bun test", names: ["bun test"] },
  { text: "bun test --coverage --coverage-reporter=lcov", names: ["bun test --coverage"] },
  { text: "bun test --coverage-reporter=lcov", names: ["bun test"] },

  // Three things that are not the `acceptance` gate, all of which this repo's prose is full of.
  { text: "bun run standalone-acceptance --registry", names: [] },
  { text: "bun run runtime:acceptance --registry", names: [] },
  { text: "scripts/acceptance.ts", names: [] },
  { text: "in `acceptance.yml`, on a daily cron and on pull requests", names: [] },
  { text: "bun run acceptance <nimbus-root>", names: ["acceptance"] },

  { text: "bunx tsc --noEmit", names: ["tsc --noEmit"] },
  { text: "bunx biome check src/ test/ scripts/", names: ["biome check"] },
  { text: "bun run wiring:conformance --nimbus-root <path>", names: ["wiring:conformance"] },

  // A whole checklist line, since that is the shape the documents are actually made of.
  {
    text: "- [ ] `bun test --coverage` (the per-file floors; a bare `bun test` does not evaluate them)",
    names: ["bun test --coverage", "bun test"],
  },
];

describe("the matcher", () => {
  it("credits a gate only where the document names that gate", () => {
    for (const { text, names } of MATCHER_CASES) {
      expect([...gatesNamedIn(text)].sort(), text).toEqual([...names].sort());
    }
  });

  it("has a positive case for every gate, so no gate's spelling is untested", () => {
    // Ties the table to `GATES`: a gate added without a case here fails, which is the moment to
    // decide whether its name survives the boundary rules at all.
    const covered = new Set(MATCHER_CASES.flatMap((c) => c.names));
    expect(EVERY_GATE.filter((g) => !covered.has(g))).toEqual([]);
  });

  it("has cases in both directions", () => {
    // A table of positives alone would pass with `nameEndsAt` deleted entirely.
    expect(MATCHER_CASES.filter((c) => c.names.length === 0).length).toBeGreaterThan(3);
    expect(MATCHER_CASES.filter((c) => c.names.length > 0).length).toBeGreaterThan(5);
  });
});

describe("the checkbox rule, on a checklist that is wrong", () => {
  const fullChecklist = EVERY_GATE.map((g) => `- [ ] \`${g}\``).join("\n");

  it("passes a checklist that boxes every gate", () => {
    expect(gatesMissingABox(fullChecklist, "all")).toEqual([]);
  });

  it("reports a gate demoted from its box into the surrounding prose", () => {
    // Run for EVERY gate rather than one, so no single choice of victim is load-bearing — and
    // paired with the whole-document matcher on the same string, which is what makes the claim
    // "the box rule does work the document rule does not" an assertion rather than a hope.
    const undetected = EVERY_GATE.filter((demoted) => {
      const doc = fullChecklist
        .split("\n")
        .map((line) =>
          line.includes(`\`${demoted}\``) ? `Also run \`${demoted}\` sometime.` : line,
        )
        .join("\n");
      const boxRuleCatchesIt = gatesMissingABox(doc, "all").join() === demoted;
      const documentRuleMissesIt = gatesNamedIn(doc).has(demoted);
      return !(boxRuleCatchesIt && documentRuleMissesIt);
    });
    expect(undetected).toEqual([]);
  });

  it("says nothing about a document that is not a checklist", () => {
    // The skip that makes the rule applicable at all: six of the eight canonical lists are prose
    // and tables, and a rule that demanded boxes of them would have to be deleted rather than
    // enforced.
    expect(gatesMissingABox("no boxes here, and no `bun test` either", "all")).toEqual([]);
  });
});

describe("the command-block rule, on a document that is wrong", () => {
  const fullBlock = ["```sh", ...EVERY_GATE.map((g) => `bun run ${g}`), "```"].join("\n");

  it("passes a block that names every gate", () => {
    expect(gatesMissingFromBlocks(fullBlock, "all")).toEqual([]);
  });

  it("reports a gate demoted from the block into the surrounding prose", () => {
    // The disclosed hole, run for EVERY gate rather than one, so no single choice of victim is
    // load-bearing — and paired with the whole-document matcher on the same string, which is what
    // makes "the block rule does work the document rule does not" an assertion rather than a hope.
    // Removing any one gate leaves a majority named, so the rule still fires every time.
    const undetected = EVERY_GATE.filter((demoted) => {
      const doc = fullBlock
        .split("\n")
        .filter((line) => line !== `bun run ${demoted}`)
        .join("\n")
        .concat(`\n\nAlso run \`${demoted}\` sometime.\n`);
      const blockRuleCatchesIt = gatesMissingFromBlocks(doc, "all").join() === demoted;
      const documentRuleMissesIt = gatesNamedIn(doc).has(demoted);
      return !(blockRuleCatchesIt && documentRuleMissesIt);
    });
    expect(undetected).toEqual([]);
  });

  it("says nothing about a block that names a partial half", () => {
    // `docs/ARCHITECTURE.md` in miniature, and the case that makes the trigger a MAJORITY rather
    // than "two or more". Its blocks name two of the six gates because it is explaining those
    // gates, not listing the sequence; a low count threshold would demand it list all six, which
    // is how the naive form of this rule was refuted before.
    const partial = ["```sh", "bun run wiring:conformance", "bun run acceptance", "```"].join("\n");
    expect(gatesMissingFromBlocks(partial, "all")).toEqual([]);
  });

  it("says nothing about a document with no fenced blocks at all", () => {
    expect(gatesMissingFromBlocks(EVERY_GATE.map((g) => `run \`${g}\``).join("\n"), "all")).toEqual(
      [],
    );
  });

  it("reads only inside the fences, so prose beside a block cannot satisfy it", () => {
    // The property the whole rule rests on. An extractor that leaked the surrounding text would
    // make this identical to the whole-document rule and close nothing.
    const doc = `Run ${EVERY_GATE.map((g) => `\`${g}\``).join(", ")}.\n\n\`\`\`sh\nbun test\n\`\`\``;
    expect(commandBlockLinesOf(doc).trim()).toBe("bun test");
  });
});
