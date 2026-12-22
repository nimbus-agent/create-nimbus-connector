/** Parses a source and runs recognizeEnv over it. */

import { parseModule } from "../../../src/derive/ast.ts";
import { createClaimSet } from "../../../src/derive/claims.ts";
import { recognizeEnv } from "../../../src/derive/server/env.ts";

export const REQUIRED = [
  "function apiKey(): string {",
  '  const k = process.env["NEW_RELIC_API_KEY"]?.trim();',
  '  if (k === undefined || k === "") {',
  '    throw new Error("NEW_RELIC_API_KEY is not set");',
  "  }",
  "  return k;",
  "}",
].join("\n");

export const OPTIONAL = [
  "function region(): string {",
  '  const r = process.env["REGION"]?.trim();',
  "  return r;",
  "}",
].join("\n");

export function run(source: string) {
  const statements = parseModule(source);
  const claims = createClaimSet();
  const { entries, tokenServiceLabels } = recognizeEnv(statements, claims);
  return { entries, tokenServiceLabels, unclaimed: claims.unclaimed(statements) };
}
