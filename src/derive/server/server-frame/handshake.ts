/** The contract-version handshake statements around the transport connect. */

import type { AstNode } from "../../ast.ts";
import {
  awaited,
  binary,
  blockBody,
  callTo,
  constDecl,
  expressionOf,
  functionBody,
  ifStatement,
  importNames,
  importSource,
  isIdent,
  isTypeOnlyImport,
  memberOn,
  methodCallTo,
  newOf,
} from "../../read.ts";
import { isInlinedRunReadOnlyHelper } from "./kit-import-lines.ts";

/**
 * `import { openMcpInput } from "./handshake.js";` — exactly the one value specifier
 * `HANDSHAKE_IMPORT` (src/emit/server/index.ts) writes. Claimed only by a frame whose connect site
 * was seen to handshake, so an import the module never uses stays an unclaimed blocker.
 */
function isHandshakeImport(node: AstNode): boolean {
  if (importSource(node) !== "./handshake.js" || isTypeOnlyImport(node)) return false;
  const names = importNames(node);
  const only = names?.[0];
  return (
    names?.length === 1 &&
    only?.imported === "openMcpInput" &&
    only.local === "openMcpInput" &&
    !only.isType
  );
}

/** `const input = await openMcpInput();` — the first half of the handshake tail. */
function isOpenMcpInput(node: AstNode | undefined): boolean {
  const decl = constDecl(node);
  return decl?.name === "input" && callTo(awaited(decl.init), "openMcpInput", 0) !== undefined;
}

/**
 * `if (input !== undefined) { const transport = new StdioServerTransport(input, process.stdout);
 * await <mcpVar>.connect(transport); }` — the second half, pinned to every part `connectLines`
 * writes: no `else`, the strict `!==` against the bare `undefined`, a block of exactly two
 * statements, the two-argument transport reading the handshake's stream and writing
 * `process.stdout`, and `isConnect`'s own receiver-and-argument identity. A block statement is
 * contained in the `if`, so claiming the `if` covers both inner statements — which is why each is
 * verified here rather than left for the totality rule.
 */
function isHandshakeConnect(node: AstNode | undefined, mcpVar: string): boolean {
  const parts = ifStatement(node);
  if (parts === undefined || parts.alternate !== undefined) return false;
  const test = binary(parts.test);
  if (test?.operator !== "!==" || !isIdent(test.left, "input")) return false;
  if (!isIdent(test.right, "undefined")) return false;
  const body = blockBody(parts.consequent);
  if (body?.length !== 2) return false;
  const transport = constDecl(body[0]);
  if (transport?.name !== "transport") return false;
  const args = newOf(transport.init, "StdioServerTransport", 2);
  if (args === undefined || !isIdent(args[0], "input")) return false;
  if (memberOn(args[1], "process") !== "stdout") return false;
  return isConnect(body[1], mcpVar, "transport");
}

/**
 * The handshake tail as the TWO-statement unit `connectLines` writes — `isOpenMcpInput`
 * immediately followed by `isHandshakeConnect` — or undefined. Adjacent, because the emitter never
 * puts anything between them, and a statement that did would run after the handshake but before
 * MCP connects.
 */
export function handshakeTail(
  statements: readonly AstNode[],
  mcpVar: string,
): [AstNode, AstNode] | undefined {
  for (const [i, open] of statements.entries()) {
    const connect = statements[i + 1];
    if (isOpenMcpInput(open) && connect !== undefined && isHandshakeConnect(connect, mcpVar)) {
      return [open, connect];
    }
  }
  return undefined;
}

/**
 * The one handshake import a handshaking module must carry, or undefined when it has none — or
 * more than one, a shape the emitter never writes.
 */
export function soleHandshakeImport(statements: readonly AstNode[]): AstNode | undefined {
  const imports = statements.filter(isHandshakeImport);
  return imports.length === 1 ? imports[0] : undefined;
}

/**
 * A module that opens the handshake — at module scope or in the inlined read-only helper — but
 * has no import to open it with. For `frameFailureKind` only: a label, so it looks for the open
 * alone rather than the whole tail.
 */
export function handshakeWithoutImport(statements: readonly AstNode[]): boolean {
  if (statements.some(isHandshakeImport)) return false;
  const helperBody = functionBody(statements.find(isInlinedRunReadOnlyHelper)) ?? [];
  return [...statements, ...helperBody].some(isOpenMcpInput);
}

/**
 * `await <mcpVar>.connect(<transportVar>);` — both identities checked, not just the receiver.
 *
 * Previously this verified only that the receiver was the `mcp` binding and the property name
 * was `connect`, never looking at the call's argument at all — `await mcp.connect(other)`
 * claimed the statement just as readily as the real one. `connect()` always takes exactly the
 * transport const introduced two statements earlier, per src/emit/server/index.ts's `wiring()`.
 * `methodCallTo` carries the same computed-member guard this used to check by hand: a computed
 * member (`mcp[connect](transport)`) has an Identifier `property` too — it's the KEY variable's
 * name, not a property name — so an unguarded read would accept `await mcp[connect](transport)`
 * as `await mcp.connect(transport)` whenever the index variable happened to be named "connect".
 */
export function isConnect(
  node: AstNode | undefined,
  mcpVar: string,
  transportVar: string,
): boolean {
  const call = awaited(expressionOf(node));
  const args = methodCallTo(call, mcpVar, "connect", 1);
  return args !== undefined && isIdent(args[0], transportVar);
}
