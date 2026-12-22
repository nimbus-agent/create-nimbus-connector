/** parseSpec's contractVersions field, and the targeted refusal of fields that are out of scope. */

import { describe, expect, it } from "bun:test";
import { parseSpec } from "../../src/spec.ts";
import { MINIMAL } from "./minimal-spec.ts";
import { stageCBase, stageCTool } from "./tool-fields.test.ts";

describe("contractVersions", () => {
  it("accepts a declared list", () => {
    expect(parseSpec({ ...MINIMAL, contractVersions: ["1"] }).contractVersions).toEqual(["1"]);
    expect(parseSpec(MINIMAL).contractVersions).toBeUndefined();
  });

  for (const bad of [["0"], ["01"], [""], ["١"], [], ["1", "1"]]) {
    it(`rejects ${JSON.stringify(bad)}, naming the field`, () => {
      expect(() => parseSpec({ ...MINIMAL, contractVersions: bad })).toThrow(/contractVersions/);
    });
  }

  // src/emit/handshake.ts splices each version into a string literal and relies on this pattern
  // alone for that to be safe; since zzhandshake reaches the field, the raw-splice census no longer
  // probes it with its marker. So the refusal of every terminator is asserted here: raw-splice's
  // own RAW_MARKER, a quote, a backslash and a newline, each after a valid version.
  for (const bad of ['Zq"Zq', '1"', "1\\", "1\n", "1`", "1${x}"]) {
    it(`rejects a version carrying a terminator, ${JSON.stringify(bad)}, naming the field`, () => {
      expect(() => parseSpec({ ...MINIMAL, contractVersions: [bad] })).toThrow(/contractVersions/);
    });
  }
});

/**
 * Final fix wave, MINOR 3. `preflightOutOfScope` runs before Zod so a known-future key gets
 * a targeted message rather than Zod's generic "unrecognized key". Task 1 rewrote its only
 * test into an accept-test for `effect`, leaving the sole remaining key with zero coverage —
 * and with a message that had gone stale ("a later Stage C task", written on the Stage C
 * branch, which did not add it).
 */
describe("preflightOutOfScope", () => {
  it('rejects a tool declaring "hitl" and points at "effect" instead', () => {
    const bad = stageCTool({ path: "/a", hitl: true });
    expect(() => parseSpec(bad)).toThrow(/"hitl" is not a supported tool field/);
    expect(() => parseSpec(bad)).toThrow(/"effect"/);
    // The stale promise is gone: Stage C shipped and did not add per-tool HITL.
    expect(() => parseSpec(bad)).not.toThrow(/Stage [ABC]/);
  });

  it("fires before Zod, so the message is the targeted one and not 'unrecognized key'", () => {
    // Two problems at once: an out-of-scope key AND a genuinely invalid field. The preflight
    // message is what surfaces, which is the whole reason it runs first.
    expect(() => parseSpec(stageCTool({ path: "/a", hitl: true, method: "TRACE" }))).toThrow(
      /"hitl" is not a supported tool field/,
    );
  });

  it("ignores a non-array tools value rather than throwing on it — Zod reports that", () => {
    expect(() => parseSpec({ ...stageCBase, tools: "nope" })).toThrow(/Invalid connector spec/);
  });
});
