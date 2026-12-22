/** `parseSpec`, and how a rejected spec is reported. */

import type { z } from "zod";
import { type ConnectorSpec, ConnectorSpecSchema } from "./connector.ts";
import { capitalize } from "./naming.ts";

/**
 * Tool keys rejected with a targeted message rather than Zod's generic "unrecognized key".
 * Detected before Zod so the error explains the boundary and names the alternative.
 *
 * The message used to read "is not supported in Stage A (… a later Stage C task)". Stage C
 * happened, and it did not add `hitl` — the manifest's `hitlRequired` array is computed from
 * each tool's `effect` instead, deliberately: `hitlRequired` is a manifest-level capability
 * array in all 94 corpus connectors, never per-tool, so a per-tool key would have no shape to
 * emit into. The message now says what is true and what to write instead, and does not
 * promise a stage.
 */
const OUT_OF_SCOPE_TOOL_KEYS: Record<string, string> = {
  hitl: 'HITL is not declared per tool; use "effect": "write" | "delete", which is what the manifest\'s hitlRequired array is computed from',
};

function preflightOutOfScope(input: unknown): void {
  if (typeof input !== "object" || input === null) return;
  const tools = (input as { tools?: unknown }).tools;
  if (!Array.isArray(tools)) return;
  for (const t of tools) {
    if (typeof t !== "object" || t === null) continue;
    for (const [key, why] of Object.entries(OUT_OF_SCOPE_TOOL_KEYS)) {
      if (key in t) {
        throw new Error(`"${key}" is not a supported tool field: ${why}.`);
      }
    }
  }
}

/**
 * Render an issue's path the way a human editing spec JSON by hand reads it: dotted keys,
 * bracketed array indices — `tools[0].args.limit`, never `tools.0.args.limit`, in which the `0`
 * could be an array position or an object key literally named `"0"`. JSON Pointer (`/tools/0/…`)
 * makes the same distinction unambiguous for a machine; this string is for the person who wrote
 * the JSON, so brackets read closer to how they typed the array index than a slash would.
 *
 * The first segment gets NO leading dot, and that arm needs an ANCHORED assertion to be tested
 * at all: dropping it yields `.tools[0].args.limit.max`, which still CONTAINS
 * `tools[0].args.limit.max`, so every unanchored `toContain`/`toMatch` in test/spec.test.ts
 * stayed green when it was mutated out. The assertions that guard it match `/^ {2}…/` against a
 * line, pinning the indent the line actually starts with.
 *
 * Module-private: `parseSpec` below is its only caller. An export is a contract, and this one
 * has no second consumer.
 */
function formatIssuePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "(root)";
  let out = "";
  for (const seg of path) {
    if (typeof seg === "number") {
      out += `[${seg}]`;
    } else {
      out += out.length === 0 ? String(seg) : `.${String(seg)}`;
    }
  }
  return out;
}

/**
 * Walk the RAW input (before Zod applies defaults or transforms) by an issue's own path, so the
 * error line can show what was actually rejected there rather than only where. This reads the
 * caller's input directly instead of Zod's own per-issue `input` (available via `{ reportInput:
 * true }`) because that field reports the value at the schema level the issue's check RAN at —
 * for a `superRefine` on `ToolSchema` that adds an issue at a relative path like
 * `["query", 0, "arg"]`, Zod's `input` is the whole tool object, not the query entry's `arg`
 * string. Re-resolving the issue's full (already-absolute) `path` against the original input
 * lands on the same specific value for every issue kind, built-in or custom — verified against
 * both in a scratch script before writing this.
 */
function valueAtPath(input: unknown, path: readonly PropertyKey[]): unknown {
  let cur = input;
  for (const seg of path) {
    if (typeof cur !== "object" || cur === null) return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[seg];
  }
  return cur;
}

/**
 * How much of a rejected value an error line shows.
 *
 * A root-level issue has an EMPTY path, so the value at it is the whole spec: an unrecognized
 * top-level key printed the entire file back on one line — 387 characters for the smallest spec
 * this repo's tests use, 3,169 for `fixtures/dependencytrack.spec.json`, and unbounded for a
 * spec a user wrote. The received value is here to identify what was rejected, not to reproduce
 * it, and 120 characters is well past every scalar a spec writes (a `name`, a `local`, a `base`)
 * while cutting an object dump down to something that still reads as one line.
 */
const RECEIVED_MAX_CHARS = 120;

/**
 * The `(…)` half of an error line: what was at the issue's path, rendered as JSON.
 *
 * The `undefined` branch is not a defensive shrug. `JSON.stringify` returns `undefined` — the
 * value, not the string — for everything JSON cannot represent, and a MISSING REQUIRED KEY is
 * exactly that case, and the commonest failure in a hand-written spec. Interpolated, it printed
 * the bare token `undefined`: the one rendering on these lines that is not a JSON literal,
 * sitting where `"ten"`, `null` and `42` all appear as themselves. It says so in words instead.
 */
function formatReceived(input: unknown, path: readonly PropertyKey[]): string {
  const json = JSON.stringify(valueAtPath(input, path));
  if (json === undefined) return "no JSON value there — usually a missing key";
  const shown = json.length > RECEIVED_MAX_CHARS ? `${json.slice(0, RECEIVED_MAX_CHARS)}…` : json;
  return `received ${shown}`;
}

/**
 * The message an issue carries — or, for a record KEY rejection, the messages of the checks the
 * key actually failed.
 *
 * zod 4 wraps a key-schema failure in an `invalid_key` issue whose own message is the generic
 * "Invalid key in record", with the real ones nested in its `issues` array. Only one field has a
 * key schema (`tools[].args`), and everything that field's rule has to say was landing in that
 * nested array and going nowhere: `{ "data-items": … }` reported "Invalid key in record" and not
 * "argument name must be a valid JS identifier", which pre-dates the reserved-word rule by every
 * release this schema has had. Unwrapped here rather than at the key schema, because the
 * flattening is Zod's and one line at the formatter is the whole of it.
 */
function issueMessage(issue: z.core.$ZodIssue): string {
  if (issue.code !== "invalid_key" || issue.issues.length === 0) return issue.message;
  return issue.issues.map((nested) => nested.message).join("; ");
}

export function parseSpec(input: unknown): ConnectorSpec {
  preflightOutOfScope(input);
  const parsed = ConnectorSpecSchema.safeParse(input);
  if (!parsed.success) {
    const lines = parsed.error.issues.map(
      (i) => `  ${formatIssuePath(i.path)}: ${issueMessage(i)} (${formatReceived(input, i.path)})`,
    );
    throw new Error(`Invalid connector spec:\n${lines.join("\n")}`);
  }
  const s = parsed.data;
  return { ...s, title: s.title ?? capitalize(s.name), id: s.id ?? `com.nimbus.${s.name}` };
}
