import { beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initParser } from "../../src/derive/ast.ts";
import { type Derivation, deriveSpec } from "../../src/derive/index.ts";
import { assembleCliBlock } from "../../src/derive/server/cli.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import { parseSpec } from "../../src/spec.ts";
import { displayPath } from "../../src/types.ts";

/**
 * Refusals and recoveries of the deriver that no other file reaches: each case changes ONE part of
 * a generated module (or one fact handed to `assembleCliBlock`) and asserts the outcome by name,
 * for the reason test/derive/cli.test.ts gives — a refusal no test reaches is a check nobody knows
 * still fires. Kept apart from those files so each stays about one subject.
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
  return new Map(formatAll(generate(parseSpec(raw))).map((f) => [displayPath(f.path), f.content]));
}

function deriveFiles(files: Map<string, string>, readme?: string): Derivation {
  return deriveSpec({
    server: files.get("src/server.ts")!,
    manifest: files.get("nimbus.extension.json")!,
    tools: files.get("src/tools.ts")!,
    readme: readme ?? files.get("README.md"),
  });
}

/** Derive from `raw`'s output with `edit` applied to `src/tools.ts`; the edit must change it. */
function derive(raw: unknown, edit: (tools: string) => string): Derivation {
  const files = emit(raw);
  const before = files.get("src/tools.ts")!;
  const after = edit(before);
  expect(after).not.toBe(before);
  files.set("src/tools.ts", after);
  return deriveFiles(files);
}

function kinds(d: Derivation): string[] {
  return d.ok ? [] : d.blockers.map((b) => b.kind);
}

describe("a cli runner's environment and read tail", () => {
  it("refuses a runner whose env is neither the AWS builder nor gcloud's", () => {
    const d = derive(fixture("zzcli"), (t) => t.replace("env: awsCliEnv,", "env: otherEnv,"));
    expect(kinds(d)).toContain("const-call:createCliJsonRunner");
  });

  it("refuses a write that passes an env builder the emitter never writes", () => {
    const d = derive(fixture("zzcliwrite"), (t) => t.replaceAll("gcloudEnv());", "otherEnv());"));
    expect(d.ok).toBe(false);
    expect(kinds(d)).toContain("call:registerWriteTool");
  });

  it("refuses a read that hands its runner more than the argv", () => {
    const d = derive(fixture("zzcli"), (t) =>
      t.replace(
        "return jsonResult(await zzctl(args));\n  });\n}",
        "return jsonResult(await zzctl(args, args));\n  });\n}",
      ),
    );
    expect(kinds(d)).toContain("call:reg");
  });
});

describe("assembleCliBlock", () => {
  const read = { runner: "zzctl", guard: undefined, write: undefined };
  const runner = {
    local: "zzctl",
    label: "ZZ",
    empty: "object" as const,
    env: "process" as const,
    command: ["zzctl"],
    suffix: [],
    projectArgs: undefined,
  };

  it("refuses a read through a runner the module does not declare", () => {
    const out = assembleCliBlock({
      runner: undefined,
      awsEnv: false,
      evidence: [read] as never,
      preStateReads: false,
    });
    expect(out).toEqual({
      refused: "cli:runner-mismatch",
      detail: "a cli tool reads through a runner this module does not declare",
    });
  });

  it("refuses a declared runner that no tool reads", () => {
    const out = assembleCliBlock({
      runner: runner as never,
      awsEnv: false,
      evidence: [],
      preStateReads: false,
    });
    expect(out).toEqual({
      refused: "cli:runner-mismatch",
      detail: "this module declares a cli runner no tool reads",
    });
  });

  it("refuses when no cli tool supplies a command at all", () => {
    const out = assembleCliBlock({
      runner: undefined,
      awsEnv: false,
      evidence: [],
      preStateReads: false,
    });
    expect(out).toEqual({ refused: "cli:no-command", detail: "no cli tool was recognized" });
  });
});

describe("an AWS env builder with nothing to serve", () => {
  it("refuses a REST connector that declares one, as a cli runner no tool reads", () => {
    const aws = emit(fixture("zzcli"))
      .get("src/tools.ts")!
      .match(/function awsCliEnv\(\)[\s\S]*?\n}\n/)![0];
    const d = derive(fixture("zzquery"), (t) =>
      t.replace(/\nexport const /, `\n${aws}\nexport const `),
    );
    expect(d.ok).toBe(false);
    if (!d.ok) {
      expect(d.blockers).toEqual([
        expect.objectContaining({
          kind: "cli:runner-mismatch",
          detail: "this module declares a cli runner no tool reads",
        }),
      ]);
    }
  });
});

describe("the fetch helper's form is the spec's to decide", () => {
  it("refuses a module on the shared JSON client whose spec would select the hand-written one", () => {
    // An absolute path is something the shared client would prefix with its base a second time,
    // so the spec this module derives to re-emits the hand-written helpers — not this module.
    const d = derive(fixture("zzwriteonly"), (t) =>
      t.replace('"/v1/items"', '"https://elsewhere.test/v1/items"'),
    );
    expect(kinds(d)).toEqual(["fetch-helper:json-api-mismatch"]);
  });
});

describe("a hand-written helper's query guards", () => {
  /** zzcond with `fetchHelper.handWritten`, so its guards' queries are `new URL(...)` runs. */
  function handWrittenCond(): Record<string, unknown> {
    const spec = fixture("zzcond");
    spec["fetchHelper"] = { ...(spec["fetchHelper"] as object), handWritten: true };
    return spec;
  }

  it("round-trips a ladder whose guard carries its own query", () => {
    const files = emit(handWrittenCond());
    const d = deriveFiles(files);
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    expect(emit(d.spec)).toEqual(files);
  });

  it("round-trips a ladder that mixes a plain guard with a query guard", () => {
    const spec = handWrittenCond();
    const tools = spec["tools"] as Record<string, unknown>[];
    tools[1] = {
      ...tools[1],
      pathWhen: [{ absent: "owner", path: "/builds" }, ...(tools[1]!["pathWhen"] as unknown[])],
      args: {
        ...(tools[1]!["args"] as Record<string, unknown>),
        owner: { type: "string", optional: true },
      },
    };
    const files = emit(spec);
    const d = deriveFiles(files);
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    expect(emit(d.spec)).toEqual(files);
  });
});

describe("the README's heading", () => {
  it("is adopted as the title, right after name, when the spec states none", () => {
    const raw = fixture("zzreadonly");
    raw["name"] = "zz-readonly";
    (raw["env"] as { vars: string[] }[])[0]!.vars = ["ZZ_READONLY_TOKEN"];
    delete raw["title"];
    const files = emit(raw);
    const readme = files.get("README.md")!;
    expect(readme).toStartWith("# Zz-readonly Connector\n");
    // Same identifier once stripped ("Zzreadonly"), so every emitted name is unchanged by it.
    const d = deriveFiles(
      files,
      readme.replace("# Zz-readonly Connector", "# Zz readonly Connector"),
    );
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    expect(Object.keys(d.spec).slice(0, 2)).toEqual(["name", "title"]);
    expect(d.spec["title"]).toBe("Zz readonly");
  });
});
