/** The three conversations: accepted, refused, and no hello at all. */

import { describeToolsList } from "../mcp-frames.ts";
import { spawnConnector } from "./connector-process.ts";
import {
  helloVerdict,
  INIT_ID,
  initializeFrame,
  LIST_ID,
  notHelloVerdict,
  SPLIT_CHAR,
} from "./hello-frames.ts";
import type { HelloParser } from "./sdk-under-test.ts";
import { decoder, encoder, midCharacterOffsets, splitBytesAt } from "./wire-bytes.ts";

/**
 * The exit code a refused handshake must end with. Written here rather than read from the SDK
 * under test, so an SDK that changed `CONTRACT_HANDSHAKE_EXIT` fails this harness instead of
 * moving it: the gateway's side is pinned to the number, not to whatever the connector imports.
 */
export const EXPECTED_REFUSAL_EXIT = 20;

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
