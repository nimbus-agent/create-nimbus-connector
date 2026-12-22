/** Reading back the split reader/wrapper accessor pair (`tokenLocal`). */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { renderEnvAccessor } from "../../../src/emit/server/env.ts";
import { EnvSchema } from "../../../src/spec.ts";
import { REQUIRED, run } from "./run-recognize-env.ts";

beforeAll(async () => {
  await initParser();
});

// --- Task 4: the split-bearer pair, exact bytes from mercury's own emitted output.
export const SPLIT_BEARER_READER = [
  "function apiToken(): string {",
  '  const t = process.env["MERCURY_TOKEN"]?.trim();',
  '  if (t === undefined || t === "") {',
  '    throw new Error("MERCURY_TOKEN is not set");',
  "  }",
  "  return t;",
  "}",
].join("\n");

export const SPLIT_BEARER_WRAPPER = [
  "function authHeader(): Record<string, string> {",
  '  return { Authorization: `Bearer ${apiToken()}`, Accept: "application/json" };',
  "}",
].join("\n");

describe("recognizeEnv: split-bearer pair (tokenLocal)", () => {
  it("recovers exactly ONE entry carrying tokenLocal from the reader+wrapper pair", () => {
    // The regression this guards: a recognizer that claims the pair as one entry but ALSO lets
    // the plain-accessor branch independently claim the reader would still pass a totality
    // check (both statements end up covered, just by two different claims) while leaving a
    // spurious second entry sitting beside the correct one — `entries).toHaveLength(1)` is the
    // assertion `unclaimed).toEqual([])` alone cannot make.
    const source = [SPLIT_BEARER_READER, "", SPLIT_BEARER_WRAPPER].join("\n\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toHaveLength(1);
    expect(entries).toEqual([
      {
        vars: ["MERCURY_TOKEN"],
        local: "authHeader",
        tokenLocal: "apiToken",
        bindings: ["t"],
        required: false,
        auth: "bearer",
      },
    ]);
    expect(unclaimed).toEqual([]);
  });

  it("falls back to a plain required entry when no wrapper follows the reader", () => {
    // matchSplitBearerReader's shape is byte-identical to a plain "required" accessor — see its
    // own docstring. With no matching wrapper immediately after it, the reader is legitimately
    // just that: recognizeEnv must still claim it via the plain-accessor branch, not leave it
    // unclaimed only because it once WAS a candidate for a pair.
    const source = [SPLIT_BEARER_READER, "", "function unrelated(row) { return []; }"].join("\n\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([
      { vars: ["MERCURY_TOKEN"], local: "apiToken", bindings: ["t"], required: true },
    ]);
    expect(unclaimed).toHaveLength(1);
  });

  it("does not form a pair when the wrapper calls a different function than the reader", () => {
    const wrongCallee = [
      "function authHeader(): Record<string, string> {",
      '  return { Authorization: `Bearer ${otherToken()}`, Accept: "application/json" };',
      "}",
    ].join("\n");
    const source = [SPLIT_BEARER_READER, "", wrongCallee].join("\n\n");
    const { entries, unclaimed } = run(source);
    // The reader still stands alone as a plain required entry; the wrapper matches nothing.
    expect(entries).toEqual([
      { vars: ["MERCURY_TOKEN"], local: "apiToken", bindings: ["t"], required: true },
    ]);
    expect(unclaimed).toHaveLength(1);
  });

  it("does not form a pair when the reader carries no guard (criterion 5: always required)", () => {
    const unguardedReader = [
      "function apiToken(): string {",
      '  const t = process.env["MERCURY_TOKEN"]?.trim();',
      "  return t;",
      "}",
    ].join("\n");
    const source = [unguardedReader, "", SPLIT_BEARER_WRAPPER].join("\n\n");
    const { entries, unclaimed } = run(source);
    // The reader is recognized as a plain optional accessor; the wrapper still matches nothing.
    expect(entries).toEqual([
      { vars: ["MERCURY_TOKEN"], local: "apiToken", bindings: ["t"], required: false },
    ]);
    expect(unclaimed).toHaveLength(1);
  });

  it("does not form a pair when the wrapper carries a THIRD header (intercom, named OUT by renderSplitAccessor's own docstring)", () => {
    // Criterion 3 of renderSplitAccessor's docstring: "with exactly two keys, Authorization then
    // Accept — a third header cannot be emitted (intercom adds "Intercom-Version": "2.11": OUT)".
    // This is the one exclusion the brief names by name that had no pinning test before this
    // fix round — the emitter can never place a header AFTER Accept (extraHeaders always come
    // before it, headerObjectLines' own shape), so this is hand-written, the same way
    // REFUSED_SOURCES hand-writes every other shape the emitter cannot produce.
    //
    // Authorization and Accept deliberately stay FIRST and SECOND, with the extra header
    // LAST: matchSplitBearerWrapper destructures only the first two properties, so an extra
    // property placed BEFORE Accept would incidentally also fail the (unrelated) "acceptProp.key
    // must be Accept" check — masking whether the `properties?.length !== 2` guard itself is
    // what is doing the work. Placing it last isolates that guard, so this test genuinely goes
    // red if THAT check alone regresses (see the fix report for the loosen/RED/restore proof).
    const threeHeaderWrapper = [
      "function authHeader(): Record<string, string> {",
      "  return {",
      "    Authorization: `Bearer ${apiToken()}`,",
      '    Accept: "application/json",',
      '    "Intercom-Version": "2.11",',
      "  };",
      "}",
    ].join("\n");
    const source = [SPLIT_BEARER_READER, "", threeHeaderWrapper].join("\n\n");
    const { entries, unclaimed } = run(source);
    // No tokenLocal entry forms. The reader still stands alone as a plain required entry (the
    // same fallback the other "no pair" cases above exercise); the three-header wrapper matches
    // nothing at all and stays unclaimed.
    expect(entries).toEqual([
      { vars: ["MERCURY_TOKEN"], local: "apiToken", bindings: ["t"], required: true },
    ]);
    expect(unclaimed).toHaveLength(1);
  });
});

describe("split accessors over non-bearer modes (derive)", () => {
  const cases = [
    [
      "basic with an empty password",
      {
        vars: ["LEVER_API_KEY"],
        local: "authHeader",
        tokenLocal: "apiKey",
        bindings: ["t"],
        auth: "basic",
      },
    ],
    [
      "a named header",
      {
        vars: ["ZOTERO_API_KEY"],
        local: "authHeader",
        tokenLocal: "apiKey",
        bindings: ["t"],
        auth: "headers",
        headerNames: ["Zotero-API-Key"],
        extraHeaders: { "Zotero-API-Version": "3" },
      },
    ],
  ] as const;

  for (const [label, raw] of cases) {
    it(`round-trips a split accessor over ${label}`, () => {
      const { entries, unclaimed } = run(renderEnvAccessor(EnvSchema.parse(raw)));
      expect(unclaimed).toEqual([]);
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject(raw);
    });
  }

  it("round-trips a fused one-var basic accessor", () => {
    const raw = { vars: ["K"], local: "authHeader", bindings: ["k"], auth: "basic" } as const;
    const { entries, unclaimed } = run(renderEnvAccessor(EnvSchema.parse(raw)));
    expect(unclaimed).toEqual([]);
    expect(entries[0]).toMatchObject({ vars: ["K"], local: "authHeader", auth: "basic" });
  });
});

describe("split-reader adjacency is not widened by the generalized wrapper", () => {
  it("derives a plain required accessor followed by an unrelated function", () => {
    const unrelated = [
      "function isRecord(v: unknown): boolean {",
      '  return typeof v === "object" && v !== null;',
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(`${REQUIRED}\n\n${unrelated}`);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.local).toBe("apiKey");
    expect(entries[0]?.tokenLocal).toBeUndefined();
    // The unrelated function is left for the totality rule, not swallowed by the pair.
    expect(unclaimed).toHaveLength(1);
  });

  it("refuses a wrapper that calls a different reader", () => {
    const wrongReader = [
      "function authHeader(): Record<string, string> {",
      '  return { Authorization: `Bearer ${somethingElse()}`, Accept: "application/json" };',
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(`${REQUIRED}\n\n${wrongReader}`);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.tokenLocal).toBeUndefined();
    expect(unclaimed).toHaveLength(1);
  });
});
