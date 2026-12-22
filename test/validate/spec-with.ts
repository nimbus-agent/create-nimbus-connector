/** The specs the validate tests vary. */

import { parseSpec } from "../../src/spec.ts";

export function specWith(over: Record<string, unknown>) {
  return parseSpec({
    name: "sentry",
    displayName: "Sentry",
    description: "Sentry connector.",
    serviceLabel: "Sentry",
    style: "hand-rolled",
    env: [{ vars: ["SENTRY_ORG_SLUG"], local: "org", bindings: ["o"], required: true }],
    fetchHelper: { local: "sentryGet", base: "${env.org}", headers: "headers" },
    // One fetching tool, so the fetch helper is emitted and the accessors its base and headers
    // name are called (src/validate.ts refuses an accessor nothing calls).
    tools: [{ name: "sentry_issue_list", description: "List issues.", path: "/issues/" }],
    ...over,
  });
}
