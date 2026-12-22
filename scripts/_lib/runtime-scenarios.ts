/**
 * The scenarios scripts/runtime-acceptance.ts drives a generated connector through, and the
 * checks that judge the requests each one made.
 *
 * Every other piece of that harness was lifted into scripts/_lib/ already — the fake API
 * (fake-api.ts), the stdio driver (mcp-driver.ts), the frame reader (stdio-rpc.ts), the
 * redaction helpers (redact.ts), the SDK resolution (sdk-pkg.ts) — each for the reason
 * mcp-frames.ts's header gives: bunfig.toml enforces `coverageThreshold` PER FILE, and a test that
 * reached into the driver pulled its `bun install`-running scenarios into the report with it. What
 * stayed behind was the part the harness exists for: the checks themselves. A check is a statement
 * about recorded traffic — "the token is cached", "the base's path segment is not duplicated" —
 * and a check that cannot fail is a false green with the harness's whole authority behind it.
 * None of them had ever been shown to fail on the traffic of a connector that gets it wrong.
 *
 * So the split falls exactly where it does in the other modules: everything decidable from its
 * arguments is here, and the driver keeps the two things a unit test cannot run — `bun install`
 * into a generated package, and a live server answering `tools/call`.
 *
 * **Each judge reads only its own scenario's traffic.** The driver slices the shared request log
 * at the moment a scenario starts and hands the judge that slice, so "two tool calls, one
 * exchange" is a statement about one connector rather than about the whole run, and no judge
 * depends on which scenario ran before it.
 *
 * **Outputs never carry a credential.** Every value a check prints that came off the wire through
 * a credential-bearing header or form body goes through scripts/_lib/redact.ts — see its header
 * for why CodeQL was right to flag the version that did not.
 */

export {
  bearerSpec,
  ccSpec,
  headersSpec,
  querySpec,
  restKitSpec,
  shortTokenSpec,
} from "./runtime-scenarios/connector-specs.ts";
export {
  bearerChecks,
  clientCredentialsChecks,
  headerAuthChecks,
  queryChecks,
  restKitChecks,
  type ToolResult,
  tokenExpiryChecks,
} from "./runtime-scenarios/judges.ts";
export {
  RUNTIME_SCENARIOS,
  type RuntimeScenario,
  runtimeReport,
} from "./runtime-scenarios/scenarios.ts";
