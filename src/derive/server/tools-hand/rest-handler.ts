/** A REST tool's handler: plain, query or conditional-path. */

import { type Arrow, arrowFn, blockBody, identName, isIdent } from "../../read.ts";
import { recognizeArgs, schemaShapeOf } from "../args.ts";
import { type QueryRunReader, recognizeConditionalPath } from "../conditional-path.ts";
import { mergeHoistedArgs, recognizeHoistedBlock, splitHoists } from "../hoists.ts";
import { PATH_LOCAL, recognizeQueryBlock, recognizeQueryRun } from "../query.ts";
import type { RegCallParts } from "../search.ts";
import {
  fetchFromJsonResult,
  pathFromJsonResult,
  queryTail,
  type RegPreamble,
  readBody,
} from "./calls.ts";
import type { SendForm, ToolShape } from "./tool-shape.ts";

function recognizeQueryTool(
  arrow: Arrow,
  helperLocal: string,
  preamble: RegPreamble,
  form?: SendForm,
): ToolShape | undefined {
  const param = arrow.params.length === 1 ? identName(arrow.params[0]) : undefined;
  const query = recognizeQueryBlock(arrow.body, preamble.args, queryTail(form), param);
  if (query?.returned === undefined) return undefined;

  // The tail's `return` is read by the SAME reader the two non-query forms use, so a non-GET
  // query tool recovers its `method` — and therefore its effect and the manifest's
  // hitlRequired — exactly as a non-GET plain tool does. Its path argument must be the binding
  // the tail's own `const path` declares, not merely any identifier: `renderTool` substitutes
  // the literal `"path"` for the inline path expression (`callPath`), so a call fetching
  // anything else is a shape it cannot write.
  const fetched = fetchFromJsonResult(query.returned, helperLocal, form);
  if (fetched === undefined || !isIdent(fetched.path, PATH_LOCAL)) return undefined;

  const queryArgs = mergeHoistedArgs(preamble.args, query.hoistMeta);
  if (queryArgs === undefined) return undefined;

  // `query.path` still carries the fetch helper's base prefix here (rebaseQueryTools, in
  // src/derive/index.ts, takes it off later) — harmless for the default body's exclusion set,
  // which reads only the path's ARG placeholders, and `defaultBodyArgs` refuses rather than
  // throws on a prefix that will not parse.
  const readBodyResult = readBody(
    fetched.bodyNode,
    { args: queryArgs, path: query.path, query: query.query, method: fetched.method ?? "GET" },
    fetched.sendForm,
  );
  if (readBodyResult === undefined) return undefined;

  return {
    fields: {
      name: preamble.name,
      description: preamble.description,
      args: queryArgs,
      path: query.path,
      ...(fetched.method === undefined ? {} : { method: fetched.method }),
      query: query.query,
      ...readBodyResult,
    },
    isBlock: true,
    hasHoists: query.hoistMeta.size > 0,
    votesHandlerStyle: false,
    schemaShape: preamble.schemaShape,
    basePrefix: query.basePrefix,
    ...(fetched.sendForm === undefined ? {} : { sendForm: fetched.sendForm }),
  };
}

/**
 * The conditional-endpoint branch — `renderTool`'s guard ladder (src/emit/server/tools-hand.ts).
 * Tried before the plain hoists-then-return reader, the same ordering `recognizeQueryTool` gets
 * for its own disjoint shape: `recognizeHoistedBlock` would refuse a ladder anyway (its tail is
 * more than one statement), so trying this first only keeps the two refusals from being reported
 * as each other's.
 *
 * `votesHandlerStyle: false`, and it is load-bearing rather than incidental. `renderTool` returns
 * the block form for a guarded tool regardless of `spec.handlerStyle` — the concise form is gated
 * on `used.size === 0 && guards.length === 0 && spec.handlerStyle === "concise"` — so a guarded
 * tool with no hoists is a block a "concise" connector emits too, exactly like the query, stub and
 * search shapes `ToolShape`'s own docstring lists this one beside. Counting it would force
 * `handlerStyle: "block"` onto a connector that never declared it, and, worse, a connector
 * pairing one concise tool with one guarded tool would be refused outright by `recognizeTools`'
 * mixed-shape rule — a refusal of this emitter's own output.
 */
function recognizeConditionalTool(
  arrow: Arrow,
  helperLocal: string,
  preamble: RegPreamble,
  form?: SendForm,
): ToolShape | undefined {
  const statements = blockBody(arrow.body);
  if (statements === undefined) return undefined;

  // The handler's OWN parameter name, read off the arrow rather than assumed: the corpus writes
  // `p` 215 times, `parsed` 92 and `data` 4 (measured 2026-08-09 against tree `67c7390a`), and a
  // reader hardcoding `p.` would refuse 92 handlers while looking exactly like a reader that found
  // nothing to read. A guarded tool always declares the parameter — every guard's test reads
  // `<param>.<absent>`, which is why `renderTool`'s `needsParam` counts `guards.length > 0` — so a
  // parameterless or destructured handler is not this shape at all.
  const param = arrow.params.length === 1 ? identName(arrow.params[0]) : undefined;
  if (param === undefined) return undefined;

  // The same split `recognizeHoistedBlock` performs, taken one statement-shape further: a guard's
  // path is a path like any other and may name a hoisted local, so `locals` has to be resolved
  // before any rung's return can be read.
  const section = splitHoists(statements);
  // A query run — a guard's own, or the fallthrough's — ends in the `path` binding and a READ of
  // it: `renderTool` permits a guard's query only on a GET, and a ladder over the write helper is
  // refused for `plainReadPath`'s reason. The run's hoists are the handler's, above the ladder.
  const readQuery: QueryRunReader = (run) => {
    const block = recognizeQueryRun(run, preamble.args, queryTail(form), section.locals, param);
    if (block?.returned === undefined) return undefined;
    const fetched = fetchFromJsonResult(block.returned, helperLocal, form);
    if (fetched === undefined || !isIdent(fetched.path, PATH_LOCAL)) return undefined;
    if (fetched.method !== undefined || fetched.bodyNode !== undefined) return undefined;
    return { path: block.path, query: block.query, basePrefix: block.basePrefix };
  };
  const ladder = recognizeConditionalPath(
    section.rest,
    param,
    (node) => pathFromJsonResult(node, section.locals, helperLocal, form),
    readQuery,
  );
  if (ladder === undefined) return undefined;

  const mergedArgs = mergeHoistedArgs(preamble.args, section.hoistMeta);
  if (mergedArgs === undefined) return undefined;

  return {
    fields: {
      name: preamble.name,
      description: preamble.description,
      args: mergedArgs,
      path: ladder.path,
      ...(ladder.query === undefined ? {} : { query: ladder.query }),
      pathWhen: ladder.pathWhen,
    },
    isBlock: true,
    hasHoists: section.locals.size > 0,
    votesHandlerStyle: false,
    staticStyle: ladder.staticStyle,
    schemaShape: preamble.schemaShape,
    ...(ladder.basePrefix === undefined ? {} : { basePrefix: ladder.basePrefix }),
    ...(ladder.guardPrefixes === undefined ? {} : { guardPrefixes: ladder.guardPrefixes }),
  };
}

export function recognizeOne(
  parts: RegCallParts,
  helperLocal: string,
  form?: SendForm,
): ToolShape | undefined {
  const { name, description, schemaNode, handlerNode } = parts;

  const arrow = arrowFn(handlerNode);
  if (arrow === undefined) return undefined;

  const argsResult = recognizeArgs(schemaNode);
  if (argsResult === undefined) return undefined;
  const schemaShape = schemaShapeOf(argsResult);

  // The concise, expression-bodied form: `async (...) => jsonResult(await helper(path))`.
  if (!arrow.isBlock) {
    const recovered = pathFromJsonResult(arrow.body, new Map(), helperLocal, form);
    if (recovered === undefined) return undefined;
    const { staticStyle, bodyNode, sendForm, ...pathFields } = recovered;
    // No hoists exist in this form at all, so no body field can reference one — and the emitter
    // agrees: a body that reads a hoisted const adds it to `used`, which forces the block form.
    const body = readBody(
      bodyNode,
      { args: argsResult.args, path: pathFields.path, method: pathFields.method ?? "GET" },
      sendForm,
    );
    if (body === undefined) return undefined;
    return {
      fields: { name, description, args: argsResult.args, ...pathFields, ...body },
      isBlock: false,
      hasHoists: false,
      votesHandlerStyle: true,
      staticStyle,
      schemaShape,
      ...(sendForm === undefined ? {} : { sendForm }),
    };
  }

  const preamble: RegPreamble = {
    name,
    description,
    args: argsResult.args,
    schemaShape,
  };

  // The guard ladder first — see `recognizeConditionalTool`. It refuses anything whose first
  // statement after the hoists is not a rung, so an ordinary block tool reaches the reader below
  // unchanged, and `recognizeHoistedBlock` would have refused a ladder in any case.
  const conditional = recognizeConditionalTool(arrow, helperLocal, preamble, form);
  if (conditional !== undefined) return conditional;

  // The block form: zero or more hoisted-argument consts, then a single `return jsonResult(...)`.
  // A tool whose block contains anything else (a stub's `throw`, say) is a shape THIS recognizer
  // does not model, and is refused rather than partially read — hoists.ts's
  // `recognizeHoistedBlock` is where that refusal happens, shared with tools-rest.ts, which reads
  // the identical hoist statements behind a different registrar. Two shapes that refusal hands on
  // rather than ends at: the guard ladder above, and the query branch's `new URL(...)` trio below.
  // A stub's throw is the third: `registrations.ts`'s `recognizeTools` loop falls on to `recognizeStubShape` once
  // `recognizeOne` (i.e. this whole function) refuses, rather than teaching this reader a shape
  // with no hoists and no `jsonResult` at all.
  const block = recognizeHoistedBlock(arrow.body);
  if (block === undefined) {
    return recognizeQueryTool(arrow, helperLocal, preamble, form);
  }

  const recovered = pathFromJsonResult(block.returned, block.locals, helperLocal, form);
  if (recovered === undefined) return undefined;
  const { staticStyle, bodyNode, sendForm, ...pathFields } = recovered;

  // Gap A / Gap B: renderZodSchema never encodes `local` or `default` in the schema text
  // itself (recognizeArgs, above, cannot see either), so both are only visible at the hoist
  // statement — merge them back onto the matching arg now that both are known.
  const mergedArgs = mergeHoistedArgs(argsResult.args, block.hoistMeta);
  if (mergedArgs === undefined) return undefined;

  // After the merge, deliberately: two of `fieldValue`'s three cases turn on an arg's `default`
  // and `local`, neither of which the schema text carries.
  const body = readBody(
    bodyNode,
    { args: mergedArgs, path: pathFields.path, method: pathFields.method ?? "GET" },
    sendForm,
  );
  if (body === undefined) return undefined;

  return {
    fields: { name, description, args: mergedArgs, ...pathFields, ...body },
    isBlock: true,
    hasHoists: block.locals.size > 0,
    votesHandlerStyle: true,
    staticStyle,
    schemaShape,
    ...(sendForm === undefined ? {} : { sendForm }),
  };
}
