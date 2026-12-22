/**
 * The gateway's side of the contract-version handshake, as standalone-acceptance speaks it.
 *
 * The pure helpers are tested directly. The two conversations — an accepted handshake that goes
 * on into MCP, and a refused one — are driven against real `bun` child processes standing in for
 * a generated connector, for the same reason test/scripts/mcp-driver.test.ts does it: the pipe,
 * the chunk boundaries and the process teardown are what these checks are about, and a fake
 * server is what makes them reachable without a `bun install` per case. Every fake below is the
 * shape of one way a connector can get the handshake wrong, and each must turn its check red.
 */

import { afterAll, describe, expect, it } from "bun:test";
import {
  concatBytes,
  firstRawLine,
  gatewayHello,
  INIT_ID,
  initializeFrame,
  LIST_ID,
  midCharacterOffsets,
  RFC0024_FIRST_RELEASE,
  SPLIT_CHAR,
  splitBytesAt,
  splitOpening,
  validatorCheckMode,
} from "../../scripts/_lib/handshake-peer.ts";
import { tmp } from "./handshake-peer/checks.test.ts";
import { enc, HELLO_1 } from "./handshake-peer/hello.ts";

afterAll(tmp.cleanup);

describe("firstRawLine", () => {
  it("returns the bytes before the first LF, and everything after it untouched", () => {
    const got = firstRawLine(enc(`${HELLO_1}\n{"id":1}\n`));
    expect(got?.line).toBe(HELLO_1);
    expect(new TextDecoder().decode(got?.rest)).toBe('{"id":1}\n');
  });

  it("returns undefined while no LF has arrived, so a caller keeps reading", () => {
    expect(firstRawLine(enc(HELLO_1))).toBeUndefined();
  });

  // The reason the first line is read raw at all: readJsonLines skips a non-JSON line, so a
  // banner printed before the hello would be stepped over and the hello found second.
  it("yields a banner as the first line, so a check built on it fails", () => {
    expect(firstRawLine(enc(`banner\n${HELLO_1}\n`))?.line).toBe("banner");
  });

  // A BOM the connector wrote is a preceding byte too. A default TextDecoder strips it, which
  // would hide exactly the bytes this check exists to see.
  it("keeps a leading BOM rather than decoding it away", () => {
    expect(firstRawLine(enc(`\uFEFF${HELLO_1}\n`))?.line).toBe(`\uFEFF${HELLO_1}`);
  });

  it("keeps a CR before the LF, which a strict frame comparison must see", () => {
    expect(firstRawLine(enc(`${HELLO_1}\r\n`))?.line).toBe(`${HELLO_1}\r`);
  });
});

describe("validatorCheckMode", () => {
  it("skips, by name, while no release carries RFC-0024", () => {
    const got = validatorCheckMode("3.0.0", undefined);
    expect(got.mode).toBe("skip");
    expect(got.mode === "skip" && got.reason).toContain("RFC-0024");
    expect(got.mode === "skip" && got.reason).toContain("3.0.0");
  });

  it("skips when the installed version predates the first release that carries it", () => {
    const got = validatorCheckMode("3.0.0", "3.1.0");
    expect(got.mode).toBe("skip");
    expect(got.mode === "skip" && got.reason).toContain("3.1.0");
  });

  it("treats a prerelease of the first release as older than it", () => {
    expect(validatorCheckMode("3.1.0-beta.1", "3.1.0").mode).toBe("skip");
  });

  it("runs from the first release on", () => {
    expect(validatorCheckMode("3.1.0", "3.1.0")).toEqual({ mode: "run" });
    expect(validatorCheckMode("4.0.0", "3.1.0")).toEqual({ mode: "run" });
  });

  // A version this cannot read must not become a quiet skip: skips exit 0.
  it("refuses an installed version that is not semver rather than skipping on it", () => {
    expect(() => validatorCheckMode("latest", "3.1.0")).toThrow(/not a semver version/);
  });

  it("is 3.1.0, the first SDK release that carries RFC-0024", () => {
    expect(RFC0024_FIRST_RELEASE).toBe("3.1.0");
  });
});

describe("midCharacterOffsets / splitBytesAt", () => {
  it("cuts one byte into every occurrence, and the chunks rejoin to the original", () => {
    const text = "a\u2603b\u2603";
    expect(midCharacterOffsets(text, "\u2603")).toEqual([2, 6]);
    const chunks = splitBytesAt(enc(text), [2, 6]);
    expect(chunks.map((c) => c.length)).toEqual([2, 4, 2]);
    expect(new TextDecoder().decode(concatBytes(...chunks))).toBe(text);
    // Each cut really is mid-character: the first chunk alone does not decode cleanly.
    expect(new TextDecoder().decode(chunks[0])).toBe("a\uFFFD");
  });

  it("refuses a single-byte character, which has no middle", () => {
    expect(() => midCharacterOffsets("abc", "b")).toThrow(/single byte/);
  });
});

describe("splitOpening", () => {
  it("puts the hello and part of initialize in the first write, cut inside clientInfo.name", () => {
    const chunks = splitOpening(["1"]);
    expect(chunks).toHaveLength(3);
    const first = new TextDecoder().decode(chunks[0]);
    expect(first.startsWith(`${HELLO_1}\n{`)).toBe(true);
    expect(first.endsWith("\uFFFD")).toBe(true);
    expect(first).toContain('"name":"standalone-acceptance ');
    // The id comes after the name, so the second cut is inside the id's character.
    expect(new TextDecoder().decode(chunks[1])).toContain('"id":"init-');
    expect(new TextDecoder().decode(concatBytes(...chunks))).toBe(
      gatewayHello(["1"]) + initializeFrame(),
    );
  });

  it("frames the initialize request under the string id the server must echo", () => {
    expect(JSON.parse(initializeFrame())).toMatchObject({ id: INIT_ID, method: "initialize" });
    expect(INIT_ID).toContain(SPLIT_CHAR);
    expect(LIST_ID).toContain(SPLIT_CHAR);
  });
});
