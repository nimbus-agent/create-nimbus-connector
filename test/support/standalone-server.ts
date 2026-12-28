/** A fixture's standalone server and manifest, and single-anchor surgery on them, for the frame tests. */
import { expect } from "bun:test";
import { generate } from "../../src/emit/index.ts";
import { formatAll } from "../../src/format.ts";
import { parseSpec } from "../../src/spec.ts";
import { displayPath } from "../../src/types.ts";
import { rawFixture } from "./fixtures.ts";

/**
 * One replacement, proving it fired EXACTLY once.
 *
 * An anchor that matched nothing would leave the canonical fixture in place and make the
 * deep-equality assertions below vacuous — they would be comparing a fixture against itself. An
 * anchor that matched twice would rewrite the wrong occurrence and quietly test a different
 * module than the one named. `split` settles both in one comparison.
 */
export function rewrite(source: string, from: string, to: string): string {
  expect(source.split(from)).toHaveLength(2);
  return source.replace(from, to);
}

/**
 * A fixture's emitted `src/server.ts` and `nimbus.extension.json`, on the standalone target: the
 * one single-file layout `recognizeFrame` reads (the servers target's bootstrap + `tools.ts` pair
 * is `recognizeServersFrame`'s, and has no McpServer const or transport tail to vary).
 *
 * The near-miss modules below are built by surgery on THIS repository's own output, never
 * transcribed from a real connector: `src/`, `test/` and `fixtures/` may not carry AGPL connector
 * source (CLAUDE.md's licensing constraint). It is also the stronger test — a fixture-derived
 * near miss has a canonical counterpart whose derived spec it can be compared against field for
 * field, which a hand-written module would not.
 */
export function emitted(name: string): { server: string; manifest: string } {
  return emittedStandalone(rawFixture(name), `${name} `);
}

/**
 * A raw spec's emitted standalone `src/server.ts` and `nimbus.extension.json`. `who` opens the
 * message when one of them was not emitted.
 */
export function emittedStandalone(raw: unknown, who = ""): { server: string; manifest: string } {
  const files = formatAll(generate(parseSpec(raw), { target: "standalone" }));
  const read = (path: string): string => {
    const file = files.find((f) => displayPath(f.path) === path);
    if (file === undefined) throw new Error(`${who}emitted no ${path}`);
    return file.content;
  };
  return { server: read("src/server.ts"), manifest: read("nimbus.extension.json") };
}
