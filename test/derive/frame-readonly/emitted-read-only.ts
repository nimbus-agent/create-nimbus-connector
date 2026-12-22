/** Emits read-only-kit servers and rewrites them. */

import { expect } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseModule } from "../../../src/derive/ast.ts";
import { createClaimSet } from "../../../src/derive/claims.ts";
import { recognizeFrame } from "../../../src/derive/server/index.ts";
import { generate } from "../../../src/emit/index.ts";
import { formatAll } from "../../../src/format.ts";
import { parseSpec } from "../../../src/spec.ts";
import { displayPath } from "../../../src/types.ts";

/**
 * A read-only-kit module: no McpServer, no transport, tools inside the wrapper callback. The
 * frame's discriminator is the standalone target's inlined `runReadOnlyMcpConnector` helper (the
 * servers target's read-only bootstrap is `recognizeBootstrap`'s, in server/bootstrap.ts); its
 * body is irrelevant here, so it is left empty.
 */
export const READ_ONLY = [
  'import { z } from "zod";',
  "async function runReadOnlyMcpConnector(serverName: string, register: (reg: unknown) => void): Promise<void> {}",
  'const BASE = "https://example.test";',
  'await runReadOnlyMcpConnector("nimbus-zzreadonly", (reg) => {',
  '  reg("a", "d", z.object({}), async () => jsonResult(await zzGet("/a")));',
  "});",
].join("\n");

/**
 * A refused module must claim NOTHING — see recognizeReadOnlyFrame's docstring in
 * src/derive/server/index.ts. A recognizer that partially claims a module it ultimately
 * refuses would leave the totality rule reporting blockers for statements a DIFFERENT recognizer
 * would have claimed, which reads as a spec-language gap when it is a wrong-recognizer gap. Every
 * rejection case below is routed through this so that property is checked on each pin, not just
 * asserted once in the abstract.
 */
export function expectRejected(source: string): void {
  const claims = createClaimSet();
  expect(recognizeFrame(parseModule(source), claims)).toBeUndefined();
  expect(claims.claims()).toEqual([]);
}

/**
 * One replacement, proving it fired EXACTLY once — see the identical helper in frame.test.ts for
 * why both halves of that matter.
 */
export function rewrite(source: string, from: string, to: string): string {
  expect(source.split(from)).toHaveLength(2);
  return source.replace(from, to);
}

/**
 * A fixture's emitted `src/server.ts` and `nimbus.extension.json`, on the standalone target —
 * the single-file layout `recognizeFrame` reads.
 *
 * The named-registrar module below is built by surgery on THIS repository's own zzreadonly
 * output, never transcribed from a real connector: `src/`, `test/` and `fixtures/` may not carry
 * AGPL connector source (CLAUDE.md's licensing constraint). It is also the stronger test — the
 * canonical counterpart exists, so the derived spec can be compared to it field for field.
 */
export function emitted(name: string): { server: string; manifest: string } {
  const specPath = join(import.meta.dir, "..", "..", "..", "fixtures", `${name}.spec.json`);
  const files = formatAll(
    generate(parseSpec(JSON.parse(readFileSync(specPath, "utf8"))), { target: "standalone" }),
  );
  const read = (path: string): string => {
    const file = files.find((f) => displayPath(f.path) === path);
    if (file === undefined) throw new Error(`${name} emitted no ${path}`);
    return file.content;
  };
  return { server: read("src/server.ts"), manifest: read("nimbus.extension.json") };
}
