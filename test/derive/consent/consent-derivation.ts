/** Emits a write connector, edits its tools module and derives it back. */

import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Derivation, deriveSpec } from "../../../src/derive/index.ts";
import { generate } from "../../../src/emit/index.ts";
import { formatAll } from "../../../src/format.ts";
import { parseSpec } from "../../../src/spec.ts";
import { displayPath } from "../../../src/types.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "..", "fixtures");

export function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.spec.json`), "utf8")) as Record<
    string,
    unknown
  >;
}

export function emit(raw: unknown): Map<string, string> {
  return new Map(formatAll(generate(parseSpec(raw))).map((f) => [displayPath(f.path), f.content]));
}

export function derive(files: Map<string, string>, tools = files.get("src/tools.ts")): Derivation {
  return deriveSpec({
    server: files.get("src/server.ts") ?? "",
    manifest: files.get("nimbus.extension.json") ?? "",
    filter: files.get("src/search-filter.ts"),
    tools,
  });
}

/** The blocker kinds `tools.ts`, edited by `edit`, derives to. The edit must change something. */
export function blockersAfter(raw: unknown, edit: (tools: string) => string): string[] {
  const files = emit(raw);
  const tools = files.get("src/tools.ts") ?? "";
  const edited = edit(tools);
  expect(edited).not.toBe(tools);
  const derivation = derive(files, edited);
  expect(derivation.ok).toBe(false);
  return derivation.ok ? [] : derivation.blockers.map((b) => b.kind);
}

/** A read-only-kit connector with one read tool and one write tool, or with `tools`. */
export function readOnlyKitWrite(tools?: unknown[]): Record<string, unknown> {
  return {
    name: "zzrok",
    displayName: "Zz Rok",
    description: "d.",
    serviceLabel: "Zz Rok",
    style: "read-only-kit",
    network: ["api.zzrok.test"],
    fetchHelper: {
      local: "zzrokGet",
      base: "https://api.zzrok.test",
      inlineHeaders: { Accept: "application/json" },
    },
    writeScope: { kinds: ["board"] },
    tools: tools ?? [
      { name: "zzrok_board_list", description: "List boards.", path: "/v1/boards" },
      ARCHIVE,
    ],
  };
}

export const ARCHIVE = {
  name: "zzrok_board_archive",
  description: "Archive a board.",
  method: "POST",
  effect: "write",
  mutates: "board.archive",
  recoverable: true,
  scopeTarget: { kind: "board", arg: "boardId" },
  args: { boardId: { type: "string", min: 1 } },
  path: "/v1/boards/${arg.boardId|enc}/archive",
};
