/**
 * The driver half of `bun run preflight`, kept out of scripts/preflight.ts so a test reaches it.
 *
 * scripts/_lib/preflight.ts decides which gate runs, in what order and what the run may call
 * itself. This file is what turns that decision into output and an exit status, and the one place
 * a gate is actually spawned. Both take their effects as arguments, so a test drives the whole
 * run with a recording `run` and `log` and nothing spawns, and exercises `spawnGate` itself
 * against a throwaway child process.
 */

import { formatCheckLines } from "./checks.ts";
import {
  GATE_COUNT,
  parseArgs,
  type RunGate,
  runPreflight,
  toCheck,
  verdict,
} from "./preflight.ts";

/**
 * Spawns one gate with inherited stdio, so the gate's own output — `bun test`'s failure listing
 * above all — reaches the screen as it would have if it had been run directly. A preflight that
 * swallowed that output and printed PASS would be asking to be trusted about the very thing the
 * underlying gate exists to show.
 */
export const spawnGate = (cwd: string): RunGate => {
  return (cmd) => {
    const r = Bun.spawnSync(cmd, {
      cwd,
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
    });
    // A gate killed by a signal — a Ctrl-C, an OOM kill mid-corpus — has no exit code worth
    // reading, so it is a failure whatever landed in `exitCode`. Bun types `exitCode` as
    // non-nullable and `?? 1` guards a value the type says cannot occur; `?? 0` in either
    // position would be the quietest available way to turn a killed gate green.
    return { exitCode: r.signalCode === undefined ? (r.exitCode ?? 1) : 1 };
  };
};

/** The effects `preflightMain` needs: where a line goes, and how one gate command is run. */
export type PreflightIo = { log: (line: string) => void; run: RunGate };

/** Runs every gate and prints the report; returns the process exit status (1 when any failed). */
export function preflightMain(argv: readonly string[], io: PreflightIo): number {
  const roots = parseArgs(argv);

  io.log(`Preflight: ${GATE_COUNT} gates, in order.`);
  io.log(
    roots.nimbusRoot === undefined
      ? "Nimbus root: none given — wiring:conformance will SKIP."
      : `Nimbus root: ${roots.nimbusRoot}`,
  );
  io.log(
    roots.serversRoot === undefined
      ? "nimbus-mcp-servers root: none given — acceptance will SKIP.\n"
      : `nimbus-mcp-servers root: ${roots.serversRoot}\n`,
  );

  const report = runPreflight({
    ...roots,
    run: (cmd) => {
      // Echoed before it runs, so the wall of inherited output that follows is attributable to a
      // gate. It also puts the exact command line on screen for a reader who wants to re-run one
      // of them on its own.
      io.log(`\n$ ${cmd.join(" ")}`);
      return io.run(cmd);
    },
  });

  io.log("");
  for (const line of formatCheckLines(report.results.map(toCheck))) io.log(line);

  // Which sentence this is — and in particular that the fully-verified one is unreachable unless
  // every gate passed — is decided in _lib/preflight.ts's `verdict`, under test. Printed before
  // the exit so a failing run also ends with a line saying what happened, rather than with the
  // last gate's stderr.
  io.log(`\n${verdict(report)}`);

  return report.results.some((r) => r.status === "fail") ? 1 : 0;
}
