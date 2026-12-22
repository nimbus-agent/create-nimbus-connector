/** Stub and search registrations. */

import type { AstNode } from "../../ast.ts";
import { arrowFn, blockBody, newOf, stringLit, throwArgument } from "../../read.ts";
import { recognizeArgs, schemaShapeOf } from "../args.ts";
import { type RegCallParts, recognizeSearchTool } from "../search.ts";
import type { ToolShape } from "./tool-shape.ts";

/**
 * The fallback tried when `recognizeOne` does not recognize a `reg(...)` call — a search tool's
 * handler is shaped entirely differently (`renderSearchTool` never writes `jsonResult`, so
 * `recognizeOne`'s block-form reader always and safely refuses it; see `search.ts`'s own module
 * docstring). Wraps `recognizeSearchTool`'s result into the same `ToolShape` shape `recognizeOne`
 * produces so the caller's loop, claim and votes do not need to know which recognizer fired.
 *
 * `isBlock`/`hasHoists` are reported as what `renderSearchTool` actually writes (a block with no
 * hoists) rather than a value chosen to influence the vote — `votesHandlerStyle: false` is what
 * excludes this shape from the vote outright, so these two stay honest.
 */
export function recognizeSearchShape(call: AstNode, helperLocal: string): ToolShape | undefined {
  const result = recognizeSearchTool(call, helperLocal);
  if (result === undefined) return undefined;
  return {
    fields: result.fields,
    isBlock: true,
    hasHoists: false,
    votesHandlerStyle: false,
    staticStyle: result.staticStyle,
    schemaShape: result.schemaShape,
  };
}

/**
 * `{ throw new Error("<name> is not implemented"); }` — the ONE statement `renderTool`'s
 * `impl === "stub"` branch ever writes, in EITHER registration style — that branch exists in both
 * src/emit/server/tools-hand.ts, as this file's own `reg(...)` stub, and in
 * src/emit/server/tools-rest.ts, as the registrar stub. The
 * two differ only in whether the wrapping arrow is `async` — this file's own stub always is,
 * tools-rest.ts's never is — so `requireAsync` is supplied by the caller rather than fixed here;
 * it is the one thing that differs between the two shapes, and exported so tools-rest.ts reads
 * the identical block rather than growing a second copy of this check (the drift `hoists.ts` was
 * extracted to stop, restated for a third shape).
 *
 * The thrown message is DERIVED from `name` — the tool's own declared name, already read by the
 * caller — not an author-supplied string: `renderTool` always writes exactly
 * `` `${tool.name} is not implemented` ``, so anything else (even a similar message) is a
 * hand-written stub this generator was never asked to produce, and is refused. A statement before
 * the throw, a thrown value that is not `new Error(...)`, or a parameter on the arrow are each
 * refused for the same reason: none is a shape `renderTool` can write.
 */
export function recognizeStubHandler(node: AstNode, name: string, requireAsync: boolean): boolean {
  const arrow = arrowFn(node);
  if (arrow === undefined || !arrow.isBlock || arrow.isAsync !== requireAsync) return false;
  if (arrow.params.length !== 0) return false;
  const statements = blockBody(arrow.body);
  if (statements?.length !== 1) return false;
  const errArgs = newOf(throwArgument(statements[0]), "Error", 1);
  if (errArgs === undefined) return false;
  return stringLit(errArgs[0]) === `${name} is not implemented`;
}

/**
 * The fallback tried when neither `recognizeOne` nor `recognizeSearchShape` recognizes a
 * `reg(...)` call — `renderTool`'s `impl === "stub"` branch (src/emit/server/tools-hand.ts), the
 * same four-argument call shape `recognizeOne` reads (`regCallParts`, shared with it), but a
 * handler that throws rather than fetches. `recognizeStubHandler` above does the actual check,
 * requiring `async` — this file's own stub always writes it, unlike tools-rest.ts's.
 *
 * `isBlock: true, hasHoists: false` report what the emitter actually writes — the same discipline
 * `recognizeSearchShape`'s docstring states for its own two fields — and `votesHandlerStyle:
 * false` is what excludes this shape from the connector-wide vote: see `ToolShape`'s own
 * docstring for why (the identical reasoning that renamed `isSearch` to `votesHandlerStyle` in
 * the first place, restated for a third shape rather than re-derived here).
 */
export function recognizeStubShape(parts: RegCallParts): ToolShape | undefined {
  const { name, description, schemaNode, handlerNode } = parts;
  if (!recognizeStubHandler(handlerNode, name, true)) return undefined;

  const argsResult = recognizeArgs(schemaNode);
  if (argsResult === undefined) return undefined;

  return {
    fields: { name, description, args: argsResult.args, impl: "stub" },
    isBlock: true,
    hasHoists: false,
    votesHandlerStyle: false,
    schemaShape: schemaShapeOf(argsResult),
  };
}
