/** The connector count and the eligibility counts. */

import { formatAll } from "../format.ts";
import type { ConnectorSpec } from "../spec.ts";
import { type FileEdit, GATES_TEST, LAUNCHER_DOC, type ReadFile } from "./targets.ts";

const CONNECTOR_COUNT = /expect\(connectorDirs\(ROOT\)\)\.toHaveLength\((\d+)\)/g;

/**
 * Raise `scripts/connector-gates.test.ts`'s pinned connector count by `by`. Only
 * `expect(connectorDirs(ROOT)).toHaveLength(<n>)` moves; the file's other `toHaveLength` calls
 * stay. Throws unless that expression occurs exactly once.
 */
export function bumpConnectorCount(testSource: string, by: number): string {
  const found = [...testSource.matchAll(CONNECTOR_COUNT)];
  if (found.length !== 1) {
    throw new Error(
      `expected exactly one expect(connectorDirs(ROOT)).toHaveLength(<n>) in ${GATES_TEST}, ` +
        `found ${found.length}`,
    );
  }
  return testSource.replace(
    CONNECTOR_COUNT,
    (_, n: string) => `expect(connectorDirs(ROOT)).toHaveLength(${Number(n) + by})`,
  );
}

export function once(text: string, needle: string): boolean {
  return text.split(needle).length === 2;
}

export function countStep(read: ReadFile): FileEdit | string {
  const src = read(GATES_TEST);
  const found = src === undefined ? [] : [...src.matchAll(CONNECTOR_COUNT)];
  if (found.length !== 1) {
    return (
      `${GATES_TEST}: raise the connector-directory count, ` +
      "expect(connectorDirs(ROOT)).toHaveLength(<n>), by one."
    );
  }
  const old = (found[0] as RegExpMatchArray)[0];
  return {
    file: GATES_TEST,
    why: "raise the connector-directory count by one",
    old,
    new: bumpConnectorCount(old, 1),
  };
}

/** Whether the connector registers write tools — what the launcher calls "hardened". */
export function writes(spec: ConnectorSpec): boolean {
  return spec.tools.some((t) => t.effect !== "read");
}

/**
 * The three phrases the launcher test reads, each matched with any whitespace between its words
 * (the doc is hard-wrapped, so a line break can fall inside one). `<n>` marks the number.
 */
const ELIGIBILITY_PHRASES = {
  total: ["all", "<n>", "are", "eligible"],
  noWrites: ["<n>", "declare", "no", "mutating", "tools"],
  hardened: ["other", "<n>", "have", "had"],
} as const;

/**
 * Each count edit next-steps prints, per file, as a pattern matching the WHOLE old or new text
 * with the number as group 1. Built from the very patterns the edits are computed with, so the
 * gate (scripts/_lib/acceptance-plan.ts) checks an edit against what this file prints rather
 * than against a copy that could drift from it.
 */
export function countEditPatterns(): ReadonlyMap<string, readonly RegExp[]> {
  const whole = (re: RegExp): RegExp => new RegExp(`^${re.source}$`);
  return new Map([
    [GATES_TEST, [whole(CONNECTOR_COUNT)]],
    [LAUNCHER_DOC, Object.values(ELIGIBILITY_PHRASES).map((w) => whole(phraseRegex(w)))],
  ]);
}

/** One TypeScript snippet through the same Biome the generated files go through. */
export function biomeFormatTs(source: string): string {
  return (
    formatAll([{ path: ["next-step.ts"], content: source }]).map((f) => f.content)[0] ?? source
  );
}

function phraseRegex(words: readonly string[]): RegExp {
  return new RegExp(
    words.map((w) => (w === "<n>" ? String.raw`(\d+)` : w)).join(String.raw`\s+`),
    "g",
  );
}

export function eligibilitySteps(spec: ConnectorSpec, read: ReadFile): (FileEdit | string)[] {
  const doc = read(LAUNCHER_DOC);
  const which = writes(spec) ? "hardened" : "noWrites";
  const out: (FileEdit | string)[] = [];
  for (const key of ["total", which] as const) {
    const words = ELIGIBILITY_PHRASES[key];
    const found = doc === undefined ? [] : [...doc.matchAll(phraseRegex(words))];
    const old = found[0]?.[0];
    if (found.length !== 1 || old === undefined || !once(doc as string, old)) {
      out.push(`${LAUNCHER_DOC}: raise "${words.join(" ")}" by one.`);
      continue;
    }
    const n = Number((found[0] as RegExpMatchArray)[1]);
    out.push({
      file: LAUNCHER_DOC,
      why: `raise "${words.join(" ")}" by one`,
      old,
      new: old.replace(/\d+/, String(n + 1)),
    });
  }
  return out;
}
