/**
 * Emit a connector, derive it back, and compare: the steps the deriver's tests share. Each test
 * that needs a different `derive` (another set of files, another assertion) keeps its own.
 */
import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Derivation, deriveSpec } from "../../src/derive/index.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll } from "../../src/format.ts";
import { parseSpec, WRITE_SAFETY_TOOL_FIELDS } from "../../src/spec.ts";
import { displayPath } from "../../src/types.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

/** A raw spec from `fixtures/`, by name. */
export function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.spec.json`), "utf8")) as Record<
    string,
    unknown
  >;
}

/** Every file a raw spec emits, formatted, keyed by path. */
export function emit(raw: unknown): Map<string, string> {
  const files = formatAll(generate(parseSpec(raw)));
  return new Map(files.map((f) => [displayPath(f.path), f.content]));
}

/** Derive from `raw`'s generated output, with `edit` applied to its `src/tools.ts` first. */
export function derive(raw: unknown, edit: (tools: string) => string = (t) => t): Derivation {
  const files = emit(raw);
  const tools = files.get("src/tools.ts")!;
  // `swap` throws when its text is absent, so an edit never silently leaves the module unchanged.
  const edited = edit(tools);
  return deriveSpec({
    server: files.get("src/server.ts")!,
    manifest: files.get("nimbus.extension.json")!,
    tools: edited,
    readme: files.get("README.md"),
  });
}

/** `text` with `from` replaced once, failing loudly when `from` is not there. */
export function swap(from: string, to: string): (text: string) => string {
  return (text) => {
    if (!text.includes(from)) throw new Error(`not in the emitted module: ${from}`);
    return text.replace(from, to);
  };
}

export function kinds(d: Derivation): string[] {
  return d.ok ? [] : d.blockers.map((b) => b.kind);
}

/** Emit, derive, re-emit: every file byte-identical. */
export function roundTrips(raw: unknown): Derivation {
  const original = emit(raw);
  const derivation = derive(raw);
  if (!derivation.ok) throw new Error(`did not derive: ${kinds(derivation).join(", ")}`);
  const again = emit(derivation.spec);
  expect([...again.keys()].sort()).toEqual([...original.keys()].sort());
  for (const [path, content] of original) expect(again.get(path)).toBe(content);
  return derivation;
}

/** A spec's write-safety declarations, after `parseSpec`'s defaults, keyed by tool name. */
export function writeSafety(raw: unknown): Record<string, unknown> {
  const spec = parseSpec(raw);
  return {
    writeScope: spec.writeScope,
    tools: spec.tools.map((t) => ({
      name: t.name,
      effect: t.effect,
      ...Object.fromEntries(WRITE_SAFETY_TOOL_FIELDS.map((f) => [f, t[f]])),
    })),
  };
}
