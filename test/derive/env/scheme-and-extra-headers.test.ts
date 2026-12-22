/** Round trips of `authScheme` and `extraHeaders`. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { renderEnvAccessor } from "../../../src/emit/server/env.ts";
import { EnvSchema } from "../../../src/spec.ts";
import { run } from "./run-recognize-env.ts";

beforeAll(async () => {
  await initParser();
});

describe("authScheme round trip", () => {
  it("recovers an alternate scheme from a fused accessor", () => {
    const spec = EnvSchema.parse({
      vars: ["DBT_TOKEN"],
      local: "authHeader",
      bindings: ["t"],
      auth: "bearer",
      authScheme: "Token",
    });
    const { entries, unclaimed } = run(renderEnvAccessor(spec));
    expect(unclaimed).toEqual([]);
    expect(entries[0]?.authScheme).toBe("Token");
  });

  it("recovers an alternate scheme from a split accessor", () => {
    const spec = EnvSchema.parse({
      vars: ["READWISE_TOKEN"],
      local: "authHeader",
      tokenLocal: "apiToken",
      bindings: ["t"],
      auth: "bearer",
      authScheme: "Token",
    });
    const { entries, unclaimed } = run(renderEnvAccessor(spec));
    expect(unclaimed).toEqual([]);
    expect(entries[0]?.authScheme).toBe("Token");
    expect(entries[0]?.tokenLocal).toBe("apiToken");
  });

  it("omits the field for the default scheme rather than recording it", () => {
    const spec = EnvSchema.parse({
      vars: ["A_TOKEN"],
      local: "authHeader",
      bindings: ["t"],
      auth: "bearer",
    });
    const { entries } = run(renderEnvAccessor(spec));
    expect(entries[0]?.authScheme).toBeUndefined();
  });

  it("refuses a scheme with no separating space", () => {
    const source = [
      "function authHeader(): Record<string, string> {",
      '  const t = process.env["A"]?.trim();',
      '  if (t === undefined || t === "") {',
      '    throw new Error("A is not set");',
      "  }",
      '  return { Authorization: `Token${t}`, Accept: "application/json" };',
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([]);
    expect(unclaimed).toHaveLength(1);
  });
});

describe("extraHeaders round trip", () => {
  const cases = [
    [
      "split bearer",
      {
        vars: ["INTERCOM_TOKEN"],
        local: "authHeader",
        tokenLocal: "apiToken",
        bindings: ["t"],
        auth: "bearer",
        extraHeaders: { "Intercom-Version": "2.11" },
      },
    ],
    [
      "fused bearer",
      {
        vars: ["SNOWFLAKE_TOKEN"],
        local: "authHeader",
        bindings: ["t"],
        auth: "bearer",
        extraHeaders: { "Content-Type": "application/json" },
      },
    ],
  ] as const;

  for (const [label, raw] of cases) {
    it(`recovers a static header from a ${label} accessor`, () => {
      const { entries, unclaimed } = run(renderEnvAccessor(EnvSchema.parse(raw)));
      expect(unclaimed).toEqual([]);
      expect(entries[0]?.extraHeaders).toEqual(raw.extraHeaders);
    });
  }

  it("preserves the order of two static headers through the whole trip", () => {
    // Ordering is load-bearing and nothing else in the suite exercises it: each real fixture
    // carries at most ONE extra header, so a sort introduced anywhere between JSON.parse, zod's
    // record, Object.entries and splitExtraHeaders would pass every other test. The integer-key
    // hazard is closed at the schema (keys must start with a letter); this closes the rest.
    const raw = {
      vars: ["A_TOKEN"],
      local: "authHeader",
      bindings: ["t"],
      auth: "bearer",
      extraHeaders: { "Zzz-Last": "2", "Aaa-First": "1" },
    } as const;
    const emitted = renderEnvAccessor(EnvSchema.parse(raw));
    expect(emitted.indexOf("Zzz-Last")).toBeLessThan(emitted.indexOf("Aaa-First"));

    const { entries, unclaimed } = run(emitted);
    expect(unclaimed).toEqual([]);
    expect(Object.keys(entries[0]?.extraHeaders ?? {})).toEqual(["Zzz-Last", "Aaa-First"]);
  });

  it("recovers a static header from a fused basic accessor", () => {
    const raw = {
      vars: ["U", "P"],
      local: "authHeader",
      bindings: ["u", "p"],
      auth: "basic",
      extraHeaders: { "X-Thing": "1" },
    } as const;
    const { entries, unclaimed } = run(renderEnvAccessor(EnvSchema.parse(raw)));
    expect(unclaimed).toEqual([]);
    expect(entries[0]?.extraHeaders).toEqual({ "X-Thing": "1" });
  });

  it("refuses a needlessly quoted Accept, which no emitter writes", () => {
    const source = [
      "function authHeader(): Record<string, string> {",
      '  const t = process.env["A"]?.trim();',
      '  if (t === undefined || t === "") {',
      '    throw new Error("A is not set");',
      "  }",
      "  return {",
      "    Authorization: `Bearer ${t}`,",
      '    "Accept": "application/json",',
      "  };",
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([]);
    expect(unclaimed).toHaveLength(1);
  });

  it("refuses a non-literal static header value", () => {
    const source = [
      "function authHeader(): Record<string, string> {",
      '  const t = process.env["A"]?.trim();',
      '  if (t === undefined || t === "") {',
      '    throw new Error("A is not set");',
      "  }",
      "  return {",
      "    Authorization: `Bearer ${t}`,",
      '    "X-Thing": someCall(),',
      '    Accept: "application/json",',
      "  };",
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([]);
    expect(unclaimed).toHaveLength(1);
  });

  // A repeated key is the same class as the non-literal value above, reached differently: the
  // static run is collected into a Record, so a second property with the same key OVERWRITES the
  // first and the accessor derives to a spec that re-emits one property where the module had two
  // — a claimed function regenerating non-identical bytes, which no gate can see. No emitter path
  // writes either shape; refusing them keeps the recognizer's claim true of every input rather
  // than only of the inputs this emitter happens to produce.
  //
  // Case-INSENSITIVELY, and not merely because HTTP field names are: `EnvSchema` refuses two
  // extraHeaders keys that differ only in case, so recovering both would hand back a spec this
  // repo's own `parseSpec` rejects — a worse failure than declining to claim the function.
  it("refuses a repeated static header key", () => {
    const source = [
      "function authHeader(): Record<string, string> {",
      '  const t = process.env["A"]?.trim();',
      '  if (t === undefined || t === "") {',
      '    throw new Error("A is not set");',
      "  }",
      "  return {",
      "    Authorization: `Bearer ${t}`,",
      '    "X-Api": "1",',
      '    "X-Api": "2",',
      '    Accept: "application/json",',
      "  };",
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([]);
    expect(unclaimed).toHaveLength(1);
  });

  it("refuses two static header keys differing only in case", () => {
    const source = [
      "function authHeader(): Record<string, string> {",
      '  const t = process.env["A"]?.trim();',
      '  if (t === undefined || t === "") {',
      '    throw new Error("A is not set");',
      "  }",
      "  return {",
      "    Authorization: `Bearer ${t}`,",
      '    "X-Api": "1",',
      '    "x-api": "2",',
      '    Accept: "application/json",',
      "  };",
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([]);
    expect(unclaimed).toHaveLength(1);
  });
});
