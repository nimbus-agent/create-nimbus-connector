/** The request inside a handler: the fetch or send call, its body and the JSON result around it. */

import type { StaticPathStyle } from "../../../spec.ts";
import type { AstNode } from "../../ast.ts";
import { awaited, callArgs, calleeOf, callTo, isIdent, stringLit } from "../../read.ts";
import type { ArgFields } from "../args.ts";
import { type BodyTool, recognizeBodyExpr } from "../body.ts";
import { type PathLocal, recognizePath } from "../path-template.ts";
import type { QueryTail } from "../query.ts";
import type { SendForm, ToolShape } from "./tool-shape.ts";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

type FetchCall = {
  path: AstNode;
  method?: "POST" | "PUT" | "PATCH" | "DELETE";
  /**
   * The write helper's third argument, handed back UNREAD — `renderBodyExpr`'s output, or the
   * literal `undefined` for a tool that sends no body. Absent for the read helper's one-argument
   * call. Read by `readBody` below rather than here, for the same reason `QueryBlock.returned` is
   * handed back unread: interpreting it needs the tool's merged args, path and query, none of
   * which exist yet at this point.
   */
  bodyNode?: AstNode;
  /** Set exactly when `method` is: the write helper's argument order — see `SendForm`. */
  sendForm?: SendForm;
};

/**
 * The write helper's argument order. The shared sender takes the method first. A leading method
 * name says which order the call is in — unless the path is one too (`path: "POST"` is a valid
 * spec), when only the module's own helper form (`form`) can say. Inferring rather than imposing
 * it otherwise is what lets the assembly name a call in the other helper's order
 * (`fetch-helper:send-form-mismatch`).
 */
function inferSendForm(args: readonly AstNode[], form: SendForm | undefined): SendForm {
  const isMethod = (node: AstNode | undefined) =>
    node !== undefined && WRITE_METHODS.has(stringLit(node) ?? "");
  if (isMethod(args[0]) && isMethod(args[1]) && form !== undefined) return form;
  return isMethod(args[0]) ? "json-api" : "legacy";
}

/** The write helper call `<local>Send(...)`; `undefined` unless it has three arguments and a write method. */
function sendCall(args: readonly AstNode[], form: SendForm | undefined): FetchCall | undefined {
  if (args.length !== 3 || args[0] === undefined || args[1] === undefined) return undefined;
  if (args[2] === undefined) return undefined;
  const sendForm = inferSendForm(args, form);
  const [pathNode, methodNode] = sendForm === "json-api" ? [args[1], args[0]] : [args[0], args[1]];
  const method = stringLit(methodNode);
  if (method === undefined || !WRITE_METHODS.has(method)) return undefined;
  return {
    path: pathNode,
    method: method as "POST" | "PUT" | "PATCH" | "DELETE",
    bodyNode: args[2],
    sendForm,
  };
}

/**
 * The read helper `<local>(path)` or the write helper `<local>Send(path, "METHOD", body)`, and
 * NOTHING else. Reading args[0] without checking the callee derived a POST tool as a GET read
 * tool — losing method, effect and therefore the manifest's hitlRequired — which is a wrong
 * artifact rather than a byte mismatch, and invisible to the totality rule because the statement
 * was claimed, just claimed wrongly. deriveRestKitSpec already performs the equivalent refusal.
 */
function fetchCall(call: AstNode, helperLocal: string, form?: SendForm): FetchCall | undefined {
  const callee = calleeOf(call);
  const args = callArgs(call);
  if (args === undefined) return undefined;

  if (isIdent(callee, helperLocal)) {
    return args.length === 1 && args[0] !== undefined ? { path: args[0] } : undefined;
  }
  if (isIdent(callee, `${helperLocal}Send`)) return sendCall(args, form);
  return undefined;
}

/**
 * The `body` half of one recognized tool: `{}` when there is nothing to record, `{ body: … }`
 * when the observed literal differs from `renderBodyExpr`'s default, `undefined` to refuse the
 * tool. Spread straight into `ToolFields`.
 *
 * `bodyNode` is absent exactly when the call went through the READ helper, which takes only a
 * path — so a call with no body argument that nonetheless recovered a `method` is a shape
 * `renderTool` cannot write (`callPath` picks the helper FROM the method) and is refused rather
 * than read as a bodyless write.
 *
 * `hoistsInScope` is `true` for every caller here: `renderTool` (src/emit/server/tools-hand.ts)
 * builds the body inside the same handler block as the hoists and passes the full
 * `hoistedLocals(tool.args)` map, so a defaulted arg always reaches the body through its hoisted
 * const. The caller that passes `false` is `recognizeInitFn` (server/tools-rest.ts), reading the
 * rest-kit registrar's arity-5 init callback, whose body is built outside any hoist block.
 */
export function readBody(
  bodyNode: AstNode | undefined,
  tool: BodyTool,
  sendForm: SendForm | undefined,
): { body?: Record<string, string> } | undefined {
  if (bodyNode === undefined) return tool.method === "GET" ? {} : undefined;
  // The shared sender stringifies the body itself, so its call passes the object bare.
  return recognizeBodyExpr(bodyNode, tool, true, sendForm === "json-api" ? "value" : "string");
}

function awaitedCall(node: AstNode | undefined): AstNode | undefined {
  const call = awaited(node);
  return call?.type === "CallExpression" ? call : undefined;
}

/** `jsonResult(await helper(path, ...))` -> the awaited call. */
function jsonResultCall(node: AstNode | undefined): AstNode | undefined {
  const args = callTo(node, "jsonResult", 1);
  return args === undefined ? undefined : awaitedCall(args[0]);
}

/**
 * `jsonResult(await <helper|helperSend>(...))` -> its path ARGUMENT, unread, and the method.
 *
 * Split out from `pathFromJsonResult` below for the query branch, whose path argument is the bare
 * `path` binding its own tail declares rather than a path expression `recognizePath` could read.
 * One reader for both, not two: reading args[0] without checking the callee is what derived a
 * POST tool as a GET read tool once already (see `fetchCall`), and a query tool routes through
 * the same two helpers a plain tool does — `renderTool` substitutes only the path, keeping the
 * method's choice of helper (src/emit/server/tools-hand.ts's `callPath`).
 */
export function fetchFromJsonResult(
  node: AstNode | undefined,
  helperLocal: string,
  form?: SendForm,
): FetchCall | undefined {
  const helperCall = jsonResultCall(node);
  return helperCall === undefined ? undefined : fetchCall(helperCall, helperLocal, form);
}

/**
 * The declared path, its static-path-style evidence, and the method and unread body argument
 * recovered from `jsonResult(await <helper|helperSend>(...))`.
 *
 * Exported for test/derive/conditional-path.test.ts, which drives `recognizeConditionalPath` with
 * the REAL return-shape reader rather than a stand-in — a stand-in would be a second definition of
 * the shape this one already owns, free to accept what this one rejects, which is exactly the
 * drift `hoists.ts` was extracted to stop. The precedent is `namedRegistrarBody`: exported to be
 * read by something outside this file, not because anything else here needs it.
 */
export function pathFromJsonResult(
  node: AstNode | undefined,
  locals: ReadonlyMap<string, PathLocal>,
  helperLocal: string,
  form?: SendForm,
):
  | {
      path: string;
      staticStyle?: StaticPathStyle;
      method?: "POST" | "PUT" | "PATCH" | "DELETE";
      bodyNode?: AstNode;
      sendForm?: SendForm;
    }
  | undefined {
  const fetched = fetchFromJsonResult(node, helperLocal, form);
  if (fetched === undefined) return undefined;
  const recognized = recognizePath(fetched.path, locals);
  if (recognized === undefined) return undefined;
  return {
    path: recognized.path,
    ...(recognized.staticStyle === undefined ? {} : { staticStyle: recognized.staticStyle }),
    ...(fetched.method === undefined ? {} : { method: fetched.method }),
    ...(fetched.bodyNode === undefined ? {} : { bodyNode: fetched.bodyNode }),
    ...(fetched.sendForm === undefined ? {} : { sendForm: fetched.sendForm }),
  };
}

/** What `recognizeQueryTool` needs from the `reg()` call its caller has already read. */
export type RegPreamble = {
  readonly name: string;
  readonly description: string;
  readonly args: Readonly<Record<string, ArgFields>>;
  readonly schemaShape: ToolShape["schemaShape"];
};

/**
 * The query branch — `renderTool`'s `if (query !== undefined)` block (src/emit/server/
 * tools-hand.ts). Tried only once the plain hoists-then-return reader has refused, exactly as
 * tools-rest.ts's `recognizeOneCall` orders the same pair: the two are disjoint by construction
 * (that reader requires exactly one statement after the hoists, this one at least four).
 *
 * Its own function because it is disjoint from the other two forms by that same construction, and
 * inline it was the only part of `recognizeOne` whose guards sat a level deep.
 *
 * `staticStyle` is deliberately absent from what this returns — see `QueryBlock`'s docstring for
 * why a query tool carries no evidence of the connector's `staticPathStyle` at all.
 */
/**
 * The query run a hand-rolled module writes, decided by its fetch helper: the shared JSON client's
 * relative `URLSearchParams` run, or the hand-written helpers' absolute `new URL` one. Named by the
 * module's form rather than tried in turn, so neither run is read in a module whose helper the
 * emitter would have given the other.
 */
export function queryTail(form: SendForm | undefined): QueryTail {
  return form === "json-api" ? "search" : "binds-path";
}
