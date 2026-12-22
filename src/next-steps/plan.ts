/** Every step one generated connector needs, or the manual step a replacement gets. */

import { type ConnectorSpec, consentWriteTools } from "../spec.ts";
import { cliBinary, cliSteps } from "./cli-entries.ts";
import { countStep, eligibilitySteps, writes } from "./counts.ts";
import {
  CLI_BACKED_LIST,
  CLI_GUARDS_TEST,
  type FileEdit,
  type FormatTs,
  GATES_TEST,
  LAUNCHER_DOC,
  type ReadFile,
  type StepPlan,
  WRITE_SCOPE_DIR,
  WRITE_SCOPE_TABLE,
} from "./targets.ts";
import { importLine, writeScopeSteps, writesEntry } from "./write-scope.ts";

export type PlanOptions = {
  /**
   * The connector directory or its `exports` key already existed: this run replaced a connector
   * rather than adding one. Every edit above assumes an ADDED connector — a count raised by one, a
   * new `WORK_WRITES` key — so following them after a `--force` regeneration would raise the counts
   * with no new directory and list the connector twice. None of them is printed then; one manual
   * step says what a replacement may still need, because whether it does depends on what the old
   * connector was, which the spec cannot say.
   */
  readonly replacing?: boolean;
  /** The directory name under `connectors/`, when it is not the spec's name. */
  readonly dir?: string;
};

/**
 * What a replacement must do to the two CLI lists. Whether the old connector spawned a CLI, and
 * which binary, is not in the spec, so the step always names both outcomes: listed with this binary
 * when the new one spawns, removed from both when it does not.
 */
function cliReconciliation(spec: ConnectorSpec): string {
  const binary = cliBinary(spec);
  if (binary === undefined) {
    return (
      `It spawns no CLI: if it did before, remove its entries from ${CLI_BACKED_LIST}'s ` +
      `CLI_BACKED and ${CLI_GUARDS_TEST}'s EXPECTED_SPAWNING.`
    );
  }
  return (
    `It spawns ${binary}: make sure ${CLI_BACKED_LIST}'s CLI_BACKED lists it with ` +
    `["${binary}"] (replacing the binary there if it changed) and ${CLI_GUARDS_TEST}'s ` +
    "EXPECTED_SPAWNING lists it."
  );
}

/** The manual step a replacement prints in place of every count and write-scope edit. */
export function replacementStep(spec: ConnectorSpec): string {
  return (
    `replacement: ${spec.name} already existed, so the counts in ${GATES_TEST} and ` +
    `${LAUNCHER_DOC} are unchanged. Update its existing entry and import under ` +
    `${WRITE_SCOPE_DIR} by hand (add or remove them if it gained or lost write tools), and move ` +
    `it between ${LAUNCHER_DOC}'s eligibility counts if it changed between read-only and write.` +
    ` ${cliReconciliation(spec)}`
  );
}

/** Every step, computed from the spec and the checkout's files. */
export function planNextSteps(
  spec: ConnectorSpec,
  read: ReadFile,
  format: FormatTs,
  options: PlanOptions = {},
): StepPlan {
  if (options.replacing === true) return { edits: [], manual: [replacementStep(spec)] };
  const all: (FileEdit | string)[] = [countStep(read), ...eligibilitySteps(spec, read)];
  if (consentWriteTools(spec).length > 0) {
    all.push(...writeScopeSteps(spec, read, format, options.dir ?? spec.name));
  }
  all.push(...cliSteps(spec, read, options.dir ?? spec.name));
  return {
    edits: all.filter((s): s is FileEdit => typeof s !== "string"),
    manual: all.filter((s): s is string => typeof s === "string"),
  };
}

/** Without a checkout: what to edit, with every exact text the spec alone determines. */
export function genericNextSteps(spec: ConnectorSpec, format: FormatTs): string[] {
  const out = [
    `${GATES_TEST}: raise expect(connectorDirs(ROOT)).toHaveLength(<n>) by one.`,
    `${LAUNCHER_DOC}: raise "all <n> are eligible" by one, and "${
      writes(spec) ? "other <n> have had" : "<n> declare no mutating tools"
    }" by one.`,
  ];
  const entry = writesEntry(spec, format);
  if (consentWriteTools(spec).length > 0) {
    out.push(
      `${WRITE_SCOPE_TABLE}: add \`${importLine(spec).line}\` in sorted position, and this entry ` +
        `to WORK_WRITES:\n${entry ?? "  (one case per write tool: name, mutates, args, kind:value)"}`,
    );
  }
  const binary = cliBinary(spec);
  if (binary !== undefined) {
    out.push(
      `${CLI_BACKED_LIST}: add [${JSON.stringify(spec.name)}, [${JSON.stringify(binary)}]] to CLI_BACKED.`,
      `${CLI_GUARDS_TEST}: add ${JSON.stringify(spec.name)} to EXPECTED_SPAWNING in sorted position.`,
    );
  }
  return out;
}
