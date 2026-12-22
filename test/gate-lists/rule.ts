/** The rule the gate lists are graded by: which documents are gate lists and which gates each one names. */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { GATES } from "../../scripts/_lib/preflight.ts";

// `fileURLToPath`, not `URL.pathname`, for the reason test/source-hygiene.test.ts's `repoRootFrom`
// records: a pathname is percent-encoded, so a checkout under a path with a space in it would name
// a directory that is not there and every read below would fail.
const repoRoot = fileURLToPath(new URL("../..", import.meta.url));

/**
 * The gate names, and the two halves — derived from `GATES` and its `needsRoot` discriminant, so
 * adding, renaming or reclassifying a gate changes what every document must say without anyone
 * editing this module.
 */
export const EVERY_GATE = GATES.map((g) => g.name);
export const NEEDS_ROOT = GATES.filter((g) => g.root !== undefined).map((g) => g.name);
export const CI_RUNNABLE = GATES.filter((g) => g.root === undefined).map((g) => g.name);

/** `"all"`, or one of the two halves a document may honestly restrict itself to. */
type Scope = "all" | "needs-root" | "ci-runnable";

export function gatesInScope(scope: Scope): readonly string[] {
  if (scope === "needs-root") return NEEDS_ROOT;
  if (scope === "ci-runnable") return CI_RUNNABLE;
  return EVERY_GATE;
}

/**
 * The documents that enumerate the local gates for a reader, and how much of the set each one
 * claims to cover.
 *
 * Hardcoded, but not trusted: *is the complete set of documents that present a gate list* below
 * compares this against everything the repository actually contains, so a ninth list cannot arrive
 * exempt and none of these eight can quietly stop being one.
 *
 * `ci-runnable` has no member today. It is here because the halves are what `presentsAGateList`
 * tests, so a future page listing only the gates CI runs would be discovered — and would then have
 * to be declared rather than argued about.
 */
export const CANONICAL: readonly { readonly path: string; readonly scope: Scope }[] = [
  { path: "CLAUDE.md", scope: "all" },
  { path: "CONTRIBUTING.md", scope: "all" },
  { path: ".github/pull_request_template.md", scope: "all" },
  { path: ".claude/commands/cnc-preflight.md", scope: "all" },
  { path: "docs/ARCHITECTURE.md", scope: "all" },
  { path: "docs/TESTING.md", scope: "all" },
  // Scoped to the two root-needing gates on purpose (`wiring:conformance` needs Nimbus,
  // `acceptance` a nimbus-mcp-servers checkout). RELEASING's *Before you merge a release PR* lists
  // "the two it adds to CI's four"; ci.yml's trailing comment lists the two it deliberately
  // does not run. Neither names a gate outside that half, which is what makes the scope honest
  // rather than an excuse — and the assertion below is what keeps it that way.
  { path: "docs/RELEASING.md", scope: "needs-root" },
  { path: ".github/workflows/ci.yml", scope: "needs-root" },
];

/**
 * A character that would make a gate name part of something longer to its left.
 *
 * `:` and `-` are the load-bearing entries: without them `runtime:acceptance` and
 * `standalone-acceptance` — two harnesses that are emphatically NOT the `acceptance` gate, and
 * which appear in nearly every document here — would each credit it. `/` keeps `scripts/acceptance.ts`
 * from counting as a mention of the gate that script implements.
 */
const NAME_CONTINUES_LEFT = /[\w:./-]/;

/**
 * Whether a gate name ENDS at `end`, rather than continuing into a longer token.
 *
 * The `.`-followed-by-a-letter clause is `acceptance.yml`: the workflow is named in this repo's
 * prose more often than the gate is, and reading it as the gate would let a document satisfy
 * `acceptance` while never mentioning the command.
 */
function nameEndsAt(text: string, end: number): boolean {
  const next = text[end];
  if (next === undefined) return true;
  if (/[\w-]/.test(next)) return false;
  if (next === "." && /[A-Za-z]/.test(text[end + 1] ?? "")) return false;
  return true;
}

/** Longest first, so `bun test --coverage` is tried before `bun test` at the same position. */
const BY_LENGTH_DESC = [...EVERY_GATE].sort((a, b) => b.length - a.length);

/**
 * Which gates a piece of prose NAMES — longest match wins at each position.
 *
 * That is the whole point rather than an optimisation. `bun test --coverage` and `bun test` are
 * two gates that fail for different reasons, and a first-match scan would let a document naming
 * only the coverage form claim to have named both. It is the same shape as `reach` standing in for
 * `reach --baseline`, which is the drift this file exists for.
 */
export function gatesNamedIn(text: string): Set<string> {
  return new Set(gateMentionsIn(text));
}

/**
 * The same scan, but keeping the sequence and every repeat — the raw mention list.
 *
 * `gatesNamedIn` collapses to a `Set` because every rule above asks a membership question.
 * The order rule below cannot: `CLAUDE.md` promised its table ran "in that order" while
 * listing `bun test --coverage` second, ahead of the typecheck and lint that really precede
 * it, and `CONTRIBUTING.md` stated the correct order three files away. Two documents
 * contradicting each other about the sequence, and every existing rule passed, because a
 * `Set` cannot hold a wrong order.
 */
function gateMentionsIn(text: string): string[] {
  const mentions: string[] = [];
  for (let i = 0; i < text.length; i++) {
    if (i > 0 && NAME_CONTINUES_LEFT.test(text[i - 1] ?? "")) continue;
    for (const gate of BY_LENGTH_DESC) {
      if (!text.startsWith(gate, i)) continue;
      if (!nameEndsAt(text, i + gate.length)) continue;
      mentions.push(gate);
      i += gate.length - 1;
      break;
    }
  }
  return mentions;
}

/**
 * The order a document first mentions each gate in, restricted to the gates it names at all.
 *
 * First mention, not every mention: a document is free to discuss `acceptance` again in a
 * later paragraph without that counting as a claim about the sequence.
 */
export function gateOrderIn(text: string): string[] {
  const seen: string[] = [];
  for (const gate of gateMentionsIn(text)) {
    if (!seen.includes(gate)) seen.push(gate);
  }
  return seen;
}

const isYaml = (path: string): boolean => path.endsWith(".yml") || path.endsWith(".yaml");

/**
 * The Markdown task-list lines in a document — `- [ ]` and `- [x]`, and their `*` spellings.
 *
 * This is the one place the whole-document rule below can be sharpened structurally without
 * transcribing a heading here. Where a document has checkboxes, the checkboxes ARE the gate list:
 * a contributor ticks them and reports the result, so a gate named in the surrounding prose but
 * missing a box is a gate that will not be run. That is not hypothetical — Task 10 found exactly
 * it in `.github/pull_request_template.md`, which had no `reach --baseline` box and no
 * `bun test --coverage` box, so a contributor could tick every box and still have run six gates
 * out of eight.
 *
 * Only continuation-free lines, deliberately: a box's own line is what carries the command, and
 * pulling in wrapped prose would let the surrounding text satisfy the box again.
 */
export function checkboxLinesOf(prose: string): string[] {
  return prose.split("\n").filter((line) => /^\s*[-*] \[[ xX]\]/.test(line));
}

/**
 * The in-scope gates a checklist mentions somewhere but never gives a box — empty for a document
 * that has no boxes at all, which is most of them.
 *
 * A named function rather than an inline loop, so it can be run against a document that is WRONG.
 * Inlined, it would only ever see checklists that already pass, and weakening it to grade the
 * whole document instead of the box lines — a strictly weaker rule that today's `.github/
 * pull_request_template.md` satisfies either way — failed nothing when that was measured. That is
 * the shape test/source-hygiene.test.ts's `MUST_BE_CAUGHT` docstring is about.
 */
export function gatesMissingABox(prose: string, scope: Scope): string[] {
  const boxes = checkboxLinesOf(prose);
  if (boxes.length === 0) return [];
  const boxed = gatesNamedIn(boxes.join("\n"));
  return gatesInScope(scope).filter((gate) => !boxed.has(gate));
}

/**
 * Every line inside a fenced code block — the command-block analogue of `checkboxLinesOf`.
 *
 * The fence lines themselves are dropped along with everything outside them, so an info string
 * (```sh) cannot contribute text. A file with an unclosed fence reads to the end, which is the
 * safe direction: it over-collects rather than silently collecting nothing.
 */
export function commandBlockLinesOf(prose: string): string {
  const lines: string[] = [];
  let inside = false;
  for (const line of prose.split("\n")) {
    if (line.trimStart().startsWith("```")) {
      inside = !inside;
      continue;
    }
    if (inside) lines.push(line);
  }
  return lines.join("\n");
}

/**
 * The in-scope gates a document's command BLOCKS omit, where those blocks are themselves a gate
 * list — empty for every other document.
 *
 * This is the hole the whole-document rule discloses, closed. Deleting `bun test --coverage` from
 * `.claude/commands/cnc-preflight.md`'s command block while leaving the paragraph beside it that
 * explains the gate fails nothing above: the document still NAMES the gate. A reader copies the
 * block.
 *
 * The trigger is `presentsAGateList` on the block text — the same half-based test the enumeration
 * uses — rather than a count, and that is the whole reason this works where an earlier attempt did
 * not. The naive form ("any document whose blocks name two or more gates must name all of them
 * there") is refuted by `docs/ARCHITECTURE.md`, whose blocks name three gates and no complete
 * half; under this rule it correctly SKIPS. Measured on 2026-08-07 over the seven Markdown
 * canonical documents: CLAUDE.md, CONTRIBUTING.md, pull_request_template.md and docs/TESTING.md
 * name none in a block and skip; docs/ARCHITECTURE.md names three and skips; cnc-preflight.md
 * names all six and is satisfied; docs/RELEASING.md names its two needs-root gates and is
 * satisfied at that scope. Delete the coverage gate from cnc-preflight's block and its blocks
 * still name a complete needs-root half, so the rule still fires — and reports it.
 */
export function gatesMissingFromBlocks(prose: string, scope: Scope): string[] {
  const named = gatesNamedIn(commandBlockLinesOf(prose));
  if (!blocksAreAGateList(named, scope)) return [];
  return gatesInScope(scope).filter((gate) => !named.has(gate));
}

/**
 * Whether a document's fenced blocks are themselves a gate list, given the scope it declares.
 *
 * Two triggers, because the root-needing half shrank to two gates when the byte gates were retired
 * and a half that small is no longer evidence of anything: a changelog entry, the licensing page
 * and a design doc all name `wiring:conformance` and `acceptance` together.
 *
 *   - A document that declared a subset scope has already said its blocks list that subset, so
 *     naming ANY in-scope gate in a block brings the rest of the scope under the rule. Deleting
 *     `acceptance` from `docs/RELEASING.md`'s block while the other survives still fires.
 *   - A document at scope `all` is a gate list when its blocks name a MAJORITY of the gates.
 *     `docs/ARCHITECTURE.md` explains two of the six in its blocks and is skipped, which is the
 *     reason this is a majority rather than "two or more" (the count rule that was refuted).
 */
export function blocksAreAGateList(named: ReadonlySet<string>, scope: Scope): boolean {
  if (scope !== "all") return gatesInScope(scope).some((g) => named.has(g));
  return named.size * 2 > EVERY_GATE.length;
}

/**
 * The part of a file that is describing the gates to a reader.
 *
 * For Markdown that is the file. For YAML it is the comment lines alone — `ci.yml` RUNS
 * `bun test --coverage` as a step, and counting that as the trailing comment having named the gate
 * would grade the workflow's behaviour as though it were its prose.
 */
export function proseOf(path: string): string {
  const text = readFileSync(join(repoRoot, path), "utf8");
  if (!isYaml(path)) return text;
  return text
    .split("\n")
    .filter((line) => line.trimStart().startsWith("#"))
    .join("\n");
}

/**
 * Every prose file git can see — tracked, staged, or merely written.
 *
 * `--others --exclude-standard` for test/source-hygiene.test.ts's reason: a plain `git ls-files`
 * cannot see a brand-new file, and a brand-new document is exactly when a gate list arrives
 * undeclared.
 */
export function trackedProseFiles(): string[] {
  const out = Bun.spawnSync(["git", "ls-files", "--cached", "--others", "--exclude-standard"], {
    cwd: repoRoot,
  });
  if (out.exitCode !== 0) throw new Error(`git ls-files failed: ${out.stderr.toString()}`);
  return out.stdout
    .toString()
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.endsWith(".md") || isYaml(l));
}

/**
 * Whether a set of named gates presents itself as a list of this repository's local gates.
 *
 * Named for the claim it gates rather than for the count that decides it: the question is not "how
 * many gates does this mention" but "is this a gate list", and text that walks a reader through
 * every gate needing a checkout, or every gate CI can run, is one. Both halves come from
 * `GATES`, so a gate that changes sides changes what qualifies.
 *
 * Takes the named set rather than the prose, because it is applied to two different slices of a
 * document — the whole file, for the enumeration, and the fenced blocks alone, for
 * `gatesMissingFromBlocks`. One threshold, two subjects.
 */
function presentsAGateList(named: ReadonlySet<string>): boolean {
  return DISTINCTIVE_HALVES.some((half) => half.every((g) => named.has(g)));
}

/**
 * The halves whose complete naming alone is evidence of a gate list. A half needs at least three
 * gates to count: the root-needing half is two now (`wiring:conformance`, `acceptance`), and a
 * changelog line or design doc that mentions both is not thereby a gate list. That half is
 * recognised by `presentsInProse` instead, which also requires the `--nimbus-root` flag the
 * gates take: naming both gates AND telling the reader how to point them at a checkout.
 */
const MIN_DISTINCTIVE_HALF = 3;
const DISTINCTIVE_HALVES: readonly (readonly string[])[] = [NEEDS_ROOT, CI_RUNNABLE].filter(
  (half) => half.length >= MIN_DISTINCTIVE_HALF,
);

const NEEDS_ROOT_FLAG = /--nimbus-root/;

/**
 * Whether a whole document presents a gate list: a distinctive half, or every root-needing gate
 * written as a `bun run <gate>` command in a document that also shows the `--nimbus-root` flag.
 *
 * The command form matters. Prose that merely says "acceptance" (a quoted word) or discusses
 * `wiring:conformance` credits the gate name without telling a reader to run it, and
 * docs/LICENSING.md does exactly that.
 */
export function presentsInProse(prose: string): boolean {
  if (presentsAGateList(gatesNamedIn(prose))) return true;
  const asCommands = NEEDS_ROOT.every((g) =>
    new RegExp(`bun run ${g}(?![A-Za-z0-9_:-])`).test(prose),
  );
  return asCommands && NEEDS_ROOT_FLAG.test(prose);
}
