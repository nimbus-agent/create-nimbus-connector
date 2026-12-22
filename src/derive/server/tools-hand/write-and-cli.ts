/** Write and `cli` registrations. */

import type { AstNode } from "../../ast.ts";
import { callArgs, calleeOf, expressionOf, isIdent, stringLit } from "../../read.ts";
import { recognizeArgs, schemaShapeOf } from "../args.ts";
import { recognizeCliHandler } from "../cli.ts";
import { combineStaticStyles, recognizeWriteConfig, WRITE_REGISTRAR } from "../consent.ts";
import type { RegCallParts } from "../search.ts";
import { recognizeOne } from "./rest-handler.ts";
import { recognizeStubShape } from "./stub-and-search.ts";
import type { SendForm, ToolFields, ToolShape } from "./tool-shape.ts";

/**
 * `registerWriteTool(name, config, description, schema, handler)` -> the config, and the other four
 * arguments as the `reg(...)` call they would be without it: `registrationHead` writes the config
 * SECOND, and nothing else about the registration differs.
 */
export type WriteCall = { readonly config: AstNode; readonly parts: RegCallParts };

export function writeCall(node: AstNode): WriteCall | undefined {
  const call = expressionOf(node);
  if (!isIdent(calleeOf(call), WRITE_REGISTRAR)) return undefined;
  const args = callArgs(call);
  if (args?.length !== 5) return undefined;
  const [nameNode, config, descriptionNode, schemaNode, handlerNode] = args as [
    AstNode,
    AstNode,
    AstNode,
    AstNode,
    AstNode,
  ];
  const name = stringLit(nameNode);
  const description = stringLit(descriptionNode);
  if (name === undefined || description === undefined) return undefined;
  return { config, parts: { name, description, schemaNode, handlerNode } };
}

/**
 * A `cli` tool's registration (src/emit/server/cli.ts's `renderCliTool`): its schema, its handler
 * read by server/cli.ts, and — for a write — its consent config, whose before-state is read
 * through the module's runner. Always a block, and no evidence for `handlerStyle`: the emitter
 * writes the block whatever that field says.
 */
export function recognizeCliShape(
  parts: RegCallParts,
  write?: { readonly config: AstNode; readonly runner: string | undefined },
): ToolShape | undefined {
  const argsResult = recognizeArgs(parts.schemaNode, true);
  if (argsResult === undefined) return undefined;
  const handler = recognizeCliHandler(parts.handlerNode, argsResult.args, write !== undefined);
  if (handler === undefined) return undefined;
  let fields: ToolFields = {
    name: parts.name,
    description: parts.description,
    args: handler.args,
    impl: "cli",
    command: handler.command,
    ...(handler.flags === undefined ? {} : { flags: handler.flags }),
  };
  if (write !== undefined) {
    const config = recognizeWriteConfig(write.config, fields, {
      kind: "cli",
      runner: write.runner,
    });
    if (config === undefined) return undefined;
    fields = { ...fields, args: config.args, ...config.fields };
  }
  return {
    fields,
    isBlock: true,
    hasHoists: Object.values(handler.args).some((a) => a.default !== undefined),
    votesHandlerStyle: false,
    schemaShape: schemaShapeOf(argsResult),
    cli: {
      ...(handler.runner === undefined ? {} : { runner: handler.runner }),
      ...(handler.write === undefined ? {} : { write: handler.write }),
      ...(argsResult.guard === undefined ? {} : { guard: argsResult.guard }),
    },
  };
}

/**
 * A `registerWriteTool(...)` registration: its handler read by the same recognizers a `reg(...)`
 * call goes through — the plain forms, the guard ladder, the query branch, the stub — and its
 * config by server/consent.ts, against the args the handler yielded.
 *
 * Never the concise one-liner: `renderTool` gives a write tool the block form whatever
 * `handlerStyle` says, since the one-liner has no slot for a config. For the same reason a write
 * tool carries no `handlerStyle` evidence, and is one of the forced-block shapes `ToolShape`'s
 * docstring lists.
 */
export function recognizeWriteShape(
  write: WriteCall,
  helperLocal: string,
  cliRunner: string | undefined,
  form?: SendForm,
): ToolShape | undefined {
  const cli = recognizeCliShape(write.parts, { config: write.config, runner: cliRunner });
  if (cli !== undefined) return cli;
  const inner = recognizeOne(write.parts, helperLocal, form) ?? recognizeStubShape(write.parts);
  if (!inner?.isBlock) return undefined;
  const fields = inner.fields as ToolFields;
  const config = recognizeWriteConfig(write.config, fields, { kind: "helper", local: helperLocal });
  if (config === undefined) return undefined;
  const style = combineStaticStyles(inner.staticStyle, config.staticStyle);
  if (!style.ok) return undefined;
  return {
    ...inner,
    fields: { ...fields, args: config.args, ...config.fields },
    votesHandlerStyle: false,
    ...(style.value === undefined ? {} : { staticStyle: style.value }),
  };
}
