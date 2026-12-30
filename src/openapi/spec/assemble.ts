/** The whole spec from a document and the selected operations, with its placeholders. */

import { parseSpec, WRITE_SAFETY_PLACEHOLDER, WRITE_SAFETY_TOOL_FIELDS } from "../../spec.ts";
import { validateSpec } from "../../validate.ts";
import type { Operation } from "../document.ts";
import { mapOperation, type Refusal } from "../operation.ts";
import type { OpenApiDocument } from "../schema.ts";
import { type Collected, refuse } from "./collected.ts";
import { envEntry, readCredential } from "./credential.ts";
import { derivedIdentifier, ENV_LOCAL, slugifyConnectorName, toolNameOf } from "./identifiers.ts";
import { readServer } from "./server.ts";

export type Assembled =
  { ok: true; spec: Record<string, unknown>; notes: string[] } | { ok: false; refusals: Refusal[] };

/**
 * Everything the spec language requires that an OpenAPI document has no way to state.
 *
 * One object rather than literals scattered through the assembly, so the set of things the
 * document cannot supply is readable at a glance — and so that adding a field to the spec language
 * that a document cannot fill has one obvious place to go.
 *
 * The to-do marker is prose-only, and that is a constraint rather than a style choice.
 * `syncInterval` is a positive integer and `style` is an enum, so neither can carry one; they are
 * given a value that PARSES and is obviously provisional instead (and `syncInterval` /
 * `minNimbusVersion` are stated explicitly rather than left to the schema's default, so the author
 * sees them in the printed spec at all). `PLACEHOLDER.toolDescription` is the exact form
 * `src/prompt-spec.ts` writes, because a connector authored from a document and one authored
 * interactively should leave the same thing behind for their author to finish.
 *
 * `serviceLabel` takes no interpolation on purpose: `src/emit/server/fetch-helper.ts` splices it
 * RAW into an emitted template literal and `src/emit/wiring.ts` into a block comment, so a
 * document-supplied title carrying a backtick, a `${`, or the two characters that close a block
 * comment would land in generated source.
 * `displayName` and `description` reach `nimbus.extension.json` through `JSON.stringify`, where
 * any text is safe, which is why those two carry the document's title and this one does not.
 */
const PLACEHOLDER = {
  style: "hand-rolled",
  syncInterval: 300,
  minNimbusVersion: "0.2.0",
  serviceLabel: "TODO: set the label this connector prints in its error messages",
  displayName: (title: string) =>
    `TODO: set a display name. The document titles this API ${JSON.stringify(title)}.`,
  description: (title: string) => `TODO: describe this connector, generated from ${title}.`,
  toolDescription: (name: string) => `TODO: describe ${name}.`,
} as const;

/* ------------------------------------------------------------------------------------------ *
 * The tools
 * ------------------------------------------------------------------------------------------ */

/**
 * The spec minus the write-safety placeholders: `writeScope`, and the four per-tool fields.
 *
 * What is removed is exactly what `mapOperation` added for a non-GET, which has no `effect`, so
 * the remaining tools are reads — and a read tool carrying any of the four is refused. Only the
 * assembly's backstop uses this; the spec that is printed keeps every placeholder.
 */
function withoutWriteSafety(spec: Record<string, unknown>): Record<string, unknown> {
  const { writeScope: _scope, ...rest } = spec;
  const tools = (spec.tools as Record<string, unknown>[]).map((t) =>
    Object.fromEntries(
      Object.entries(t).filter(
        ([k]) => !(WRITE_SAFETY_TOOL_FIELDS as readonly string[]).includes(k),
      ),
    ),
  );
  return { ...rest, tools };
}

/**
 * The tool with its notes folded into its description, one per line.
 *
 * Rebuilt rather than mutated so that `name` and `description` sit in the same two positions
 * whether or not the document supplied a summary — a tool whose description was appended last
 * would read differently in the printed spec for no reason a user could see.
 *
 * `JSON.stringify` is what every emitter writes a description through
 * (`src/emit/server/tools-hand.ts` and its siblings), so a newline reaches generated source as
 * `\n` inside one string literal and no line breaks.
 */
function foldNotes(
  tool: Record<string, unknown>,
  notes: readonly string[],
): Record<string, unknown> {
  const name = String(tool.name);
  const supplied = tool.description;
  const base = typeof supplied === "string" ? supplied : PLACEHOLDER.toolDescription(name);
  const rest = Object.fromEntries(
    Object.entries(tool).filter(([key]) => key !== "name" && key !== "description"),
  );
  return { name: tool.name, description: [base, ...notes].join("\n"), ...rest };
}

/** What a tool's author must know when its name is not the document's `operationId`. */
function renamedNote(name: string, operationId: string): string[] {
  if (name === operationId) return [];
  return [
    `TODO: the tool "${name}" is the document's operation ${JSON.stringify(operationId)}, renamed ` +
      "because a tool name must be snake_case and start with the connector's name. The request is " +
      "unchanged.",
  ];
}

/**
 * Every selected operation as a tool, in the order they were selected.
 *
 * A refusing operation contributes its refusals and no tool, and the loop continues — one run
 * names every operation standing in the way.
 *
 * `mapOperation` names a tool after its `operationId`, unchanged; the name it is given here is
 * `toolNameOf`'s, with a note when the two differ. Without a connector name (its refusal is already
 * recorded, so no spec comes out) the id stays as it is.
 *
 * **The duplicate check has two causes.** Two different operationIds can become one tool name
 * (`listWidgets` and `list-widgets`), and `--op` is repeatable, so `--op x --op x` hands this
 * function one operation in two slots. The refusal names both ids, which tells them apart.
 */
function assembleTools(
  doc: OpenApiDocument,
  ops: readonly Operation[],
  connector: string | undefined,
  c: Collected,
): Record<string, unknown>[] {
  if (ops.length === 0) {
    refuse(
      c,
      "no-operations",
      "no operation was selected, so there is nothing to turn into a tool. A connector with an " +
        "empty tool list registers nothing and is not worth generating — run --list-operations " +
        "and pass one or more --op.",
    );
    return [];
  }

  const tools: Record<string, unknown>[] = [];
  /** Tool name to the operationId that took it. */
  const seen = new Map<string, string>();
  for (const op of ops) {
    const mapped = mapOperation(op, doc);
    if (!mapped.ok) {
      c.refusals.push(...mapped.refusals);
      continue;
    }
    const id = op.operationId;
    const name = connector === undefined ? id : toolNameOf(connector, id);
    if (name === undefined) {
      refuse(
        c,
        "tool-name",
        `operationId ${JSON.stringify(id)} has no letter or digit in it, so there is nothing to ` +
          "make a tool name from.",
      );
      continue;
    }
    const first = seen.get(name);
    if (first !== undefined) {
      refuse(
        c,
        "duplicate-tool-name",
        `two selected operations (operationIds ${JSON.stringify(first)} and ` +
          `${JSON.stringify(id)}) both map onto the tool name "${name}". Tool names are unique ` +
          "within a connector, so one of them would silently replace the other.",
      );
      continue;
    }
    seen.set(name, id);
    const notes = [...renamedNote(name, id), ...mapped.mapped.notes];
    for (const note of notes) c.notes.push(`${name}: ${note}`);
    tools.push(foldNotes({ ...mapped.mapped.tool, name }, notes));
  }
  return tools;
}

/* ------------------------------------------------------------------------------------------ *
 * Assembly
 * ------------------------------------------------------------------------------------------ */

/**
 * A document and the operations selected from it, as a spec — or every reason it could not be one.
 *
 * The returned `spec` is the RAW object, before `parseSpec` applies its defaults and transforms,
 * because the caller prints it for a human to edit. It has nonetheless been through the real
 * `parseSpec` and `validateSpec` by the time it is returned: see `spec-rejected` in the header of
 * `../spec.ts` for why that is the backstop rather than a courtesy.
 */
export function assembleSpec(doc: OpenApiDocument, ops: readonly Operation[]): Assembled {
  const c: Collected = { refusals: [], notes: [] };

  const title = doc.info.title;
  const slug = slugifyConnectorName(title);
  const name =
    slug === ""
      ? refuse(
          c,
          "connector-name",
          `info.title ${JSON.stringify(title)} has no letter or digit in it, so there is nothing ` +
            "to make a lower-kebab-case connector name from.",
        )
      : slug;
  // Skipped when the name itself was refused: the fetch helper's local is derived FROM the name,
  // so reporting it as well would be one cause producing two refusals, the second of which
  // describes a value this function invented.
  const local =
    name === undefined
      ? undefined
      : derivedIdentifier(`${name.replaceAll("-", "")}Fetch`, "the fetch helper's local name", c);
  const server = readServer(doc, c);
  // NOT skipped on a refused name, unlike the local above: reading the security scheme needs
  // nothing the name supplies (see `Credential`), so a document with a nameless title AND no
  // security scheme has two independent faults and reports both.
  const credential = readCredential(doc, c);
  const tools = assembleTools(doc, ops, name, c);

  // Each of the four pushes a refusal on its way out, so this narrowing can never return an empty
  // refusal list. The second check is what catches an operation-level refusal, where all four
  // document-level reads succeeded.
  if (
    name === undefined ||
    local === undefined ||
    server === undefined ||
    credential === undefined
  ) {
    return { ok: false, refusals: c.refusals };
  }
  if (c.refusals.length > 0) return { ok: false, refusals: c.refusals };

  const hasWrites = tools.some((t) => "mutates" in t);
  const spec: Record<string, unknown> = {
    name,
    displayName: PLACEHOLDER.displayName(title),
    description: PLACEHOLDER.description(title),
    serviceLabel: PLACEHOLDER.serviceLabel,
    style: PLACEHOLDER.style,
    network: [server.host],
    syncInterval: PLACEHOLDER.syncInterval,
    minNimbusVersion: PLACEHOLDER.minNimbusVersion,
    env: [envEntry(credential, name.toUpperCase().replaceAll("-", "_"))],
    fetchHelper: { local, base: server.base, headers: ENV_LOCAL },
    tools,
    ...(hasWrites ? { writeScope: { kinds: [WRITE_SAFETY_PLACEHOLDER.writeScopeKind] } } : {}),
  };

  try {
    // The printed spec is a DRAFT, and its write-safety placeholders are refused by parseSpec on
    // purpose (see WRITE_SAFETY_PLACEHOLDER). Everything else in it must still be valid, so the
    // backstop checks the spec with exactly those fields removed.
    validateSpec(parseSpec(withoutWriteSafety(spec)));
  } catch (err) {
    refuse(c, "spec-rejected", err instanceof Error ? err.message : String(err));
    return { ok: false, refusals: c.refusals };
  }
  return { ok: true, spec, notes: c.notes };
}
