/** The registrar constants and the transport wiring of a McpServer frame. */

import type { AstNode } from "../../ast.ts";
import {
  awaited,
  bareKeyedProps,
  callTo,
  constDecl,
  expressionOf,
  importSource,
  isIdent,
  methodCallTo,
  newOf,
  stringLit,
} from "../../read.ts";
import { isConnect } from "./handshake.ts";

/**
 * `new McpServer({ name: "nimbus-<name>", version: "0.1.0" })` -> `{ varName, connectorName }`.
 *
 * Pinned to exactly the two properties `wiring()` in src/emit/server/index.ts writes, in that
 * order, with `version` checked against the literal "0.1.0" it always emits — not merely
 * "some `name` property is present, ignore the rest". A wholesale `version: "2.4.1"` swap or an
 * added third property (a `capabilities` block, say) is a shape this emitter never writes, and
 * must be rejected rather than accepted on the strength of the `name` property alone.
 *
 * `constDecl` carries the `kind === "const"` guard this used to check by hand — `let`/`var` both
 * produce a VariableDeclaration node too, and without it `let mcp = new McpServer(...)` passed
 * every check below and was claimed as the documented `const` frame, the same gap
 * `isRegistrarConst` closed for the registrar const (see its comment below).
 *
 * Both keys are read through `bareKeyedProps`: `wiring()` writes `name` and `version` as bare
 * identifiers, so `{ "name": …, "version": … }` is a spelling no spec produces — and one that
 * recovers the identical two fields, so nothing downstream could see it.
 */
export function getMcpServerInfo(
  node: AstNode,
): { varName: string; connectorName: string } | undefined {
  const decl = constDecl(node);
  if (decl === undefined) return undefined;
  const args = newOf(decl.init, "McpServer", 1);
  if (args === undefined) return undefined;
  const props = bareKeyedProps(args[0]);
  if (props?.length !== 2) return undefined;

  const [nameProp, versionProp] = props;
  const full = nameProp === undefined ? undefined : stringLit(nameProp.value);
  if (nameProp?.key !== "name" || full === undefined) return undefined;
  if (versionProp?.key !== "version" || stringLit(versionProp.value) !== "0.1.0") return undefined;

  const connectorName = full.startsWith("nimbus-") ? full.slice("nimbus-".length) : full;
  return { varName: decl.name, connectorName };
}

/**
 * The rest-kit-specific import, checked with the same path-SEGMENT rule `RUN_READ_ONLY_SUFFIX`
 * documents above rather than a plain string match — a hypothetical "my-run-rest-tool-kit.ts"
 * must not satisfy it. The emitter writes exactly "../../../shared/rest-tool-kit.ts"
 * (src/emit/server/index.ts's `imports`), so a slashless check would only widen what gets
 * claimed.
 */
const REST_TOOL_KIT_SUFFIX = "/rest-tool-kit.ts";

export function hasRestToolKitImport(node: AstNode): boolean {
  const source = importSource(node);
  return source?.endsWith(REST_TOOL_KIT_SUFFIX) === true;
}

/**
 * `const <x> = <callee>(...)` / `new <callee>(...)` with exactly `expectedArgs` arguments.
 *
 * The argument count is checked, not just the callee name — `new StdioServerTransport()`
 * always takes zero, per src/emit/server/index.ts's `wiring()`. This is deliberately NOT used
 * for the registrar const any more: that call's single argument is itself a call
 * (`createRegisterSimpleTool(mcp)`) whose own identity — the callee name and the mcp variable
 * it closes over — this function never looked at, so `createZodToolRegistrar(unrelated)`
 * passed it on argument COUNT alone. See `isRegistrarConst` below.
 *
 * `constDecl` also carries the same `let`/`var` gap `isRegistrarConst` closes, here for the
 * transport const: without it, `let transport = new StdioServerTransport()` passed every check
 * below and was claimed as the documented `const` frame.
 */
function isConstFrom(node: AstNode, callee: string, expectedArgs: number): boolean {
  const decl = constDecl(node);
  if (decl === undefined) return false;
  return (
    callTo(decl.init, callee, expectedArgs) !== undefined ||
    newOf(decl.init, callee, expectedArgs) !== undefined
  );
}

/**
 * `const <x> = createZodToolRegistrar(createRegisterSimpleTool(<mcpVar>));` — the registrar
 * const, checked all the way down to the identity of its argument's argument.
 *
 * `isConstFrom(node, "createZodToolRegistrar", 1)` alone accepted ANY single-argument call to
 * that name — `createZodToolRegistrar(unrelated)` claimed the statement just as readily as the
 * real shape, because argument count is not argument identity. This requires the sole argument
 * to itself be a zero-ambiguity call to `createRegisterSimpleTool` whose own sole argument is
 * the exact `mcp` binding introduced by the `McpServer` const — the emitter never writes
 * anything else here.
 *
 * `constDecl` carries the `kind === "const"` guard this used to check by hand: without it,
 * `let reg = createZodToolRegistrar(...)` passed every check below and was claimed as the
 * documented `const` frame (see `recognizeFrame`'s docstring, element 3), which is a shape
 * src/emit/server/index.ts's `wiring()` never emits.
 */
export function isRegistrarConst(node: AstNode, mcpVar: string): boolean {
  const decl = constDecl(node);
  const outerArgs = callTo(decl?.init, "createZodToolRegistrar", 1);
  if (outerArgs === undefined) return false;
  const innerArgs = callTo(outerArgs[0], "createRegisterSimpleTool", 1);
  if (innerArgs === undefined) return false;
  return isIdent(innerArgs[0], mcpVar);
}

/**
 * The SPLIT registrar — two module-scope consts where `isRegistrarConst` above wants one nested
 * call — as the pair of statements to claim, or undefined when the module is not this shape:
 *
 *   const registerSimpleTool = createRegisterSimpleTool(<mcpVar>);
 *   const reg = createZodToolRegistrar(registerSimpleTool);
 *
 * Thirteen corpus connectors write it (`bitbucket`, `confluence`, `discord`, `github`, `gitlab`,
 * `google-meet`, `google-photos`, `jira`, `linear`, `notion`, `obsidian`, `slack`, `teams`),
 * hand-rolled and rest-kit alike; `wiring()` (src/emit/server/index.ts) writes only the nested
 * form, so a module in this one re-emits as the nested one — recorded in docs/ROADMAP-LIMITATIONS.md's
 * *Shape variance the emitter models one way*.
 *
 * The intermediate binding is a `const` in all 13, never a `function` declaration, so `constDecl`
 * (which carries the `kind === "const"` guard) is the right reader for both halves. What links
 * them is IDENTITY, not layout: the outer call's sole argument must be the exact name the inner
 * const binds. Two things are deliberately not required. The literal name `registerSimpleTool`,
 * which every corpus instance happens to use — pinning it would be a claim about naming rather
 * than structure. And a blank line between the `McpServer` const and this pair: 12 of the 13 have
 * one and `obsidian` does not, and Biome preserves line breaks, so a layout pin would refuse a
 * connector on whitespace.
 */
export function splitRegistrarConsts(
  statements: readonly AstNode[],
  mcpVar: string,
): AstNode[] | undefined {
  for (const inner of statements) {
    const innerDecl = constDecl(inner);
    if (innerDecl === undefined) continue;
    const innerArgs = callTo(innerDecl.init, "createRegisterSimpleTool", 1);
    if (innerArgs === undefined || !isIdent(innerArgs[0], mcpVar)) continue;

    const outer = statements.find((s) => {
      const outerArgs = callTo(constDecl(s)?.init, "createZodToolRegistrar", 1);
      return outerArgs !== undefined && isIdent(outerArgs[0], innerDecl.name);
    });
    if (outer !== undefined) return [inner, outer];
  }
  return undefined;
}

/**
 * `await <mcpVar>.connect(new StdioServerTransport());` — the INLINED transport tail, the file's
 * last statement with no transport const anywhere.
 *
 * **Three different numbers are true of this shape, and each answers a different question.** Say
 * which one you mean; two rewrites of this docstring have now narrowed it by not saying.
 *
 *   - **TEN corpus connectors WRITE it** — `apple`, `fastmail`, `gmail`, `google-drive`,
 *     `google-meet`, `google-photos`, `imap`, `onedrive`, `outlook`, `protonmail`. Each declares
 *     `const server = new McpServer({ … })` and ends the file on this exact statement. That is the
 *     shape count, and the only one of the three that is a fact about the CORPUS.
 *   - **SIX REACH this matcher.** `apple`, `fastmail`, `imap` and `protonmail` call no
 *     `createZodToolRegistrar` at all, so `recognizeFrame` refuses them at element 3 and element 5
 *     is never tried — they are the `frame:no-registrar` four. Six is the count this function can
 *     ever be asked about.
 *   - **FOUR were the `frame:tail-inlined-transport` BUCKET**, back when this was a label: `gmail`,
 *     `google-drive`, `onedrive` and `outlook`. `frameFailureKind` checks the registrar element
 *     before the transport one, so `google-meet` and `google-photos` — which write the split
 *     registrar too — were reported on that earlier axis instead. Four is precedence, not
 *     measurement, and it is a fact about the histogram rather than about this function.
 *
 * Recorded at this length because the distinction has been established and lost twice. The
 * label-era docstring had six and noted it was found "by reading the source, not by assuming the
 * original three-axis count was complete"; the first rewrite quietly restated the bucket's four;
 * the restoration put six back and thereby lost the ten. docs/ROADMAP-LIMITATIONS.md's *Shape variance the
 * emitter models one way* states the "a connector may write both" relationship behind the six/four
 * gap. If you re-measure: `grep -rl "connect(new StdioServerTransport())" --include=server.ts` over
 * the pre-move `packages/mcp-connectors` is the ten; intersecting that with a
 * `createZodToolRegistrar` grep is the six.
 *
 * The axis spans both styles either way, which is why `mcpVar` is a PARAMETER here — `wiring()`
 * binds `mcp` for hand-rolled and `server` for rest-kit — and why test/derive/frame.test.ts proves
 * this axis on `zzscratch` and `zzstandalone` both. Of the SIX that reach here, five are rest-kit
 * (`gmail`, `onedrive`, `outlook`, `google-meet`, `google-photos`) and `google-drive` is
 * hand-rolled, declaring its own local `registerDriveTool` rather than importing
 * `makeRestToolRegistrar`. Across all TEN the split is even, five and five: the four that never
 * reach here are hand-rolled too.
 *
 * Accepted only once the strict two-statement form is absent (see `recognizeFrame`, elements 4
 * and 5), so no module that already recognized changes meaning. `tail()` (src/emit/server/
 * index.ts) writes the named const, so a module in this shape re-emits with one.
 *
 * This used to be a LABEL (`frame:tail-inlined-transport`), where leniency was correct; it is a
 * CLAIM now, and every part was already pinned to claim depth: the await, the receiver's identity,
 * the property name through `methodCallTo`'s computed-member guard, arity 1, and the argument
 * being specifically a zero-argument `new StdioServerTransport()`.
 */
export function isInlinedTransportConnect(node: AstNode, mcpVar: string): boolean {
  const call = awaited(expressionOf(node));
  const args = methodCallTo(call, mcpVar, "connect", 1);
  return args !== undefined && newOf(args[0], "StdioServerTransport", 0) !== undefined;
}

/**
 * `const <x> = new StdioServerTransport();` — the transport const's OWN variable name, read off
 * alongside the shape `isConstFrom` already verifies. Needed so `isConnect` can require the
 * connect call's argument to be that exact binding rather than any identifier at all.
 */
export function transportVarName(node: AstNode): string | undefined {
  if (!isConstFrom(node, "StdioServerTransport", 0)) return undefined;
  return constDecl(node)?.name;
}

/**
 * Elements 4 and 5 without a handshake: the transport const (OPTIONAL), taking its variable name
 * so the connect call's argument must be that exact binding, and the connect call. With no
 * transport const the tail must carry the transport inline, which is the only way element 4 may
 * be absent. The statements to claim, or undefined.
 */
export function plainTail(statements: readonly AstNode[], mcpVar: string): AstNode[] | undefined {
  const transportNode = statements.find((s) => transportVarName(s) !== undefined);
  const transportVar = transportNode === undefined ? undefined : transportVarName(transportNode);
  const connectNode =
    transportVar === undefined
      ? statements.find((s) => isInlinedTransportConnect(s, mcpVar))
      : statements.find((s) => isConnect(s, mcpVar, transportVar));
  if (connectNode === undefined) return undefined;
  return transportNode === undefined ? [connectNode] : [transportNode, connectNode];
}
