/** Runs mapOperation over a one-path synthetic document. */

import { listOperations } from "../../../src/openapi/document.ts";
import {
  type MappedOperation,
  type MappedTool,
  mapOperation,
  type Refusal,
} from "../../../src/openapi/operation.ts";
import { documentFor } from "../../support/openapi-doc.ts";

export function mapOne(
  paths: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): MappedOperation {
  const doc = documentFor(paths, extra);
  const op = listOperations(doc)[0];
  if (op === undefined) throw new Error("the test document declares no operation");
  return mapOperation(op, doc);
}

export function mustMap(
  paths: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): MappedTool {
  const result = mapOne(paths, extra);
  if (!result.ok) {
    const seen = result.refusals.map((r) => `${r.kind}: ${r.detail}`).join(" | ");
    throw new Error(`expected a mapping, got refusals: ${seen}`);
  }
  return result.mapped;
}

export function mustRefuse(
  paths: Record<string, unknown>,
  extra: Record<string, unknown> = {},
): Refusal[] {
  const result = mapOne(paths, extra);
  if (result.ok) throw new Error(`expected refusals, mapped: ${JSON.stringify(result.mapped)}`);
  return result.refusals;
}

/** `tool.args` as a plain record, for the many cases that assert on it. */
export function argsOf(mapped: MappedTool): Record<string, unknown> {
  return mapped.tool.args as Record<string, unknown>;
}

export const PATH_STRING = {
  name: "widgetId",
  in: "path",
  required: true,
  schema: { type: "string" },
};
