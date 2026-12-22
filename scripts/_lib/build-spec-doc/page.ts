/** The page itself: its introduction, tables and path. */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildSchema, SCHEMA_LIMITATION } from "../build-schema.ts";
import { assertGlossesMatchSchema, GLOSSES } from "./glosses.ts";
import { assertEveryKeywordRendered, type JsonSchema } from "./keywords.ts";
import { renderType } from "./render-type.ts";
import { collectRules } from "./rules.ts";
import {
  anchor,
  cell,
  childSection,
  collectSections,
  fieldPath,
  linkedType,
  type Section,
} from "./sections.ts";

/** Where the built page is checked in. Shared, so the writer and the drift test agree. */
export const SPEC_DOC_PATH = join(
  dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  "..",
  "docs",
  "SPEC.md",
);

/**
 * The limitation, stated for a FIELD TABLE rather than for a JSON Schema document.
 *
 * `SCHEMA_LIMITATION` is quoted verbatim rather than paraphrased — it is the wording the published
 * schema's own `description` and README already carry, and a reader who meets the gap in two
 * places should meet the same sentence. What is added is the half specific to this page: a table
 * has a row per field, and "only valid when that other field is set to this" is not a property of
 * a field.
 */
const DOC_LIMITATION = [
  'A field-by-field reference cannot express *"only valid when that other field is set to this"* —',
  "the rule belongs to no single row. `ConnectorSpecSchema` carries a long list of such rules,",
  "written as `.refine`/`.superRefine` clauses, and `validateSpec` adds the reserved-identifier",
  "pass on top of them. None of them is on this page, for the same reason none of them is in the",
  "published JSON Schema this page is generated from:",
  "",
  `> ${SCHEMA_LIMITATION}`,
  "",
  "They are not hand-copied here on purpose. A prose copy of the acceptance rules is a second",
  "source of truth for the spec language, and it goes stale in days — two fields grew a new",
  "content rule while the JSON Schema was being written. Read them where they are enforced:",
  "",
  "- [`src/spec.ts`](../src/spec.ts) — every `.refine`/`.superRefine` on `ArgSchema`, `ToolSchema`,",
  "  `EnvSchema`, `FetchHelperSchema` and `ConnectorSpecSchema`, each carrying its own message and",
  "  the reasoning behind it.",
  "- [`src/validate.ts`](../src/validate.ts) — `RESERVED_IDENTIFIERS` and the identifier-collision",
  "  rules, which are a second pass, after `parseSpec` has returned.",
  "- [`test/schema.test.ts`](../test/schema.test.ts) — concrete specs that validate against the",
  "  schema and are then refused by the generator, pinning the gap rather than describing it.",
  "- [`docs/SPEC-RULES.md`](./SPEC-RULES.md) — the same rules in prose, grouped by the feature they",
  "  belong to.",
  "",
  "`bun src/cli.ts --spec <path> --dry-run` is what tells you a spec is actually accepted.",
].join("\n");

const INTRO = [
  "# The spec language, field by field",
  "",
  "Every field `ConnectorSpecSchema` accepts: its type, whether it is required, its default, and",
  "the constraints the schema itself enforces.",
  "",
  "**This page is generated.** `bun run build:spec-doc` rewrites it from",
  "[`schema/connector-spec.schema.json`](../schema/connector-spec.schema.json), which is itself",
  "generated from `ConnectorSpecSchema`, and `test/spec-doc.test.ts` byte-compares the checked-in",
  "file against a fresh build — so this page cannot drift from the language it describes, and it",
  "cannot describe a different language from the published schema. Edit",
  "`scripts/_lib/build-spec-doc.ts`, not this file.",
  "",
  "This is the index of what exists. How the fields work together — writes, search tools, the three",
  "styles, the OAuth exchange, the reserved identifiers — is [SPEC-RULES.md](./SPEC-RULES.md), and",
  "[USAGE.md](./USAGE.md) walks through writing a spec from scratch.",
  "",
  "## How to read a table",
  "",
  "- **Field** — the key as a spec file writes it. **(required)** means the schema demands it;",
  "  everything else may be omitted.",
  "- **Type** — the accepted shape. A list of literals is the set of accepted values, and `object`",
  "  links to that field's own table below.",
  "- **Default** — the default the schema document carries. Where a field is filled in by",
  "  `parseSpec` instead, or where the conversion to JSON Schema drops the default, this column",
  "  reads `—` and the last column says what the value is.",
  "- **Rules** — every constraint the schema carries for that field, including the ones on its",
  "  items, on a record's keys and values, and on each branch of a union.",
  "",
  "## What this page cannot tell you",
  "",
  DOC_LIMITATION,
].join("\n");

function renderRow(section: Section, key: string, schema: JsonSchema): string {
  const path = fieldPath(section, key);
  const required = ((section.schema["required"] ?? []) as string[]).includes(key);
  const child = childSection(path, schema);
  const type =
    child === undefined
      ? renderType(schema)
      : `[${linkedType(path, child)}](#${anchor(child.path)})`;
  const declared = schema["default"];
  const rules = collectRules(schema, child?.schema);

  const cells = [
    `\`${key}\`${required ? " **(required)**" : ""}`,
    child === undefined ? `\`${cell(type)}\`` : cell(type),
    declared === undefined ? "—" : `\`${cell(JSON.stringify(declared))}\``,
    rules.length === 0 ? "—" : cell(rules.join(", ")),
    // Non-null because `assertGlossesMatchSchema` has already run over every path this reaches;
    // a `?? ""` here would be an unreachable branch that also defeats that assertion's purpose.
    cell(GLOSSES[path]!),
  ];
  return `| ${cells.join(" | ")} |`;
}

function renderSection(section: Section): string {
  const properties = section.schema["properties"] as JsonSchema;
  const rows = Object.entries(properties).map(([key, sub]) =>
    renderRow(section, key, sub as JsonSchema),
  );
  return [
    `## \`${section.path}\``,
    "",
    "| Field | Type | Default | Rules | What it is |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

/**
 * The page, as the exact bytes that belong on disk — trailing newline included, so the checked-in
 * file is an ordinary text file and the comparison in test/spec-doc.test.ts is a plain string
 * equality rather than a normalising one.
 */
export function buildSpecDoc(): string {
  const doc = JSON.parse(buildSchema()) as JsonSchema;
  assertEveryKeywordRendered(doc);

  const sections = collectSections({ path: String(doc["title"]), schema: doc, isRoot: true });
  assertGlossesMatchSchema(
    sections.flatMap((section) =>
      Object.keys(section.schema["properties"] as JsonSchema).map((key) => fieldPath(section, key)),
    ),
  );

  return `${[INTRO, ...sections.map(renderSection)].join("\n\n")}\n`;
}
