/**
 * The gateway's side of the contract-version handshake, spoken to a built standalone connector,
 * and the manifest check against the SDK under test.
 *
 * A standalone spec that declares `contractVersions` emits src/handshake.ts, which writes one
 * NDJSON hello before MCP and reads the gateway's. Nothing in this repository can execute that
 * module except standalone-acceptance, because only there is a real @nimbus-dev/sdk installed —
 * so everything it decides lives here, where a test can drive it against a fake connector, and
 * the harness only wires it to generated packages. Tests never import the harness itself: its
 * main()/runFixture would fall under bunfig.toml's per-file coverage floor, which they cannot
 * clear (see scripts/_lib/mcp-driver.ts's header for the same split).
 *
 * The connector's FIRST stdout line is read raw, never through readJsonLines: that reader skips
 * a non-JSON line, so a banner printed before the hello would be stepped over and the hello found
 * second — a pass for exactly the connector the gateway would refuse. The gateway reads the first
 * line as the hello, so this does too.
 */

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Check } from "./checks.ts";
import { describeToolsList } from "./mcp-frames.ts";

/**
 * The first @nimbus-dev/sdk release whose `validateManifest` accepts the object-form
 * `permissions` (RFC-0024) the generator emits. 3.0.0 predates it and reports every emitted
 * manifest as a violation, so under `--registry` an installed SDK older than this skips the check
 * by name rather than failing it; a local checkout always runs it. The type keeps `undefined` because `validatorCheckMode` still handles "no release
 * yet", the state this was in until 3.1.0; test/scripts/handshake-peer.test.ts pins the value.
 */
export const RFC0024_FIRST_RELEASE: string | undefined = "3.1.0";

/**
 * The exit code a refused handshake must end with. Written here rather than read from the SDK
 * under test, so an SDK that changed `CONTRACT_HANDSHAKE_EXIT` fails this harness instead of
 * moving it: the gateway's side is pinned to the number, not to whatever the connector imports.
 */
export const EXPECTED_REFUSAL_EXIT = 20;

/** What the harness needs of the SDK under test's `parseHello`. */
export type HelloParser = (
  frame: string,
) => { readonly ok: true; readonly contractVersions: readonly string[] } | { readonly ok: false };

/** What the harness needs of the SDK under test's `validateManifest`. */
export type ManifestValidator = (manifest: unknown) => readonly unknown[];

const encoder = new TextEncoder();
/**
 * `ignoreBOM: true` keeps a byte-order mark in the decoded text. A default decoder strips one at
 * the start of its input, and a BOM the connector wrote before its hello is a preceding byte —
 * exactly what the first-line check exists to see.
 */
const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

export function concatBytes(...parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/**
 * The bytes before the first LF, decoded with any BOM and CR kept, and every byte after it.
 * `undefined` while no LF has arrived, so a caller reads more and asks again.
 */
export function firstRawLine(bytes: Uint8Array): { line: string; rest: Uint8Array } | undefined {
  const lf = bytes.indexOf(0x0a);
  if (lf < 0) return undefined;
  return { line: decoder.decode(bytes.subarray(0, lf)), rest: bytes.subarray(lf + 1) };
}

const SEMVER = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/;

/**
 * Whether `--registry` can run the manifest check against the installed SDK.
 *
 * A skip exits 0, so a version this cannot read is refused rather than skipped on: an
 * unparseable version quietly skipping is a gate that stops gating without saying so.
 */
export function validatorCheckMode(
  installedVersion: string,
  firstRelease: string | undefined,
): { mode: "run" } | { mode: "skip"; reason: string } {
  if (!SEMVER.test(installedVersion)) {
    throw new Error(
      `installed @nimbus-dev/sdk version "${installedVersion}" is not a semver version`,
    );
  }
  if (firstRelease === undefined) {
    return {
      mode: "skip",
      reason:
        `@nimbus-dev/sdk ${installedVersion} is installed, and no released version carries ` +
        "RFC-0024's object-form permissions yet, so its validateManifest would reject every " +
        "emitted manifest. Nothing is verified about the manifest here. Run the harness against " +
        "a local SDK checkout of that branch to cover it, and set RFC0024_FIRST_RELEASE in " +
        "scripts/_lib/handshake-peer.ts when the release ships.",
    };
  }
  if (Bun.semver.order(installedVersion, firstRelease) < 0) {
    return {
      mode: "skip",
      reason:
        `@nimbus-dev/sdk ${installedVersion} is installed, older than ${firstRelease}, the first ` +
        "release that accepts RFC-0024's object-form permissions. Nothing is verified about the " +
        "manifest here.",
    };
  }
  return { mode: "run" };
}

/**
 * The manifest check: the SDK under test's `validateManifest` on an emitted
 * nimbus.extension.json must return `[]`. In `--registry` mode it goes through
 * validatorCheckMode, and a skip is a named SKIP — standaloneReport then withholds the sentence a
 * fully-verified run prints.
 */
export function manifestValidatorCheck(opts: {
  registry: boolean;
  installedVersion: string;
  firstRelease: string | undefined;
  validate: ManifestValidator;
  manifestText: string;
}): Check {
  const name = "validateManifest(nimbus.extension.json) returns []";
  if (opts.registry) {
    const mode = validatorCheckMode(opts.installedVersion, opts.firstRelease);
    if (mode.mode === "skip") return { name, ok: true, skipped: true, output: mode.reason };
  }
  const violations = opts.validate(JSON.parse(opts.manifestText));
  return {
    name,
    ok: violations.length === 0,
    output: violations.length === 0 ? "[]" : JSON.stringify(violations, undefined, 2),
  };
}

/** The version of the @nimbus-dev/sdk installed in a generated package. */
export function installedSdkVersion(pkgDir: string): string {
  const pkg = JSON.parse(
    readFileSync(join(pkgDir, "node_modules", "@nimbus-dev", "sdk", "package.json"), "utf8"),
  ) as { version?: unknown };
  if (typeof pkg.version !== "string") {
    throw new TypeError(`${pkgDir}'s installed @nimbus-dev/sdk declares no version`);
  }
  return pkg.version;
}

/**
 * `validateManifest` (root export) and `parseHello` (`/ipc`) from the SDK installed in a
 * generated package — resolved from that package exactly as its own code resolves them, so they
 * are the SDK under test in both modes, never a copy this repository carries.
 */
export async function loadSdkUnderTest(
  pkgDir: string,
): Promise<{ validateManifest: ManifestValidator; parseHello: HelloParser }> {
  const root = (await import(Bun.resolveSync("@nimbus-dev/sdk", pkgDir))) as {
    validateManifest?: unknown;
  };
  const ipc = (await import(Bun.resolveSync("@nimbus-dev/sdk/ipc", pkgDir))) as {
    parseHello?: unknown;
  };
  if (typeof root.validateManifest !== "function" || typeof ipc.parseHello !== "function") {
    throw new TypeError(
      `the @nimbus-dev/sdk installed in ${pkgDir} exports no validateManifest (root) or no ` +
        "parseHello (/ipc)",
    );
  }
  return {
    validateManifest: root.validateManifest as ManifestValidator,
    parseHello: ipc.parseHello as HelloParser,
  };
}

/** A hello as the gateway writes it, LF-terminated. */
export function gatewayHello(versions: readonly string[]): string {
  return `${JSON.stringify({ nimbus: "hello", contractVersions: versions })}\n`;
}

/**
 * The byte offset one byte INTO each occurrence of a multi-byte character, in UTF-8. A split
 * there leaves each chunk holding part of one character, which a reader that decodes chunk by
 * chunk turns into replacement characters.
 */
export function midCharacterOffsets(text: string, char: string): number[] {
  if (encoder.encode(char).length < 2) {
    throw new Error(`"${char}" is a single byte in UTF-8; there is no middle to split it at`);
  }
  const offsets: number[] = [];
  for (let at = text.indexOf(char); at >= 0; at = text.indexOf(char, at + char.length)) {
    offsets.push(encoder.encode(text.slice(0, at)).length + 1);
  }
  return offsets;
}

/** `bytes` cut at each offset, in order; the chunks concatenate back to `bytes`. */
export function splitBytesAt(bytes: Uint8Array, offsets: readonly number[]): Uint8Array[] {
  const chunks: Uint8Array[] = [];
  let from = 0;
  for (const to of offsets) {
    chunks.push(bytes.subarray(from, to));
    from = to;
  }
  chunks.push(bytes.subarray(from));
  return chunks;
}

/**
 * The character every split lands inside. Three bytes in UTF-8, so a split one byte in leaves
 * two bytes for the later write.
 */
export const SPLIT_CHAR = "\u2603";

/**
 * The request ids are strings carrying SPLIT_CHAR, and each frame's id is cut mid-character.
 * That is what makes a mangled character observable: the server echoes the id, and a reader that
 * decoded a half character into U+FFFD would still parse the frame and answer — under an id that
 * no longer matches. A split inside `clientInfo.name` alone could never fail, since nothing
 * echoes the name.
 */
export const INIT_ID = `init-${SPLIT_CHAR}`;
export const LIST_ID = `list-${SPLIT_CHAR}`;

/**
 * An MCP `initialize` request, LF-terminated. `clientInfo.name` carries SPLIT_CHAR and comes
 * before the id, so the frame holds two occurrences to split at: the name's, and the id's.
 */
export function initializeFrame(): string {
  return `${JSON.stringify({
    jsonrpc: "2.0",
    method: "initialize",
    params: {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: `standalone-acceptance ${SPLIT_CHAR}`, version: "0.0.0" },
    },
    id: INIT_ID,
  })}\n`;
}

/**
 * The happy path's writes: the gateway hello and the first part of `initialize`, cut inside the
 * `clientInfo.name` character, in ONE write — the gateway announces unprompted, so its hello and
 * its first request commonly share a read, and the connector must hand the half-read frame on to
 * MCP. Then the rest, cut again inside the id's character, in two later writes.
 */
export function splitOpening(declared: readonly string[]): Uint8Array[] {
  const frame = initializeFrame();
  const [head = new Uint8Array(0), ...tail] = splitBytesAt(
    encoder.encode(frame),
    midCharacterOffsets(frame, SPLIT_CHAR),
  );
  return [concatBytes(encoder.encode(gatewayHello(declared)), head), ...tail];
}

/** Whether the connector's first stdout line is its hello, with nothing before it. */
export function helloVerdict(
  line: string,
  declared: readonly string[],
  parseHello: HelloParser,
): { ok: boolean; output: string } {
  // JSON.parse, and so parseHello, accepts leading whitespace. The gateway reads the first byte
  // as the start of the hello, so a byte before the `{` is refused here even when it would parse.
  if (!line.startsWith("{")) {
    return {
      ok: false,
      output: `the first stdout line does not start with the hello's "{": ${JSON.stringify(line)}`,
    };
  }
  const parsed = parseHello(line);
  if (!parsed.ok) {
    return { ok: false, output: `the first stdout line is not a hello: ${JSON.stringify(line)}` };
  }
  if (JSON.stringify(parsed.contractVersions) !== JSON.stringify(declared)) {
    return {
      ok: false,
      output:
        `the connector's hello declares ${JSON.stringify(parsed.contractVersions)}, but the ` +
        `spec declares ${JSON.stringify(declared)}`,
    };
  }
  // Independent of the SDK under test: the connector imports the same parseHello this harness
  // uses, so a parseHello grown lenient would pass a connector emitting the same lenient frame.
  // The exact frame the protocol specifies is checked here instead, with no extra member.
  const expected = { nimbus: "hello", contractVersions: [...declared] };
  if (!Bun.deepEquals(JSON.parse(line), expected, true)) {
    return {
      ok: false,
      output: `the connector's hello is not exactly ${JSON.stringify(expected)}: ${JSON.stringify(line)}`,
    };
  }
  return { ok: true, output: `hello ${JSON.stringify(parsed.contractVersions)}` };
}

/**
 * Whether a connector that declares NO contractVersions kept its first stdout line for MCP: it
 * must be the reply to the request the harness sent, and must not be a hello.
 *
 * The gateway performs the exchange only with an extension whose manifest declares the field, so
 * for every other connector the first line it reads is MCP. A hello there is a stray line in the
 * MCP stream — and readJsonLines would step over it (a hello is valid JSON with no id), which is
 * why this reads the first line raw, as the declaring path does.
 */
export function notHelloVerdict(
  line: string,
  parseHello: HelloParser,
  expectedId: unknown,
): { ok: boolean; output: string } {
  if (parseHello(line).ok) {
    return {
      ok: false,
      output: `the manifest declares no contractVersions, but the first stdout line is a hello: ${JSON.stringify(line)}`,
    };
  }
  let id: unknown;
  try {
    id = (JSON.parse(line) as { id?: unknown }).id;
  } catch {
    id = undefined;
  }
  if (id !== expectedId) {
    return {
      ok: false,
      output: `the first stdout line is not the reply to ${JSON.stringify(expectedId)}: ${JSON.stringify(line)}`,
    };
  }
  return { ok: true, output: "the first stdout line is the initialize reply" };
}

/** A connector's stdout as bytes: raw lines on demand, and everything left at end of stream. */
class StdoutBytes {
  private buffered: Uint8Array = new Uint8Array(0);
  private readonly chunks: AsyncIterator<Uint8Array>;

  constructor(stream: ReadableStream<Uint8Array>) {
    // preventCancel, as in scripts/_lib/stdio-rpc.ts: leaving early must not tear stdout down.
    this.chunks = stream.values({ preventCancel: true })[Symbol.asyncIterator]();
  }

  private async more(): Promise<boolean> {
    const next = await this.chunks.next();
    if (next.done === true) return false;
    this.buffered = concatBytes(this.buffered, next.value);
    return true;
  }

  /** The next raw line, or undefined when stdout ended first. */
  async line(): Promise<string | undefined> {
    for (;;) {
      const got = firstRawLine(this.buffered);
      if (got !== undefined) {
        this.buffered = got.rest;
        return got.line;
      }
      if (!(await this.more())) return undefined;
    }
  }

  /** Every byte after what was read as lines, up to the end of the stream. */
  async rest(): Promise<Uint8Array> {
    let more = await this.more();
    while (more) more = await this.more(); // NOSONAR S9382: the stream is read to its end in order; each read resumes after the last
    return this.buffered;
  }
}

type Connector = {
  proc: Bun.Subprocess<"pipe", "pipe", "pipe">;
  out: StdoutBytes;
  write(bytes: Uint8Array): Promise<void>;
  timedOut(): boolean;
  /** Clear the timer, kill the process, and wait for it — the caller's rmSync races it otherwise. */
  end(): Promise<void>;
  /** Exit code (null when killed), stderr and whether the timeout fired, for a failure message. */
  describeExit(): Promise<string>;
};

/**
 * Spawn `bun <entry>` with a hard deadline. Every check here must FAIL on a hang rather than hang
 * the harness: a connector that refuses and never releases stdin is a real defect (the gateway's
 * spawn would never end), and only a deadline makes it reportable.
 */
function spawnConnector(cwd: string, entry: string, timeoutMs: number): Connector {
  const proc = Bun.spawn(["bun", entry], { cwd, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  let fired = false;
  const timer = setTimeout(() => {
    fired = true;
    proc.kill();
  }, timeoutMs);
  return {
    proc,
    out: new StdoutBytes(proc.stdout),
    // A write the pipe refuses (the connector already exited) ends the conversation by killing
    // the process, as scripts/_lib/mcp-driver.ts's sendFrame does; the caller reports what it saw.
    async write(bytes) {
      try {
        await proc.stdin.write(bytes);
        await proc.stdin.flush();
      } catch {
        proc.kill();
      }
    },
    timedOut: () => fired,
    async end() {
      clearTimeout(timer);
      proc.kill();
      await proc.exited;
    },
    async describeExit() {
      const code = await proc.exited;
      const stderr = (await new Response(proc.stderr).text()).trim();
      const why = fired ? `it did not finish within ${timeoutMs}ms and was killed` : `exit ${code}`;
      return stderr === "" ? why : `${why}\n${stderr}`;
    },
  };
}

type Reply =
  | { kind: "skip" }
  | { kind: "fail"; output: string }
  | { kind: "result"; result: { tools?: Array<{ name?: string }> } };

/**
 * One stdout line read while the request `awaiting` names is outstanding. Non-JSON noise, and
 * notifications or server requests, are skipped: after the hello they are untidy, not a protocol
 * error — as readJsonLines treats them.
 */
function classifyReply(raw: string, awaiting: string): Reply {
  let msg: { id?: unknown; method?: unknown; result?: { tools?: Array<{ name?: string }> } };
  try {
    msg = JSON.parse(raw);
  } catch {
    return { kind: "skip" };
  }
  if (msg.method !== undefined || !("id" in msg)) return { kind: "skip" };
  if (msg.id !== awaiting) {
    return {
      kind: "fail",
      output:
        `a reply arrived under id ${JSON.stringify(msg.id)} while ${JSON.stringify(awaiting)} ` +
        "was outstanding — a request split across writes did not reach MCP byte-for-byte: " +
        raw,
    };
  }
  if (msg.result === undefined) return { kind: "fail", output: `request refused: ${raw}` };
  return { kind: "result", result: msg.result };
}

/**
 * `notifications/initialized`, then `tools/list` cut mid-character into separate writes. Each
 * write is awaited in turn on purpose: the cut only tests reassembly if the chunks reach the
 * connector as distinct reads, in order.
 */
async function writeToolsList(
  write: (bytes: Uint8Array) => Promise<void>,
  gapMs: number,
): Promise<void> {
  await write(
    encoder.encode(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" })}\n`),
  );
  const list = `${JSON.stringify({ jsonrpc: "2.0", method: "tools/list", id: LIST_ID })}\n`;
  for (const chunk of splitBytesAt(encoder.encode(list), midCharacterOffsets(list, SPLIT_CHAR))) {
    await write(chunk); // NOSONAR S9382: chunk order and the gap between writes are what the check proves
    await Bun.sleep(gapMs); // NOSONAR S9382: the gap between chunked writes is what the check proves
  }
}

/**
 * An accepted handshake that goes on into MCP: the opening writes, the connector's hello as its
 * first raw line, then `initialize` and `tools/list` answered under their exact ids.
 *
 * `opening[0]` is written at once — the connector announces before it reads, so the order does
 * not matter — and each later chunk after the hello has arrived and `gapMs` has passed, so it
 * reaches the connector as a separate read rather than coalesced with the first.
 */
export async function acceptedHandshakeCheck(opts: {
  cwd: string;
  entry: string;
  declared: readonly string[];
  parseHello: HelloParser;
  opening: readonly Uint8Array[];
  expectedTools: readonly string[];
  timeoutMs?: number;
  gapMs?: number;
}): Promise<{ ok: boolean; output: string }> {
  const gapMs = opts.gapMs ?? 50;
  const c = spawnConnector(opts.cwd, opts.entry, opts.timeoutMs ?? 15_000);
  try {
    const [first, ...later] = opts.opening;
    if (first !== undefined) await c.write(first);

    const line = await c.out.line();
    if (line === undefined) {
      return { ok: false, output: `the connector wrote no line. ${await c.describeExit()}` };
    }
    const hello = helloVerdict(line, opts.declared, opts.parseHello);
    if (!hello.ok) return hello;

    for (const chunk of later) {
      await Bun.sleep(gapMs); // NOSONAR S9382: the gap between chunked writes is what the check proves
      await c.write(chunk); // NOSONAR S9382: chunk order is what the check proves
    }

    let awaiting = INIT_ID;
    for (;;) {
      const raw = await c.out.line(); // NOSONAR S9382: the conversation reads one reply line at a time, in the order the connector writes them
      if (raw === undefined) break;
      const reply = classifyReply(raw, awaiting);
      if (reply.kind === "skip") continue;
      if (reply.kind === "fail") return { ok: false, output: reply.output };
      if (awaiting === LIST_ID) {
        const verdict = describeToolsList(reply.result.tools, opts.expectedTools);
        return { ok: verdict.ok, output: `${hello.output}; ${verdict.output}` };
      }
      awaiting = LIST_ID;
      await writeToolsList(c.write, gapMs); // NOSONAR S9382: tools/list is sent only after the initialize reply, in conversation order
    }
    return {
      ok: false,
      output: `stdout ended while ${JSON.stringify(awaiting)} was unanswered. ${await c.describeExit()}`,
    };
  } finally {
    await c.end();
  }
}

/**
 * A refused handshake: the connector still announces first, then exits with
 * EXPECTED_REFUSAL_EXIT on its own and writes nothing after its hello.
 *
 * `input` carries the offending hello AND a complete `initialize` behind it, in one write, so
 * "MCP never answers" is a claim about a request the connector actually had in hand. stdin is
 * left open: closing it would end a connector that never released stdin, and hide the hang this
 * check exists to catch.
 */
export async function refusedHandshakeCheck(opts: {
  cwd: string;
  entry: string;
  declared: readonly string[];
  parseHello: HelloParser;
  input: Uint8Array;
  timeoutMs?: number;
}): Promise<{ ok: boolean; output: string }> {
  const c = spawnConnector(opts.cwd, opts.entry, opts.timeoutMs ?? 15_000);
  try {
    await c.write(opts.input);
    const line = await c.out.line();
    if (line === undefined) {
      return { ok: false, output: `the connector wrote no hello. ${await c.describeExit()}` };
    }
    const hello = helloVerdict(line, opts.declared, opts.parseHello);
    if (!hello.ok) return hello;

    const after = await c.out.rest();
    const exit = await c.describeExit();
    // Every fault is named, not only the first: a connector that answers MCP after refusing
    // usually also never exits, and the report should say both.
    const faults: string[] = [];
    if (after.length > 0) {
      faults.push(
        `the connector wrote ${after.length} bytes after its hello: ${JSON.stringify(decoder.decode(after))}`,
      );
    }
    if (c.timedOut()) faults.push(`a refused handshake did not end the process: ${exit}`);
    else if (c.proc.exitCode !== EXPECTED_REFUSAL_EXIT) {
      faults.push(`expected exit ${EXPECTED_REFUSAL_EXIT}, got ${exit}`);
    }
    if (faults.length > 0) return { ok: false, output: faults.join("\n") };
    return { ok: true, output: `${hello.output}; ${exit}` };
  } finally {
    await c.end();
  }
}

/**
 * A connector that declares no contractVersions, sent a plain `initialize` as its first input:
 * its first raw stdout line must be the reply (notHelloVerdict).
 */
export async function noHelloCheck(opts: {
  cwd: string;
  entry: string;
  parseHello: HelloParser;
  timeoutMs?: number;
}): Promise<{ ok: boolean; output: string }> {
  const c = spawnConnector(opts.cwd, opts.entry, opts.timeoutMs ?? 15_000);
  try {
    await c.write(encoder.encode(initializeFrame()));
    const line = await c.out.line();
    if (line === undefined) {
      return { ok: false, output: `the connector wrote no line. ${await c.describeExit()}` };
    }
    return notHelloVerdict(line, opts.parseHello, INIT_ID);
  } finally {
    await c.end();
  }
}
