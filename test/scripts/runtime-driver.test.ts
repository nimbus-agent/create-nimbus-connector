import { describe, expect, it } from "bun:test";
import { existsSync } from "node:fs";
import { runRuntimeScenarios } from "../../scripts/_lib/runtime-driver.ts";
import type { RuntimeScenario } from "../../scripts/_lib/runtime-scenarios.ts";

/**
 * The loop around the runtime harness's two SDK-dependent steps, run with stand-ins for them and
 * the real fake API: what is under test is what the loop decides, not what a connector does.
 */

type Seen = { base: string; dir: string };

/** A scenario that makes `hits` requests of its own and judges how many reached it. */
function scenario(name: string, hits: number, expectSeen: number): RuntimeScenario {
  return {
    name,
    spec: (base) => ({ base, name }),
    env: {},
    calls: [],
    judge: (traffic) => [
      {
        name: `${name} saw its own requests only`,
        ok: traffic.length === expectSeen && traffic.every((r) => r.path.startsWith(`/${name}`)),
        output: traffic.map((r) => r.path).join(","),
      },
    ],
    // `hits` is consumed by the fake `drive` below through this field.
    ...({ hits } as object),
  };
}

function harness(opts: { failMaterializeFor?: string } = {}) {
  const log: string[] = [];
  const dirs: Seen[] = [];
  const order: string[] = [];
  const run = {
    log: (l: string) => log.push(l),
    materialize: async (spec: unknown, dir: string) => {
      const { base, name } = spec as { base: string; name: string };
      order.push(`materialize:${name}`);
      dirs.push({ base, dir });
      if (name === opts.failMaterializeFor) throw new Error("install exploded");
    },
    drive: async (dir: string, sc: RuntimeScenario) => {
      order.push(`drive:${sc.name}`);
      const { base } = dirs.find((d) => d.dir === dir) as Seen;
      const hits = (sc as unknown as { hits: number }).hits;
      for (let i = 0; i < hits; i++) await fetch(`${base}/${sc.name}/${i}`);
      return [];
    },
  };
  return { run, log, dirs, order };
}

describe("runRuntimeScenarios", () => {
  it("gives each judge only the requests made since its own scenario began", async () => {
    const h = harness();
    await runRuntimeScenarios({
      ...h.run,
      scenarios: [scenario("alpha", 2, 2), scenario("beta", 1, 1)],
    });
    expect(h.order).toEqual(["materialize:alpha", "drive:alpha", "materialize:beta", "drive:beta"]);
    expect(h.log).toEqual([
      "PASS  alpha saw its own requests only",
      "        /alpha/0,/alpha/1",
      "PASS  beta saw its own requests only",
      "        /beta/0",
      "",
      "2/2 runtime checks passed.",
    ]);
  });

  it("generates each package under a fresh temp root and removes the root afterwards", async () => {
    const h = harness();
    await runRuntimeScenarios({ ...h.run, scenarios: [scenario("alpha", 0, 0)] });
    expect(h.dirs[0]?.dir).toMatch(/cnc-runtime-.*alpha$/);
    const root = (h.dirs[0] as Seen).dir.replace(/[\\/]alpha$/, "");
    expect(existsSync(root)).toBe(false);
  });

  it("stops the fake API even when a scenario throws, and reports nothing", async () => {
    const h = harness({ failMaterializeFor: "alpha" });
    await expect(
      runRuntimeScenarios({
        ...h.run,
        scenarios: [scenario("alpha", 0, 0), scenario("beta", 0, 0)],
      }),
    ).rejects.toThrow("install exploded");
    expect(h.order).toEqual(["materialize:alpha"]);
    expect(h.log).toEqual([]);
    const base = (h.dirs[0] as Seen).base;
    await expect(fetch(`${base}/after`)).rejects.toThrow();
  });

  it("throws when a check fails, after printing the report", async () => {
    const h = harness();
    await expect(
      runRuntimeScenarios({ ...h.run, scenarios: [scenario("alpha", 1, 5)] }),
    ).rejects.toThrow("1 runtime check(s) failed.");
    expect(h.log[0]).toBe("FAIL  alpha saw its own requests only");
  });

  it("refuses to pass a run that judged nothing", async () => {
    const h = harness();
    await expect(runRuntimeScenarios({ ...h.run, scenarios: [] })).rejects.toThrow(
      "No runtime checks ran. Refusing to report a pass with nothing checked.",
    );
  });
});
