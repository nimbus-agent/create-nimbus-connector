/** Runs assembleSpec over a synthetic document. */

import { listOperations } from "../../../src/openapi/document.ts";
import type { Refusal } from "../../../src/openapi/operation.ts";
import { type Assembled, assembleSpec } from "../../../src/openapi/spec.ts";
import { documentFor, onePath } from "../../support/openapi-doc.ts";

/** An `http`/`bearer` scheme, which every case that is not about auth needs one of. */
export const HTTP_BEARER = { type: "http", scheme: "bearer" };

export const LIST_WIDGETS = {
  "/widgets": { get: { operationId: "listWidgets", summary: "List." } },
};

/** The note every tool named after `listWidgets` or `createWidget` carries: see `toolNameOf`. */
export const renamedNote = (name: string, operationId: string): string =>
  `TODO: the tool "${name}" is the document's operation "${operationId}", renamed because a tool ` +
  "name must be snake_case and start with the connector's name. The request is unchanged.";

/**
 * A document carrying a readable server and a readable security scheme, so a case that is about
 * neither does not have to restate both. `extra` is spread last, so a case that IS about one of
 * them replaces it — including with `undefined`, which `JSON.stringify` drops entirely.
 */
function assembleFor(
  paths: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Assembled {
  const doc = documentFor(paths, {
    components: { securitySchemes: { bearerAuth: HTTP_BEARER } },
    ...extra,
  });
  return assembleSpec(doc, listOperations(doc));
}

export function mustAssemble(
  paths: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): { spec: Record<string, unknown>; notes: string[] } {
  const result = assembleFor(paths, extra);
  if (!result.ok) {
    throw new Error(`expected an assembled spec, got refusals: ${JSON.stringify(result.refusals)}`);
  }
  return { spec: result.spec, notes: result.notes };
}

export function mustRefuse(
  paths: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Refusal[] {
  const result = assembleFor(paths, extra);
  if (result.ok) throw new Error(`expected refusals, assembled: ${JSON.stringify(result.spec)}`);
  return result.refusals;
}

export function toolsOf(spec: Record<string, unknown>): Record<string, unknown>[] {
  return spec.tools as Record<string, unknown>[];
}

export function firstTool(spec: Record<string, unknown>): Record<string, unknown> {
  const tool = toolsOf(spec)[0];
  if (tool === undefined) throw new Error("the assembled spec declares no tools");
  return tool;
}

/** One operation whose every argument constraint is one the spec language cannot carry. */
export const LOOSENED = onePath("/widgets", "get", {
  operationId: "listWidgets",
  summary: "List widgets.",
  parameters: [
    {
      name: "limit",
      in: "query",
      schema: { type: "integer", minimum: 5, exclusiveMinimum: true, format: "int32" },
    },
    { name: "page[size]", in: "query", schema: { type: "string", enum: ["small", "large"] } },
  ],
});

export type Raw = Record<string, unknown>;

/** The printed spec with every write-safety placeholder replaced by a valid value. */
export function fillWriteSafety(spec: Raw, tool: Raw = {}): Raw {
  const tools = (spec.tools as Raw[]).map((t) => {
    const { preState: _drop, ...rest } = t;
    return {
      ...rest,
      effect: "write",
      mutates: "widget.create",
      recoverable: true,
      scopeTarget: { kind: "widget", arg: "displayName" },
      ...tool,
    };
  });
  return { ...spec, writeScope: { kinds: ["widget"] }, tools };
}

export function schemesExtra(schemes: Record<string, unknown>): Record<string, unknown> {
  return { components: { securitySchemes: schemes } };
}
