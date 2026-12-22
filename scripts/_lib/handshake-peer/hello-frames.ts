/** The frames the gateway side sends, and what a connector's first line is judged as. */

import type { HelloParser } from "./sdk-under-test.ts";
import { concatBytes, encoder, midCharacterOffsets, splitBytesAt } from "./wire-bytes.ts";

/** A hello as the gateway writes it, LF-terminated. */
export function gatewayHello(versions: readonly string[]): string {
  return `${JSON.stringify({ nimbus: "hello", contractVersions: versions })}\n`;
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
