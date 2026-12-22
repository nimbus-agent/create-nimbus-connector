/** Builds recorded requests and results, and reads check verdicts. */

import type { Check } from "../../../scripts/_lib/checks.ts";
import type { Recorded } from "../../../scripts/_lib/fake-api.ts";

/** One recorded request; every field not given is what the fake API records for its absence. */
export function req(method: string, path: string, extra: Partial<Recorded> = {}): Recorded {
  return {
    method,
    path,
    auth: undefined,
    apiKey: undefined,
    contentType: undefined,
    body: "",
    ...extra,
  };
}

/** The verdicts by check name, so a test can say which check moved and which did not. */
export function verdicts(checks: readonly Check[]): Record<string, boolean> {
  return Object.fromEntries(checks.map((c) => [c.name, c.ok]));
}

/** The names of the checks that failed — the whole claim a defect test makes. */
export function failing(checks: readonly Check[]): string[] {
  return checks.filter((c) => !c.ok).map((c) => c.name);
}

export function output(checks: readonly Check[], name: string): string {
  const c = checks.find((x) => x.name === name);
  if (c === undefined) throw new Error(`no check named "${name}"`);
  return c.output;
}
