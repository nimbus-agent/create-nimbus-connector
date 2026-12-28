/** The `read-only-kit` frame: the wrapper, the named registrar and the handshake that may follow. */

import type { AstNode } from "../../ast.ts";
import type { ClaimSet } from "../../claims.ts";
import {
  arrowFn,
  awaited,
  blockBody,
  callArgs,
  calleeOf,
  callTo,
  exportedDeclaration,
  expressionOf,
  functionBody,
  functionName,
  functionParams,
  identName,
  identTypeAnnotation,
  ifStatement,
  isAsyncFunction,
  isBareType,
  isIdent,
  memberName,
  memberObject,
  metaPropertyNames,
  stringLit,
  typeAliasName,
} from "../../read.ts";
import type { Frame } from "../frame.ts";
import { handshakeTail, soleHandshakeImport } from "./handshake.ts";
import {
  isFrameImport,
  isInlinedRunReadOnlyHelper,
  isStandaloneKitImport,
} from "./kit-import-lines.ts";

/**
 * `await runReadOnlyMcpConnector("nimbus-<name>", (reg) => { ... });`
 *
 * Every part is pinned, because this statement is VERIFIED and never CLAIMED (see frame.ts):
 * the await, the callee identity, arity 2, the "nimbus-" prefixed string literal, a
 * single-parameter arrow named exactly `reg`, a block body, and — not async.
 * src/emit/server/index.ts's `renderTools` writes only `(reg) => {`, never `async (reg) => {`,
 * and no corpus connector uses the async form either, so refusing it is lossless: accepting it
 * would make "every part is pinned" false for a shape this emitter cannot produce. Returning the
 * body statements is what lets deriveSpec swap this one statement for its children in
 * verifyStatements.
 */
function readOnlyWrapper(node: AstNode): { name: string; body: AstNode[] } | undefined {
  const args = callTo(awaited(expressionOf(node)), "runReadOnlyMcpConnector", 2);
  if (args === undefined) return undefined;

  const full = stringLit(args[0]);
  if (!full?.startsWith("nimbus-")) return undefined;

  const arrow = arrowFn(args[1]);
  if (arrow?.params.length !== 1 || arrow.isAsync) return undefined;
  if (!isIdent(arrow.params[0], "reg")) return undefined;
  const body = blockBody(arrow.body);
  if (body === undefined) return undefined;

  return { name: full.slice("nimbus-".length), body };
}

/**
 * `if (import.meta.main) await <name>();` -> "<name>" — the entrypoint guard the ten
 * named-registrar connectors close their file with.
 *
 * CLAIMED, so every part is pinned, including the test: `metaPropertyNames` (read.ts) settles
 * `import` and `meta` separately and `memberName` settles `.main`, rather than accepting any
 * condition at all on the strength of the consequent's shape. An earlier, LABEL-only version of
 * this idea (`withTopLevelIfBodies`, retired with `frame:readonly-callback-not-inline`)
 * deliberately did not check the test, which is correct for a diagnostic and wrong for a claim.
 * Zero arguments and the bare `await` are pinned for the same reason: `if (import.meta.main)
 * await startConnector(someOption);` is a shape no corpus connector writes, and claiming it would
 * grant coverage to an argument nothing verified.
 */
function entrypointGuardCallee(node: AstNode): string | undefined {
  const parts = ifStatement(node);
  if (parts === undefined || parts.alternate !== undefined) return undefined;
  const meta = metaPropertyNames(memberObject(parts.test));
  if (meta?.meta !== "import" || meta.property !== "meta") return undefined;
  if (memberName(parts.test) !== "main") return undefined;
  const call = awaited(expressionOf(parts.consequent));
  if (callArgs(call)?.length !== 0) return undefined;
  return identName(calleeOf(call));
}

/**
 * `export async function <starter>(): Promise<void> { await runReadOnlyMcpConnector("nimbus-<x>",
 * <register>); }` -> the three names it establishes.
 *
 * The near miss `readOnlyWrapper` above refuses: the second argument is a BARE FUNCTION REFERENCE
 * rather than an inline `(reg) => { … }` arrow, and the call sits inside a locally-declared
 * `startConnector` rather than at module scope. `startConnector` is defined in each connector, not
 * imported — six of the ten carry a two-line `//` comment above it and four do not, so nothing
 * here may discriminate on `hasLeadingComment`.
 *
 * Pinned to the same depth as `readOnlyWrapper`, because this statement IS claimed: exported,
 * `async`, zero parameters, a body of exactly ONE statement, the await, the callee identity, arity
 * 2, and the "nimbus-" prefixed literal. The single-statement body is the pin that matters most —
 * claiming the declaration grants coverage to its whole byte range, so a second statement inside
 * it would ride in unverified.
 */
function namedReadOnlyStarter(
  node: AstNode,
): { starter: string; name: string; register: string } | undefined {
  const decl = exportedDeclaration(node);
  if (!isAsyncFunction(decl)) return undefined;
  const starter = functionName(decl);
  if (starter === undefined || functionParams(decl)?.length !== 0) return undefined;
  const body = functionBody(decl);
  if (body?.length !== 1) return undefined;

  const args = callTo(awaited(expressionOf(body[0])), "runReadOnlyMcpConnector", 2);
  if (args === undefined) return undefined;
  const full = stringLit(args[0]);
  if (!full?.startsWith("nimbus-")) return undefined;
  const register = identName(args[1]);
  if (register === undefined) return undefined;

  return { starter, name: full.slice("nimbus-".length), register };
}

/**
 * Exported for `bootstrap.ts`, which asks the identical question of a declaration in
 * the servers target's `src/tools.ts`. A second copy of this matcher is the shape `isEnvRefHeaderValue`'s docstring
 * warns about: two predicates that agree today and drift tomorrow, where the drift is a
 * recognizer recovering a shape the emitter cannot re-emit.
 *
 * `export function <name>(reg: ZodToolRegistrar): void { ... }` -> its BODY statements.
 *
 * `name` comes from what `namedReadOnlyStarter` observed being PASSED, never from a naming
 * convention: `register<X>Tools` is what all ten happen to spell it, but the fact this recognizer
 * needs is the structural link between the two statements, not the spelling of either.
 *
 * The parameter is pinned to exactly one, named `reg` and typed `ZodToolRegistrar` — the same
 * `(reg)` `readOnlyWrapper` pins on the inline arrow, and the name `recognizeTools`
 * (server/tools-hand.ts) searches its `reg(...)` calls for. Note what is NOT pinned: this
 * declaration is never claimed (see below and frame.ts), so being lenient here would not
 * over-claim — it is pinned because a body whose registrar is bound under a different name is a
 * body whose registrations the tool recognizers would silently fail to find.
 */
export function namedRegistrarBody(node: AstNode, name: string): AstNode[] | undefined {
  const decl = exportedDeclaration(node);
  if (functionName(decl) !== name || isAsyncFunction(decl)) return undefined;
  const params = functionParams(decl);
  if (params?.length !== 1 || !isIdent(params[0], "reg")) return undefined;
  if (!isBareType(identTypeAnnotation(params[0]), "ZodToolRegistrar")) return undefined;
  return functionBody(decl);
}

/** What either read-only entry shape establishes: see `recognizeReadOnlyFrame`. */
type ReadOnlyEntry = {
  readonly name: string;
  /** The registrations — `toolStatements`, and what replaces `spliced` in `verifyStatements`. */
  readonly body: readonly AstNode[];
  /** The ONE statement removed from `verifyStatements`, and never claimed. */
  readonly spliced: AstNode;
  /** Statements this entry shape claims outright, beyond the frame's imports. */
  readonly claims: readonly AstNode[];
};

/**
 * The named-registrar entry shape — `argocd`, `bigeye`, `flux`, `looker`, `mlflow`,
 * `monte-carlo`, `powerbi`, `snowflake`, `tableau`, `workday` — as three top-level statements
 * instead of one.
 *
 * The two-list contract (frame.ts) governs this exactly as it governs the inline wrapper, and the
 * reasoning is the same one statement further out: `register<X>Tools`' body CONTAINS the
 * registrations, so claiming that declaration would cover every one of them by containment, the
 * totality rule would find nothing unclaimed, and a connector whose tools were never recognized
 * would derive successfully — a false `emits` produced by the very mechanism the rule exists to
 * remove. So the declaration is what gets removed from `verifyStatements` and replaced by its
 * body, and it is never claimed. Marking it claimed "once its body statements are" is the
 * obvious-looking alternative and is precisely the anti-pattern: coverage is containment, so that
 * claim is retroactive over everything inside it.
 *
 * `startConnector` and the `import.meta.main` guard ARE claimed, and there is no overlap hazard in
 * doing so: `startConnector`'s range contains the `runReadOnlyMcpConnector` call but NOT
 * `register<X>Tools`' body, so it covers nothing a tool recognizer needs to claim.
 *
 * Each of the three is required exactly once. Two starters, two matching declarations, or a guard
 * count other than one is a shape neither this emitter nor the corpus writes; refuse rather than
 * pick, same as the inline wrapper's own two-wrapper rule.
 */
function namedReadOnlyEntry(statements: readonly AstNode[]): ReadOnlyEntry | undefined {
  let starterNode: AstNode | undefined;
  let starter: { starter: string; name: string; register: string } | undefined;
  for (const statement of statements) {
    const match = namedReadOnlyStarter(statement);
    if (match === undefined) continue;
    if (starterNode !== undefined) return undefined;
    starterNode = statement;
    starter = match;
  }
  if (starterNode === undefined || starter === undefined) return undefined;

  let declaration: AstNode | undefined;
  let body: AstNode[] | undefined;
  for (const statement of statements) {
    const match = namedRegistrarBody(statement, starter.register);
    if (match === undefined) continue;
    if (declaration !== undefined) return undefined;
    declaration = statement;
    body = match;
  }
  if (declaration === undefined || body === undefined) return undefined;

  const guards = statements.filter((s) => entrypointGuardCallee(s) === starter.starter);
  const guard = guards[0];
  if (guards.length !== 1 || guard === undefined) return undefined;

  return { name: starter.name, body, spliced: declaration, claims: [starterNode, guard] };
}

/**
 * The read-only-kit frame: no `McpServer`, no transport, no registrar const — every
 * registration lives inside `await runReadOnlyMcpConnector("nimbus-<name>", (reg) => { ... })`.
 *
 * One single-file target writes this frame: standalone, whose SDK core stays free of
 * `@modelcontextprotocol/sdk` (which `runReadOnlyMcpConnector` needs), so it inlines that function
 * at module scope (`isInlinedRunReadOnlyHelper`) — the discriminator. The servers target's
 * read-only output is a bootstrap plus `tools.ts`, read by server/bootstrap.ts instead. A wrapper
 * CALL is then still required, in one of two shapes.
 *
 * The INLINE wrapper is what this generator emits, and it is tried first — the near-miss shape is
 * accepted only when the strict one is absent, so no module that already recognized changes
 * meaning. The second shape is the NAMED registrar `namedReadOnlyEntry` above reads: three
 * top-level statements, ten corpus connectors, a construct `renderTools` never writes (recorded
 * in docs/ROADMAP-LIMITATIONS.md's *Shape variance the emitter models one way*, so those connectors reach
 * `emits` and never `server-identical`). Both end in the same `Frame`, so the branch is about
 * FINDING the registration body, not about what happens after it.
 *
 * Returns undefined and claims NOTHING when the module is not this frame, for the same reason
 * the hand-rolled recognizer below does: a partially claimed module reports blockers that read
 * as a spec-language gap when they are really a wrong-recognizer gap.
 *
 * See frame.ts's docstring for why the spliced statement — the wrapper, or the register
 * declaration — is verified but never claimed.
 */
export function recognizeReadOnlyFrame(
  statements: readonly AstNode[],
  claims: ClaimSet,
): Frame | undefined {
  const inlinedHelper = statements.find(isInlinedRunReadOnlyHelper);
  if (inlinedHelper === undefined) return undefined;

  let wrapper: AstNode | undefined;
  let recognized: { name: string; body: AstNode[] } | undefined;
  for (const statement of statements) {
    const match = readOnlyWrapper(statement);
    if (match === undefined) continue;
    // Two wrappers is a shape the emitter never writes; refuse rather than pick one.
    if (wrapper !== undefined) return undefined;
    wrapper = statement;
    recognized = match;
  }
  // The inline wrapper claims nothing of its own beyond the frame imports below — it is the
  // statement that gets SPLICED, and splicing is the opposite of claiming.
  const entry: ReadOnlyEntry | undefined =
    wrapper === undefined || recognized === undefined
      ? namedReadOnlyEntry(statements)
      : { name: recognized.name, body: recognized.body, spliced: wrapper, claims: [] };
  if (entry === undefined) return undefined;

  // Claim the frame's IMPORTS only. The wrapper is deliberately absent from this list: claiming
  // it would cover every registration inside it by containment. `s === runImport` is load-bearing
  // here, not redundant with `isFrameImport`: that predicate deliberately does not match
  // RUN_READ_ONLY_SUFFIX (see its own docstring), so this is the only place the run-read-only
  // import gets claimed, and only once this frame is already confirmed to exist. Likewise
  // `isStandaloneKitImport` is claimed here rather than folded into `isFrameImport` — see that
  // predicate's own docstring on why widening `isFrameImport` in place is the wrong fix.
  const frameImports = statements.filter((s) => isFrameImport(s) || isStandaloneKitImport(s));
  // The inlined helper's own two statements, standalone only: the function declaration
  // `isInlinedRunReadOnlyHelper` found, and the `type ZodToolRegistrar` alias its signature
  // names (renderRunReadOnlyGlue emits both, always as this exact pair). Matched by name, same
  // as the function itself, so a differently-named alias is still an unclaimed blocker rather
  // than silently covered by proximity to the function.
  const inlinedGlue = [
    inlinedHelper,
    ...statements.filter((s) => typeAliasName(s) === "ZodToolRegistrar"),
  ];
  // The helper is claimed whole by name, but its connect site is READ: `renderRunReadOnlyGlue`
  // ends its body with `connectLines(spec, "mcp")`, so a handshake there is its last two
  // statements. One that handshakes without the import is a module the emitter cannot write.
  const helperBody = functionBody(inlinedHelper) ?? [];
  const handshake = handshakeTail(helperBody.slice(-2), "mcp") !== undefined;
  const handshakeImport = handshake ? soleHandshakeImport(statements) : undefined;
  if (handshake && handshakeImport === undefined) return undefined;
  claims.claim(
    [
      ...frameImports,
      ...inlinedGlue,
      ...entry.claims,
      ...(handshakeImport === undefined ? [] : [handshakeImport]),
    ],
    "frame",
  );

  // Exactly one statement is swapped — the wrapper (or, for the named form, the register
  // declaration), for its body. Everything else stays.
  const verifyStatements = statements.flatMap((s) => (s === entry.spliced ? entry.body : [s]));

  return {
    name: entry.name,
    style: "read-only-kit",
    toolStatements: entry.body,
    verifyStatements,
    handshake,
  };
}
