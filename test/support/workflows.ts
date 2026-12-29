/** Reads this repository's GitHub workflow files as typed objects. */

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

const repoRoot = join(import.meta.dir, "..", "..");
export const read = (path: string): string => readFileSync(join(repoRoot, path), "utf8");

/** A workflow step: exactly one of `run`/`uses`, plus the inputs we grade. */
export type Step = {
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  with?: Record<string, string>;
  env?: Record<string, string>;
};

export type Job = {
  if?: string;
  outputs?: Record<string, string>;
  steps?: Step[];
  env?: Record<string, string>;
  "timeout-minutes"?: number;
};

export type Workflow = {
  jobs: Record<string, Job>;
  env?: Record<string, string>;
  on?: Record<string, unknown>;
  permissions?: Record<string, string>;
  concurrency?: { group?: string; "cancel-in-progress"?: boolean };
};
export const ci = Bun.YAML.parse(read(".github/workflows/ci.yml")) as Workflow;

/**
 * Every workflow in the directory, parsed — discovered rather than listed.
 *
 * A guard that names the files it reads goes blind to the file added after it, which is
 * precisely how the Bun pin below came to be checked in two of the four workflows that
 * state it. Reading the directory means a new workflow inherits the repo-wide invariants
 * without anyone remembering to enrol it.
 */
export const workflows: { file: string; workflow: Workflow }[] = readdirSync(
  join(repoRoot, ".github", "workflows"),
)
  .filter((f) => f.endsWith(".yml"))
  .sort()
  .map((file) => ({
    file,
    workflow: Bun.YAML.parse(read(join(".github", "workflows", file))) as Workflow,
  }));

/** The `bun-version` input of whichever step in `job` pins Bun, from either workflow. */
export function bunVersion(workflow: Workflow, jobId: string): string | undefined {
  const step = (workflow.jobs[jobId]?.steps ?? []).find((s) =>
    s.uses?.startsWith("oven-sh/setup-bun@"),
  );
  return step?.with?.["bun-version"];
}
