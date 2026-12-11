import { beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initParser } from "../../src/derive/ast.ts";
import { type Derivation, deriveSpec } from "../../src/derive/index.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import { parseSpec } from "../../src/spec.ts";
import { displayPath } from "../../src/types.ts";

/**
 * The `cli` recognizers (src/derive/server/cli.ts) and the assembly that holds their evidence
 * together (src/derive/index.ts). The round trip proves the two CLI fixtures derive; this file
 * proves the other half — that each part of the module the recognizers read is CHECKED, by
 * changing one part of a generated `tools.ts` and asserting the derivation refuses by name. A
 * refusal no test reaches is a check nobody knows still fires.
 */

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.spec.json`), "utf8")) as Record<
    string,
    unknown
  >;
}

function emit(raw: unknown): Map<string, string> {
  const files = formatAll(generate(parseSpec(raw)));
  return new Map(files.map((f) => [displayPath(f.path), f.content]));
}

/** Derive from `raw`'s generated output, with `edit` applied to its `src/tools.ts` first. */
function derive(raw: unknown, edit: (tools: string) => string = (t) => t): Derivation {
  const files = emit(raw);
  const tools = files.get("src/tools.ts")!;
  // `swap` throws when its text is absent, so an edit never silently leaves the module unchanged.
  const edited = edit(tools);
  return deriveSpec({
    server: files.get("src/server.ts")!,
    manifest: files.get("nimbus.extension.json")!,
    tools: edited,
    readme: files.get("README.md"),
  });
}

/** `text` with `from` replaced once, failing loudly when `from` is not there. */
function swap(from: string, to: string): (text: string) => string {
  return (text) => {
    if (!text.includes(from)) throw new Error(`not in the emitted module: ${from}`);
    return text.replace(from, to);
  };
}

function kinds(d: Derivation): string[] {
  return d.ok ? [] : d.blockers.map((b) => b.kind);
}

/** Emit, derive, re-emit: every file byte-identical. */
function roundTrips(raw: unknown): Derivation {
  const original = emit(raw);
  const derivation = derive(raw);
  if (!derivation.ok) throw new Error(`did not derive: ${kinds(derivation).join(", ")}`);
  const again = emit(derivation.spec);
  expect([...again.keys()].sort()).toEqual([...original.keys()].sort());
  for (const [path, content] of original) expect(again.get(path)).toBe(content);
  return derivation;
}

describe("a cli connector that passes the process environment", () => {
  /** `raw` with its `cli.env` taken off, which is the default: the runner and spawns add none. */
  const withoutEnv = (raw: Record<string, unknown>) => {
    const { env: _env, ...cli } = raw["cli"] as Record<string, unknown>;
    return { ...raw, cli };
  };

  it("round-trips a connector of reads with no env builder", () => {
    const raw = withoutEnv(fixture("zzcliwrite"));
    // Dropping `env` changes nothing the module carries but the two env expressions.
    const tools = emit(raw).get("src/tools.ts")!;
    expect(tools).toContain("runCliOkThrowing(");
    expect(tools).not.toContain("gcloudEnv");
    roundTrips(raw);
  });
});

describe("a cli connector's module-scope parts", () => {
  it("refuses a runner whose empty result is neither {} nor []", () => {
    const d = derive(fixture("zzcli"), swap("emptyResult: {},", "emptyResult: { none: true },"));
    expect(kinds(d)).toContain("const-call:createCliJsonRunner");
  });

  it("refuses a runner whose argv is not words around the args spread", () => {
    const d = derive(
      fixture("zzcli"),
      swap('...args, "--output"', '...args, String(1), "--output"'),
    );
    expect(kinds(d)).toContain("const-call:createCliJsonRunner");
  });

  it("refuses an AWS env builder that is not the emitted one, text for text", () => {
    const d = derive(fixture("zzcli"), swap("process.env[name]?.trim()", "process.env[name]"));
    expect(d.ok).toBe(false);
  });

  it("refuses an AWS env builder the runner does not pass", () => {
    const d = derive(fixture("zzcli"), swap("    env: awsCliEnv,\n", ""));
    expect(kinds(d)).toEqual(["cli:env-mismatch"]);
  });

  it("refuses a read that runs through a runner other than the declared one", () => {
    const d = derive(
      fixture("zzcli"),
      swap(
        "return jsonResult(await zzctl(args));\n  });\n}",
        "return jsonResult(await other(args));\n  });\n}",
      ),
    );
    expect(kinds(d)).toEqual(["cli:runner-mismatch"]);
  });

  it("refuses tools that disagree on the argument guard", () => {
    const d = derive(
      fixture("zzcli"),
      swap("z.object({ widgetId: awsCliArg })", "z.object({ widgetId: cliArg })"),
    );
    expect(kinds(d)).toEqual(["cli:guard-mismatch"]);
  });

  it("refuses a tool mixing a guard with a bare z.string()", () => {
    const d = derive(
      fixture("zzcli"),
      swap("prefix: awsCliArg.optional()", "prefix: z.string().optional()"),
    );
    expect(d.ok).toBe(false);
  });

  it("refuses a CLI kit import naming something the tools do not call for", () => {
    const d = derive(
      fixture("zzcli"),
      swap(
        'import { awsCliArg, createCliJsonRunner } from "../../../shared/cli-json-kit.ts";',
        'import { awsCliArg, createCliJsonRunner, gcloudEnv } from "../../../shared/cli-json-kit.ts";',
      ),
    );
    expect(kinds(d)).toEqual(["kit-import-mismatch"]);
  });
});

describe("a cli tool's handler", () => {
  it("refuses a number arg passed to the argv without String(...)", () => {
    const d = derive(
      fixture("zzcli"),
      swap('args.push("--page-size", String(pageSize));', 'args.push("--page-size", pageSize);'),
    );
    expect(d.ok).toBe(false);
  });

  it("refuses a statement between the argv and the tail that is not a flag line", () => {
    const d = derive(
      fixture("zzcli"),
      swap(
        'const args: string[] = ["describe-widget", p.widgetId];',
        'const args: string[] = ["describe-widget", p.widgetId];\n    args.reverse();',
      ),
    );
    expect(d.ok).toBe(false);
  });

  it("refuses a write that spawns a command line other than the runner's", () => {
    const d = derive(
      fixture("zzcliwrite"),
      swap(
        'await runCliOkThrowing(["gcloud", "zzservice", ...args, "--format", "json"], gcloudEnv());\n      return jsonResult({ ok: true });\n    },\n  );\n\n  registerWriteTool(\n    "zzcliwrite_delete"',
        'await runCliOkThrowing(["gcloud", "zzservice", ...args, "--format", "yaml"], gcloudEnv());\n      return jsonResult({ ok: true });\n    },\n  );\n\n  registerWriteTool(\n    "zzcliwrite_delete"',
      ),
    );
    expect(kinds(d)).toEqual(["cli:argv-mismatch"]);
  });

  it("refuses a write whose result is not { ok: true }", () => {
    const d = derive(
      fixture("zzcliwrite"),
      swap("return jsonResult({ ok: true });", "return jsonResult({ ok: false });"),
    );
    expect(d.ok).toBe(false);
  });
});

describe("what the deriver fills in for a cli connector", () => {
  it("attributes write and delete across methodless cli writes, and reports the choice as ambiguous", () => {
    const d = derive(fixture("zzcliwrite"));
    if (!d.ok) throw new Error(kinds(d).join(", "));
    const effects = (d.spec["tools"] as { name: string; effect?: string }[]).map((t) => [
      t.name,
      t.effect,
    ]);
    expect(effects).toEqual([
      ["zzcliwrite_list", undefined],
      ["zzcliwrite_restart", "write"],
      ["zzcliwrite_delete", "delete"],
    ]);
    expect(d.$effectAmbiguity).toEqual(["write", "delete"]);
  });

  it("round-trips a connector of recoverable cli writes, which declares no runner", () => {
    const raw = fixture("zzcliwrite");
    const tools = (raw["tools"] as { name: string }[]).filter(
      (t) => t.name === "zzcliwrite_restart",
    );
    const d = roundTrips({ ...raw, tools });
    if (!d.ok) return;
    // Nothing in the module names the runner; the deriver writes a fixed one.
    expect((d.spec["cli"] as { local: string }).local).toBe("cliRunner");
  });

  it("recovers a defaulted arg's default from a before-state command, the one place it is read", () => {
    const raw = fixture("zzcliwrite");
    const tools = (raw["tools"] as Record<string, unknown>[]).map((t) =>
      t["name"] !== "zzcliwrite_delete"
        ? t
        : {
            ...t,
            args: {
              ...(t["args"] as object),
              zone: { type: "string", optional: true, default: "us-east1-b" },
            },
            preState: {
              command: [
                "instances",
                "describe",
                "${arg.instance}",
                "--project",
                "${arg.project}",
                "--zone",
                "${arg.zone}",
              ],
            },
          },
    );
    const d = roundTrips({ ...raw, tools });
    if (!d.ok) return;
    const del = (
      d.spec["tools"] as { name: string; args: Record<string, { default?: unknown }> }[]
    ).find((t) => t.name === "zzcliwrite_delete");
    expect(del?.args["zone"]?.default).toBe("us-east1-b");
  });

  it("round-trips a defaulted arg both the handler and the before-state command read", () => {
    const raw = fixture("zzcliwrite");
    const tools = (raw["tools"] as Record<string, unknown>[]).map((t) =>
      t["name"] !== "zzcliwrite_delete"
        ? t
        : {
            ...t,
            args: {
              ...(t["args"] as object),
              zone: { type: "string", optional: true, default: "us-east1-b" },
            },
            command: [
              "instances",
              "delete",
              "${arg.instance}",
              "--project",
              "${arg.project}",
              "--zone",
              "${arg.zone}",
              "--quiet",
            ],
            preState: {
              command: [
                "instances",
                "describe",
                "${arg.instance}",
                "--project",
                "${arg.project}",
                "--zone",
                "${arg.zone}",
              ],
            },
          },
    );
    const mixed = { ...raw, tools };
    roundTrips(mixed);
    // The handler reads `zone` through its hoist; `p.zone` beside the hoist is not what it writes.
    const d = derive(
      mixed,
      swap('        zone,\n        "--quiet",', '        p.zone,\n        "--quiet",'),
    );
    expect(d.ok).toBe(false);
  });

  it("round-trips a connector mixing cli and REST tools, with one service label for both", () => {
    const raw = fixture("zzcli");
    const mixed = {
      ...raw,
      serviceLabel: "zzctl widgets",
      env: [{ vars: ["ZZ_TOKEN"], local: "authHeader", required: true, auth: "bearer" }],
      fetchHelper: { local: "zzGet", base: "https://zz.example.test", headers: "authHeader" },
      tools: [
        ...(raw["tools"] as unknown[]),
        { name: "zzcli_status", description: "Service status.", path: "/v1/status", args: {} },
      ],
    };
    roundTrips(mixed);
  });

  it("refuses a guard on a REST tool's schema, which no REST renderer writes", () => {
    const raw = fixture("zzcli");
    const mixed = {
      ...raw,
      serviceLabel: "zzctl widgets",
      env: [{ vars: ["ZZ_TOKEN"], local: "authHeader", required: true, auth: "bearer" }],
      fetchHelper: { local: "zzGet", base: "https://zz.example.test", headers: "authHeader" },
      tools: [
        ...(raw["tools"] as unknown[]),
        {
          name: "zzcli_status",
          description: "Service status.",
          path: "/v1/status/${arg.region|enc}",
          args: { region: { type: "string" } },
        },
      ],
    };
    expect(roundTrips(mixed).ok).toBe(true);
    const d = derive(
      mixed,
      swap("z.object({ region: z.string() })", "z.object({ region: awsCliArg })"),
    );
    expect(d.ok).toBe(false);
  });

  it("refuses a mixed connector whose runner label is not the fetch helper's service label", () => {
    const raw = fixture("zzcli");
    const mixed = {
      ...raw,
      serviceLabel: "zzctl widgets",
      env: [{ vars: ["ZZ_TOKEN"], local: "authHeader", required: true, auth: "bearer" }],
      fetchHelper: { local: "zzGet", base: "https://zz.example.test", headers: "authHeader" },
      tools: [
        ...(raw["tools"] as unknown[]),
        { name: "zzcli_status", description: "Service status.", path: "/v1/status", args: {} },
      ],
    };
    const d = derive(mixed, swap('label: "zzctl widgets",', 'label: "zzctl other",'));
    expect(kinds(d)).toEqual(["cli:label-mismatch"]);
  });
});

/** Review findings on #151: each a module the deriver used to claim and regenerate differently. */
describe("cli reads that regenerate differently are refused", () => {
  it("keeps the whitespace inside the AWS env builder's string literals", () => {
    const d = derive(fixture("zzcli"), swap('"AWS_PROFILE"', '"AWS_ PROFILE"'));
    expect(d.ok).toBe(false);
  });

  it("reads a flag's value and guard only through the handler's own parameter", () => {
    const value = derive(
      fixture("zzcli"),
      swap('args.push("--name-prefix", p.prefix);', 'args.push("--name-prefix", args.prefix);'),
    );
    expect(value.ok).toBe(false);
    const guard = derive(
      fixture("zzcli"),
      swap("if (p.prefix !== undefined) {", "if (args.prefix !== undefined) {"),
    );
    expect(guard.ok).toBe(false);
  });

  it("reads a hoisted local only from the handler's own parameter", () => {
    const raw = fixture("zzcliwrite");
    const tools = (raw["tools"] as Record<string, unknown>[]).map((t) =>
      t["name"] !== "zzcliwrite_restart"
        ? t
        : {
            ...t,
            args: {
              ...(t["args"] as object),
              zone: { type: "string", optional: true, default: "us-east1-b" },
            },
            flags: [
              { name: "--project", arg: "project" },
              { name: "--zone", arg: "zone" },
            ],
          },
    );
    const spec = { ...raw, tools };
    roundTrips(spec);
    const d = derive(
      spec,
      swap('const zone = p.zone ?? "us-east1-b";', 'const zone = String.zone ?? "us-east1-b";'),
    );
    expect(d.ok).toBe(false);
  });

  it("refuses a literal word spelled like an argument reference, in an argv or a before-state", () => {
    const handler = derive(
      fixture("zzcliwrite"),
      swap(
        '["instances", "restart", p.instance]',
        '["instances", "restart", p.instance, "${arg.project}"]',
      ),
    );
    expect(handler.ok).toBe(false);
    const before = derive(
      fixture("zzcliwrite"),
      swap('"--project", args.project])', '"--project", "${arg.project}"])'),
    );
    expect(before.ok).toBe(false);
  });

  it("refuses a bare before-state read of an arg a later read gives a default", () => {
    const raw = fixture("zzcliwrite");
    const tools = (raw["tools"] as Record<string, unknown>[]).map((t) =>
      t["name"] !== "zzcliwrite_delete"
        ? t
        : {
            ...t,
            args: {
              ...(t["args"] as object),
              zone: { type: "string", optional: true, default: "us-east1-b" },
            },
            preState: {
              command: [
                "instances",
                "describe",
                "${arg.instance}",
                "--project",
                "${arg.project}",
                "--zone",
                "${arg.zone}",
                "--fallback-zone",
                "${arg.zone}",
              ],
            },
          },
    );
    const spec = { ...raw, tools };
    roundTrips(spec);
    // `swap` replaces the FIRST read, leaving the later one to supply the default.
    const d = derive(spec, swap('args.zone ?? "us-east1-b"', "args.zone"));
    expect(d.ok).toBe(false);
  });

  it("requires the argv's string[] annotation the emitter writes", () => {
    const d = derive(
      fixture("zzcli"),
      swap('const args: string[] = ["describe-widget"', 'const args = ["describe-widget"'),
    );
    expect(d.ok).toBe(false);
  });

  it("gives delete to a sole cli write when a REST write carries write", () => {
    const raw = fixture("zzcliwrite");
    const spec = {
      ...raw,
      env: [{ vars: ["ZZ_TOKEN"], local: "authHeader", required: true, auth: "bearer" }],
      fetchHelper: { local: "zzPost", base: "https://zz.example.test", headers: "authHeader" },
      tools: [
        ...(raw["tools"] as Record<string, unknown>[]).filter(
          (t) => t["name"] !== "zzcliwrite_restart",
        ),
        {
          name: "zzcliwrite_label",
          description: "Label a project.",
          method: "POST",
          effect: "write",
          path: "/v1/labels",
          mutates: "zzcliwrite.project.label",
          recoverable: true,
          scopeTarget: { kind: "project", arg: "project" },
          args: { project: { type: "string" } },
        },
      ],
    };
    const d = roundTrips(spec);
    if (!d.ok) return;
    const effects = (d.spec["tools"] as { name: string; effect?: string }[]).map((t) => [
      t.name,
      t.effect,
    ]);
    expect(effects).toEqual([
      ["zzcliwrite_list", undefined],
      ["zzcliwrite_delete", "delete"],
      ["zzcliwrite_label", "write"],
    ]);
  });
});
