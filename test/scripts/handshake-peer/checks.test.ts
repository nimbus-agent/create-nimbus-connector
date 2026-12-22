/** The accepted, refused and no-hello checks, run against a fake connector process. */

import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  acceptedHandshakeCheck,
  EXPECTED_REFUSAL_EXIT,
  type HelloParser,
  helloVerdict,
  initializeFrame,
  installedSdkVersion,
  loadSdkUnderTest,
  manifestValidatorCheck,
  noHelloCheck,
  notHelloVerdict,
  refusedHandshakeCheck,
  splitOpening,
} from "../../../scripts/_lib/handshake-peer.ts";
import { tempDirs } from "../../support/tmp.ts";
import { enc, HELLO_1 } from "./hello.ts";

export const tmp = tempDirs();
afterAll(tmp.cleanup);

/** A stand-in for the SDK's parseHello, enough to drive helloVerdict. */
const parseHello: HelloParser = (frame) => {
  try {
    const v = JSON.parse(frame) as { nimbus?: unknown; contractVersions?: unknown };
    return v.nimbus === "hello" && Array.isArray(v.contractVersions)
      ? { ok: true, contractVersions: v.contractVersions as string[] }
      : { ok: false };
  } catch {
    return { ok: false };
  }
};

describe("helloVerdict", () => {
  it("accepts the declared hello", () => {
    expect(helloVerdict(HELLO_1, ["1"], parseHello)).toEqual({ ok: true, output: 'hello ["1"]' });
  });

  // JSON.parse tolerates leading whitespace; the gateway does not read past a preceding byte.
  it("refuses a byte before the hello even when it would still parse", () => {
    const got = helloVerdict(` ${HELLO_1}`, ["1"], parseHello);
    expect(got.ok).toBe(false);
    expect(got.output).toContain("does not start");
  });

  it("refuses a first line that is not a hello", () => {
    expect(helloVerdict('{"id":1}', ["1"], parseHello).output).toContain("is not a hello");
  });

  // The stand-in parseHello above ignores unknown members, as the SDK's does. A connector
  // importing that same parser cannot be judged by it alone, so the exact frame is checked too.
  it("refuses a frame parseHello accepts but the exact hello shape does not", () => {
    const frame = '{"nimbus":"hello","contractVersions":["1"],"extra":true}';
    expect(parseHello(frame).ok).toBe(true);
    const got = helloVerdict(frame, ["1"], parseHello);
    expect(got.ok).toBe(false);
    expect(got.output).toContain("is not exactly");
  });

  it("accepts the exact frame whatever its member order", () => {
    const frame = '{"contractVersions":["1"],"nimbus":"hello"}';
    expect(helloVerdict(frame, ["1"], parseHello).ok).toBe(true);
  });

  it("refuses a hello declaring a set other than the spec's", () => {
    const got = helloVerdict('{"nimbus":"hello","contractVersions":["2"]}', ["1"], parseHello);
    expect(got.ok).toBe(false);
    expect(got.output).toContain('spec declares ["1"]');
  });
});

describe("manifestValidatorCheck", () => {
  const manifestText = '{"id":"x"}';
  const seen: unknown[] = [];
  const clean = (m: unknown) => {
    seen.push(m);
    return [];
  };

  it("passes on [] and hands the validator the parsed manifest", () => {
    const got = manifestValidatorCheck({
      registry: false,
      installedVersion: "3.0.0",
      firstRelease: undefined,
      validate: clean,
      manifestText,
    });
    expect(got).toEqual({
      name: "validateManifest(nimbus.extension.json) returns []",
      ok: true,
      output: "[]",
    });
    expect(seen.at(-1)).toEqual({ id: "x" });
  });

  it("fails and prints every violation", () => {
    const got = manifestValidatorCheck({
      registry: false,
      installedVersion: "3.0.0",
      firstRelease: undefined,
      validate: () => [{ rule: "permissions-type" }],
      manifestText,
    });
    expect(got.ok).toBe(false);
    expect(got.output).toContain("permissions-type");
  });

  // Local-checkout mode is the unreleased branch under test: no version gate applies to it.
  it("runs in local mode even when no release carries RFC-0024", () => {
    const got = manifestValidatorCheck({
      registry: false,
      installedVersion: "3.0.0",
      firstRelease: undefined,
      validate: () => ["violation"],
      manifestText,
    });
    expect(got.skipped).toBeUndefined();
    expect(got.ok).toBe(false);
  });

  it("is a named SKIP in registry mode while the installed SDK predates RFC-0024", () => {
    let called = false;
    const got = manifestValidatorCheck({
      registry: true,
      installedVersion: "3.0.0",
      firstRelease: undefined,
      validate: () => {
        called = true;
        return [];
      },
      manifestText,
    });
    expect(got.skipped).toBe(true);
    expect(got.name).toContain("validateManifest");
    expect(got.output).toContain("RFC-0024");
    expect(called).toBe(false);
  });

  it("runs in registry mode once the installed SDK carries it", () => {
    const got = manifestValidatorCheck({
      registry: true,
      installedVersion: "3.2.0",
      firstRelease: "3.1.0",
      validate: () => ["violation"],
      manifestText,
    });
    expect(got.skipped).toBeUndefined();
    expect(got.ok).toBe(false);
  });
});

describe("installedSdkVersion / loadSdkUnderTest", () => {
  /** A package with a fake @nimbus-dev/sdk installed, root and /ipc exports as given. */
  function fakePackage(rootSrc: string, ipcSrc: string, version: unknown = "3.0.0"): string {
    const dir = tmp.make("handshake-peer-pkg-");
    const sdk = join(dir, "node_modules", "@nimbus-dev", "sdk");
    mkdirSync(sdk, { recursive: true });
    writeFileSync(
      join(sdk, "package.json"),
      JSON.stringify({
        name: "@nimbus-dev/sdk",
        version,
        type: "module",
        exports: { ".": "./index.js", "./ipc": "./ipc.js" },
      }),
    );
    writeFileSync(join(sdk, "index.js"), rootSrc);
    writeFileSync(join(sdk, "ipc.js"), ipcSrc);
    return dir;
  }

  it("reads the installed version, and loads both functions from the installed SDK", async () => {
    const dir = fakePackage(
      "export const validateManifest = () => ['from-fake'];",
      "export const parseHello = () => ({ ok: false });",
    );
    expect(installedSdkVersion(dir)).toBe("3.0.0");
    const sdk = await loadSdkUnderTest(dir);
    expect(sdk.validateManifest({})).toEqual(["from-fake"]);
    expect(sdk.parseHello("x")).toEqual({ ok: false });
  });

  it("refuses an installed SDK with no version", () => {
    expect(() => installedSdkVersion(fakePackage("", "", 7))).toThrow(/declares no version/);
  });

  it("refuses an SDK missing either function rather than skipping the check", async () => {
    const dir = fakePackage(
      "export const x = 1;",
      "export const parseHello = () => ({ ok: false });",
    );
    await expect(loadSdkUnderTest(dir)).rejects.toThrow(/exports no validateManifest/);
  });
});

/**
 * A stand-in connector. `mode` is baked into the script; each non-"good" mode is one way a
 * connector gets the handshake wrong, and the check driving it must go red.
 */
function fakeConnector(mode: string): { cwd: string; entry: string } {
  const cwd = tmp.make("handshake-peer-conn-");
  const entry = join(cwd, "server.js");
  writeFileSync(entry, `const mode = ${JSON.stringify(mode)};\n${FAKE_BODY}`);
  return { cwd, entry };
}

const FAKE_BODY = String.raw`
const out = (s) => process.stdout.write(s);
const say = (msg) => out(JSON.stringify(msg) + "\n");

if (mode === "silent") process.exit(0);
if (mode === "banner") out("banner\n");
// "plain" is a connector whose manifest declares no contractVersions: MCP from its first byte.
let helloSeen = mode === "plain";
if (!helloSeen) out(JSON.stringify({ nimbus: "hello", contractVersions: mode === "wrongset" ? ["2"] : ["1"] }) + "\n");

// "lossy" decodes every chunk on its own, the bug a mid-character split exists to catch.
const decoder = new TextDecoder();
const decode = (chunk) => mode === "lossy" ? new TextDecoder().decode(chunk) : decoder.decode(chunk, { stream: true });

let buf = "";
let refused = false;
for await (const chunk of Bun.stdin.stream()) {
  buf += decode(chunk);
  let nl;
  while ((nl = buf.indexOf("\n")) >= 0) {
    let line = buf.slice(0, nl).replace(/\r$/, "");
    buf = buf.slice(nl + 1);
    if (!helloSeen) {
      helloSeen = true;
      if (line.charCodeAt(0) === 0xfeff) line = line.slice(1);
      let ok = false;
      try { ok = JSON.parse(line).contractVersions.includes("1"); } catch {}
      if (!ok) {
        refused = true;
        process.stderr.write("handshake refused: fake\n");
        if (mode === "refuse-hang") continue;
        if (mode === "refuse-talk") continue;
        process.exit(mode === "refuse-wrongcode" ? 1 : 20);
      }
      if (mode === "die-after-hello") process.exit(0);
      continue;
    }
    if (refused && mode !== "refuse-talk") continue;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      if (mode !== "plain") {
        say({ jsonrpc: "2.0", method: "notifications/message", params: {} });
        out("not json noise\n");
      }
      say({ jsonrpc: "2.0", id: msg.id, result: {} });
    } else if (msg.method === "tools/list") {
      if (mode === "list-error") say({ jsonrpc: "2.0", id: msg.id, error: { message: "nope" } });
      else say({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "a_one" }] } });
    }
  }
}
`;

const accept = (mode: string, opening = splitOpening(["1"]), timeoutMs = 5_000) =>
  acceptedHandshakeCheck({
    ...fakeConnector(mode),
    declared: ["1"],
    parseHello,
    opening,
    expectedTools: ["a_one"],
    timeoutMs,
    gapMs: 20,
  });

describe("acceptedHandshakeCheck", () => {
  it("passes a connector that handshakes and then answers MCP across split writes", async () => {
    const got = await accept("good");
    expect(got).toEqual({ ok: true, output: 'hello ["1"]; tools/list returned a_one' });
  });

  it("fails when the tools/list reply misses an expected tool", async () => {
    const got = await acceptedHandshakeCheck({
      ...fakeConnector("good"),
      declared: ["1"],
      parseHello,
      opening: splitOpening(["1"]),
      expectedTools: ["a_one", "a_two"],
      gapMs: 20,
    });
    expect(got.ok).toBe(false);
    expect(got.output).toContain("missing a_two");
  });

  it("fails a hello declaring the wrong set", async () => {
    expect((await accept("wrongset")).ok).toBe(false);
  });

  it.each([
    ["a banner before the hello", "banner", '"banner"'],
    ["a connector that mangles a character split across writes", "lossy", "byte-for-byte"],
    ["a connector that writes nothing", "silent", "wrote no line"],
    ["a connector that exits after the handshake", "die-after-hello", "unanswered"],
    ["a refused request", "list-error", "request refused"],
  ])("fails %s", async (_label, mode, expected) => {
    const got = await accept(mode);
    expect(got.ok).toBe(false);
    expect(got.output).toContain(expected);
  });

  it("fails, naming the deadline, a connector that never answers", async () => {
    const got = await accept("refuse-hang", [enc(`not json\n${initializeFrame()}`)], 1_000);
    expect(got.ok).toBe(false);
    expect(got.output).toContain("did not finish within 1000ms");
  });
});

const refuse = (mode: string, line = "not json\n", timeoutMs = 5_000) =>
  refusedHandshakeCheck({
    ...fakeConnector(mode),
    declared: ["1"],
    parseHello,
    input: enc(`${line}${initializeFrame()}`),
    timeoutMs,
  });

describe("refusedHandshakeCheck", () => {
  it("passes a connector that announces, refuses with exit 20 and says nothing more", async () => {
    const got = await refuse("good", '{"nimbus":"hello","contractVersions":["99"]}\n');
    expect(got.ok).toBe(true);
    expect(got.output).toContain(`exit ${EXPECTED_REFUSAL_EXIT}`);
    expect(got.output).toContain("handshake refused: fake");
  });

  it("fails a connector that refuses with another exit code", async () => {
    const got = await refuse("refuse-wrongcode");
    expect(got.ok).toBe(false);
    expect(got.output).toContain("expected exit 20, got exit 1");
  });

  it("fails a connector that answers MCP after refusing", async () => {
    const got = await refuse("refuse-talk", "not json\n", 1_000);
    expect(got.ok).toBe(false);
    expect(got.output).toContain("bytes after its hello");
  });

  it("fails, rather than hangs, a connector that refuses and never exits", async () => {
    const got = await refuse("refuse-hang", "not json\n", 1_000);
    expect(got.ok).toBe(false);
    expect(got.output).toContain("did not end the process");
  });

  it("fails a connector with no hello, or a wrong first line", async () => {
    expect((await refuse("silent")).output).toContain("wrote no hello");
    expect((await refuse("banner")).ok).toBe(false);
  });
});

describe("notHelloVerdict", () => {
  it("passes the reply to the request the harness sent", () => {
    const got = notHelloVerdict(`{"jsonrpc":"2.0","id":"x","result":{}}`, parseHello, "x");
    expect(got).toEqual({ ok: true, output: "the first stdout line is the initialize reply" });
  });

  // The anti-goal: a hello from a connector whose manifest omits the field.
  it("fails a hello, naming it as one", () => {
    const got = notHelloVerdict(HELLO_1, parseHello, "x");
    expect(got.ok).toBe(false);
    expect(got.output).toContain(
      "declares no contractVersions, but the first stdout line is a hello",
    );
  });

  it("fails any other first line: a banner, or a frame that is not the reply", () => {
    expect(notHelloVerdict("banner", parseHello, "x").output).toContain('not the reply to "x"');
    expect(notHelloVerdict('{"jsonrpc":"2.0","method":"n"}', parseHello, "x").ok).toBe(false);
  });
});

describe("noHelloCheck", () => {
  const run = (mode: string) =>
    noHelloCheck({ ...fakeConnector(mode), parseHello, timeoutMs: 5_000 });

  it("passes a connector that answers initialize on its first line", async () => {
    expect(await run("plain")).toEqual({
      ok: true,
      output: "the first stdout line is the initialize reply",
    });
  });

  it("fails a connector that writes a hello first", async () => {
    const got = await run("good");
    expect(got.ok).toBe(false);
    expect(got.output).toContain("is a hello");
  });

  it("fails a connector that writes nothing", async () => {
    expect((await run("silent")).output).toContain("wrote no line");
  });
});
