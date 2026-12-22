/** The write-scope table entry and its import. */

import { registerToolsFn } from "../emit/server/bootstrap.ts";
import { type ConnectorSpec, consentWriteTools } from "../spec.ts";
import { type FileEdit, type FormatTs, type ReadFile, WRITE_SCOPE_TABLE } from "./targets.ts";

/**
 * A scope value the arg's own min/max accept: `<arg>-z`, padded with `z` or cut to fit. Synthetic
 * like the target's own cases, and named for the arg it fills so the table says where it came from.
 */
function sampleValue(arg: string, min: number | undefined, max: number | undefined): string {
  let v = `${arg}-z`;
  if (min !== undefined && v.length < min) v = v.padEnd(min, "z");
  if (max !== undefined && v.length > max) v = v.slice(0, Math.max(1, max));
  return v;
}

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const key = (k: string): string => (IDENT.test(k) ? k : JSON.stringify(k));

/**
 * The `WORK_WRITES` entry, from the spec alone: one case per write tool, naming its `mutates` action
 * and a scope target built from its `scopeTarget` kind and a value sized to the arg. Undefined when
 * a write tool lacks either field, so there is nothing exact to print.
 *
 * Keyed by the connector's DIRECTORY name, not the spec's: the checkout's write-scope test holds
 * the joined tables' keys equal to the directories `connectorDirs` lists, so an entry for a
 * connector generated into a renamed directory must carry that directory's name.
 */
export function writesEntry(
  spec: ConnectorSpec,
  format: FormatTs,
  dir: string = spec.name,
): string | undefined {
  const cases: string[] = [];
  for (const t of consentWriteTools(spec)) {
    if (t.scopeTarget === undefined || t.mutates === undefined) return undefined;
    const arg = t.args[t.scopeTarget.arg];
    const value = sampleValue(t.scopeTarget.arg, arg?.min, arg?.max);
    const target = `${t.scopeTarget.kind}:${value}`;
    cases.push(
      `[${JSON.stringify(t.name)}, ${JSON.stringify(t.mutates)}, ` +
        `{ ${key(t.scopeTarget.arg)}: ${JSON.stringify(value)} }, ${JSON.stringify(target)}],`,
    );
  }
  if (cases.length === 0) return undefined;
  const entry = [
    `  ${key(dir)}: {`,
    `    register: ${registerToolsFn(spec)},`,
    "    cases: [",
    ...cases.map((c) => `      ${c}`),
    "    ],",
    "  },",
  ].join("\n");
  // Formatted inside a stand-in object literal at the table's own depth, then unwrapped, so the
  // entry carries the indentation and line breaks the checkout's Biome would give it.
  const formatted = format(`const WRITES = {\n${entry}\n};\n`);
  const lines = formatted.trimEnd().split("\n");
  return lines.slice(1, -1).join("\n");
}

export function importLine(
  spec: ConnectorSpec,
  dir: string = spec.name,
): { line: string; source: string } {
  const source = `../../connectors/${dir}/src/tools.ts`;
  return { line: `import { ${registerToolsFn(spec)} } from "${source}";`, source };
}

const CONNECTOR_IMPORT = /^import \{ \w+ \} from "(\.\.\/\.\.\/connectors\/[^"]+)";$/;
const WRITES_HEADER = /^export const WORK_WRITES: ConnectorWrites = \{$/gm;

export function writeScopeSteps(
  spec: ConnectorSpec,
  read: ReadFile,
  format: FormatTs,
  dir: string,
): (FileEdit | string)[] {
  const manual =
    `${WRITE_SCOPE_TABLE}: add ${registerToolsFn(spec)}'s import and a WORK_WRITES entry with one ` +
    "case per write tool.";
  const src = read(WRITE_SCOPE_TABLE);
  const entry = writesEntry(spec, format, dir);
  if (src === undefined || entry === undefined) return [manual];

  const { line, source } = importLine(spec, dir);
  const imports = src
    .split("\n")
    .map((l) => ({ l, m: CONNECTOR_IMPORT.exec(l) }))
    .filter((x): x is { l: string; m: RegExpExecArray } => x.m !== null);
  const headers = [...src.matchAll(WRITES_HEADER)];
  if (imports.length === 0) return [`${manual} (no ../../connectors import to place it beside)`];
  if (headers.length !== 1) return [`${manual} (no single WORK_WRITES table found)`];

  // Biome's organizeImports orders by source; insert before the first that sorts after this one.
  const after = imports.find((x) => (x.m[1] as string) > source);
  const anchor = after ?? (imports.at(-1) as { l: string });
  const header = (headers[0] as RegExpMatchArray)[0];
  return [
    {
      file: WRITE_SCOPE_TABLE,
      why: `import ${registerToolsFn(spec)}`,
      old: anchor.l,
      new: after === undefined ? `${anchor.l}\n${line}` : `${line}\n${anchor.l}`,
    },
    {
      file: WRITE_SCOPE_TABLE,
      why: "list the write tools' scope targets (or in the table beside it that fits the connector)",
      old: header,
      new: `${header}\n${entry}`,
    },
  ];
}
