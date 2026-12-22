/** Bytes on the wire: joining, splitting inside a character, and reading the first line. */

export const encoder = new TextEncoder();
/**
 * `ignoreBOM: true` keeps a byte-order mark in the decoded text. A default decoder strips one at
 * the start of its input, and a BOM the connector wrote before its hello is a preceding byte —
 * exactly what the first-line check exists to see.
 */
export const decoder = new TextDecoder("utf-8", { ignoreBOM: true });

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
