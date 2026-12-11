import { beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { generate } from "../../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../../src/format.ts";
import { parseSpec } from "../../../src/spec.ts";
import { displayPath } from "../../../src/types.ts";

/**
 * The `env` a `cli` connector's runner and write spawns pass: one of three expressions, chosen by
 * `cli.env`. The two fixtures cover `aws` and `gcloud`; the default, `process`, adds nothing to
 * the environment and so has to be asserted by what is ABSENT.
 */

const FIXTURES = join(import.meta.dir, "..", "..", "..", "fixtures");

beforeAll(async () => {
  await initFormatter();
});

function toolsOf(raw: unknown): string {
  const files = formatAll(generate(parseSpec(raw)));
  const tools = files.find((f) => displayPath(f.path).endsWith("src/tools.ts"));
  if (tools === undefined) throw new Error("no src/tools.ts emitted");
  return tools.content;
}

/** The number of write tools in a fixture: each emits exactly one write spawn. */
function writeCountOf(name: string): number {
  const raw = JSON.parse(readFileSync(join(FIXTURES, `${name}.spec.json`), "utf8"));
  return (raw.tools as { mutates?: unknown }[]).filter((t) => t.mutates !== undefined).length;
}

/** Each write spawn's call line, so its environment argument is asserted spawn by spawn. */
function writeSpawnsOf(tools: string): string[] {
  return tools.split("\n").filter((l) => l.includes("await runCliOkThrowing("));
}

/** Each `env:` property line in the emitted file (the runner's, when there is one). */
function envPropsOf(tools: string): string[] {
  return tools.split("\n").filter((l) => /^\s*env:/.test(l));
}

function fixtureWithEnv(name: string, env: string | undefined): unknown {
  const raw = JSON.parse(readFileSync(join(FIXTURES, `${name}.spec.json`), "utf8"));
  const { env: _env, ...cli } = raw.cli;
  return { ...raw, cli: env === undefined ? cli : { ...cli, env } };
}

describe("a cli connector's env expression", () => {
  it("passes gcloudEnv() to every write spawn and `env: gcloudEnv` to the runner", () => {
    const tools = toolsOf(fixtureWithEnv("zzcliwrite", "gcloud"));
    expect(envPropsOf(tools).map((l) => l.trim())).toEqual(["env: gcloudEnv,"]);
    const spawns = writeSpawnsOf(tools);
    expect(spawns).toHaveLength(writeCountOf("zzcliwrite"));
    for (const spawn of spawns) expect(spawn.trimEnd()).toEndWith('"json"], gcloudEnv());');
  });

  it("passes an empty environment to a write spawn and no `env:` to the runner by default", () => {
    const tools = toolsOf(fixtureWithEnv("zzcliwrite", undefined));
    expect(envPropsOf(tools)).toEqual([]);
    expect(tools).not.toContain("gcloudEnv");
    const spawns = writeSpawnsOf(tools);
    expect(spawns).toHaveLength(writeCountOf("zzcliwrite"));
    for (const spawn of spawns) expect(spawn.trimEnd()).toEndWith('"json"], {});');
  });

  it("passes awsCliEnv() to a write spawn when the connector is an aws one", () => {
    const tools = toolsOf(fixtureWithEnv("zzcliwrite", "aws"));
    expect(envPropsOf(tools).map((l) => l.trim())).toEqual(["env: awsCliEnv,"]);
    const spawns = writeSpawnsOf(tools);
    expect(spawns).toHaveLength(writeCountOf("zzcliwrite"));
    for (const spawn of spawns) expect(spawn.trimEnd()).toEndWith('"json"], awsCliEnv());');
  });
});
