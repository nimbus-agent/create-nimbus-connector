/** Runs assembleSpec over a synthetic document. */

import { listOperations } from "../../../src/openapi/document.ts";
import type { Refusal } from "../../../src/openapi/operation.ts";
import { type Assembled, assembleSpec } from "../../../src/openapi/spec.ts";
import { documentFor, onePath } from "../../support/openapi-doc.ts";

/**
 * Every document here is SYNTHETIC — invented in this repository, not transcribed from any
 * published API. `documentFor` and `onePath` come from `test/support/openapi-doc.ts`, shared with
 * `operation.test.ts` rather than copied into it: Task 2's report named the copy as the wrong fix.
 *
 * The two assertions this file exists for are in "the assembled spec is a spec" and "notes reach
 * the output individually". Everything else is the refusal surface around them.
 */

/** An `http`/`bearer` scheme, which every case that is not about auth needs one of. */
export const HTTP_BEARER = { type: "http", scheme: "bearer" };

export const LIST_WIDGETS = {
  "/widgets": { get: { operationId: "listWidgets", summary: "List." } },
};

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
    const seen = result.refusals.map((r) => `${r.kind}: ${r.detail}`).join(" | ");
    throw new Error(`expected an assembled spec, got refusals: ${seen}`);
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
