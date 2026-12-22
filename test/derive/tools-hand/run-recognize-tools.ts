/** Hand-rolled tool sources and the helper that runs recognizeTools over them. */

import { parseModule } from "../../../src/derive/ast.ts";
import { createClaimSet } from "../../../src/derive/claims.ts";
import { recognizeTools } from "../../../src/derive/server/tools-hand.ts";

export const CONCISE = [
  'reg("newrelic_application_list", "List APM applications.", z.object({}), async () =>',
  '  jsonResult(await nrGet("/v2/applications.json")),',
  ");",
].join("\n");

export function run(source: string, helperLocal = "nrGet") {
  const statements = parseModule(source);
  const claims = createClaimSet();
  return {
    result: recognizeTools(statements, claims, helperLocal),
    unclaimed: claims.unclaimed(statements),
    claims,
  };
}
