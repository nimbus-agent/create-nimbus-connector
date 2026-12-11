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

function fixtureWithEnv(name: string, env: string | undefined): unknown {
  const raw = JSON.parse(readFileSync(join(FIXTURES, `${name}.spec.json`), "utf8"));
  const { env: _env, ...cli } = raw.cli;
  return { ...raw, cli: env === undefined ? cli : { ...cli, env } };
}

describe("a cli connector's env expression", () => {
  it("passes gcloudEnv() to every write spawn and `env: gcloudEnv` to the runner", () => {
    const tools = toolsOf(fixtureWithEnv("zzcliwrite", "gcloud"));
    expect(tools).toContain("env: gcloudEnv,");
    expect(tools).toContain('"json"], gcloudEnv());');
  });

  it("passes an empty environment to a write spawn and no `env:` to the runner by default", () => {
    const tools = toolsOf(fixtureWithEnv("zzcliwrite", undefined));
    expect(tools).not.toContain("env:");
    expect(tools).not.toContain("gcloudEnv");
    expect(tools).toContain('"json"], {});');
  });

  it("passes awsCliEnv() to a write spawn when the connector is an aws one", () => {
    const tools = toolsOf(fixtureWithEnv("zzcliwrite", "aws"));
    expect(tools).toContain("env: awsCliEnv,");
    expect(tools).toContain('"json"], awsCliEnv());');
  });
});
