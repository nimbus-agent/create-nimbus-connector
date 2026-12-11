import { beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "@babel/parser";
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

type Node = { readonly type: string; readonly start: number; readonly end: number } & Record<
  string,
  unknown
>;

function isNode(v: unknown): v is Node {
  return typeof v === "object" && v !== null && typeof (v as { type?: unknown }).type === "string";
}

/** Every node of the parsed file, depth first. */
function* nodesOf(v: unknown): Generator<Node> {
  if (Array.isArray(v)) {
    for (const x of v) yield* nodesOf(x);
    return;
  }
  if (!isNode(v)) return;
  yield v;
  for (const [k, x] of Object.entries(v)) if (k !== "loc") yield* nodesOf(x);
}

function calleeName(call: Node): string | undefined {
  const callee = call["callee"];
  return isNode(callee) && callee.type === "Identifier" ? String(callee["name"]) : undefined;
}

/**
 * The environment wiring, read from the parsed file rather than its text: the `env` property of
 * the object literal handed to `createCliJsonRunner` (undefined when it has none), and the second
 * argument of each `runCliOkThrowing(...)` write call, each as its source text.
 */
function envWiringOf(tools: string): { runnerEnv: string | undefined; writeEnvs: string[] } {
  const ast = parse(tools, { sourceType: "module", plugins: ["typescript"] });
  const calls = [...nodesOf(ast.program)].filter((n) => n.type === "CallExpression");
  const src = (n: Node): string => tools.slice(n.start, n.end);
  const runners = calls.filter((c) => calleeName(c) === "createCliJsonRunner");
  const [runner, ...extra] = runners;
  if (runner === undefined || extra.length > 0) {
    throw new Error(`expected one runner, found ${runners.length}`);
  }
  const options = (runner["arguments"] as unknown[])[0];
  if (!isNode(options) || options.type !== "ObjectExpression") throw new Error("runner options");
  const envProp = (options["properties"] as unknown[]).find(
    (p): p is Node => isNode(p) && isNode(p["key"]) && p["key"]["name"] === "env",
  );
  const writeEnvs = calls
    .filter((c) => calleeName(c) === "runCliOkThrowing")
    .map((c) => {
      const env = (c["arguments"] as unknown[])[1];
      if (!isNode(env)) throw new Error("a write call passes no environment");
      return src(env);
    });
  return { runnerEnv: isNode(envProp?.["value"]) ? src(envProp["value"]) : undefined, writeEnvs };
}

function fixtureWithEnv(name: string, env: string | undefined): unknown {
  const raw = JSON.parse(readFileSync(join(FIXTURES, `${name}.spec.json`), "utf8"));
  const { env: _env, ...cli } = raw.cli;
  return { ...raw, cli: env === undefined ? cli : { ...cli, env } };
}

describe("a cli connector's env expression", () => {
  it("passes gcloudEnv() to every write spawn and `env: gcloudEnv` to the runner", () => {
    const tools = toolsOf(fixtureWithEnv("zzcliwrite", "gcloud"));
    const { runnerEnv, writeEnvs } = envWiringOf(tools);
    expect(runnerEnv).toBe("gcloudEnv");
    expect(writeEnvs).toEqual(Array(writeCountOf("zzcliwrite")).fill("gcloudEnv()"));
  });

  it("passes an empty environment to a write spawn and no `env:` to the runner by default", () => {
    const tools = toolsOf(fixtureWithEnv("zzcliwrite", undefined));
    const { runnerEnv, writeEnvs } = envWiringOf(tools);
    expect(runnerEnv).toBeUndefined();
    expect(tools).not.toContain("gcloudEnv");
    expect(writeEnvs).toEqual(Array(writeCountOf("zzcliwrite")).fill("{}"));
  });

  it("passes awsCliEnv() to a write spawn when the connector is an aws one", () => {
    const tools = toolsOf(fixtureWithEnv("zzcliwrite", "aws"));
    const { runnerEnv, writeEnvs } = envWiringOf(tools);
    expect(runnerEnv).toBe("awsCliEnv");
    expect(writeEnvs).toEqual(Array(writeCountOf("zzcliwrite")).fill("awsCliEnv()"));
  });
});
