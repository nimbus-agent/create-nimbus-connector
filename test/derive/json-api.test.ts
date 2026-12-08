import { beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initParser } from "../../src/derive/ast.ts";
import { type Derivation, deriveSpec } from "../../src/derive/index.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import { parseSpec, usesJsonApiKit } from "../../src/spec.ts";
import { displayPath } from "../../src/types.ts";

/**
 * The servers target's shared JSON client — `createJsonGetter` / `createJsonSender` from
 * nimbus-mcp-servers' `shared/env-json-api.ts` (src/emit/server/fetch-helper.ts's
 * `renderJsonApiHelpers`) — and its reader (src/derive/server/fetch-helper.ts's
 * `recognizeJsonApiHelpers`). The round trip proves the fixtures' forms derive; this file covers
 * the form no fixture has (a getter and a sender sharing `apiConfig`), the `handWritten` opt-out,
 * and the checks: each one a single edit to a generated `tools.ts` the derivation must refuse.
 */

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.spec.json`), "utf8")) as Record<
    string,
    unknown
  >;
}

function emit(raw: unknown): Map<string, string> {
  const files = formatAll(generate(parseSpec(raw)));
  return new Map(files.map((f) => [displayPath(f.path), f.content]));
}

function derive(raw: unknown, edit: (tools: string) => string = (t) => t): Derivation {
  const files = emit(raw);
  return deriveSpec({
    server: files.get("src/server.ts")!,
    manifest: files.get("nimbus.extension.json")!,
    tools: edit(files.get("src/tools.ts")!),
    readme: files.get("README.md"),
  });
}

/** `text` with `from` replaced once, failing loudly when `from` is not there. */
function swap(from: string, to: string): (text: string) => string {
  return (text) => {
    if (!text.includes(from)) throw new Error(`not in the emitted module: ${from}`);
    return text.replace(from, to);
  };
}

function kinds(d: Derivation): string[] {
  return d.ok ? [] : d.blockers.map((b) => b.kind);
}

/** Emit, derive, re-emit: every file byte-identical. */
function roundTrips(raw: unknown): Derivation {
  const original = emit(raw);
  const derivation = derive(raw);
  if (!derivation.ok) throw new Error(`did not derive: ${kinds(derivation).join(", ")}`);
  const again = emit(derivation.spec);
  expect([...again.keys()].sort()).toEqual([...original.keys()].sort());
  for (const [path, content] of original) expect(again.get(path)).toBe(content);
  return derivation;
}

/** A connector with a read and a write, so the getter and the sender share `apiConfig`. */
const BOTH = {
  name: "zzjson",
  displayName: "ZZ Json",
  description: "Synthetic connector reading and writing through the shared JSON client.",
  serviceLabel: "ZZ Json",
  style: "hand-rolled",
  env: [{ vars: ["ZZJSON_TOKEN"], local: "authHeaders", auth: "bearer" }],
  fetchHelper: { local: "zzGet", base: "https://api.zzjson.test", headers: "authHeaders" },
  writeScope: { kinds: ["item"] },
  tools: [
    { name: "zzjson_item_list", description: "List items.", path: "/v1/items" },
    {
      name: "zzjson_item_create",
      description: "Create an item.",
      method: "POST",
      effect: "write",
      mutates: "zzjson.item.create",
      recoverable: true,
      scopeTarget: { kind: "item", arg: "title" },
      path: "/v1/items",
      args: { title: { type: "string", min: 1 } },
    },
    {
      name: "zzjson_item_delete",
      description: "Delete an item.",
      method: "DELETE",
      effect: "delete",
      mutates: "zzjson.item.delete",
      recoverable: true,
      scopeTarget: { kind: "item", arg: "id" },
      path: "/v1/items/${arg.id|enc}",
      args: { id: { type: "string", min: 1 } },
    },
  ],
};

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
    const datadog = emit(fixture("datadog")).get("src/tools.ts")!;
    expect(datadog).toContain("base: () => `https://${siteHost()}`,");
    // …and as the accessor itself when the base is exactly one, which sentry's is.
    expect(emit(fixture("sentry")).get("src/tools.ts")!).toContain("base: apiRoot,");
  });

  it("keeps the hand-written helpers for the three things the shared client cannot carry", () => {
    // grafana: normalizeLeadingSlash and jsonFallbackRaw; zzwrite: a client-credentials accessor.
    for (const name of ["grafana", "zzwrite"]) {
      const spec = parseSpec(fixture(name));
      expect({ name, uses: usesJsonApiKit(spec) }).toEqual({ name, uses: false });
      expect(emit(fixture(name)).get("src/tools.ts")!).not.toContain("env-json-api");
    }
    // `handWritten` asks for them outright, and only the servers target ever wrote anything else.
    const sentry = fixture("sentry");
    const handWritten = {
      ...sentry,
      fetchHelper: { ...(sentry["fetchHelper"] as object), handWritten: true },
    };
    expect(emit(handWritten).get("src/tools.ts")!).toContain("async function sentryGet(path");
  });

  it("keeps them for a path the shared client cannot carry beside a query", () => {
    const zzquery = fixture("zzquery");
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
    expect(usesJsonApiKit(parseSpec(fixture("zzquery")))).toBe(true);
    const tools = emit(fixture("zzquery")).get("src/tools.ts")!;
    expect(tools).toContain("const zzGet = createJsonGetter(");
    expect(tools).toContain("const path = `/v1/items?${search.toString()}`;");
    expect(tools).not.toContain("new URL(");
  });

  it("refuses handWritten on rest-kit, whose registrar has no hand-written helper to keep", () => {
    const discord = fixture("discord");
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
    const sentry = fixture("sentry");
    const handWritten = {
      ...sentry,
      fetchHelper: { ...(sentry["fetchHelper"] as object), handWritten: true },
    };
    const d = roundTrips(handWritten);
    if (!d.ok) return;
    expect((d.spec["fetchHelper"] as { handWritten?: boolean }).handWritten).toBe(true);
  });

  it("does not record it where the spec keeps the hand-written helpers anyway", () => {
    const d = roundTrips(fixture("grafana"));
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
    const zzquery = fixture("zzquery");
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

describe("the review's three corner cases", () => {
  it("reads a write whose path is itself a method name by the module's own helper form", () => {
    // `path: "POST"` is a valid spec, and `<local>Send("POST", "DELETE", undefined)` is then a
    // json-api call AND a hand-written one; only the helper the module declares can say which.
    const methodPath = {
      ...BOTH,
      tools: [BOTH.tools[0], { ...BOTH.tools[2], path: "POST", body: {} }],
    };
    expect(emit(methodPath).get("src/tools.ts")!).toContain(
      'zzGetSend("DELETE", "POST", undefined)',
    );
    roundTrips(methodPath);
    const handWritten = {
      ...methodPath,
      fetchHelper: { ...methodPath.fetchHelper, handWritten: true },
    };
    expect(emit(handWritten).get("src/tools.ts")!).toContain(
      'zzGetSend("POST", "DELETE", undefined)',
    );
    roundTrips(handWritten);
  });

  it("refuses an escaped ${env. in a base template's text, which the spec's base cannot say", () => {
    // The escape is the point: `\${env.siteHost}` is literal text in the URL, not an accessor call.
    const d = derive(
      fixture("datadog"),
      swap(
        "base: () => `https://${siteHost()}`,",
        "base: () => `https://\\${env.siteHost}/${siteHost()}`,",
      ),
    );
    expect(d.ok).toBe(false);
  });

  it("refuses the shared client in a standalone module, whose target has no such module", () => {
    const sentry = parseSpec(fixture("sentry"));
    const files = formatAll(generate(sentry, { target: "standalone" }));
    const get = (p: string) => files.find((f) => displayPath(f.path) === p)?.content;
    const server = get("src/server.ts")!;
    const start = server.indexOf("async function sentryGet(");
    expect(start).toBeGreaterThan(-1);
    const helper = server.slice(start, server.indexOf("\n}\n", start) + 3);
    const shared = server
      .replace(
        'import { z } from "zod";\n',
        'import { z } from "zod";\nimport { createJsonGetter } from "../../../shared/env-json-api.ts";\n',
      )
      .replace(
        helper,
        'const sentryGet = createJsonGetter({ base: apiRoot, label: "Sentry", headers });\n',
      );
    expect(shared).not.toBe(server);
    const d = deriveSpec({
      server: shared,
      manifest: get("nimbus.extension.json")!,
      readme: get("README.md"),
    });
    expect(d.ok).toBe(false);
  });
});

describe("the shared client's query run, read back", () => {
  it("round-trips both suffix forms and a guard's own query", () => {
    // zzquery: an unconditional entry, so `?` is written outright. zzcond: every entry guarded, so
    // the `qs` const and the conditional `?` — in the fallthrough and inside a `pathWhen` guard.
    for (const name of ["zzquery", "zzcond"]) {
      const d = roundTrips(fixture(name));
      expect({ name, ok: d.ok }).toEqual({ name, ok: true });
      if (d.ok) expect(d.spec["fetchHelper"]).not.toHaveProperty("handWritten");
    }
  });

  // Each row is ONE edit to the module the emitter wrote.
  it.each([
    [
      "a URLSearchParams seeded with an initializer",
      "zzquery",
      "const search = new URLSearchParams();",
      "const search = new URLSearchParams({});",
    ],
    [
      "the params const under another name",
      "zzquery",
      "const search = new URLSearchParams();",
      "const params = new URLSearchParams();",
    ],
    ["a line that appends", "zzquery", 'search.set("q", p.q);', 'search.append("q", p.q);'],
    // Read through the run's own `search`, not the handler parameter — a lax receiver would read
    // `search.q` as the argument `q` and re-emit `p.q`.
    [
      "a value read off another receiver",
      "zzquery",
      'search.set("q", p.q);',
      'search.set("q", search.q);',
    ],
    [
      "a guard read off another receiver",
      "zzquery",
      "if (p.after !== undefined) {\n        search.set",
      "if (search.after !== undefined) {\n        search.set",
    ],
    ["the query string stringified implicitly", "zzquery", "?${search.toString()}`", "?${search}`"],
    [
      "the query string without its `?`",
      "zzquery",
      "/v1/items?${search.toString()}`",
      "/v1/items${search.toString()}`",
    ],
    [
      "a qs const beside an unconditional entry",
      "zzquery",
      "const path = `/v1/items?",
      "const qs = search.toString();\n      const path = `/v1/items?",
    ],
    [
      "the conditional suffix beside an unconditional entry",
      "zzquery",
      "const path = `/v1/items?${search.toString()}`;",
      'const qs = search.toString();\n      const path = `/v1/items${qs === "" ? "" : `?${qs}`}`;',
    ],
    [
      "an all-guarded query without its qs const",
      "zzcond",
      "const qs = search.toString();\n      const path = `/apps/",
      "const path = `/apps/",
    ],
    [
      "an all-guarded query writing its `?` outright",
      "zzcond",
      'const qs = search.toString();\n      const path = `/apps/${encodeURIComponent(p.appId)}/builds${qs === "" ? "" : `?${qs}`}`;',
      "const path = `/apps/${encodeURIComponent(p.appId)}/builds?${search.toString()}`;",
    ],
    ["a different emptiness test", "zzcond", '${qs === "" ? "" :', '${qs.length === 0 ? "" :'],
    [
      "a different separator",
      "zzcond",
      ": `?${qs}`}`;\n      return",
      ": `&${qs}`}`;\n      return",
    ],
  ])("refuses %s", (_label, name, from, to) => {
    expect(derive(fixture(name), swap(from, to)).ok).toBe(false);
  });
});

describe("the shared client's env readers, read back", () => {
  it("round-trips requiredEnv, optionalEnv and the basic pair, and keeps a combined guard inline", () => {
    // sentry: a default and two one-var guards; zzauthbasic: a basic credential; datadog: a default
    // beside a two-var `headers` guard, whose one message no `requiredEnv` can say. (zendesk's basic
    // pair round-trips in test/derive/round-trip.test.ts, which supplies its search filter.)
    for (const name of ["sentry", "zzauthbasic", "datadog"]) {
      const d = roundTrips(fixture(name));
      expect({ name, ok: d.ok }).toEqual({ name, ok: true });
    }
    const datadog = emit(fixture("datadog")).get("src/tools.ts")!;
    expect(datadog).toContain('const s = optionalEnv("DD_SITE", "datadoghq.com");');
    expect(datadog).toContain('throw new Error("DD_API_KEY and DD_APP_KEY must be set");');
  });

  const SENTRY_ORG_KIT = 'const o = requiredEnv("SENTRY_ORG_SLUG");';
  const SENTRY_ORG_INLINE =
    'const o = process.env["SENTRY_ORG_SLUG"]?.trim();\n' +
    '  if (o === undefined || o === "") {\n' +
    '    throw new Error("SENTRY_ORG_SLUG is not set");\n' +
    "  }";

  // Each row is ONE edit to the module the emitter wrote.
  it.each([
    ["a one-var guard written inline beside the kit", "sentry", SENTRY_ORG_KIT, SENTRY_ORG_INLINE],
    [
      "a requiredEnv read that still carries its guard",
      "sentry",
      SENTRY_ORG_KIT,
      `${SENTRY_ORG_KIT}\n  if (o === undefined || o === "") {\n    throw new Error("SENTRY_ORG_SLUG is not set");\n  }`,
    ],
    [
      "a default read inline beside the kit",
      "sentry",
      'const u = optionalEnv("SENTRY_URL", "https://sentry.io");',
      'const u = process.env["SENTRY_URL"]?.trim() || "https://sentry.io";',
    ],
    [
      "a basic credential read inline beside the kit",
      "zzauthbasic",
      'const k = requiredEnv("ZZAUTHBASIC_KEY");',
      'const k = process.env["ZZAUTHBASIC_KEY"]?.trim();\n  if (k === undefined || k === "") {\n    throw new Error("ZZAUTHBASIC_KEY is not set");\n  }',
    ],
    [
      "a two-var guard split into requiredEnv reads",
      "datadog",
      'const ak = process.env["DD_API_KEY"]?.trim();\n  const app = process.env["DD_APP_KEY"]?.trim();\n  if (ak === undefined || ak === "" || app === undefined || app === "") {\n    throw new Error("DD_API_KEY and DD_APP_KEY must be set");\n  }',
      'const ak = requiredEnv("DD_API_KEY");\n  const app = requiredEnv("DD_APP_KEY");',
    ],
    [
      "an import naming a reader no accessor calls",
      "zzauthbasic",
      "import { createJsonGetter, requiredEnv }",
      "import { createJsonGetter, optionalEnv, requiredEnv }",
    ],
    [
      "the readers imported out of order",
      "sentry",
      "  optionalEnv,\n  requiredEnv,\n",
      "  requiredEnv,\n  optionalEnv,\n",
    ],
    [
      "a reader imported under another name",
      "zzauthbasic",
      "import { createJsonGetter, requiredEnv }",
      "import { createJsonGetter, requiredEnv as needEnv }",
    ],
  ])("refuses %s", (_label, name, from, to) => {
    // Unedited, the same module derives — so the refusal is the edit's, not the fixture's.
    expect(derive(fixture(name)).ok).toBe(true);
    expect(derive(fixture(name), swap(from, to)).ok).toBe(false);
  });

  it("refuses a kit reader in a module on the hand-written helpers", () => {
    const sentry = fixture("sentry");
    const handWritten = {
      ...sentry,
      fetchHelper: { ...(sentry["fetchHelper"] as object), handWritten: true },
    };
    const d = derive(handWritten, swap(SENTRY_ORG_INLINE, SENTRY_ORG_KIT));
    expect(d.ok).toBe(false);
  });
});

describe("the shared client's envAuthHeaders, read back", () => {
  const bearer = (entry: Record<string, unknown>) => ({
    ...BOTH,
    env: [{ vars: ["ZZJSON_TOKEN"], local: "authHeaders", ...entry }],
  });

  it.each([
    ["a bearer token", { auth: "bearer" }, '{ env: "ZZJSON_TOKEN" }'],
    [
      "a scheme word",
      { auth: "bearer", authScheme: "Token" },
      '{ env: "ZZJSON_TOKEN", scheme: "Token" }',
    ],
    [
      "a bare token in Authorization",
      { auth: "headers", headerNames: ["Authorization"] },
      '{ env: "ZZJSON_TOKEN", scheme: "" }',
    ],
    [
      "a bare token in its own header",
      { auth: "headers", headerNames: ["X-Api-Key"] },
      '{ env: "ZZJSON_TOKEN", scheme: "", header: "X-Api-Key" }',
    ],
    [
      "extra headers",
      { auth: "bearer", extraHeaders: { "Notion-Version": "2022-06-28", Foo: "bar" } },
      '{ env: "ZZJSON_TOKEN", extra: { "Notion-Version": "2022-06-28", Foo: "bar" } }',
    ],
  ])("writes %s as one call and reads it back", (_label, entry, call) => {
    const tools = emit(bearer(entry)).get("src/tools.ts")!;
    // Compared without whitespace or trailing commas: Biome wraps the longer call for width.
    const flat = (t: string) => t.replace(/\s+/g, "").replace(/,([}\)])/g, "$1");
    expect(flat(tools)).toContain(flat(`headers: envAuthHeaders(${call})`));
    expect(tools).not.toContain("function authHeaders");
    expect(roundTrips(bearer(entry)).ok).toBe(true);
  });

  it("keeps the accessor for an entry the helper cannot build", () => {
    // A default (the helper throws where optionalEnv falls back), a tokenLocal split, two vars.
    for (const entry of [
      { auth: "bearer", default: "anon" },
      { auth: "bearer", tokenLocal: "apiToken" },
      { vars: ["ZZJSON_A", "ZZJSON_B"], auth: "headers", headerNames: ["X-A", "X-B"] },
    ]) {
      const tools = emit(bearer(entry)).get("src/tools.ts")!;
      expect(tools).not.toContain("envAuthHeaders");
      expect(roundTrips(bearer(entry)).ok).toBe(true);
    }
  });

  it("names the recovered accessor clear of the ones the module declares", () => {
    const spec = {
      ...BOTH,
      env: [
        { vars: ["ZZJSON_TOKEN"], local: "tok", auth: "bearer" },
        { vars: ["ZZJSON_HOST"], local: "authHeaders", required: true },
      ],
      fetchHelper: { ...BOTH.fetchHelper, base: "https://${env.authHeaders}", headers: "tok" },
    };
    const d = roundTrips(spec);
    expect(d.ok).toBe(true);
    if (!d.ok) return;
    expect((d.spec["fetchHelper"] as Record<string, unknown>)["headers"]).toBe("authHeaders2");
  });

  it("refuses an accessor the config names that the emitter would have inlined", () => {
    const accessor = [
      "function authHeaders(): Record<string, string> {",
      '  const t = requiredEnv("ZZJSON_TOKEN");',
      '  return { Authorization: `Bearer ${t}`, Accept: "application/json" };',
      "}",
      "",
      "const apiConfig",
    ].join("\n");
    const edit = (t: string) =>
      swap(
        "const apiConfig",
        accessor,
      )(
        swap(
          "  envAuthHeaders,\n",
          "",
        )(
          swap(
            "  type JsonApiConfig,\n",
            "  type JsonApiConfig,\n  requiredEnv,\n",
          )(swap('headers: envAuthHeaders({ env: "ZZJSON_TOKEN" }),', "headers: authHeaders,")(t)),
        ),
      );
    expect(derive(BOTH).ok).toBe(true);
    expect(kinds(derive(BOTH, edit))).toEqual(["env:auth-headers-accessor"]);
  });

  const call = 'envAuthHeaders({ env: "ZZJSON_TOKEN" })';
  it.each([
    ["the default scheme spelled out", '{ env: "ZZJSON_TOKEN", scheme: "Bearer" }'],
    [
      "the default header spelled out",
      '{ env: "ZZJSON_TOKEN", scheme: "", header: "Authorization" }',
    ],
    ["a custom header with a scheme", '{ env: "ZZJSON_TOKEN", scheme: "Token", header: "X-Key" }'],
    ["a custom header with the default scheme", '{ env: "ZZJSON_TOKEN", header: "X-Key" }'],
    ["keys out of order", '{ scheme: "Token", env: "ZZJSON_TOKEN" }'],
    ["an unknown key", '{ env: "ZZJSON_TOKEN", snippetMax: "1" }'],
    ["an empty extra", '{ env: "ZZJSON_TOKEN", extra: {} }'],
    ["an extra value that is not a literal", '{ env: "ZZJSON_TOKEN", extra: { Foo: String(1) } }'],
    ["a quoted key the emitter writes bare", '{ env: "ZZJSON_TOKEN", extra: { "Foo": "bar" } }'],
    ["an env that is not a literal", "{ env: String(1) }"],
    ["an empty env", '{ env: "" }'],
    ["a second argument", '{ env: "ZZJSON_TOKEN" }, 1'],
  ])("refuses %s", (_label, args) => {
    expect(derive(BOTH, swap(call, `envAuthHeaders(${args})`)).ok).toBe(false);
  });

  it("refuses the import without envAuthHeaders, or with it unused", () => {
    expect(derive(BOTH, swap("  envAuthHeaders,\n", "")).ok).toBe(false);
    const accessorForm = {
      ...BOTH,
      env: [{ vars: ["ZZJSON_TOKEN"], local: "authHeaders", auth: "bearer", default: "x" }],
    };
    expect(derive(accessorForm).ok).toBe(true);
    expect(
      derive(
        accessorForm,
        swap("  createJsonSender,\n", "  createJsonSender,\n  envAuthHeaders,\n"),
      ).ok,
    ).toBe(false);
  });
});
