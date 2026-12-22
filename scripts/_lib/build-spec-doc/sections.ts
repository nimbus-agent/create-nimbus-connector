/** The sections and anchors the page is divided into. */

import { isSchemaObject, type JsonSchema } from "./keywords.ts";

/**
 * A table: the path a spec author writes to reach it, and the object at that path.
 *
 * `isRoot` is carried rather than inferred from the path. The root's fields are written bare —
 * `name`, not `ConnectorSpec.name` — and every other section's are qualified, and a rule that
 * tried to tell them apart by inspecting the path got `filesystem` wrong: its path is one plain
 * word, exactly like the root's.
 */
export type Section = { path: string; schema: JsonSchema; isRoot: boolean };

/**
 * The table a field leads to, if it leads to one — the object itself, the object inside an array,
 * or the object a record maps to.
 *
 * One function, so the walker that collects the tables and the renderer that links to them cannot
 * disagree about which fields have one.
 */
export function childSection(fieldPath: string, schema: JsonSchema): Section | undefined {
  if (isSchemaObject(schema["properties"])) return { path: fieldPath, schema, isRoot: false };

  const items = schema["items"];
  if (isSchemaObject(items) && isSchemaObject(items["properties"])) {
    return { path: `${fieldPath}[]`, schema: items, isRoot: false };
  }

  const values = schema["additionalProperties"];
  if (isSchemaObject(values) && isSchemaObject(values["properties"])) {
    return { path: `${fieldPath}.<name>`, schema: values, isRoot: false };
  }

  return undefined;
}

/** How a linked type prints: the wrapper the section sits inside, with `object` in the middle. */
export function linkedType(fieldPath: string, section: Section): string {
  if (section.path === fieldPath) return "object";
  if (section.path === `${fieldPath}[]`) return "object[]";
  return "Record<string, object>";
}

/**
 * GitHub's heading anchor, for a heading whose text is a single code span: lowercase, drop
 * everything that is not a letter, a digit, a space or a hyphen, and hyphenate the spaces. Every
 * heading here is a field path, so this stays inside the simple part of that algorithm.
 */
export function anchor(headingText: string): string {
  return headingText
    .toLowerCase()
    .replaceAll(/[^a-z0-9 -]/g, "")
    .replaceAll(" ", "-");
}

/** `|` ends a cell, so a value carrying one has to be escaped before it lands in a table. */
export function cell(text: string): string {
  return text.replaceAll("|", String.raw`\|`);
}

/**
 * The tables, in the order a reader meets them: the root, then every object reachable from it,
 * breadth-first, so a field's table follows the table that names the field.
 */
export function collectSections(root: Section): Section[] {
  // A queue read from the head and appended to at the tail, kept separate from the result it
  // fills. The array being walked GROWS while it is walked — visiting a section discovers the
  // sections under it, and those have to be visited too — which is the whole reason this was a
  // cursor loop rather than a `for-of`. Naming the queue says that outright, where
  // `for (const s of sections) { … sections.push(child) }` relies on the reader knowing an Array
  // iterator re-reads `length` on every step: true, and it reads like a bug.
  const sections: Section[] = [];
  const pending: Section[] = [root];
  while (pending.length > 0) {
    const section = pending.shift()!;
    sections.push(section);
    const properties = section.schema["properties"];
    if (!isSchemaObject(properties)) continue;
    for (const [key, sub] of Object.entries(properties)) {
      const child = childSection(fieldPath(section, key), sub as JsonSchema);
      if (child !== undefined) pending.push(child);
    }
  }
  return sections;
}

/** The path a spec author writes to reach one field — and the key its gloss is stored under. */
export function fieldPath(section: Section, key: string): string {
  return section.isRoot ? key : `${section.path}.${key}`;
}
