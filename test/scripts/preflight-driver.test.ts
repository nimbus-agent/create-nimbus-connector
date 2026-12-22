import { describe, expect, it } from "bun:test";
import { tmpdir } from "node:os";
import { preflightMain, spawnGate } from "../../scripts/_lib/preflight-driver.ts";

/** Runs the driver with a recording `run` that answers each command line by `exitFor`. */
function drive(argv: string[], exitFor: (cmd: string[]) => number) {
  const lines: string[] = [];
  const ran: string[][] = [];
  const status = preflightMain(argv, {
    log: (l) => lines.push(l),
    run: (cmd) => {
      ran.push(cmd);
      return { exitCode: exitFor(cmd) };
    },
  });
  return { status, lines, ran, text: lines.join("\n") };
}

describe("preflightMain", () => {
  it("says which roots are missing, skips the gates that need them, and exits 0 when the rest pass", () => {
    const { status, text, ran } = drive([], () => 0);
    expect(status).toBe(0);
    expect(text).toContain("Nimbus root: none given — wiring:conformance will SKIP.");
    expect(text).toContain("nimbus-mcp-servers root: none given — acceptance will SKIP.");
    expect(ran.length).toBeGreaterThan(0);
  });

  it("echoes each command before it runs and names both roots when given", () => {
    const { text, ran, lines } = drive(["--nimbus-root", "/n", "--servers-root", "/s"], () => 0);
    expect(text).toContain("Nimbus root: /n");
    expect(text).toContain("nimbus-mcp-servers root: /s");
    for (const cmd of ran) expect(lines).toContain(`\n$ ${cmd.join(" ")}`);
  });

  it("exits 1 and stops at the first failing gate", () => {
    let calls = 0;
    const { status, ran } = drive([], () => (++calls === 2 ? 1 : 0));
    expect(status).toBe(1);
    expect(ran).toHaveLength(2);
  });

  it("refuses an unknown flag instead of running anything", () => {
    let calls = 0;
    const countRun = () => {
      calls += 1;
      return 0;
    };
    expect(() => drive(["--bogus"], countRun)).toThrow("--bogus");
    expect(calls).toBe(0);
  });
});

describe("spawnGate", () => {
  const run = spawnGate(tmpdir());
  const bun = process.execPath;

  it("returns the exit code of the command it ran", () => {
    expect(run([bun, "-e", "process.exit(0)"])).toEqual({ exitCode: 0 });
    expect(run([bun, "-e", "process.exit(3)"])).toEqual({ exitCode: 3 });
  });
});
