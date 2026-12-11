/**
 * The `--from-openapi` command's decisions: which operations an `--op` selects, every reason one
 * cannot be selected, and the words each refusal and listing is printed in.
 *
 * Split out of src/cli.ts for the reason src/cli-args.ts was — see src/cli-plan.ts. Reading the
 * document is the one file read here; everything else takes a parsed document.
 */

import {
  type LoadedDocument,
  listOperations,
  listSkippedOperations,
  loadDocument,
  type Operation,
  type SkippedOperation,
} from "./openapi/document.ts";
import type { Refusal } from "./openapi/operation.ts";
import type { OpenApiDocument } from "./openapi/schema.ts";

/** The document text, with the one failure a user actually hits named by flag and by file. */
export async function readDocumentFile(docPath: string): Promise<LoadedDocument> {
  let text: string;
  try {
    text = await Bun.file(docPath).text();
  } catch {
    throw new Error(
      `--from-openapi: cannot read ${docPath}. Check the path exists and is readable.`,
    );
  }
  return loadDocument(text);
}

/**
 * One skipped operation, named the way both commands that mention it need.
 *
 * The `operationId` is included when there is one so that this listing and the refusal `--op`
 * produces for the same operation describe one thing rather than two: without it, the listing
 * says `head /health` and the refusal says `probeHealth`, and connecting them is the reader's
 * problem. Method and path come first because an operation with no `operationId` has nothing
 * else to be identified by.
 */
export function describeSkipped(skipped: SkippedOperation): string {
  const named = skipped.operationId === undefined ? "" : `, operationId: ${skipped.operationId}`;
  return `${skipped.method} ${skipped.path} (${skipped.reason}${named})`;
}

/**
 * `--op` arguments → the operations to map, or every reason one of them could not be selected.
 *
 * Three diagnoses, and keeping them apart is this function's entire job — each is a different
 * thing for the user to do next:
 *
 * 1. **The document offers nothing selectable.** Checked first and reported once, as a fact about
 *    the document rather than once per `--op`. `assembleSpec` would answer this case with
 *    `no-operations`, whose message ends "run --list-operations and pass one or more --op" —
 *    circular advice for a document whose listing prints nothing. The reason the set is empty is
 *    in hand HERE (the reader reported it), so it is what gets printed.
 * 2. **The named operation was skipped.** `head`/`options`/`trace` and a mis-cased method key are
 *    reported by the reader and omitted from the selectable set rather than refusing the
 *    document — refusing forty mappable operations over one `HEAD /health` would defeat
 *    `--list-operations`. The hard refusal belongs here, at selection, and it must name the
 *    method as unsupported: "no such operation" for one the user is reading in their own document
 *    is a confidently wrong diagnosis.
 * 3. **The document does not contain it.** Only then, and with the operationIds that are
 *    available, because the likeliest cause is a typo or a stale listing.
 *
 * Every `--op` is checked before returning, so one run names every argument standing in the way —
 * the same rule `mapOperation` and `assembleSpec` follow.
 */
export function selectOperations(doc: OpenApiDocument, ids: readonly string[]): SelectedOperations {
  const available = listOperations(doc);
  const skipped = listSkippedOperations(doc);

  if (available.length === 0) {
    // ONE refusal about the document, not one per --op: repeating "no such operation" for each
    // argument would describe the arguments, when the fact to report is that this document offers
    // none. Every skipped operation is listed with its own reason — the first one's is not
    // representative when a `head:` and a mis-cased `Post:` are both present.
    const skippedLines = skipped.map((s) => `    ${describeSkipped(s)} — ${s.detail}`);
    const refusal: Refusal =
      skipped.length === 0
        ? {
            kind: "no-operations",
            detail:
              "there is nothing for --op to select: this document declares no operation at " +
              "all. Check that it is the document you meant.",
          }
        : {
            kind: "no-selectable-operation",
            detail:
              "there is nothing for --op to select: every operation this document declares was " +
              `skipped.\n${skippedLines.join("\n")}`,
          };
    return { ok: false, refusals: [refusal] };
  }

  const byId = new Map(available.map((op) => [op.operationId, op]));
  const skippedById = new Map(
    skipped.flatMap((s) => (s.operationId === undefined ? [] : [[s.operationId, s] as const])),
  );

  const ops: Operation[] = [];
  const refusals: Refusal[] = [];
  for (const id of ids) {
    const op = byId.get(id);
    if (op !== undefined) {
      ops.push(op);
      continue;
    }
    const missing = skippedById.get(id);
    if (missing !== undefined) {
      refusals.push({
        kind: missing.reason,
        // The reason is the kind, so it is not repeated inside the sentence: what this adds is
        // WHICH method key and path the id the user typed resolves to, since that is the line
        // they have to go and change.
        detail:
          `--op ${id} names ${missing.method} ${missing.path}, which --list-operations reports ` +
          `as skipped and does not offer — ${missing.detail}`,
      });
      continue;
    }
    refusals.push({
      kind: "no-such-operation",
      detail:
        `--op ${id} names no operation in this document. It declares: ` +
        `${available.map((o) => o.operationId).join(", ")}.`,
    });
  }
  return refusals.length > 0 ? { ok: false, refusals } : { ok: true, ops };
}

export type SelectedOperations =
  | { ok: true; ops: readonly Operation[] }
  | { ok: false; refusals: readonly Refusal[] };

/**
 * Every reason a document could not become a spec, printed rather than thrown.
 *
 * Same shape as `renderBlockers` and for the same reason: the top-level catcher formats a thrown
 * Error as one prefixed line, which would mangle a multi-line report and repeat the program name.
 * Each label names a construct — the vocabulary src/openapi/document.ts, src/openapi/operation.ts
 * and src/openapi/spec.ts all refuse in.
 */
export function renderOpenapiRefusals(docPath: string, refusals: readonly Refusal[]): string {
  const lines = refusals.map((r) => `  ${r.kind}: ${r.detail}`);
  return `cannot read ${docPath} into a spec. What stopped it:\n\n${lines.join("\n\n")}\n`;
}

/**
 * `--from-openapi <doc> --list-operations`: what goes to stdout and what goes to stderr.
 *
 * One stdout line per operation, so `--op` arguments can be copied straight off it — in the order
 * the document declares them, which is why src/openapi/schema.ts's path item declares no method
 * keys. The rest is on stderr so stdout stays a list of `--op` arguments that can be copied whole.
 * Named rather than omitted: an operation the reader can see but not offer is one the user would
 * otherwise hunt for in their own file, having been given no reason it is absent.
 */
export function operationListing(
  { doc, source }: LoadedDocument,
  docPath: string,
): { stdout: string[]; stderr: string[] } {
  const operations = listOperations(doc);
  const width = Math.max(0, ...operations.map((o) => o.operationId.length));
  const stdout = operations.map(
    (op) => `${op.operationId.padEnd(width)}  ${op.method.padEnd(6)} ${op.path}`,
  );
  const stderr = [`note: read ${operations.length} operation(s) from ${source} ${docPath}`];
  for (const skipped of listSkippedOperations(doc)) {
    stderr.push(`note: skipped ${describeSkipped(skipped)} — ${skipped.detail}`);
  }
  return { stdout, stderr };
}

// Not a note per placeholder: src/openapi/spec.ts marks every one of them in the spec itself,
// so the printed file is the list. This says the file is a draft, which the file cannot.
//
// "style" and "syncInterval" are named separately rather than folded into the sentence: they
// are placeholders too, but an enum and a positive integer cannot hold a to-do marker, so a
// note claiming every placeholder is marked would be false for exactly those two.
export const DRAFT_SPEC_NOTE =
  'note: every "TODO:" in the printed spec is a value the document could not state. "style" ' +
  'and "syncInterval" carry a provisional value instead, neither being able to hold prose. ' +
  "Review both before generating.";

// Separate from the sentence above because these ARE marked, but marked to FAIL: a write
// operation carries "mutates", "recoverable", "scopeTarget" and "preState" placeholders (and the
// spec a "writeScope"), none of which parses. The spec cannot be generated until they are
// replaced, which is the property that stops a placeholder shipping.
export const WRITE_PLACEHOLDER_NOTE =
  'note: every non-GET operation carries "mutates", "recoverable", "scopeTarget" and ' +
  '"preState" placeholders, and the spec a "writeScope" one. Each is refused by the ' +
  'generator until you replace it — set "effect", then fill them in, or delete all four from ' +
  'a tool that only reads, and the "writeScope" once no write tool remains.';
