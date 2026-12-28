/** The shared JSON client's query run, env readers and envAuthHeaders, read back. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { deriveSpec } from "../../../src/derive/index.ts";
import { generate } from "../../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../../src/format.ts";
import { parseSpec } from "../../../src/spec.ts";
import { displayPath } from "../../../src/types.ts";
import { derive, emit, kinds, roundTrips, swap } from "../../support/derivation.ts";
import { rawFixture } from "../../support/fixtures.ts";
import { BOTH } from "./shared-client-spec.ts";

beforeAll(async () => {
  await initParser();
  await initFormatter();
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
      rawFixture("datadog"),
      swap(
        "base: () => `https://${siteHost()}`,",
        "base: () => `https://\\${env.siteHost}/${siteHost()}`,",
      ),
    );
    expect(d.ok).toBe(false);
  });

  it("refuses the shared client in a standalone module, whose target has no such module", () => {
    const sentry = parseSpec(rawFixture("sentry"));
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
      const d = roundTrips(rawFixture(name));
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
    expect(derive(rawFixture(name), swap(from, to)).ok).toBe(false);
  });
});

describe("the shared client's env readers, read back", () => {
  it("round-trips requiredEnv, optionalEnv and the basic pair, and keeps a combined guard inline", () => {
    // sentry: a default and two one-var guards; zzauthbasic: a basic credential; datadog: a default
    // beside a two-var `headers` guard, whose one message no `requiredEnv` can say. (zendesk's basic
    // pair round-trips in test/derive/round-trip.test.ts, which supplies its search filter.)
    for (const name of ["sentry", "zzauthbasic", "datadog"]) {
      const d = roundTrips(rawFixture(name));
      expect({ name, ok: d.ok }).toEqual({ name, ok: true });
    }
    const datadog = emit(rawFixture("datadog")).get("src/tools.ts")!;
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
    expect(derive(rawFixture(name)).ok).toBe(true);
    expect(derive(rawFixture(name), swap(from, to)).ok).toBe(false);
  });

  it("refuses a kit reader in a module on the hand-written helpers", () => {
    const sentry = rawFixture("sentry");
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
    const flat = (t: string) => t.replace(/\s+/g, "").replace(/,([})])/g, "$1");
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
