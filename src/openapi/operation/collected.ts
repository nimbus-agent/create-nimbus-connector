/** What mapping one operation accumulates: the refusals and notes, and what it returns. */

export type MappedTool = {
  /** A tool object for `ToolSchema`. Task 3 folds it into a spec and parses the whole thing. */
  tool: Record<string, unknown>;
  /** Human-facing to-do fragments Task 3 folds into the tool's description string. */
  notes: string[];
};

export type Refusal = { kind: string; detail: string };

export type MappedOperation = { ok: true; mapped: MappedTool } | { ok: false; refusals: Refusal[] };

/**
 * Everything one `mapOperation` call accumulates.
 *
 * A shared sink rather than a return value per helper, because rule 1 above needs every refusal
 * from every stage in one list: a helper that returned its first refusal would stop the stage it
 * is in, and the operation's other four problems would surface one run at a time.
 */
export type Collected = {
  readonly where: string;
  readonly refusals: Refusal[];
  readonly notes: string[];
};

/** Every refusal goes through here, so the operation can never be named in only some of them. */
export function refuse(c: Collected, kind: string, detail: string): undefined {
  c.refusals.push({ kind, detail: `${c.where}: ${detail}` });
  return undefined;
}

export function note(c: Collected, text: string): void {
  c.notes.push(text);
}

/* ------------------------------------------------------------------------------------------ *
 * Schema nodes
 * ------------------------------------------------------------------------------------------ */

export function issuesOf(parsed: { error: { issues: readonly { message: string }[] } }): string {
  return parsed.error.issues.map((i) => i.message).join("; ");
}
