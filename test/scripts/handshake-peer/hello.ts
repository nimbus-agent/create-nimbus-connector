/** The hello line the handshake-peer tests send. */

export const enc = (s: string): Uint8Array => new TextEncoder().encode(s);
export const HELLO_1 = '{"nimbus":"hello","contractVersions":["1"]}';
