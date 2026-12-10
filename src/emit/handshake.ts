import type { ConnectorSpec } from "../spec.ts";
import type { GeneratedFile } from "../types.ts";
import type { GenerateTarget } from "./index.ts";

/**
 * `src/handshake.ts`, the contract-version handshake a standalone connector performs before MCP.
 *
 * Emitted only for a standalone spec that declares `contractVersions`: the gateway performs the
 * exchange exactly with the extensions whose manifest declares the field, so a connector that does
 * not declare it must not write a hello either — its first stdout byte has to be MCP. The servers
 * target never reaches this (generate() refuses the field there), and the `target` parameter keeps
 * that true for a caller that skips generate().
 */
export function emitHandshake(
  spec: ConnectorSpec,
  target: GenerateTarget,
): GeneratedFile | undefined {
  if (target !== "standalone" || spec.contractVersions === undefined) return undefined;
  return { path: ["src", "handshake.ts"], content: renderHandshakeSource(spec.contractVersions) };
}

/**
 * The module's source, for a given declared set. UNFORMATTED: formatAll() reflows it.
 *
 * Written for this repository against the SDK's public `@nimbus-dev/sdk/ipc` surface
 * (`performHandshake`, `NdjsonLineReader`), following the shape the SDK's own TypeScript template
 * uses — not its text. Each decision below is one that loses bytes or hangs the process if made
 * the other way:
 *
 * - **One iterator over stdin, for the whole process.** The handshake reads through it, and the
 *   stream handed to MCP keeps reading through the SAME one. A second iterator (or handing
 *   `process.stdin` itself to the transport) would race the first for chunks.
 * - **A reader the caller owns.** The gateway announces unprompted, so its hello and its first
 *   MCP request commonly share a chunk. `performHandshake` returns the complete frames past the
 *   hello as `pending`; a frame it left half-read stays buffered in the reader passed to it. Both
 *   must reach MCP, so the replay yields `pending`, then keeps pushing chunks through that reader,
 *   and drains it with `flushFrames()` only at end of stream — draining earlier would cut a frame
 *   whose rest had not arrived.
 * - **Refusal sets `process.exitCode`, never calls `process.exit()`.** Exiting at once can
 *   truncate the hello already queued on a piped stdout. Releasing stdin instead (the iterator's
 *   `return`, then `pause`) lets the event loop empty and the process end on its own, with the
 *   SDK's `CONTRACT_HANDSHAKE_EXIT` code.
 * - **Nothing else writes stdout first.** `performHandshake` writes the hello before it reads a
 *   byte; src/server.ts awaits this function before it builds a transport.
 *
 * `JSON.stringify` of the declared set is safe to splice: `contractVersions` entries are refused by
 * the spec schema unless they are ASCII digits.
 */
export function renderHandshakeSource(declared: readonly string[]): string {
  return [
    "/**",
    " * The contract-version handshake, performed on stdio before MCP starts.",
    " *",
    " * The gateway and this connector each write one NDJSON hello naming the contract versions",
    " * they speak, then agree on one. The gateway's hello and its first MCP request often arrive",
    " * in a single read, so the bytes read past the hello are handed on to MCP rather than",
    " * dropped: openMcpInput() returns the stream MCP reads from, or undefined on a refusal.",
    " */",
    'import { Readable } from "node:stream";',
    'import { CONTRACT_HANDSHAKE_EXIT } from "@nimbus-dev/sdk";',
    'import { NdjsonLineReader, performHandshake } from "@nimbus-dev/sdk/ipc";',
    "",
    "/** The contract versions nimbus.extension.json declares; the two must agree. */",
    `const DECLARED_CONTRACT_VERSIONS: readonly string[] = ${JSON.stringify(declared)};`,
    "",
    "export async function openMcpInput(): Promise<Readable | undefined> {",
    "  // One iterator for the whole process: the handshake and MCP draw from the same one, so no",
    "  // chunk is read by one and lost to the other.",
    "  const chunks: AsyncIterator<Uint8Array> = process.stdin[Symbol.asyncIterator]();",
    "  // Owned here, not by performHandshake, so a frame it left half-read survives into MCP.",
    "  const reader = new NdjsonLineReader();",
    "  const result = await performHandshake(",
    "    {",
    "      read: async () => {",
    "        const next = await chunks.next();",
    "        return next.done === true ? null : next.value;",
    "      },",
    "      write: async (chunk) => {",
    "        process.stdout.write(chunk);",
    "      },",
    "    },",
    "    { localVersions: DECLARED_CONTRACT_VERSIONS, reader },",
    "  );",
    "",
    "  if (!result.ok) {",
    "    process.stderr.write(`handshake refused: ${result.reason}\\n`);",
    "    // An exit code, not an immediate exit: exiting now can cut off the hello still queued on",
    "    // a piped stdout. Releasing stdin lets the process end on its own, with this code.",
    "    process.exitCode = CONTRACT_HANDSHAKE_EXIT;",
    "    await chunks.return?.();",
    "    process.stdin.pause();",
    "    return undefined;",
    "  }",
    "",
    "  const encoder = new TextEncoder();",
    "  const pending = result.pending;",
    "  // The frames performHandshake already completed come first, then every frame the same",
    "  // reader completes from the rest of stdin. Flushed only at end of stream: a frame missing",
    "  // its tail until then is not a frame yet.",
    "  async function* frames(): AsyncGenerator<Uint8Array> {",
    "    for (const line of pending) yield encoder.encode(`${line}\\n`);",
    "    for (;;) {",
    "      const next = await chunks.next();",
    "      if (next.done === true) break;",
    "      for (const line of reader.push(next.value)) yield encoder.encode(`${line}\\n`);",
    "    }",
    "    for (const line of reader.flushFrames().frames) yield encoder.encode(`${line}\\n`);",
    "  }",
    "  return Readable.from(frames(), { objectMode: false });",
    "}",
    "",
  ].join("\n");
}
