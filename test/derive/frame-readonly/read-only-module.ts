/** A hand-written read-only-kit module, and the check that a refused one claims nothing. */

import { expect } from "bun:test";
import { parseModule } from "../../../src/derive/ast.ts";
import { createClaimSet } from "../../../src/derive/claims.ts";
import { recognizeFrame } from "../../../src/derive/server/index.ts";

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
