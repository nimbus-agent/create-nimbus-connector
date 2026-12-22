/** The two entries a `cli` connector needs. */

import type { ConnectorSpec } from "../spec.ts";
import { once } from "./counts.ts";
import { CLI_GUARDS_TEST, type FileEdit, type ReadFile, TOOL_CONTRACT_TEST } from "./targets.ts";

const CLI_BACKED_HEADER = "const CLI_BACKED = new Map<string, readonly string[]>([";
const SPAWNING_HEADER = "const EXPECTED_SPAWNING = [";

/** The binary a `cli` connector spawns: the first word of its command line. */
export function cliBinary(spec: ConnectorSpec): string | undefined {
  return spec.cli?.command[0];
}

/**
 * The two lists a nimbus-mcp-servers checkout keeps of its CLI connectors. `CLI_BACKED` moves a
 * connector out of the HTTP contract — which demands a credential from the environment, and a CLI
 * connector reads none: the CLI holds the session — into the cli contract, which checks it spawns
 * the binary named. `EXPECTED_SPAWNING` is the sorted list the argument-guard sweep holds the tree
 * to. Each edit anchors on its list's declaration line, which occurs once, and only inserts.
 */
export function cliSteps(spec: ConnectorSpec, read: ReadFile, dir: string): (FileEdit | string)[] {
  const binary = cliBinary(spec);
  if (binary === undefined) return [];
  const out: (FileEdit | string)[] = [];

  const contract = read(TOOL_CONTRACT_TEST);
  if (contract === undefined || !once(contract, CLI_BACKED_HEADER)) {
    out.push(`${TOOL_CONTRACT_TEST}: add ["${dir}", ["${binary}"]] to CLI_BACKED.`);
  } else {
    out.push({
      file: TOOL_CONTRACT_TEST,
      why: `list ${dir} in CLI_BACKED, spawning ${binary}`,
      old: CLI_BACKED_HEADER,
      new: `${CLI_BACKED_HEADER}\n  [${JSON.stringify(dir)}, [${JSON.stringify(binary)}]],`,
    });
  }

  const guards = read(CLI_GUARDS_TEST);
  const manual = `${CLI_GUARDS_TEST}: add "${dir}" to EXPECTED_SPAWNING in sorted position.`;
  const lines = guards?.split("\n");
  const start = lines?.indexOf(SPAWNING_HEADER) ?? -1;
  if (guards === undefined || lines === undefined || !once(guards, SPAWNING_HEADER)) {
    out.push(manual);
    return out;
  }
  // The entries, one quoted id per line, up to the closing `];`.
  const entries: string[] = [];
  for (const line of lines.slice(start + 1)) {
    const m = /^ {2}"([^"]+)",$/.exec(line);
    if (m === null) break;
    entries.push(m[1] as string);
  }
  if (lines[start + 1 + entries.length] !== "];" || entries.includes(dir)) {
    out.push(manual);
    return out;
  }
  const before = entries.filter((e) => e < dir).length;
  const old = lines.slice(start, start + 1 + before).join("\n");
  out.push({
    file: CLI_GUARDS_TEST,
    why: `list ${dir} in EXPECTED_SPAWNING`,
    old,
    new: `${old}\n  ${JSON.stringify(dir)},`,
  });
  return out;
}
