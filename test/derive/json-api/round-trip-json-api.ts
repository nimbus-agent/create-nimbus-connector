/** Emits a JSON-client connector, derives it back and compares. */

import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Derivation, deriveSpec } from "../../../src/derive/index.ts";
import { generate } from "../../../src/emit/index.ts";
import { formatAll } from "../../../src/format.ts";
import { parseSpec } from "../../../src/spec.ts";
import { displayPath } from "../../../src/types.ts";

/**
 * The servers target's shared JSON client — `createJsonGetter` / `createJsonSender` from
 * nimbus-mcp-servers' `shared/env-json-api.ts` (src/emit/server/fetch-helper.ts's
 * `renderJsonApiHelpers`) — and its reader (src/derive/server/fetch-helper.ts's
 * `recognizeJsonApiHelpers`). The round trip proves the fixtures' forms derive; this file covers
 * the form no fixture has (a getter and a sender sharing `apiConfig`), the `handWritten` opt-out,
 * and the checks: each one a single edit to a generated `tools.ts` the derivation must refuse.
 */

const FIXTURES = join(import.meta.dir, "..", "..", "..", "fixtures");

export function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.spec.json`), "utf8")) as Record<
    string,
    unknown
  >;
}

export function emit(raw: unknown): Map<string, string> {
  const files = formatAll(generate(parseSpec(raw)));
  return new Map(files.map((f) => [displayPath(f.path), f.content]));
}

export function derive(raw: unknown, edit: (tools: string) => string = (t) => t): Derivation {
  const files = emit(raw);
  return deriveSpec({
    server: files.get("src/server.ts")!,
    manifest: files.get("nimbus.extension.json")!,
    tools: edit(files.get("src/tools.ts")!),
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

/** A connector with a read and a write, so the getter and the sender share `apiConfig`. */
export const BOTH = {
  name: "zzjson",
  displayName: "ZZ Json",
  description: "Synthetic connector reading and writing through the shared JSON client.",
  serviceLabel: "ZZ Json",
  style: "hand-rolled",
  env: [{ vars: ["ZZJSON_TOKEN"], local: "authHeaders", auth: "bearer" }],
  fetchHelper: { local: "zzGet", base: "https://api.zzjson.test", headers: "authHeaders" },
  writeScope: { kinds: ["item"] },
  tools: [
    { name: "zzjson_item_list", description: "List items.", path: "/v1/items" },
    {
      name: "zzjson_item_create",
      description: "Create an item.",
      method: "POST",
      effect: "write",
      mutates: "zzjson.item.create",
      recoverable: true,
      scopeTarget: { kind: "item", arg: "title" },
      path: "/v1/items",
      args: { title: { type: "string", min: 1 } },
    },
    {
      name: "zzjson_item_delete",
      description: "Delete an item.",
      method: "DELETE",
      effect: "delete",
      mutates: "zzjson.item.delete",
      recoverable: true,
      scopeTarget: { kind: "item", arg: "id" },
      path: "/v1/items/${arg.id|enc}",
      args: { id: { type: "string", min: 1 } },
    },
  ],
};
