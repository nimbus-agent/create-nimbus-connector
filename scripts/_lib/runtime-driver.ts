/**
 * The orchestration half of `bun run runtime:acceptance`, kept out of scripts/runtime-acceptance.ts
 * so a test reaches it.
 *
 * What that script cannot hand a test is the install of each generated package and the driving of
 * its server — both need the SDK and a spawned process. Those two steps arrive here as arguments
 * (`materialize`, `drive`), so a test runs the whole loop with stand-ins and observes what the loop
 * itself decides: that each judge is given only the requests made since its own scenario began,
 * that scenarios run one at a time, that the fake API is stopped and the temp root removed even
 * when a scenario throws, and that a run which judged nothing or judged a failure is an error.
 */

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Check } from "./checks.ts";
import { type Recorded, startApi } from "./fake-api.ts";
import { type RuntimeScenario, runtimeReport, type ToolResult } from "./runtime-scenarios.ts";

/** What the loop is given: the two steps that need the SDK, the scenarios, and where lines go. */
export type RuntimeRun = {
  readonly scenarios: readonly RuntimeScenario[];
  /** Generates and installs one scenario's package into `dir`. */
  readonly materialize: (spec: unknown, dir: string) => Promise<void>;
  /** Starts the package in `dir` and makes the scenario's calls. */
  readonly drive: (dir: string, scenario: RuntimeScenario) => Promise<ToolResult[]>;
  readonly log: (line: string) => void;
};

export async function runRuntimeScenarios(run: RuntimeRun): Promise<void> {
  const recorded: Recorded[] = [];
  const { server, base } = startApi(recorded);
  const root = mkdtempSync(join(tmpdir(), "cnc-runtime-"));
  const checks: Check[] = [];

  try {
    // One scenario at a time against the one fake API. Each judge is handed only the requests
    // made since its own scenario started, which is what keeps "two tool calls, one exchange" a
    // statement about one connector rather than about the whole run. That is why both awaits
    // below stay in the loop rather than going to Promise.all: two scenarios in flight at once
    // would land both connectors' requests in one slice — and materialize's `bun install` is a
    // spawnSync, which Promise.all could not overlap anyway.
    for (const scenario of run.scenarios) {
      const dir = join(root, scenario.name);
      await run.materialize(scenario.spec(base), dir); // NOSONAR S9382: materialize's bun install is a spawnSync, which Promise.all could not overlap
      const before = recorded.length;
      const results = await run.drive(dir, scenario); // NOSONAR S9382: the judge reads recorded.slice(before)
      checks.push(...scenario.judge(recorded.slice(before), results));
    }
  } finally {
    // `true` is what lets this await settle at once. An idle keep-alive would not hold it up
    // either way, but the default stop() waits for a request still in flight to finish (Bun's own
    // doc; probed 2026-10-04 with a request whose body never arrived), and `true` cuts it off.
    await server.stop(true);
    rmSync(root, { recursive: true, force: true });
  }

  const { lines, failure } = runtimeReport(checks);
  for (const line of lines) run.log(line);
  if (failure !== undefined) throw new Error(failure);
}
