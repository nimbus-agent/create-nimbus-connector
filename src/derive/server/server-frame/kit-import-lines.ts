/** Which import statements belong to the frame and which to the standalone kit. */

import type { AstNode } from "../../ast.ts";
import { functionName, importSource, isAsyncFunction } from "../../read.ts";

const FRAME_IMPORTS = new Set([
  "@modelcontextprotocol/sdk/server/mcp.js",
  "@modelcontextprotocol/sdk/server/stdio.js",
  "zod",
]);

/**
 * The package imports a standalone frame owns besides the kit itself (`isStandaloneKitImport`):
 * the MCP server, its transport, and zod. The servers target's `tools.ts` has its own, narrower
 * list (server/bootstrap.ts); the pre-move single-file layout's `../../shared/mcp-tool-kit.ts`
 * import is no longer a frame import at all — that layout is not read.
 */
export function isFrameImport(node: AstNode): boolean {
  const source = importSource(node);
  if (source === undefined) return false;
  return FRAME_IMPORTS.has(source);
}

/**
 * The standalone target's single kit import. A SEPARATE predicate rather than a widened
 * `isFrameImport`: relaxing that one in place would change what the frame claims against the
 * AGPL corpus too, and this recognizer must not move a corpus number it has nothing to do with
 * — no corpus connector is standalone, so `reach`'s histogram is the tripwire for that leak.
 */
const STANDALONE_KIT = "@nimbus-dev/sdk/connector-kit";

export function isStandaloneKitImport(node: AstNode): boolean {
  return importSource(node) === STANDALONE_KIT;
}

/**
 * The standalone read-only-kit target's inlined `async function runReadOnlyMcpConnector`
 * (src/emit/server/index.ts's `renderRunReadOnlyGlue`) — emitted at module scope because the
 * dependency-free SDK cannot re-export a helper that imports `@modelcontextprotocol/sdk`
 * directly. Matched by exact identifier, the same way `read-only-frame.ts`'s `namedRegistrarBody` matches the
 * registrar it was told to look for: a differently-named local async function is a shape this
 * emitter cannot produce, so accepting it would claim code this frame cannot verify.
 */
export function isInlinedRunReadOnlyHelper(node: AstNode): boolean {
  return isAsyncFunction(node) && functionName(node) === "runReadOnlyMcpConnector";
}
