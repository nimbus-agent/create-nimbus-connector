/**
 * What `bun run acceptance` reads from disk: the fixtures, the connectors a checkout already holds,
 * and the file-by-file record of a tree that shows whether anything in it moved.
 *
 * Nothing here spawns a process, so a test reaches all of it over a temp directory.
 */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type ConnectorSpec, parseSpec } from "../../src/spec.ts";

export type Fixture = { raw: Record<string, unknown>; spec: ConnectorSpec };

/** A file's text, or nothing when it cannot be read. */
export function readOrUndefined(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

const SKIPPED = new Set(["node_modules", ".git"]);

/**
 * Every file under `dir` (relative, `/`-separated → content), skipping node_modules and .git at any
 * depth, as the copy does. Content is the UTF-8 text, or `base64:` + the bytes for a file that does
 * not round-trip, so a byte change in a binary file is never hidden by lossy decoding.
 */
export function snapshot(
  dir: string,
  rel = "",
  out = new Map<string, string>(),
): Map<string, string> {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    if (SKIPPED.has(e.name)) continue;
    const child = rel === "" ? e.name : `${rel}/${e.name}`;
    if (e.isDirectory()) snapshot(dir, child, out);
    else {
      const bytes = readFileSync(join(dir, child));
      const text = bytes.toString("utf8");
      out.set(
        child,
        Buffer.from(text, "utf8").equals(bytes) ? text : `base64:${bytes.toString("base64")}`,
      );
    }
  }
  return out;
}

/**
 * UTF-16 code-unit order, the order a bare `.sort()` gives, spelled out. `localeCompare` would
 * reorder names that differ by case or punctuation (`zz-a` against `zz_a`, `Z` against `a`), and
 * both lists this sorts are order-sensitive: the fixture order is the generation order, which
 * decides which fixture gets the `<id>-gen` fallback and the order the printed count edits build
 * on each other, and the edited-file list is printed in a PASS line.
 */
export function byCodeUnit(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/** Every fixture spec, raw (to be written back with only name/title changed) and parsed. */
export function readFixtures(dir: string): Fixture[] {
  return readdirSync(dir)
    .filter((f) => f.endsWith(".spec.json"))
    .sort(byCodeUnit)
    .map((f) => {
      const raw = JSON.parse(readFileSync(join(dir, f), "utf8")) as Record<string, unknown>;
      return { raw, spec: parseSpec(raw) };
    });
}

/** The connector directories the copy already holds, which the plan must not reuse. */
export function existingConnectors(copy: string): Set<string> {
  return new Set(
    readdirSync(join(copy, "connectors"), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name),
  );
}
