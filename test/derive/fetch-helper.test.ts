import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../src/derive/ast.ts";
import { deriveSpec } from "../../src/derive/index.ts";
import { initFormatter } from "../../src/format.ts";
import { REFUSED_HELPERS } from "./fetch-helper/refused-helpers.ts";
import { emitted, GRAFANA, NEWRELIC, run } from "./fetch-helper/sample-helpers.ts";

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

const DATADOG = [
  "async function ddGet(path: string): Promise<unknown> {",
  "  const res = await fetch(`https://${siteHost()}${path}`, { headers: headers() });",
  "  const text = await res.text();",
  "  if (!res.ok) {",
  "    throw new Error(`Datadog ${String(res.status)}: ${text.slice(0, 400)}`);",
  "  }",
  "  return JSON.parse(text) as unknown;",
  "}",
].join("\n");

const SENTRY = [
  "async function sentryGet(path: string): Promise<unknown> {",
  "  const res = await fetch(`${apiRoot()}${path}`, { headers: headers() });",
  "  const text = await res.text();",
  "  if (!res.ok) {",
  "    throw new Error(`Sentry ${String(res.status)}: ${text.slice(0, 400)}`);",
  "  }",
  "  return JSON.parse(text) as unknown;",
  "}",
].join("\n");

// Correlation defect test: two fetch() calls
const TWO_FETCHES = [
  "async function malformed(path: string): Promise<unknown> {",
  "  const dummy = await fetch(`https://example.com${path}`, {",
  '    headers: { "X-Dummy": "dummy" },',
  "  });",
  "  const res = await fetch(`https://api.example.com${path}`, {",
  '    headers: { "X-Api-Key": apiKey() },',
  "  });",
  "  const text = await res.text();",
  "  if (!res.ok) {",
  "    throw new Error(`Example ${String(res.status)}: ${text.slice(0, 400)}`);",
  "  }",
  "  return JSON.parse(text) as unknown;",
  "}",
].join("\n");

describe("recognizeFetchHelper", () => {
  it("recognizes newrelic (inline headers, static base)", () => {
    // Also the direction-B pin for the inline headers object's key spelling: `"X-Api-Key"` is a
    // name `IDENTIFIER_RE` rejects, so `headerOption` can only write it QUOTED — a `bareKey ===
    // true` rule would refuse one of the four byte-locked fixtures outright.
    expect(NEWRELIC).toContain('{ "X-Api-Key": apiKey(), Accept: "application/json" }');
    const { fields, claims, statements } = run(NEWRELIC);
    expect(fields).toEqual({
      local: "nrGet",
      base: "https://api.newrelic.com",
      serviceLabel: "New Relic",
      inlineHeaders: { "X-Api-Key": "${env.apiKey}", Accept: "application/json" },
    });
    expect(claims.unclaimed(statements)).toEqual([]);
  });

  it("still recognizes an identifier-shaped header name written BARE — the rule's other half", () => {
    // The mirror of the assertion above: a spec whose inlineHeaders names are all valid
    // identifiers emits them bare, and that must keep deriving. Together the two rule out both
    // ways of getting `quoteMinimalProps` backwards.
    const source = NEWRELIC.replace('"X-Api-Key": apiKey()', "xApiKey: apiKey()");
    expect(source).not.toBe(NEWRELIC);
    expect(run(source).fields?.inlineHeaders).toEqual({
      xApiKey: "${env.apiKey}",
      Accept: "application/json",
    });
  });

  it("recognizes datadog (accessor headers, env base)", () => {
    const { fields, claims, statements } = run(DATADOG);
    expect(fields).toEqual({
      local: "ddGet",
      base: "https://${env.siteHost}",
      serviceLabel: "Datadog",
      headers: "headers",
    });
    expect(claims.unclaimed(statements)).toEqual([]);
  });

  it("recognizes grafana (normalizeLeadingSlash, env base, jsonFallbackRaw)", () => {
    const { fields, claims, statements } = run(GRAFANA);
    expect(fields).toEqual({
      local: "grafanaGet",
      base: "${env.baseUrl}",
      serviceLabel: "Grafana",
      headers: "authHeaders",
      normalizeLeadingSlash: true,
      jsonFallbackRaw: true,
    });
    expect(claims.unclaimed(statements)).toEqual([]);
  });

  it("recognizes sentry (accessor headers, env base)", () => {
    const { fields, claims, statements } = run(SENTRY);
    expect(fields).toEqual({
      local: "sentryGet",
      base: "${env.apiRoot}",
      serviceLabel: "Sentry",
      headers: "headers",
    });
    expect(claims.unclaimed(statements)).toEqual([]);
  });

  it("reads `headers: await headers()` to the same fields, reporting the await as evidence", () => {
    // `headerOption` (src/emit/server/fetch-helper.ts) writes the awaited form iff the env entry
    // that accessor names carries `auth: "client-credentials"`. Which form it is says nothing
    // about `fetchHelper` — hence identical `fields` — so it travels beside them and is
    // cross-checked against the env in `deriveSharedStyleSpec`.
    const source = SENTRY.replace("{ headers: headers() }", "{ headers: await headers() }");
    expect(source).not.toBe(SENTRY);
    const { fields, awaitedHeaders } = run(source);
    expect(fields).toEqual({
      local: "sentryGet",
      base: "${env.apiRoot}",
      serviceLabel: "Sentry",
      headers: "headers",
    });
    expect(awaitedHeaders).toBe(true);
    expect(run(SENTRY).awaitedHeaders).toBe(false);
    // The inline form is never awaited — `headerOption`'s inline branch has no `await` in it.
    expect(run(NEWRELIC).awaitedHeaders).toBe(false);
  });

  it("still refuses `headers: await fetch()` — countFetchCalls, not the accessor branch, is what closes that", () => {
    // The read-side twin of the write helper's own `{ ...(await fetch()), … }` case: widening the
    // accessor branch to accept `await` newly puts that hazard's awaited form in reach, and the
    // recovered `headers: "fetch"` would re-emit IDENTICAL bytes, invisible to every byte diff.
    const source = SENTRY.replace("{ headers: headers() }", "{ headers: await fetch() }");
    expect(source).not.toBe(SENTRY);
    expect(run(source).fields).toBeUndefined();
  });

  // mercury/netlify/bitrise spell this "BASE"/"BASE"/"BITRISE_API"; discord/google-meet spell
  // it "DISCORD_API"/"MEET_BASE" (rest-kit's matchRestUrlConst below). The name is arbitrary —
  // reconstructBase resolves whatever identifier is there against the module's own consts.
  it("recognizes a hoisted base const (`${BASE}${path}`) and claims its module-scope const", () => {
    const source = [
      'const ZZ_API = "https://api.zzhoist.test";',
      "async function zzGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`${ZZ_API}${path}`, { headers: headers() });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`ZZ Hoist ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n");
    const { fields, claims, statements } = run(source);
    expect(fields).toEqual({
      local: "zzGet",
      base: "https://api.zzhoist.test",
      baseConst: "ZZ_API",
      serviceLabel: "ZZ Hoist",
      headers: "headers",
    });
    // The two trap this closes: the const declaration is claimed too (not just the function),
    // or the totality rule in deriveSpec would re-block the connector on the unclaimed
    // `const ZZ_API = "…";` statement it never asked recognizeFetchHelper about.
    expect(claims.unclaimed(statements)).toEqual([]);
  });

  it("accepts a hoisted base const and records fetchHelper.baseConst end to end through deriveSpec", () => {
    // The trap this task exists to avoid: recognizeFetchHelper alone returning fields proves
    // nothing if the hoisted const's own top-level statement is left unclaimed — the totality
    // rule would then re-block this exact connector on `statement:VariableDeclaration`.
    const raw = {
      name: "zzhoist",
      displayName: "ZZ Hoist",
      description: "Fixture for a hoisted base.",
      serviceLabel: "ZZ Hoist",
      style: "hand-rolled",
      env: [{ vars: ["ZZHOIST_TOKEN"], local: "headers", auth: "bearer", required: true }],
      fetchHelper: {
        local: "zzGet",
        base: "https://api.zzhoist.test",
        baseConst: "ZZ_API",
        headers: "headers",
      },
      tools: [
        {
          name: "zzhoist_item_list",
          description: "List items.",
          impl: "rest",
          path: "/v1/items",
          args: {},
        },
      ],
    };
    const d = deriveSpec(emitted(raw));
    expect(d.ok).toBe(true);
    if (d.ok) {
      const fh = d.spec["fetchHelper"] as Record<string, unknown>;
      expect(fh["baseConst"]).toBe("ZZ_API");
      expect(fh["base"]).toBe("https://api.zzhoist.test");
    }
  });

  it("rejects helpers with multiple fetch() calls", () => {
    const { fields, claims } = run(TWO_FETCHES);
    expect(fields).toBeUndefined();
    expect(claims.claims()).toEqual([]);
  });

  it("returns undefined for a function that is not a fetch helper", () => {
    expect(run("async function g(): Promise<void> {}").fields).toBeUndefined();
  });

  it("claims nothing when it does not recognize the helper", () => {
    const { claims } = run("async function g(): Promise<void> {}");
    expect(claims.claims()).toEqual([]);
  });

  // Every REFUSED_HELPERS row: no fields recovered, and nothing claimed. See that table for each
  // case's own rationale.
  it.each(REFUSED_HELPERS)("%s", (_name, src) => {
    const { fields, claims } = run(src);
    expect(fields).toBeUndefined();
    expect(claims.claims()).toEqual([]);
  });

  // Same hazard one level up from the headers-object spread in the table above: a spread in the
  // fetch options object itself, before `headers` is located within it. This must not crash
  // either — and here the spread genuinely does not bear on `headers`, so the helper is still
  // legitimately recognized; the recognizer records nothing about the spread it skipped, so this
  // is not an over-claim.
  it("does not crash on a fetch options object containing a spread", () => {
    const src = [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      "    ...commonOptions,",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n");
    const { fields } = run(src);
    expect(fields).toEqual({
      local: "probeGet",
      base: "https://api.example.com",
      serviceLabel: "Probe",
      inlineHeaders: { "X-Api-Key": "${env.apiKey}" },
    });
  });

  // --- Gap C: jsonFallbackRaw, recovered from the read helper's final statement.

  it("omits jsonFallbackRaw for the plain `return JSON.parse(text) as unknown;` ending", () => {
    // NEWRELIC already exercises this path (see its own test above) — this one pins the
    // absence explicitly, independent of any other field.
    const { fields } = run(NEWRELIC);
    expect(fields?.jsonFallbackRaw).toBeUndefined();
  });

  // Final fix wave, Fix 2: claims.claim(s, "fetch-helper") claims the whole FunctionDeclaration
  // by byte range, so a mutation INSIDE the body used to be invisible to the totality rule —
  // containment already covered it. recognizeFetchHelper now walks the body positionally
  // instead of only `find()`-ing a fetch call and classifying the last statement, so each of
  // these mid-helper insertions is rejected as an unaccounted-for statement.
  describe("rejects a mutated body the totality rule alone would not catch", () => {
    it("an extra const inserted before the fetch call", () => {
      const src = [
        "async function probeGet(path: string): Promise<unknown> {",
        "  const retries = 3;",
        "  const res = await fetch(`https://api.example.com${path}`, {",
        '    headers: { "X-Api-Key": apiKey() },',
        "  });",
        "  const text = await res.text();",
        "  if (!res.ok) {",
        "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
        "  }",
        "  return JSON.parse(text) as unknown;",
        "}",
      ].join("\n");
      const { fields, claims } = run(src);
      expect(fields).toBeUndefined();
      expect(claims.claims()).toEqual([]);
    });

    it("a retry branch inserted between the fetch call and the !res.ok guard", () => {
      const src = [
        "async function probeGet(path: string): Promise<unknown> {",
        "  const res = await fetch(`https://api.example.com${path}`, {",
        '    headers: { "X-Api-Key": apiKey() },',
        "  });",
        "  const text = await res.text();",
        "  if (res.status === 429) {",
        "    await new Promise((r) => setTimeout(r, 1000));",
        "  }",
        "  if (!res.ok) {",
        "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
        "  }",
        "  return JSON.parse(text) as unknown;",
        "}",
      ].join("\n");
      const { fields, claims } = run(src);
      expect(fields).toBeUndefined();
      expect(claims.claims()).toEqual([]);
    });

    it("an extra property added to the fetch options object", () => {
      const src = [
        "async function probeGet(path: string): Promise<unknown> {",
        "  const res = await fetch(`https://api.example.com${path}`, {",
        '    headers: { "X-Api-Key": apiKey() },',
        "    signal: AbortSignal.timeout(5000),",
        "  });",
        "  const text = await res.text();",
        "  if (!res.ok) {",
        "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
        "  }",
        "  return JSON.parse(text) as unknown;",
        "}",
      ].join("\n");
      const { fields, claims } = run(src);
      expect(fields).toBeUndefined();
      expect(claims.claims()).toEqual([]);
    });
  });

  // --- The base template's own path interpolation, pinned to the variable this helper declares.
  // `reconstructBase` used to require only that the last expression be SOME identifier, which
  // recovers byte-identical fields from a helper interpolating something else and re-emits a URL
  // it never requested — the wrong-claim class. Both cases below reproduce with ZERO query tools,
  // on the byte-locked grafana and sentry shapes, so this laxity is not the passthrough's.

  it("refuses a base template interpolating `path` where the helper normalized it into `pathPart`", () => {
    // GRAFANA's own helper, with the fetch template reaching past its `pathPart` const to the raw
    // `path`. Every recovered field is unchanged, so nothing but this pin can reject it.
    const src = GRAFANA.replace("`${baseUrl()}${pathPart}`", "`${baseUrl()}${path}`");
    expect(src).not.toBe(GRAFANA);
    const { fields, claims } = run(src);
    expect(fields).toBeUndefined();
    expect(claims.claims()).toEqual([]);
  });

  it("refuses a base template interpolating a variable that is not the path at all", () => {
    const src = SENTRY.replace("`${apiRoot()}${path}`", "`${apiRoot()}${bogusVar}`");
    expect(src).not.toBe(SENTRY);
    expect(run(src).fields).toBeUndefined();
  });
});
