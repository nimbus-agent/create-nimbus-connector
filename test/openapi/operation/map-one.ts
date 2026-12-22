/** Runs mapOperation over a one-path synthetic document. */

import { listOperations } from "../../../src/openapi/document.ts";
import {
  type MappedOperation,
  type MappedTool,
  mapOperation,
  type Refusal,
} from "../../../src/openapi/operation.ts";
import { documentFor } from "../../support/openapi-doc.ts";

/**
 * Every document below is SYNTHETIC — invented here, not transcribed from any published API.
 * `test/support/openapi-doc.ts` holds Task 1's shared constant and the two builders this file and
 * `spec.test.ts` share; the documents themselves are built per case, because a mapper test's point
 * is that its operation differs from a passing one by exactly the construct under test. One shared
 * constant with fifty variants hung off it would make each case's difference the thing a reader has
 * to reconstruct by hand.
 */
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
