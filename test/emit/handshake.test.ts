import { beforeAll, describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { emitHandshake, renderHandshakeSource } from "../../src/emit/handshake.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import { type ConnectorSpec, parseSpec } from "../../src/spec.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

function fixture(name: string): ConnectorSpec {
  return parseSpec(JSON.parse(readFileSync(join(FIXTURES, `${name}.spec.json`), "utf8")));
}

/** One fixture per style, each a standalone-capable spec. */
const BY_STYLE = {
  "hand-rolled": "zzstandalonehand",
  "rest-kit": "zzstandalone",
  "read-only-kit": "zzreadonly",
} as const;

function declaring(name: string): ConnectorSpec {
  return { ...fixture(name), contractVersions: ["1"] };
}

function serverTs(spec: ConnectorSpec): string {
  return generate(spec, { target: "standalone" }).find((f) => f.path.join("/") === "src/server.ts")!
    .content;
}

describe("emitHandshake", () => {
  it("emits nothing for a spec that does not declare contractVersions", () => {
    expect(emitHandshake(fixture("zzreadonly"), "standalone")).toBeUndefined();
  });

  it("emits nothing for the servers target, which refuses the field in generate()", () => {
    expect(emitHandshake(declaring("zzreadonly"), "servers")).toBeUndefined();
  });

  it("emits src/handshake.ts for a declaring standalone spec", () => {
    const file = emitHandshake(declaring("zzreadonly"), "standalone")!;
    expect(file.path).toEqual(["src", "handshake.ts"]);
    expect(file.content).toContain("performHandshake(");
    expect(file.content).toContain("process.exitCode = CONTRACT_HANDSHAKE_EXIT");
    expect(file.content).toContain('["1"]');
    expect(file.content).toContain(
      "export async function openMcpInput(): Promise<Readable | undefined>",
    );
    // process.exit() can truncate the hello already written to a piped stdout.
    expect(file.content).not.toContain("process.exit(");
  });

  it("declares exactly the versions it is given, in order", () => {
    const source = renderHandshakeSource(["2", "1"]);
    expect(source).toContain('["2","1"]');
    expect(source).toContain("handshake refused: ${refusal.replace(");
  });

  it("treats a handshake that throws as a refusal, with the refusal's exit code", () => {
    const source = renderHandshakeSource(["1"]);
    // The catch wraps performHandshake and feeds the one refusal path, so a reader that throws on
    // an oversized pre-hello line exits CONTRACT_HANDSHAKE_EXIT rather than rejecting server.ts.
    const tryAt = source.indexOf("try {");
    const callAt = source.indexOf("await performHandshake(");
    const catchAt = source.indexOf("} catch (error) {");
    const exitAt = source.indexOf("process.exitCode = CONTRACT_HANDSHAKE_EXIT");
    expect(tryAt).toBeGreaterThan(-1);
    expect(tryAt).toBeLessThan(callAt);
    expect(callAt).toBeLessThan(catchAt);
    expect(catchAt).toBeLessThan(exitAt);
    // The catch must feed the refusal path, not merely contain the message expression: a catch
    // that computed it and dropped it would swallow the error and fall through into MCP.
    const catchBody = source.slice(catchAt, source.indexOf("\n  }\n", catchAt));
    expect(catchBody).toMatch(
      /\n\s*refusal = error instanceof Error [^\n]*error\.message : "error";/,
    );
    expect(source.indexOf("if (refusal !== undefined) {")).toBeGreaterThan(catchAt);
    // One assignment of the exit code: the throw and the refusal share it.
    expect(source.split("process.exitCode =")).toHaveLength(2);
  });

  it("releases stdin in a finally, however the replay ends", () => {
    const source = renderHandshakeSource(["1"]);
    const replay = source.slice(source.indexOf("async function* frames()"));
    expect(replay).toMatch(
      /\} finally \{\n\s*\/\/[^\n]*\n(?:\s*\/\/[^\n]*\n)*\s*await chunks\.return\?\.\(\);/,
    );
    expect(replay.indexOf("reader.push(")).toBeLessThan(replay.indexOf("} finally {"));
    expect(replay.indexOf("reader.flushFrames()")).toBeLessThan(replay.indexOf("} finally {"));
  });

  it("is part of generate()'s standalone output only when declared", () => {
    const paths = (s: ConnectorSpec): string[] =>
      generate(s, { target: "standalone" }).map((f) => f.path.join("/"));
    expect(paths(declaring("zzreadonly"))).toContain("src/handshake.ts");
    expect(paths(fixture("zzreadonly"))).not.toContain("src/handshake.ts");
  });
});

describe("src/server.ts connects through the handshake's stream", () => {
  for (const [style, name] of Object.entries(BY_STYLE)) {
    it(`${style}: awaits openMcpInput and hands its stream to the transport`, () => {
      const spec = declaring(name);
      expect(spec.style).toBe(style as ConnectorSpec["style"]);
      const out = serverTs(spec);
      expect(out).toContain('import { openMcpInput } from "./handshake.js";');
      expect(out).toContain("const input = await openMcpInput();");
      expect(out).toContain("if (input !== undefined) {");
      expect(out).toContain("new StdioServerTransport(input, process.stdout)");
      expect(out).not.toContain("new StdioServerTransport()");
    });
  }

  it("puts ./handshake.js and ./search-filter.js in one sorted relative-import block", () => {
    const out = serverTs(declaring("zzsearch"));
    expect(out).toMatch(
      /\n\nimport \{ openMcpInput \} from "\.\/handshake\.js";\nimport \{ [^}]+ \} from "\.\/search-filter\.js";\n/,
    );
  });
});

describe("a spec that does not declare contractVersions is untouched", () => {
  beforeAll(initFormatter);

  const specs = readdirSync(FIXTURES)
    .filter((f) => f.endsWith(".spec.json"))
    .map((f) => [f, parseSpec(JSON.parse(readFileSync(join(FIXTURES, f), "utf8")))] as const)
    .filter(([, s]) => s.contractVersions === undefined && s.cli === undefined);

  it("covers the fixture corpus", () => {
    expect(specs.length).toBeGreaterThan(20);
  });

  for (const [file, spec] of specs) {
    it(`${file}: no handshake.ts, no openMcpInput, the bare transport`, () => {
      const files = formatAll(generate(spec, { target: "standalone" }));
      expect(files.map((f) => f.path.join("/"))).not.toContain("src/handshake.ts");
      const server = files.find((f) => f.path.join("/") === "src/server.ts")!.content;
      expect(server).not.toContain("openMcpInput");
      expect(server).not.toContain("./handshake.js");
      expect(server).toContain("new StdioServerTransport();");
    });
  }
});
