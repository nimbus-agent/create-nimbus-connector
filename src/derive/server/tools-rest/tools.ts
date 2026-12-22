/** Every rest-kit registration, read and write. */

import type { StaticPathStyle } from "../../../spec.ts";
import type { AstNode } from "../../ast.ts";
import type { ClaimSet } from "../../claims.ts";
import { callArgs } from "../../read.ts";
import type { SchemaShape } from "../args.ts";
import { combineStaticStyles, type PreStateReader, recognizeWriteConfig } from "../consent.ts";
import type { BasePrefix } from "../query.ts";
import { type ToolFields, toolColumns } from "../tools-hand.ts";
import {
  isRegistrarCall,
  recognizeOneCall,
  registrarCallParts,
  type ToolShape,
} from "./registrar-call.ts";

/**
 * `<writeRegistrar>(name, config, description, schema, pathFn[, initFn])`: the config, then the
 * same registration `recognizeOneCall` reads with the config taken out — `registrationHead` writes
 * it SECOND, and the two factories take the same callbacks.
 */
function recognizeWriteCall(call: AstNode, reader: PreStateReader): ToolShape | undefined {
  const args = callArgs(call);
  const config = args?.[1];
  if (args === undefined || config === undefined) return undefined;
  const inner = recognizeOneCall(registrarCallParts([args[0]!, ...args.slice(2)]));
  if (inner === undefined) return undefined;
  const recognized = recognizeWriteConfig(config, inner.fields, reader);
  if (recognized === undefined) return undefined;
  const style = combineStaticStyles(inner.staticStyle, recognized.staticStyle);
  if (!style.ok) return undefined;
  return {
    ...inner,
    fields: { ...inner.fields, args: recognized.args, ...recognized.fields },
    staticStyle: style.value,
  };
}

/** The write factory's name and the before-state reader its fields make. */
export type RestWriteContext = { readonly registrar: string; readonly reader: PreStateReader };

/**
 * Every `<registrar>(...)` call — REGISTRATIONS, not wiring. All-or-nothing, matching
 * tools-hand.ts's `recognizeTools`: a connector with nine recognized calls and one bespoke
 * handler is not nine-tenths regenerable, it is blocked, and nothing is claimed unless every
 * call succeeds — a partial claim here WOULD risk deriving a spec missing a tool (the exact
 * "wrong-derivation" risk `recognizeRestRegistrar`'s unconditional claim does not carry, since
 * the factory alone can never produce a wrong tool).
 *
 * Zero matching calls is not refused as ambiguous the way tools-hand.ts's zero-`reg()` case is:
 * `registrar` is supplied by the caller, already positively identified by
 * `recognizeRestRegistrar`'s own four-key match — there is no "did the recognizer even run"
 * question left open here the way there is for tools-hand.ts's sole signal. A rest-kit spec
 * with `tools: []` genuinely emits just the factory and nothing else.
 */
export type RestToolsResult = {
  readonly tools: ToolFields[];
  readonly staticPathStyles: readonly (StaticPathStyle | undefined)[];
  readonly schemaShapes: readonly SchemaShape[];
  /**
   * Parallel to `tools`, and `undefined` for every tool that is not a query tool — the same
   * per-index shape `staticPathStyles` uses. The caller reads it alongside `tools[i]`, which is
   * what lets a `literal` prefix's base be taken off that tool's own path; see `BasePrefix`.
   */
  readonly basePrefixes: readonly (BasePrefix | undefined)[];
};

export function recognizeRestTools(
  statements: readonly AstNode[],
  claims: ClaimSet,
  registrar: string | undefined,
  write?: RestWriteContext,
): RestToolsResult | undefined {
  // Both factories' calls, in statement order — `renderRestKitTools` interleaves them as
  // `spec.tools` lists them — and all or nothing across the two.
  const calls = statements
    .map((statement) => ({
      statement,
      call: registrar === undefined ? undefined : isRegistrarCall(statement, registrar),
      writeCall: write === undefined ? undefined : isRegistrarCall(statement, write.registrar),
    }))
    .filter((entry) => entry.call !== undefined || entry.writeCall !== undefined);

  const shapes: ToolShape[] = [];
  for (const { call, writeCall } of calls) {
    const shape =
      writeCall === undefined || write === undefined
        ? recognizeOneCall(registrarCallParts(callArgs(call)))
        : recognizeWriteCall(writeCall, write.reader);
    if (shape === undefined) return undefined;
    shapes.push(shape);
  }

  claims.claim(
    calls.map((entry) => entry.statement),
    "rest-tools",
  );
  return toolColumns(shapes);
}
