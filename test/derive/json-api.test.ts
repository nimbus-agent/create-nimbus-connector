import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../src/derive/ast.ts";
import { deriveSpec } from "../../src/derive/index.ts";
import { initFormatter } from "../../src/format.ts";
import { parseSpec, usesJsonApiKit } from "../../src/spec.ts";
import { derive, emit, kinds, roundTrips, swap } from "../support/derivation.ts";
import { rawFixture } from "../support/fixtures.ts";
import { BOTH } from "./json-api/shared-client-spec.ts";

/**
 * The servers target's shared JSON client — `createJsonGetter` / `createJsonSender` from
 * nimbus-mcp-servers' `shared/env-json-api.ts` (src/emit/server/fetch-helper.ts's
 * `renderJsonApiHelpers`) — and its reader (src/derive/server/fetch-helper.ts's
 * `recognizeJsonApiHelpers`). The round trip proves the fixtures' forms derive; this file covers
 * the form no fixture has (a getter and a sender sharing `apiConfig`), the `handWritten` opt-out,
 * and the checks: each one a single edit to a generated `tools.ts` the derivation must refuse.
 */

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

describe("the shared JSON client on the servers target", () => {
  it("shares one apiConfig between the getter and the sender, and round-trips", () => {
    const tools = emit(BOTH).get("src/tools.ts")!;
    expect(tools).toContain("const apiConfig: JsonApiConfig = {");
    expect(tools).toContain("const zzGet = createJsonGetter(apiConfig);");
    expect(tools).toContain("const zzGetSend = createJsonSender(apiConfig);");
    // The sender takes the method first, the body as a value, and `undefined` for none.
    expect(tools).toContain('zzGetSend("POST", "/v1/items", { title: p.title })');
    expect(tools).toContain(
      'zzGetSend("DELETE", `/v1/items/${encodeURIComponent(p.id)}`, undefined)',
    );
    roundTrips(BOTH);
  });

  it("writes the base as an arrow over its accessors when it is neither static nor one accessor", () => {
    const datadog = emit(rawFixture("datadog")).get("src/tools.ts")!;
    expect(datadog).toContain("base: () => `https://${siteHost()}`,");
    // …and as the accessor itself when the base is exactly one, which sentry's is.
    expect(emit(rawFixture("sentry")).get("src/tools.ts")!).toContain("base: apiRoot,");
  });

  it("keeps the hand-written helpers for the three things the shared client cannot carry", () => {
    // grafana: normalizeLeadingSlash and jsonFallbackRaw; zzwrite: a client-credentials accessor.
    for (const name of ["grafana", "zzwrite"]) {
      const spec = parseSpec(rawFixture(name));
      expect({ name, uses: usesJsonApiKit(spec) }).toEqual({ name, uses: false });
      expect(emit(rawFixture(name)).get("src/tools.ts")!).not.toContain("env-json-api");
    }
    // `handWritten` asks for them outright, and only the servers target ever wrote anything else.
    const sentry = rawFixture("sentry");
    const handWritten = {
      ...sentry,
      fetchHelper: { ...(sentry["fetchHelper"] as object), handWritten: true },
    };
    expect(emit(handWritten).get("src/tools.ts")!).toContain("async function sentryGet(path");
  });

  it("keeps them for a path the shared client cannot carry beside a query", () => {
    const zzquery = rawFixture("zzquery");
    const tools = zzquery["tools"] as Record<string, unknown>[];
    const withTool = (i: number, patch: Record<string, unknown>) =>
      parseSpec({ ...zzquery, tools: tools.map((t, j) => (j === i ? { ...t, ...patch } : t)) });
    // An absolute sibling path, which only the hand-written helpers' passthrough sends as written.
    expect(usesJsonApiKit(withTool(2, { path: "https://status.zzquery.test/v1/health" }))).toBe(
      false,
    );
    // A query path whose suffix would land in a fragment or run into an unencoded value.
    expect(usesJsonApiKit(withTool(0, { path: "/v1/items#all" }))).toBe(false);
    const args = { ...(tools[0]!["args"] as object), scope: { type: "string" } };
    expect(usesJsonApiKit(withTool(0, { path: "/v1/${arg.scope}/items", args }))).toBe(false);
    expect(usesJsonApiKit(withTool(0, { path: "/v1/${arg.scope|enc}/items", args }))).toBe(true);
  });

  it("carries a query tool, as a relative path with the query string on the end", () => {
    expect(usesJsonApiKit(parseSpec(rawFixture("zzquery")))).toBe(true);
    const tools = emit(rawFixture("zzquery")).get("src/tools.ts")!;
    expect(tools).toContain("const zzGet = createJsonGetter(");
    expect(tools).toContain("const path = `/v1/items?${search.toString()}`;");
    expect(tools).not.toContain("new URL(");
  });

  it("refuses handWritten on rest-kit, whose registrar has no hand-written helper to keep", () => {
    const discord = rawFixture("discord");
    expect(() =>
      parseSpec({
        ...discord,
        fetchHelper: { ...(discord["fetchHelper"] as object), handWritten: true },
      }),
    ).toThrow(/\.handWritten apply only to style "hand-rolled"/);
  });
});

describe("reading hand-written helpers back on the servers target", () => {
  it("records handWritten when the spec would otherwise select the shared client, and round-trips", () => {
    const sentry = rawFixture("sentry");
    const handWritten = {
      ...sentry,
      fetchHelper: { ...(sentry["fetchHelper"] as object), handWritten: true },
    };
    const d = roundTrips(handWritten);
    if (!d.ok) return;
    expect((d.spec["fetchHelper"] as { handWritten?: boolean }).handWritten).toBe(true);
  });

  it("does not record it where the spec keeps the hand-written helpers anyway", () => {
    const d = roundTrips(rawFixture("grafana"));
    if (!d.ok) return;
    expect(d.spec["fetchHelper"]).not.toHaveProperty("handWritten");
  });
});

describe("a shared-client module that is not this generator's output is refused", () => {
  // Each row is ONE edit to BOTH's generated tools.ts.
  it.each([
    [
      "config keys reordered",
      swap(
        '  label: "ZZ Json",\n  headers: envAuthHeaders({ env: "ZZJSON_TOKEN" }),',
        '  headers: envAuthHeaders({ env: "ZZJSON_TOKEN" }),\n  label: "ZZ Json",',
      ),
    ],
    [
      "a fourth config key",
      swap(
        '  headers: envAuthHeaders({ env: "ZZJSON_TOKEN" }),\n};',
        '  headers: envAuthHeaders({ env: "ZZJSON_TOKEN" }),\n  snippetMax: 100,\n};',
      ),
    ],
    ["a label that is not a literal", swap('label: "ZZ Json",', "label: String(1),")],
    ["an untyped shared config", swap("const apiConfig: JsonApiConfig = {", "const apiConfig = {")],
    [
      "the getter given its own config",
      swap(
        "createJsonGetter(apiConfig)",
        'createJsonGetter({ base: "https://api.zzjson.test", label: "ZZ Json", headers: authHeaders })',
      ),
    ],
    [
      "a sender named for another helper",
      swap("const zzGetSend = createJsonSender(", "const otherSend = createJsonSender("),
    ],
    ["an import missing the config type", swap("  type JsonApiConfig,\n", "")],
    [
      "a static base spelled as an arrow",
      swap('base: "https://api.zzjson.test",', 'base: () => "https://api.zzjson.test",'),
    ],
    [
      "an async header factory",
      swap(
        'headers: envAuthHeaders({ env: "ZZJSON_TOKEN" }),',
        'headers: async () => envAuthHeaders({ env: "ZZJSON_TOKEN" })(),',
      ),
    ],
    [
      "a write call in the hand-written helper's order",
      swap(
        'zzGetSend("POST", "/v1/items", { title: p.title })',
        'zzGetSend("/v1/items", "POST", { title: p.title })',
      ),
    ],
    [
      "a stringified body",
      swap(
        'zzGetSend("POST", "/v1/items", { title: p.title })',
        'zzGetSend("POST", "/v1/items", JSON.stringify({ title: p.title }))',
      ),
    ],
  ])("%s", (_name, edit) => {
    const d = derive(BOTH, edit);
    expect(d.ok).toBe(false);
  });

  it("names a whole hand-written write call made against the shared sender", () => {
    // Both halves of the hand-written call — its order AND its stringified body — so the call is
    // recognized as a write and only the cross-check against the helper form can refuse it.
    const d = derive(
      BOTH,
      swap(
        'zzGetSend("POST", "/v1/items", { title: p.title })',
        'zzGetSend("/v1/items", "POST", JSON.stringify({ title: p.title }))',
      ),
    );
    expect(kinds(d)).toEqual(["fetch-helper:send-form-mismatch"]);
  });

  it("refuses a shared-client module whose query tool builds the hand-written helpers' URL", () => {
    // The getter is the shared client, but the tool builds the absolute `new URL` run the
    // hand-written helpers pass through and the shared client would prefix a second time. Built from
    // zzquery's hand-written output by swapping its read helper out.
    const zzquery = rawFixture("zzquery");
    const files = emit({
      ...zzquery,
      fetchHelper: { ...(zzquery["fetchHelper"] as object), handWritten: true },
    });
    const tools = files.get("src/tools.ts")!;
    const helper = tools.slice(
      tools.indexOf("async function zzGet("),
      tools.indexOf("\n}\n", tools.indexOf("async function zzGet(")) + 3,
    );
    const shared = tools
      .replace(
        'import { z } from "zod";\n',
        'import { z } from "zod";\nimport { createJsonGetter } from "../../../shared/env-json-api.ts";\n',
      )
      .replace(
        helper,
        'const zzGet = createJsonGetter({\n  base: "https://api.zzquery.test",\n  label: "ZZ Query",\n  headers,\n});\n',
      );
    expect(shared).not.toBe(tools);
    const d = deriveSpec({
      server: files.get("src/server.ts")!,
      manifest: files.get("nimbus.extension.json")!,
      tools: shared,
      readme: files.get("README.md"),
    });
    // A shared-client module's query tools are read only as the search run (`queryTail`), so the
    // tool is recognized by nothing; `recognizeTools` reads a module's tools all or none, so all
    // three `reg(...)` statements block by name. So does its `headers` accessor, read inline where a
    // shared-client module reads through `requiredEnv`.
    expect(d.ok).toBe(false);
    expect(kinds(d)).toEqual(["function:headers", "call:reg", "call:reg", "call:reg"]);
  });
});
