/** Recognizing a server file's frame, or naming which part of it failed. */

import type { AstNode } from "../../ast.ts";
import type { ClaimSet } from "../../claims.ts";
import { importNames } from "../../read.ts";
import type { Frame, FrameStyle } from "../frame.ts";
import {
  handshakeTail,
  handshakeWithoutImport,
  isConnect,
  soleHandshakeImport,
} from "./handshake.ts";
import { isFrameImport, isStandaloneKitImport } from "./kit-import-lines.ts";
import { recognizeReadOnlyFrame } from "./read-only-frame.ts";
import {
  getMcpServerInfo,
  hasRestToolKitImport,
  isInlinedTransportConnect,
  isRegistrarConst,
  plainTail,
  splitRegistrarConsts,
  transportVarName,
} from "./registrar-frame.ts";

/**
 * The hand-rolled prologue and epilogue, as src/emit/server/index.ts writes them — shared with
 * rest-kit, which wiring() emits identically (see its `v = style === "hand-rolled" ? "mcp" :
 * "server"`): only the McpServer binding's own name differs, and this recognizer already reads
 * that off the node rather than assuming "mcp", so no change was needed for rest-kit to match
 * here too.
 *
 * Returns undefined and claims NOTHING when the module is not this frame — a partially claimed
 * module would leave the totality rule reporting blockers for statements a different style's
 * recognizer would have claimed, which reads as a spec-language gap when it is a
 * wrong-recognizer gap. All or nothing is what keeps the histogram honest.
 *
 * Requires all five frame elements:
 * 1. An import from "@nimbus-dev/sdk/connector-kit" — the standalone target's single-file
 *    frame; the servers target's two files are server/bootstrap.ts's to read.
 * 2. const mcp = new McpServer({ name: "nimbus-<name>", ... })
 * 3. const reg = createZodToolRegistrar(...) — OR the two-const SPLIT of it
 *    (`splitRegistrarConsts`), tried only once the nested form is absent
 * 4. const transport = new StdioServerTransport() — OPTIONAL, see (5)
 * 5. await mcp.connect(transport) — receiver must be the same variable from (2). When (4) is
 *    absent, the inlined form `await mcp.connect(new StdioServerTransport())` satisfies both
 *    elements at once (`isInlinedTransportConnect`). A module that handshakes writes neither: its
 *    tail is `handshakeTail`'s two-statement unit, tried FIRST and claimed with its
 *    `./handshake.js` import, and the frame reports `handshake: true`
 *
 * Elements 3 and 5 are the two case-2 widenings, and they had to land together: `google-meet` and
 * `google-photos` write BOTH near misses, and `frameFailureKind` checks the registrar element
 * before the transport one, so either alone would have left them blocked. In both, the strict
 * form is tried first and the near miss accepted only in its absence, so no module that already
 * recognized changes meaning.
 *
 * A sixth, optional element decides which of the two styles this is, one signal per target:
 * present -> "rest-kit", claimed alongside the other five; absent -> "hand-rolled". A
 * rest-tool-kit.ts import is still claimed when present (the servers target's tools.ts writes
 * one), but on the standalone target there is no second import — makeRestToolRegistrar is one more name
 * inside the SAME "@nimbus-dev/sdk/connector-kit" clause found in (1) — so the signal there is
 * that name's presence among the import's own specifiers. Frame recognition says nothing about
 * whether the TOOLS inside are understood — that is `deriveSpec`'s job, dispatching on `style`
 * to recognizeTools or recognizeRestTools.
 */
export function recognizeFrame(
  statements: readonly AstNode[],
  claims: ClaimSet,
): Frame | undefined {
  // read-only-kit has no McpServer const, so a module cannot match both this and the
  // hand-rolled shape below — but trying the cheap unambiguous discriminator first keeps the
  // two frames' failure modes separate rather than falling through hand-rolled's five checks.
  const readOnly = recognizeReadOnlyFrame(statements, claims);
  if (readOnly !== undefined) return readOnly;

  // (1) Find the tool-kit import (REQUIRED): standalone's "@nimbus-dev/sdk/connector-kit".
  const toolKitImport = statements.find(isStandaloneKitImport);
  if (!toolKitImport) return undefined;

  // (2) Find McpServer const with variable name and connector name (REQUIRED).
  const mcpServerNode = statements.find((s) => getMcpServerInfo(s) !== undefined);
  if (!mcpServerNode) return undefined;
  const mcpInfo = getMcpServerInfo(mcpServerNode);
  if (!mcpInfo) return undefined;
  const { varName: mcpVar, connectorName } = mcpInfo;

  // (3) Find the registrar (REQUIRED): the nested form
  // createZodToolRegistrar(createRegisterSimpleTool(mcp)) with mcp the exact variable bound in
  // (2), or — only in its absence — the two-const split, which claims BOTH statements.
  const registrarNode = statements.find((s) => isRegistrarConst(s, mcpVar));
  const splitRegistrar =
    registrarNode === undefined ? splitRegistrarConsts(statements, mcpVar) : undefined;
  const registrarNodes = registrarNode === undefined ? splitRegistrar : [registrarNode];
  if (registrarNodes === undefined) return undefined;

  // (4)+(5) The tail: the handshake's two-statement unit when the module has one (with its
  // import, REQUIRED then), and otherwise the plain transport const and connect call.
  const tail = handshakeTail(statements, mcpVar);
  const handshakeImport = tail === undefined ? undefined : soleHandshakeImport(statements);
  if (tail !== undefined && handshakeImport === undefined) return undefined;
  const tailNodes = tail ?? plainTail(statements, mcpVar);
  if (tailNodes === undefined) return undefined;

  // (6) The rest-kit discriminator (OPTIONAL) — see the docstring above. It is read off
  // `toolKitImport` itself; no separate claim is needed for it, since that import is already
  // claimed as `toolKitImport` below.
  const restToolKitImport = statements.find(hasRestToolKitImport);
  const standaloneKitNames = importNames(toolKitImport);
  const hasStandaloneRestRegistrar =
    standaloneKitNames?.some((n) => n.imported === "makeRestToolRegistrar") === true;
  const style: FrameStyle =
    restToolKitImport === undefined && !hasStandaloneRestRegistrar ? "hand-rolled" : "rest-kit";

  // Gather optional frame imports (does not affect recognition, but are claimed when present).
  const optionalFrameImports = statements.filter((s) => isFrameImport(s) && s !== toolKitImport);

  // All five required elements found. Claim them, all optional frame imports, and the rest-kit
  // discriminator when present.
  const framesToClaim = [
    toolKitImport,
    mcpServerNode,
    ...registrarNodes,
    ...tailNodes,
    ...(handshakeImport === undefined ? [] : [handshakeImport]),
    ...optionalFrameImports,
    ...(restToolKitImport === undefined ? [] : [restToolKitImport]),
  ];
  claims.claim(framesToClaim, "frame");
  return {
    name: connectorName,
    style,
    toolStatements: statements,
    verifyStatements: statements,
    handshake: tail !== undefined,
  };
}

/**
 * Names the frame element that blocked a module `recognizeFrame` refused, for the histogram
 * only — never called when `recognizeFrame` succeeded, and never used to claim anything. This is
 * why it may be more permissive than a recognizer (see read.ts's label-only section): a wrong
 * LABEL misdescribes a bucket, but a wrong CLAIM misdescribes what the emitter can reproduce, and
 * only the latter is the defect this codebase guards against.
 *
 * Walks the five hand-rolled/rest-kit elements in the same order `recognizeFrame` checks them,
 * stopping at the first that fails — and, since elements 3 and 5 now accept a second shape each,
 * accepting the same two here so this function never faults an element `recognizeFrame` was
 * satisfied by. That symmetry is what retired three buckets at once:
 *
 * - `frame:registrar-not-inlined` and `frame:tail-inlined-transport` named shapes that are
 *   RECOGNIZED now (`splitRegistrarConsts`, `isInlinedTransportConnect`), so labelling them would
 *   fault a construct that is no longer a fault. A module writing the split registrar and then
 *   breaking element 5 is reported on element 5.
 * - `frame:readonly-callback-not-inline` had already been dead for longer: upstream commit
 *   `b3a6f159` refactored the ten connectors it named into the three-statement shape
 *   `namedReadOnlyEntry` now reads, and the bucket was absent from the since-retired
 *   `reach --verbose`'s histogram from then on — the two functions behind it
 *   (`isNamedReadOnlyCallback` and `withTopLevelIfBodies`, which spliced top-level `if` BODIES in
 *   to find a call those ten do not put there) were dead against the whole corpus, and that
 *   diagnostic never once printed. Its ten were reported as `frame:no-mcp-server`, which is the
 *   correct fault for the shape: it has no top-level `McpServer` const at all.
 *
 * There is deliberately no read-only-specific branch left. A read-only module this recognizer
 * refuses falls through to the elements below and is faulted on one of them, which is what those
 * ten already did.
 *
 * `apple`, `fastmail`, `imap` and `protonmail` land on `frame:no-registrar`: none of them calls
 * `createZodToolRegistrar` at all — each registers its tools through a single hand-authored
 * `registerXTools(server, ...)` call instead, a shape this function does not try to name more
 * specifically because doing so would require modeling that call, which is `deriveSpec`'s job
 * downstream of frame recognition, not frame recognition's.
 *
 * Element 1 is the SAME signal `recognizeFrame` accepts, `isStandaloneKitImport`: this function
 * once checked a different import than the recognizer did, so a module that failed on a LATER
 * element was told "no kit import" — a label that sends the user to add an import already on
 * line 1.
 */
export function frameFailureKind(statements: readonly AstNode[]): string {
  const toolKitImport = statements.find(isStandaloneKitImport);
  if (toolKitImport === undefined) return "frame:no-kit-import";
  // Ahead of the elements below because it applies to both read-only and the module-scope tail:
  // without it a handshaking read-only module reads as `frame:no-mcp-server`, and a hand-rolled
  // one as `frame:no-transport`, each sending the reader to a construct that is right there.
  if (handshakeWithoutImport(statements)) return "frame:no-handshake-import";

  const mcpInfo = statements.map(getMcpServerInfo).find((info) => info !== undefined);
  if (mcpInfo === undefined) return "frame:no-mcp-server";
  const { varName: mcpVar } = mcpInfo;

  const registrarNode = statements.find((s) => isRegistrarConst(s, mcpVar));
  if (registrarNode === undefined && splitRegistrarConsts(statements, mcpVar) === undefined) {
    return "frame:no-registrar";
  }

  // Elements 4 and 5 together: with no transport const the tail must carry the transport inline,
  // and a module with neither has no transport at all.
  const transportVar = statements.map(transportVarName).find((v) => v !== undefined);
  const connectNode =
    transportVar === undefined
      ? statements.find((s) => isInlinedTransportConnect(s, mcpVar))
      : statements.find((s) => isConnect(s, mcpVar, transportVar));
  if (connectNode === undefined) {
    return transportVar === undefined ? "frame:no-transport" : "frame:no-connect";
  }

  return "frame:unrecognized";
}
