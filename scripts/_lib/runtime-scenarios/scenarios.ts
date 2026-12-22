/** The scenario table and the report over its checks. */

import type { Check } from "../checks.ts";
import type { Recorded } from "../fake-api.ts";
import type { ToolCall } from "../mcp-frames.ts";
import {
  bearerSpec,
  ccSpec,
  headersSpec,
  querySpec,
  restKitSpec,
  shortTokenSpec,
} from "./connector-specs.ts";
import {
  BEARER_CALLS,
  bearerChecks,
  CC_CALLS,
  clientCredentialsChecks,
  headerAuthChecks,
  queryChecks,
  restKitChecks,
  type ToolResult,
  tokenExpiryChecks,
} from "./judges.ts";

/** One connector the harness generates, installs, drives, and judges. */
export type RuntimeScenario = {
  /** The connector's name, which is also its package directory under the run's temp root. */
  readonly name: string;
  /** The connector's spec, pointed at the fake API's base URL. */
  readonly spec: (base: string) => unknown;
  /** Credential variables the generated server is started with. */
  readonly env: Readonly<Record<string, string>>;
  /** The tool calls to make, in order, over one server's lifetime. */
  readonly calls: readonly ToolCall[];
  /** Pause between calls. Only the token-expiry scenario sets one. */
  readonly gapMs?: number;
  /** The checks, decided from THIS scenario's requests and tool results alone. */
  readonly judge: (traffic: readonly Recorded[], results: readonly ToolResult[]) => Check[];
};

/* ------------------------------------------------------------------------------------------ *
 * The run
 * ------------------------------------------------------------------------------------------ */

/**
 * Every scenario, in the order the harness runs them.
 *
 * Sequential, one server at a time against the one fake API: "two tool calls, one exchange" is a
 * statement about one server's cache across one conversation, so the calls inside a scenario
 * must not be split across processes. Across scenarios the order no longer matters to any judge,
 * since each reads its own slice of the log; it is kept so the report reads the same every run.
 */
export const RUNTIME_SCENARIOS: readonly RuntimeScenario[] = [
  {
    name: "rtbearer",
    spec: bearerSpec,
    env: { RTBEARER_TOKEN: "tok-123" },
    calls: BEARER_CALLS,
    judge: bearerChecks,
  },
  {
    name: "rtcc",
    spec: ccSpec,
    env: { RTCC_CLIENT_ID: "id-1", RTCC_CLIENT_SECRET: "secret-1" },
    calls: CC_CALLS,
    judge: clientCredentialsChecks,
  },
  {
    name: "rtrest",
    spec: restKitSpec,
    env: { RTREST_TOKEN: "rest-tok" },
    calls: [
      { name: "rr_list", args: {} },
      { name: "rr_create", args: { title: "made", draft: true } },
      { name: "rr_patch", args: { id: "p1", title: "renamed" } },
    ],
    judge: restKitChecks,
  },
  {
    name: "rtquery",
    spec: querySpec,
    env: { RTQUERY_TOKEN: "tok-q" },
    calls: [{ name: "rtq_list", args: { after: "abc" } }],
    judge: queryChecks,
  },
  {
    name: "rthdr",
    spec: headersSpec,
    env: { RTHDR_KEY: "key-9" },
    calls: [{ name: "hdr_list", args: {} }],
    judge: headerAuthChecks,
  },
  {
    name: "rtshort",
    spec: shortTokenSpec,
    env: { RTCC_CLIENT_ID: "id-2", RTCC_CLIENT_SECRET: "secret-2" },
    calls: [
      { name: "cc_list", args: {} },
      { name: "cc_list", args: {} },
      { name: "cc_list", args: {} },
    ],
    // Longer than the 1s the emitted code treats a 2s token as valid for, so at least one
    // gap straddles an expiry. Short enough to keep the harness quick.
    gapMs: 1400,
    judge: tokenExpiryChecks,
  },
];

/**
 * The report lines, and — when the run did not pass — the message the harness exits with.
 *
 * Every check prints its output, passes included — unlike formatCheckLines, which shows output only
 * for a failure. Here the output IS the evidence (the request line, the redacted header verdict),
 * and a reader checking a green run wants to see what was observed, not take the label on trust.
 *
 * An empty check list does not pass. "0/0 runtime checks passed" is the vacuous success every
 * selector in this repo refuses (selectFixtures, selectConnectors); a run that judged nothing must
 * not exit as though it judged everything.
 */
export function runtimeReport(checks: readonly Check[]): {
  lines: string[];
  failure: string | undefined;
} {
  const lines: string[] = [];
  for (const c of checks) {
    lines.push(`${c.ok ? "PASS" : "FAIL"}  ${c.name}`, `        ${c.output}`);
  }
  if (checks.length === 0) {
    return {
      lines,
      failure: "No runtime checks ran. Refusing to report a pass with nothing checked.",
    };
  }
  const failed = checks.filter((c) => !c.ok).length;
  lines.push("", `${checks.length - failed}/${checks.length} runtime checks passed.`);
  return { lines, failure: failed === 0 ? undefined : `${failed} runtime check(s) failed.` };
}
