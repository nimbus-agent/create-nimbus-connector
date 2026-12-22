/** One write tool's consent config. */

import type { StaticPathStyle } from "../../../spec.ts";
import type { AstNode } from "../../ast.ts";
import { arrowFn, bareKeyedProps, boolLit, isIdent, stringLit } from "../../read.ts";
import type { ArgFields } from "../args.ts";
import type { ToolFields } from "../tools-hand.ts";
import { ARGS, argRead, handlerReads } from "./arg-reads.ts";
import { cliPreState, helperPreState, type PreStateReader, restPreState } from "./pre-state.ts";

/** The four per-tool declarations, as the spec spells them. */
export type WriteFields = {
  mutates: string;
  recoverable: boolean;
  scopeTarget: { kind: string; arg: string };
  preState?: { path: string } | { command: string[] };
};

export type RecognizedWriteConfig = {
  readonly fields: WriteFields;
  /**
   * The tool's args with any default the config revealed merged in. A default lives in no schema
   * text, only in the `?? <default>` that reads it, and a write tool's config can be the one place
   * an arg is read at all — a stub's scope arg, say. See `withDefault`.
   */
  readonly args: Record<string, ArgFields>;
  /** A static before-state path's spelling: evidence for the connector's `staticPathStyle`. */
  readonly staticStyle?: StaticPathStyle;
};

/**
 * `(args) => ({ kind: "<kind>", value: <read> })`, where `<read>` is `args.<arg>`, or
 * `args.<arg> ?? "<default>"` for an arg with a default — `scopeValue`'s two forms. The arg must be
 * a declared string arg: the scope target is the string the scope check judges.
 */
function scopeTarget(
  node: AstNode,
  args: Record<string, ArgFields>,
  reads: ReadonlySet<string>,
): { kind: string; arg: string; args: Record<string, ArgFields> } | undefined {
  const arrow = arrowFn(node);
  if (arrow === undefined || arrow.isAsync || arrow.isBlock) return undefined;
  if (arrow.params.length !== 1 || !isIdent(arrow.params[0], ARGS)) return undefined;
  const props = bareKeyedProps(arrow.body);
  if (props?.length !== 2) return undefined;
  const [kindProp, valueProp] = props;
  if (kindProp?.key !== "kind" || valueProp?.key !== "value") return undefined;
  const kind = stringLit(kindProp.value);
  if (kind === undefined) return undefined;

  const read = argRead(valueProp.value, args, reads);
  if (read === undefined || read.bool) return undefined;
  if (read.args[read.name]?.type !== "string") return undefined;
  // `scopeValue` writes a default through JSON.stringify of a string default only.
  const declared = read.args[read.name]?.default;
  if (declared !== undefined && typeof declared !== "string") return undefined;
  return { kind, arg: read.name, args: read.args };
}

/**
 * A write tool's config literal, read against the tool its registration already yielded:
 * `{ mutates, recoverable, scopeTargetOf[, capturePreState] }`, exactly those keys, bare, in that
 * order, `capturePreState` present exactly when `recoverable` is false — the only pairing a spec
 * `parseSpec` accepts can emit.
 */
export function recognizeWriteConfig(
  node: AstNode,
  tool: ToolFields,
  reader: PreStateReader,
): RecognizedWriteConfig | undefined {
  const props = bareKeyedProps(node);
  if (props === undefined || (props.length !== 3 && props.length !== 4)) return undefined;
  const [mutatesProp, recoverableProp, scopeProp, preStateProp] = props;
  if (mutatesProp?.key !== "mutates" || recoverableProp?.key !== "recoverable") return undefined;
  if (scopeProp?.key !== "scopeTargetOf") return undefined;
  const mutates = stringLit(mutatesProp.value);
  const recoverable = boolLit(recoverableProp.value);
  if (mutates === undefined || recoverable === undefined) return undefined;
  if (recoverable !== (preStateProp === undefined)) return undefined;

  const reads = handlerReads(tool);
  const scope = scopeTarget(scopeProp.value, tool.args, reads);
  if (scope === undefined) return undefined;
  const fields: WriteFields = {
    mutates,
    recoverable,
    scopeTarget: { kind: scope.kind, arg: scope.arg },
  };
  if (preStateProp === undefined) return { fields, args: scope.args };

  return withPreState(fields, preStateProp, reader, scope.args, reads);
}

/** A non-recoverable write's `capturePreState` entry, read through the connector's reader kind. */
function withPreState(
  fields: WriteFields,
  preStateProp: { key: string; value: AstNode },
  reader: PreStateReader,
  scopeArgs: Record<string, ArgFields>,
  reads: ReturnType<typeof handlerReads>,
): RecognizedWriteConfig | undefined {
  if (preStateProp.key !== "capturePreState") return undefined;
  if (reader.kind === "cli") {
    // No runner means the module declares none, and a before-state read cannot have been written.
    if (reader.runner === undefined) return undefined;
    const read = cliPreState(preStateProp.value, reader.runner, scopeArgs, reads);
    if (read === undefined) return undefined;
    return { fields: { ...fields, preState: { command: read.command } }, args: read.args };
  }
  const path =
    reader.kind === "helper"
      ? helperPreState(preStateProp.value, reader.local, scopeArgs, reads)
      : restPreState(preStateProp.value, reader, scopeArgs, reads);
  if (!path?.path.startsWith("/")) return undefined;
  return {
    fields: { ...fields, preState: { path: path.path } },
    args: path.args,
    ...(path.staticStyle === undefined ? {} : { staticStyle: path.staticStyle }),
  };
}

/**
 * One tool's static-path-style evidence from its own path and its before-state path together. Both
 * are rendered with the connector's one `staticPathStyle`, so two static paths spelled differently
 * in one tool are a module the emitter did not write: `{ ok: false }`.
 */
export function combineStaticStyles(
  a: StaticPathStyle | undefined,
  b: StaticPathStyle | undefined,
): { ok: true; value: StaticPathStyle | undefined } | { ok: false } {
  if (a !== undefined && b !== undefined && a !== b) return { ok: false };
  return { ok: true, value: a ?? b };
}
