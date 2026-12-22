/** Every registration in a tools module, dispatched by its shape. */

import type { AstNode } from "../../ast.ts";
import type { ClaimSet } from "../../claims.ts";
import { calleeOf, expressionOf, isIdent } from "../../read.ts";
import { regCallParts } from "../search.ts";
import { recognizeOne } from "./rest-handler.ts";
import { recognizeSearchShape, recognizeStubShape } from "./stub-and-search.ts";
import { type SendForm, type ToolShape, type ToolsResult, toolColumns } from "./tool-shape.ts";
import {
  recognizeCliShape,
  recognizeWriteShape,
  type WriteCall,
  writeCall,
} from "./write-and-cli.ts";

function isRegCall(node: AstNode): AstNode | undefined {
  const call = expressionOf(node);
  return isIdent(calleeOf(call), "reg") ? call : undefined;
}

/**
 * One registration's shape. A `registerWriteTool(...)` call goes through
 * {@link recognizeWriteShape}; a `reg(...)` call is tried, in this order, as a plain form, a
 * search tool, then a stub — the first that recognizes it wins.
 */
function recognizeRegShape(
  call: AstNode | undefined,
  write: WriteCall | undefined,
  helperLocal: string,
  cliRunner: string | undefined,
  form?: SendForm,
): ToolShape | undefined {
  if (write !== undefined) return recognizeWriteShape(write, helperLocal, cliRunner, form);
  if (call === undefined) return undefined;
  const parts = regCallParts(call);
  if (parts === undefined) return recognizeSearchShape(call, helperLocal);
  return (
    recognizeOne(parts, helperLocal, form) ??
    recognizeSearchShape(call, helperLocal) ??
    recognizeCliShape(parts) ??
    recognizeStubShape(parts)
  );
}

/**
 * Every `reg(...)` call in the module, or undefined if any one of them is not understood.
 *
 * All-or-nothing on purpose: a connector with nine recognized tools and one bespoke handler is
 * not nine-tenths regenerable, it is blocked — deriving a spec for the nine would produce a
 * server.ts missing a tool, which then fails the byte-diff for a reason the report would
 * misattribute to formatting rather than to the real, unmodeled tenth handler.
 *
 * `handlerStyle` is recovered here, from the SET of recognized tools, not per-tool — see
 * renderTool in src/emit/server/tools-hand.ts: a hoist forces a block body regardless of
 * `spec.handlerStyle` (`used.size === 0 && spec.handlerStyle === "concise"` is the only
 * condition that renders the one-line concise form), so a block body alone is not evidence of
 * `handlerStyle: "block"` — a block body with ZERO hoists is, because that shape can only come
 * from an explicit "block" setting; a "concise" connector would have rendered that same tool
 * as the one-line form instead.
 *
 * Two style-carrying shapes are consistent with a single connector-wide value:
 *   - "concise": some tools render concise (no hoists needed), the rest render block (hoists
 *     forced it) — never a block tool with zero hoists.
 *   - "block": every tool renders block, hoisted or not — never a concise tool.
 * A module mixing a concise tool with a block-without-hoists tool matches neither, and is
 * refused as an unmodeled shape rather than guessed at.
 *
 * `helperLocal` is the fetch helper's recognized name (`FetchHelperFields.local`), threaded in
 * by the caller so `fetchCall` can verify each reg() handler's fetch call is actually the
 * connector's own helper rather than assume it. It is `undefined` when `recognizeFetchHelper`
 * itself found nothing — with no name to check a callee against, refusing every call here is the
 * only option that does not risk attributing a method/effect to a call this recognizer cannot
 * verify. Refusing claims nothing, so those reg() statements fall through to the totality rule
 * and are reported by name rather than silently inheriting the (unrelated) no-fetch-helper case.
 */
export function recognizeTools(
  statements: readonly AstNode[],
  claims: ClaimSet,
  helperLocal: string | undefined,
  consent = false,
  cliRunner?: string,
  hasCli = false,
  form?: SendForm,
): ToolsResult | undefined {
  // A `cli` connector may have no fetch helper at all. The empty string names no identifier, so
  // every HTTP recognizer below refuses — exactly what a module with no helper should get.
  if (helperLocal === undefined && !hasCli) return undefined;
  const helper = helperLocal ?? "";

  // A write tool's `registerWriteTool(...)` call is a registration like `reg(...)`, in the same
  // spec order — `renderHandRolledTools` interleaves the two exactly as `spec.tools` lists them.
  // Collected only once the frame recognized the registrar it calls (`consent`); otherwise each one
  // stays unclaimed and blocks by name.
  const regs = statements
    .map((statement) => ({
      statement,
      call: isRegCall(statement),
      write: consent ? writeCall(statement) : undefined,
    }))
    .filter((entry) => entry.call !== undefined || entry.write !== undefined);

  // A frame with zero reg() calls is not a hand-rolled connector with no tools — it is this
  // recognizer failing to find any reg() calls at all (e.g. a module this plan's recognizers
  // do not model). Deriving `{ tools: [] }` for it is accepted by parseSpec/validateSpec and
  // regenerates a connector that never existed, a false `emits`. Refuse instead.
  if (regs.length === 0) return undefined;

  const shapes: ToolShape[] = [];
  for (const { call, write } of regs) {
    const shape = recognizeRegShape(call, write, helper, cliRunner, form);
    if (shape === undefined) return undefined;
    shapes.push(shape);
  }

  // Search, query, stub and `pathWhen`-ladder shapes carry no handlerStyle evidence either way —
  // ToolShape's own docstring is the list, and it is the one place to extend — so the vote runs
  // over the subset that does. A connector whose every tool is one of those four correctly
  // abstains entirely (both booleans false), leaving handlerStyle unset.
  const votingShapes = shapes.filter((s) => s.votesHandlerStyle);
  const hasBlockWithoutHoists = votingShapes.some((s) => s.isBlock && !s.hasHoists);
  const hasConcise = votingShapes.some((s) => !s.isBlock);
  if (hasBlockWithoutHoists && hasConcise) return undefined;

  claims.claim(
    regs.map((entry) => entry.statement),
    "tools",
  );
  return {
    ...toolColumns(shapes),
    ...(hasBlockWithoutHoists ? { handlerStyle: "block" as const } : {}),
    ...(shapes.some((s) => s.cli !== undefined)
      ? { cliEvidence: shapes.flatMap((s) => (s.cli === undefined ? [] : [s.cli])) }
      : {}),
    ...(shapes.some((s) => s.sendForm !== undefined)
      ? {
          sendForms: [
            ...new Set(shapes.flatMap((s) => (s.sendForm === undefined ? [] : [s.sendForm]))),
          ],
        }
      : {}),
  };
}
