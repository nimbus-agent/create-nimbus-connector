/** The printed form of the steps, and the parser `bun run acceptance` applies them with. */

import type { FileEdit, StepPlan } from "./targets.ts";

const BEGIN = /^next-step (\d+)\/(\d+): (\S+) — (.*)$/;
const MANUAL = "next-step-manual: ";

/**
 * The printed form. Each edit is a numbered header and three marker lines around the exact old
 * and new text, so a person can copy it and `bun run acceptance` can parse it back.
 */
export function renderNextSteps(plan: StepPlan): string {
  const total = plan.edits.length;
  // Only manual steps (a replacement): no count to raise, so nothing to apply in order.
  if (total === 0) {
    return [
      "Next: nimbus-mcp-servers' `bun run check` may need edits the CLI cannot compute:",
      ...plan.manual.map((m) => `${MANUAL}${m}`),
    ].join("\n");
  }
  const lines: string[] = [
    `Next: nimbus-mcp-servers' \`bun run check\` needs ${total + plan.manual.length} edit(s) the ` +
      "CLI does not make. Each replaces text that occurs exactly once in the file.",
    // Each count is read from the checkout as it stands and raised by one (the connector count
    // too, by choice, rather than counted from connectors/: one rule for all three numbers), so
    // these must land before the next generation reads the same files.
    "Apply them before generating another connector: each count is read from the files as they " +
      "stand now.",
  ];
  plan.edits.forEach((e, i) => {
    lines.push(
      `next-step ${i + 1}/${total}: ${e.file} — ${e.why}`,
      "--- replace",
      e.old,
      "--- with",
      e.new,
      "--- end",
    );
  });
  for (const m of plan.manual) lines.push(`${MANUAL}${m}`);
  return lines.join("\n");
}

/** Read the edits back out of the CLI's output. Throws on a numbering gap or an open block. */
export function parseNextSteps(output: string): {
  edits: Omit<FileEdit, "why">[];
  manual: string[];
} {
  const lines = output.split(/\r?\n/);
  const edits: Omit<FileEdit, "why">[] = [];
  const manual: string[] = [];
  let expectedTotal: number | undefined;
  const block = (start: number, open: string, close: string): { text: string; next: number } => {
    if (lines[start] !== open) throw new Error(`expected "${open}" in the printed next steps`);
    const end = lines.indexOf(close, start + 1);
    if (end === -1) throw new Error(`a printed next step has no "${close}"`);
    return { text: lines.slice(start + 1, end).join("\n"), next: end };
  };
  // A while loop, not a for: a step consumes its replace and with blocks, so the cursor jumps past
  // the block's "--- end" rather than stepping one line.
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] as string;
    i++;
    if (line.startsWith(MANUAL)) {
      manual.push(line.slice(MANUAL.length));
      continue;
    }
    const m = BEGIN.exec(line);
    if (m === null) continue;
    const [n, total] = [Number(m[1]), Number(m[2])];
    expectedTotal ??= total;
    if (n !== edits.length + 1 || total !== expectedTotal) {
      throw new Error(`next-step ${n}/${total} is out of sequence after ${edits.length} step(s)`);
    }
    const old = block(i, "--- replace", "--- with");
    const neu = block(old.next, "--- with", "--- end");
    edits.push({ file: m[3] as string, old: old.text, new: neu.text });
    i = neu.next + 1;
  }
  if (expectedTotal !== undefined && edits.length !== expectedTotal) {
    throw new Error(`printed next-step count ${expectedTotal}, found ${edits.length}`);
  }
  return { edits, manual };
}
