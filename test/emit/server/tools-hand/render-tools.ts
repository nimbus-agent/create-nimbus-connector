/** Parses tools and renders them hand-rolled. */

import { parseSpecSansWriteSafety } from "../../../support/write-safety.ts";

export function make(tools: unknown[]) {
  return parseSpecSansWriteSafety({
    name: "nr",
    displayName: "NR",
    description: "d.",
    serviceLabel: "New Relic",
    style: "hand-rolled",
    fetchHelper: { local: "nrGet", base: "https://api.newrelic.com", inlineHeaders: {} },
    tools,
  });
}
