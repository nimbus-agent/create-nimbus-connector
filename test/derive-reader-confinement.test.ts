/**
 * Two of the deriver's modules reach node fields without naming the slot they came from, and each
 * belongs to one folder. `derive/read/raw.ts` is the indexable view the accessors are built on, and
 * `derive/server/fetch-helper/tree-search.ts` searches a whole subtree. `tsc` cannot hold either
 * rule, since both files have to export what their siblings use, so this does.
 */

import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));

const CONFINED = [
  { module: "src/derive/read/raw.ts", folder: "src/derive/read/" },
  {
    module: "src/derive/server/fetch-helper/tree-search.ts",
    folder: "src/derive/server/fetch-helper/",
  },
];

/** A repository path, `/`-separated on every platform. */
const repoPath = (absolute: string): string => relative(repoRoot, absolute).split(sep).join("/");

/** Every relative specifier a file imports or re-exports, as repository paths. */
function importsOf(file: string, text: string): string[] {
  return [...text.matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["'](\.[^"']+)["']/g)].map((m) =>
    repoPath(resolve(repoRoot, dirname(file), m[1] ?? "")),
  );
}

const sources: readonly { file: string; imports: string[] }[] = ["src", "scripts"].flatMap((top) =>
  readdirSync(join(repoRoot, top), { recursive: true, encoding: "utf8" })
    .filter((name) => name.endsWith(".ts"))
    .map((name) => repoPath(join(repoRoot, top, name)))
    .map((file) => ({
      file,
      imports: importsOf(file, readFileSync(join(repoRoot, file), "utf8")),
    })),
);

const importersOf = (module: string): string[] =>
  sources.filter((s) => s.imports.includes(module)).map((s) => s.file);

describe.each(CONFINED)("$module", ({ module, folder }) => {
  it("is imported by its own folder, so the rule below has something to grade", () => {
    expect(importersOf(module).filter((f) => f.startsWith(folder))).not.toEqual([]);
  });

  it("is imported from nowhere else", () => {
    expect(importersOf(module).filter((f) => !f.startsWith(folder))).toEqual([]);
  });
});
