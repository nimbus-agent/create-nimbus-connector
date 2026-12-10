import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../src/derive/ast.ts";
import type { Blocker } from "../../src/derive/blockers.ts";
import { deriveSpec } from "../../src/derive/index.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import type { GeneratedFile } from "../../src/types.ts";
import { displayPath } from "../../src/types.ts";
import { parseSpecSansWriteSafety } from "../support/write-safety.ts";

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

/** One file's content out of an emitted set, by its displayed path. */
function pick(files: readonly GeneratedFile[], path: string): string {
  const f = files.find((x) => displayPath(x.path) === path);
  if (f === undefined) throw new Error(`no ${path} emitted`);
  return f.content;
}

const MANIFEST = JSON.stringify({
  id: "newrelic",
  displayName: "New Relic",
  version: "0.1.0",
  description: "Query New Relic.",
  author: "Nimbus",
  entrypoint: "dist/server.js",
  runtime: "bun",
  permissions: { network: ["api.newrelic.com"] },
  hitlRequired: [],
  syncInterval: 300,
  minNimbusVersion: "0.2.0",
});

/**
 * This repo's own emitter output for a one-tool hand-rolled "newrelic" connector on the servers
 * target: the bootstrap (`SERVER`) and the module every recognizer reads (`TOOLS`).
 */
const SERVER = [
  'import { createConnectorServer } from "../../../shared/connector-server.ts";',
  'import { registerNewrelicTools } from "./tools.ts";',
  "",
  'const { server, start } = createConnectorServer({ name: "nimbus-newrelic", version: "0.1.0" });',
  "",
  "registerNewrelicTools(server);",
  "",
  "await start();",
].join("\n");

const TOOLS = [
  'import { z } from "zod";',
  "import {",
  "  createRegisterSimpleTool,",
  "  createZodToolRegistrar,",
  "  mcpJsonResult as jsonResult,",
  '} from "../../../shared/mcp-tool-kit.ts";',
  "",
  "function apiKey(): string {",
  '  const k = process.env["NEW_RELIC_API_KEY"]?.trim();',
  '  if (k === undefined || k === "") {',
  '    throw new Error("NEW_RELIC_API_KEY is not set");',
  "  }",
  "  return k;",
  "}",
  "",
  "async function nrGet(path: string): Promise<unknown> {",
  "  const res = await fetch(`https://api.newrelic.com${path}`, {",
  '    headers: { "X-Api-Key": apiKey(), Accept: "application/json" },',
  "  });",
  "  const text = await res.text();",
  "  if (!res.ok) {",
  "    throw new Error(`New Relic ${String(res.status)}: ${text.slice(0, 400)}`);",
  "  }",
  "  return JSON.parse(text) as unknown;",
  "}",
  "",
  'export const NEWRELIC_TOOL_NAMES = ["newrelic_application_list"] as const;',
  "",
  "export function registerNewrelicTools(server: { tool: (...args: never) => unknown }): void {",
  "  const reg = createZodToolRegistrar(createRegisterSimpleTool(server));",
  "",
  '  reg("newrelic_application_list", "List APM applications.", z.object({}), async () =>',
  '    jsonResult(await nrGet("/v2/applications.json")),',
  "  );",
  "}",
].join("\n");

/** A one-tool hand-rolled spec, for the one case that needs the standalone target. */
const MANIFEST_SPEC_JSON = JSON.stringify({
  name: "newrelic",
  displayName: "New Relic",
  description: "Query New Relic.",
  serviceLabel: "New Relic",
  style: "hand-rolled",
  network: ["api.newrelic.com"],
  env: [{ vars: ["NEW_RELIC_API_KEY"], local: "apiKey", bindings: ["k"], required: true }],
  fetchHelper: {
    local: "nrGet",
    base: "https://api.newrelic.com",
    inlineHeaders: { "X-Api-Key": "${env.apiKey}" },
  },
  tools: [
    { name: "newrelic_application_list", description: "List.", path: "/v2/applications.json" },
  ],
});

const MANIFEST_REST = JSON.stringify({
  id: "zzrest",
  displayName: "ZZ Rest",
  version: "0.1.0",
  description: "ZZ Rest connector.",
  author: "Nimbus",
  entrypoint: "dist/server.js",
  runtime: "bun",
  permissions: { network: ["api.zzrest.test"] },
  hitlRequired: [],
  syncInterval: 300,
  minNimbusVersion: "0.2.0",
});

/** The two files this repo's emitter writes for a rest-kit connector named "zzrest" with the
 * schema-default title ("Zzrest"), on the servers target. */
const SERVER_REST = [
  'import { createConnectorServer } from "../../../shared/connector-server.ts";',
  'import { registerZzrestTools } from "./tools.ts";',
  "",
  'const { server, start } = createConnectorServer({ name: "nimbus-zzrest", version: "0.1.0" });',
  "",
  "registerZzrestTools(server);",
  "",
  "await start();",
].join("\n");

const TOOLS_REST = [
  'import { z } from "zod";',
  'import { createRegisterSimpleTool, createZodToolRegistrar } from "../../../shared/mcp-tool-kit.ts";',
  'import { makeRestToolRegistrar } from "../../../shared/rest-tool-kit.ts";',
  "",
  "async function zzFetch(",
  "  token: string,",
  "  path: string,",
  "  init?: RequestInit,",
  "): Promise<{ ok: boolean; status: number; json: unknown; text: string }> {",
  '  const url = path.startsWith("http") ? path : `https://api.zzrest.test${path}`;',
  "  const res = await fetch(url, {",
  "    ...init,",
  "    headers: {",
  "      Authorization: `Bearer ${token}`,",
  "      ...(init?.headers as Record<string, string> | undefined),",
  "    },",
  "  });",
  "  const text = await res.text();",
  "  let json: unknown;",
  "  try {",
  "    json = JSON.parse(text) as unknown;",
  "  } catch {",
  "    json = null;",
  "  }",
  "  return { ok: res.ok, status: res.status, json, text };",
  "}",
  "",
  'export const ZZREST_TOOL_NAMES = ["zzrest_item_list"] as const;',
  "",
  "export function registerZzrestTools(server: { tool: (...args: never) => unknown }): void {",
  "  const reg = createZodToolRegistrar(createRegisterSimpleTool(server));",
  "",
  "  const registerZzrestTool = makeRestToolRegistrar({",
  "    registrar: reg,",
  '    tokenEnv: "ZZREST_TOKEN",',
  '    serviceLabel: "ZZ Rest",',
  "    fetch: zzFetch,",
  "  });",
  "",
  '  registerZzrestTool("zzrest_item_list", "List items.", z.object({}), () => "/v1/items");',
  "}",
].join("\n");

/**
 * A minimal read-only-kit connector with one search tool and a non-default `title`
 * (`capitalize("zztitle")` is `"Zztitle"`, not `"ZZTitle"`) — built by this repo's own emitter,
 * shared by the three search-assembly tests below: the two blocker paths that sit BETWEEN
 * `recognizeTools` succeeding and the final spec assembly (missing filter file; a filter file
 * present but declaring the wrong export), and the title round trip neither of those exercises.
 */
const ZZTITLE_SPEC = {
  name: "zztitle",
  title: "ZZTitle",
  displayName: "ZZ Title",
  description: "Fixture for search-filter assembly checks.",
  serviceLabel: "ZZ Title",
  style: "read-only-kit",
  network: ["api.zztitle.test"],
  syncInterval: 600,
  minNimbusVersion: "0.2.0",
  env: [{ vars: ["ZZTITLE_TOKEN"], local: "headers", auth: "bearer", required: true }],
  fetchHelper: { local: "zzGet", base: "https://api.zztitle.test", headers: "headers" },
  tools: [
    {
      name: "zztitle_search",
      description: "Search.",
      impl: "search",
      path: "/v1/items",
      filter: { export: "filterZztitleItems", fields: ["a", "b"] },
    },
  ],
};

/**
 * The two facts `matchClientCredentials` (server/env.ts) and the fetch-helper recognizers recover
 * INDEPENDENTLY and that only this module can hold against each other — the same class of guard
 * as `rest-fetch-helper-name-mismatch` below, and both newly reachable as of task 8.
 *
 * A GET and a POST, so both helpers are emitted and each has to agree separately.
 */
const CC_SPEC = {
  name: "zzcc",
  displayName: "ZZ CC",
  description: "Fixture for the client-credentials cross-checks.",
  serviceLabel: "ZZ CC",
  style: "hand-rolled",
  network: ["api.zzcc.test"],
  syncInterval: 300,
  minNimbusVersion: "0.2.0",
  env: [
    {
      vars: ["ZZCC_CLIENT_ID", "ZZCC_CLIENT_SECRET"],
      local: "authHeaders",
      bindings: ["id", "secret"],
      auth: "client-credentials",
      tokenUrl: "https://api.zzcc.test/oauth/token",
      credentialsIn: "basic",
    },
  ],
  fetchHelper: { local: "zzGet", base: "https://api.zzcc.test", headers: "authHeaders" },
  tools: [
    { name: "zzcc_item_list", description: "List items.", path: "/v1/items", args: {} },
    {
      name: "zzcc_item_create",
      description: "Create an item.",
      method: "POST",
      effect: "write",
      args: { title: { type: "string", min: 1 } },
      path: "/v1/items",
    },
  ],
};

/** A bearer connector, identical in shape but for the auth mode — its accessor is synchronous. */
const BEARER_SPEC = {
  ...CC_SPEC,
  name: "zzbearer",
  displayName: "ZZ Bearer",
  serviceLabel: "ZZ Bearer",
  network: ["api.zzbearer.test"],
  env: [{ vars: ["ZZBEARER_TOKEN"], local: "authHeaders", auth: "bearer" }],
  fetchHelper: {
    local: "zzGet",
    base: "https://api.zzbearer.test",
    headers: "authHeaders",
    // The hand-written helpers, whose `await` this file's cross-checks corrupt.
    handWritten: true,
  },
};

/** The bootstrap, `src/tools.ts` (the module every corruption below edits) and the manifest. */
function emitPair(spec: unknown): { server: string; tools: string; manifest: string } {
  const files = formatAll(generate(parseSpecSansWriteSafety(spec)));
  return {
    server: pick(files, "src/server.ts"),
    tools: pick(files, "src/tools.ts"),
    manifest: pick(files, "nimbus.extension.json"),
  };
}

describe("deriveSpec, client-credentials cross-checks", () => {
  it("derives the pristine module, so every corruption below is one edit from a producible shape", () => {
    const result = deriveSpec(emitPair(CC_SPEC));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec).toMatchObject({
      env: [
        {
          vars: ["ZZCC_CLIENT_ID", "ZZCC_CLIENT_SECRET"],
          local: "authHeaders",
          auth: "client-credentials",
          tokenUrl: "https://api.zzcc.test/oauth/token",
          credentialsIn: "basic",
        },
      ],
      fetchHelper: { local: "zzGet", headers: "authHeaders" },
    });
  });

  it("leaves the wrapper UNCLAIMED when the token exchange is malformed — the plain-accessor pass must not pick it up as an env entry the module never declared", () => {
    // The hazard is not a confusing message: it is Pass B claiming `authHeaders` as a standalone
    // accessor after Pass A' refused the group, which derives a spec carrying a bogus plain env
    // entry. What stops it is `recognizeOne`'s async/return-type pin (task 1) — an interaction
    // between two tasks, which is exactly the kind of thing that survives until someone reorders
    // them, so it is proved here rather than assumed.
    const { server, tools, manifest } = emitPair(CC_SPEC);
    const corrupted = tools.replace("let tokenExpiresAt = 0;", "let tokenExpiresAt = 1;");
    expect(corrupted).not.toBe(tools);

    const result = deriveSpec({ server, tools: corrupted, manifest });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // Reported as unclaimed, NOT silently absorbed into an env entry.
    expect(result.blockers.some((b) => b.kind === "function:authHeaders")).toBe(true);
    expect(result.blockers.some((b) => b.kind === "function:token")).toBe(true);
  });

  it("blocks a module whose emitted comment was stripped (the round trip cannot see it)", () => {
    // `renderTokenFunction` writes three `//` lines above `const ttl`, and it is the only emitter
    // in src/emit/ that puts a comment into src/server.ts at all. A claim is a byte range, so an
    // unpinned comment is claimed with the statements around it and vanishes on re-emission —
    // `ok: true` for a module the derived spec provably cannot regenerate. Neither byte gate can
    // catch it: both emit the comment going in and coming out, so the input and the re-emission
    // agree with each other while disagreeing with the module actually read.
    const { server, tools, manifest } = emitPair(CC_SPEC);
    const corrupted = tools
      .split("\n")
      .filter((line) => !line.trim().startsWith("// Renew a little early"))
      .join("\n");
    expect(corrupted).not.toBe(tools);
    // The defect it stands in for, stated as the assertion it is: before the pin, this derived.
    expect(deriveSpec({ server, tools: corrupted, manifest }).ok).toBe(false);

    // And the group is reported statement by statement rather than half-claimed.
    const result = deriveSpec({ server, tools: corrupted, manifest });
    if (result.ok) return;
    expect(result.blockers.some((b) => b.kind === "function:token")).toBe(true);
    expect(result.blockers.some((b) => b.kind === "function:authHeaders")).toBe(true);
  });

  it("blocks a token exchange naming a different service than the fetch helper does", () => {
    // One `spec.serviceLabel` writes the token function's two error messages AND the fetch
    // helper's — recovered by two recognizers that never see each other.
    const { server, tools, manifest } = emitPair(CC_SPEC);
    const corrupted = tools
      .replace("ZZ CC token exchange", "Other Service token exchange")
      .replace("ZZ CC token response missing", "Other Service token response missing");
    expect(corrupted).not.toBe(tools);

    const result = deriveSpec({ server, tools: corrupted, manifest });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["env:token-service-label-mismatch"]);
  });

  it("blocks a client-credentials module whose read helper does NOT await its headers accessor", () => {
    const { server, tools, manifest } = emitPair(CC_SPEC);
    const corrupted = tools.replace(
      "{ headers: await authHeaders() }",
      "{ headers: authHeaders() }",
    );
    expect(corrupted).not.toBe(tools);

    const result = deriveSpec({ server, tools: corrupted, manifest });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["fetch-helper:headers-await-mismatch"]);
  });

  it("blocks a client-credentials module whose WRITE helper does not await, though its read helper does", () => {
    // Each helper is checked against the env separately, which is why `agreesWithReadHelper`
    // does not compare the flag: two helpers disagreeing means at least one disagrees with the
    // env, and it is named here rather than as a vaguer helper-vs-helper mismatch.
    const { server, tools, manifest } = emitPair(CC_SPEC);
    const corrupted = tools.replace(
      'headers: { ...(await authHeaders()), "Content-Type": "application/json" }',
      'headers: { ...authHeaders(), "Content-Type": "application/json" }',
    );
    expect(corrupted).not.toBe(tools);

    const result = deriveSpec({ server, tools: corrupted, manifest });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["fetch-helper:headers-await-mismatch"]);
  });

  it("blocks a BEARER module that awaits its headers accessor — the direction the widened accessor branch newly makes reachable", () => {
    // `headerOption` writes `await` only for the client-credentials accessor, so this module
    // re-emits WITHOUT the await: a claimed statement it does not reproduce, and one no byte
    // diff could see, since the recovered `fetchHelper` fields are identical either way.
    const { server, tools, manifest } = emitPair(BEARER_SPEC);
    const corrupted = tools
      .replace("{ headers: authHeaders() }", "{ headers: await authHeaders() }")
      .replace("...authHeaders()", "...(await authHeaders())");
    expect(corrupted).not.toBe(tools);

    const result = deriveSpec({ server, tools: corrupted, manifest });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["fetch-helper:headers-await-mismatch"]);
  });
});

describe("deriveSpec, search-filter assembly checks (Trap 6 and its neighbours)", () => {
  it("blocks a recognized search tool when no filter file was supplied, rather than deriving a spec that regenerates a different filter", () => {
    const files = formatAll(generate(parseSpecSansWriteSafety(ZZTITLE_SPEC)));
    const server = pick(files, "src/server.ts");
    const tools = pick(files, "src/tools.ts");
    const manifest = pick(files, "nimbus.extension.json");
    // filter deliberately omitted — this is the case an absent src/search-filter.ts alongside a
    // recognized search tool must refuse, not silently pass through.
    const result = deriveSpec({ server, tools, manifest });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["missing-file:src/search-filter.ts"]);
  });

  it("blocks a filter file that declares a different export than the one the search tool references", () => {
    const files = formatAll(generate(parseSpecSansWriteSafety(ZZTITLE_SPEC)));
    const server = pick(files, "src/server.ts");
    const tools = pick(files, "src/tools.ts");
    const manifest = pick(files, "nimbus.extension.json");
    // The tool's reg() call still names "filterZztitleItems" — only the filter FILE's own
    // export is renamed, so the two sides disagree the way a hand-edited or corrupted directory
    // could.
    const filter = pick(files, "src/search-filter.ts").replaceAll(
      "filterZztitleItems",
      "filterSomethingElse",
    );
    const result = deriveSpec({ server, tools, manifest, filter });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["search-filter:mismatch"]);
  });

  it("recovers a non-default title from the search-filter type alias, verifying the full round trip — spec.title's two real consumers (src/search-filter.ts's type alias and README.md), plus src/server.ts and nimbus.extension.json asserted as general round-trip coverage even though neither reads spec.title at all", () => {
    const files = formatAll(generate(parseSpecSansWriteSafety(ZZTITLE_SPEC)));
    const server = pick(files, "src/server.ts");
    const tools = pick(files, "src/tools.ts");
    const manifest = pick(files, "nimbus.extension.json");
    const filter = pick(files, "src/search-filter.ts");

    const result = deriveSpec({ server, tools, manifest, filter });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.title).toBe("ZZTitle");

    const reFiles = formatAll(generate(parseSpecSansWriteSafety(result.spec)));
    for (const path of [
      "src/server.ts",
      "src/tools.ts",
      "src/search-filter.ts",
      "nimbus.extension.json",
      "README.md",
    ]) {
      expect(pick(reFiles, path)).toBe(pick(files, path));
    }
  });
});

describe("deriveSpec, rest-kit registrar/title and fetch-helper-name cross-checks", () => {
  it("derives a whole rest-kit connector, omitting title when the registrar is the schema default", () => {
    const result = deriveSpec({ server: SERVER_REST, tools: TOOLS_REST, manifest: MANIFEST_REST });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.spec).toMatchObject({
      name: "zzrest",
      style: "rest-kit",
      serviceLabel: "ZZ Rest",
      env: [{ vars: ["ZZREST_TOKEN"], local: "restAuthToken", auth: "bearer" }],
      fetchHelper: { local: "zzFetch", base: "https://api.zzrest.test" },
    });
    // The whole point of checking the default FIRST in recognizeRestTitle: a registrar shaped
    // exactly as the schema would emit it must not grow an unnecessary explicit "title".
    expect("title" in result.spec).toBe(false);
  });

  it("recovers a non-default title from a registrar name the schema default does not explain, verifying the round trip", () => {
    // Both files: the bootstrap's `registerZzrestTools` carries the same title fragment, so a
    // renamed title renames it too, exactly as the emitter would write it.
    const server = SERVER_REST.replaceAll("registerZzrestTool", "registerCustomNameTool");
    const tools = TOOLS_REST.replaceAll("registerZzrestTool", "registerCustomNameTool");
    const result = deriveSpec({ server, tools, manifest: MANIFEST_REST });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.title).toBe("CustomName");
  });

  it("refuses a registrar name that does not fit register<Title>Tool at all", () => {
    // Both files: the bootstrap's `registerZzrestTools` carries the same title fragment, so a
    // renamed title renames it too, exactly as the emitter would write it.
    const server = SERVER_REST.replaceAll("registerZzrestTool", "handleZzrestTool");
    const tools = TOOLS_REST.replaceAll("registerZzrestTool", "handleZzrestTool");
    const result = deriveSpec({ server, tools, manifest: MANIFEST_REST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["unrecognized-registrar-name"]);
  });

  it("refuses a registrar name no title reproduces — an underscore sanitizes away on re-encode", () => {
    // "_custom" fits register<X>Tool's shape (a JS identifier may contain "_"), but
    // registrarNameFor strips it on re-encode: neither the recovered fragment nor the schema
    // default reproduces "register_customTool" byte-for-byte. This is the case blind trust in
    // the regex capture (rather than verifying the round trip) would have gotten wrong.
    // Both files: the bootstrap's `registerZzrestTools` carries the same title fragment, so a
    // renamed title renames it too, exactly as the emitter would write it.
    const server = SERVER_REST.replaceAll("registerZzrestTool", "register_customTool");
    const tools = TOOLS_REST.replaceAll("registerZzrestTool", "register_customTool");
    const result = deriveSpec({ server, tools, manifest: MANIFEST_REST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["unrecognized-registrar-name"]);
  });

  it("refuses when the factory's fetch: value disagrees with the recognized fetch helper's own name", () => {
    // The reviewer's own repro: naming the factory's fetch after something else recognizable
    // (here, `otherFetch`) rather than the function recognizeRestFetchHelper actually found
    // (zzFetch) — everything is individually claimed, so only a cross-check catches it. Not `fetch: fetch`: that longhand is now refused earlier, by
    // objectProps' shorthand pin, and would never reach the cross-check this test is about.
    const tools = TOOLS_REST.replace("fetch: zzFetch,", "fetch: otherFetch,");
    const result = deriveSpec({ server: SERVER_REST, tools, manifest: MANIFEST_REST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["rest-fetch-helper-name-mismatch"]);
  });

  it("blocks a rest-kit connector with one unrecognized statement, naming it", () => {
    // `deriveRestKitSpec` runs its OWN totality rule, checked before either rest recognizer's
    // `undefined` case so that an unclaimed statement reports on its own bucket rather than
    // collapsing into the generic "unrecognized-handler". Nothing else exercises that path —
    // the hand-rolled twin below is a different function, one style over.
    const tools = `${TOOLS_REST}
import { listTools } from "./tools.ts";`;
    const result = deriveSpec({ server: SERVER_REST, tools, manifest: MANIFEST_REST });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["import-from:./tools.ts"]);
  });

  /**
   * The generic arm that sits AFTER the totality rule above: every statement the module does have
   * is claimed, yet one of the three things a rest-kit spec is assembled from was never recognized.
   * Totality cannot see an ABSENT statement, only an unclaimed one, so without this arm assembly
   * would go on to read `restFetchHelper.local` off `undefined` — a TypeError out of the deriver
   * rather than a blocker, taking `reach` down with it. Both removals below leave nothing
   * unclaimed, which is what proves they reach this arm and not the one above.
   */
  it("blocks a rest-kit module whose fetch helper is absent, though everything it does contain is claimed", () => {
    const start = TOOLS_REST.indexOf("async function zzFetch(");
    const end = TOOLS_REST.indexOf("export const ZZREST_TOOL_NAMES");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const tools = TOOLS_REST.slice(0, start) + TOOLS_REST.slice(end);

    const result = deriveSpec({ server: SERVER_REST, tools, manifest: MANIFEST_REST });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers).toEqual([
      {
        kind: "unrecognized-handler",
        detail: "a rest-kit registrar, its calls, or its fetch helper were not understood",
        line: 0,
      },
    ]);
  });

  it("blocks a rest-kit module with no registrar factory and no registrations, rather than deriving one", () => {
    // From the factory to the register function's closing brace — the factory and the one
    // registration, leaving `register<X>Tools` holding only its registrar const.
    const start = TOOLS_REST.indexOf("const registerZzrestTool = makeRestToolRegistrar({");
    const end = TOOLS_REST.lastIndexOf("}");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const tools = TOOLS_REST.slice(0, start) + TOOLS_REST.slice(end);

    const result = deriveSpec({ server: SERVER_REST, tools, manifest: MANIFEST_REST });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    // The whole blocker, not just its kind: the kind alone is shared by the shared-style path's
    // own "a reg() handler was not understood", and only the detail says which arm refused.
    expect(result.blockers).toEqual([
      {
        kind: "unrecognized-handler",
        detail: "a rest-kit registrar, its calls, or its fetch helper were not understood",
        line: 0,
      },
    ]);
  });

  it("refuses a rest-kit connector when hitlRequired demands an effect no recognized tool can carry", () => {
    // Every tool TOOLS_REST declares is GET, so no attribution reproduces a declared "write" —
    // the rest-kit path's own call into attributeEffects, exercised past every earlier check.
    const unattributable = JSON.stringify({
      ...JSON.parse(MANIFEST_REST),
      hitlRequired: ["write"],
    });
    const result = deriveSpec({ server: SERVER_REST, tools: TOOLS_REST, manifest: unattributable });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["manifest:unattributable-hitl"]);
  });
});

describe("deriveSpec", () => {
  it("derives a whole hand-rolled connector", () => {
    const result = deriveSpec({ server: SERVER, tools: TOOLS, manifest: MANIFEST });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.spec).toMatchObject({
      name: "newrelic",
      displayName: "New Relic",
      serviceLabel: "New Relic",
      style: "hand-rolled",
      env: [{ vars: ["NEW_RELIC_API_KEY"], local: "apiKey", bindings: ["k"], required: true }],
      fetchHelper: { local: "nrGet", base: "https://api.newrelic.com" },
    });
  });

  it("blocks a connector with one unrecognized statement, naming it", () => {
    const tools = `${TOOLS}\nimport { listTools } from "./tools.ts";`;
    const result = deriveSpec({ server: SERVER, tools, manifest: MANIFEST });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["import-from:./tools.ts"]);
  });

  it("reports a parse failure as a blocker rather than throwing", () => {
    const result = deriveSpec({ server: "const = ;", manifest: MANIFEST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers[0]?.kind).toBe("parse-error");
  });

  it("reports an unreadable manifest as a blocker rather than throwing", () => {
    const result = deriveSpec({ server: SERVER, tools: TOOLS, manifest: "{not json" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers[0]?.kind).toBe("no-manifest");
  });

  it("recovers a non-default title from the register function's name", () => {
    // Nothing else in a hand-rolled connector with no search tool carries the title, so the
    // register name is the only witness — and the recovered title must regenerate it exactly.
    const server = SERVER.replaceAll("registerNewrelicTools", "registerNewRelicTools");
    const tools = TOOLS.replaceAll("registerNewrelicTools", "registerNewRelicTools");
    const result = deriveSpec({ server, tools, manifest: MANIFEST });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec["title"]).toBe("NewRelic");
    const regenerated = formatAll(generate(parseSpecSansWriteSafety(result.spec)));
    // SERVER and TOOLS are joined without the trailing newline the emitter writes.
    expect(pick(regenerated, "src/server.ts")).toBe(`${server}
`);
    expect(pick(regenerated, "src/tools.ts")).toBe(`${tools}
`);
  });

  it("blocks a register function whose name no title reproduces", () => {
    for (const register of ["setupNewrelic", "registerNew_relicTools"]) {
      const server = SERVER.replaceAll("registerNewrelicTools", register);
      const tools = TOOLS.replaceAll("registerNewrelicTools", register);
      const result = deriveSpec({ server, tools, manifest: MANIFEST });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.blockers.map((b) => b.kind)).toEqual(["unrecognized-register-name"]);
    }
  });

  it("blocks a standalone module whose frame it does not recognize", () => {
    const server = 'import { mcpJsonResult } from "@nimbus-dev/sdk/connector-kit";\n';
    const result = deriveSpec({ server, manifest: MANIFEST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["frame:no-mcp-server"]);
  });

  it("blocks a bootstrap whose entry import it does not recognize", () => {
    // "read-only-kit.ts" is not "run-read-only-mcp-connector.ts" — neither entry import matches,
    // so this is named by bootstrapFailureKind (server/bootstrap.ts) rather than a bare bucket.
    // Rewritten from the single-file "frame:no-kit-import" case: that layout is no longer read.
    const server = 'import { runReadOnlyMcpConnector } from "../../../shared/read-only-kit.ts";';
    const result = deriveSpec({ server, tools: TOOLS, manifest: MANIFEST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers[0]?.kind).toBe("bootstrap:no-entry-import");
  });

  it("blocks a frame with no fetch helper, even though totality is satisfied", () => {
    const server = SERVER.replaceAll("newrelic", "empty").replaceAll("Newrelic", "Empty");
    const tools = [
      "import {",
      "  createRegisterSimpleTool,",
      "  createZodToolRegistrar,",
      '} from "../../../shared/mcp-tool-kit.ts";',
      "",
      "export const EMPTY_TOOL_NAMES = [] as const;",
      "",
      "export function registerEmptyTools(server: { tool: (...args: never) => unknown }): void {",
      "  const reg = createZodToolRegistrar(createRegisterSimpleTool(server));",
      "}",
    ].join("\n");
    const result = deriveSpec({ server, tools, manifest: MANIFEST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["no-fetch-helper"]);
  });

  /**
   * The same shape one recognizer further on: a frame AND a fetch helper, but not one reg() call.
   * `recognizeTools` refuses zero registrations rather than returning `{ tools: [] }` — a spec with
   * no tools passes parseSpec and validateSpec and regenerates a connector that never existed, a
   * false `emits` — and refusing claims nothing, so with no reg() statement there is nothing left
   * for the totality rule to report either. This arm is the only thing between that module and an
   * `ok: true`.
   */
  it("blocks a hand-rolled module with no reg() call at all, rather than deriving tools: []", () => {
    // Indented: the registration sits inside registerNewrelicTools.
    const registration = [
      '  reg("newrelic_application_list", "List APM applications.", z.object({}), async () =>',
      '    jsonResult(await nrGet("/v2/applications.json")),',
      "  );",
    ].join("\n");
    const tools = TOOLS.replace(registration, "");
    expect(tools).not.toBe(TOOLS);

    const result = deriveSpec({ server: SERVER, tools, manifest: MANIFEST });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers).toEqual([
      { kind: "unrecognized-handler", detail: "a reg() handler was not understood", line: 0 },
    ]);
  });

  it("refuses a hand-rolled connector when hitlRequired demands an effect no recognized tool can carry", () => {
    // TOOLS' only tool is a GET, so no attribution reproduces a declared "write" — the
    // shared-style path's own call into attributeEffects, exercised past every earlier check.
    const unattributable = JSON.stringify({ ...JSON.parse(MANIFEST), hitlRequired: ["write"] });
    const result = deriveSpec({ server: SERVER, tools: TOOLS, manifest: unattributable });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["manifest:unattributable-hitl"]);
  });

  // A real write tool IS reachable through deriveSpec() now — `recognizeWriteHelper` claims the
  // hand-rolled `<local>Send` and `recognizeOneCall` reads the rest-kit arity-5 initFn, so
  // `zzwriteonly` and `zzwriterest` both round-trip rather than blocking.
  it("attaches no $effectAmbiguity when attribution is a no-op, and the spec re-parses", () => {
    const result = deriveSpec({ server: SERVER, tools: TOOLS, manifest: MANIFEST });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect("$effectAmbiguity" in result).toBe(false);
    expect("$effectAmbiguity" in result.spec).toBe(false);
    expect(() => parseSpecSansWriteSafety(result.spec)).not.toThrow();
  });

  /**
   * The AMBIGUOUS attribution path, end-to-end at last (Task 7 follow-up). It used to need two
   * or more METHOD-carrying tools competing for one declared effect, and every write fixture so
   * far carries a single candidate per effect — no recognizer reached this before `recognizeTools`
   * could read a stub at all. A stub reaches it a different way: it carries no `method`, so it is
   * never itself the attributed tool, but `attributeEffects`'s own docstring is what actually
   * fires here — a stub is a silent SECOND candidate for whatever effect this function attributes
   * to a real tool, since `ToolSchema` lets a stub declare any effect it likes. A spec, not a
   * fixture, is enough to exercise it — see `attributeEffects`'s own direct unit coverage
   * (test/derive/effect.test.ts) for the exhaustive case table this end-to-end test does not
   * repeat.
   */
  const STUB_AMBIGUITY_SPEC = {
    name: "zzeffectstub",
    displayName: "Zz Effect Stub",
    description: "Fixture for the stub effect-ambiguity path.",
    serviceLabel: "ZzEffectStub",
    style: "hand-rolled",
    env: [{ vars: ["ZZEFFECTSTUB_TOKEN"], local: "headers", auth: "bearer", required: true }],
    fetchHelper: { local: "zzGet", base: "https://api.zzeffectstub.test", headers: "headers" },
    tools: [
      {
        name: "zzeffectstub_list",
        description: "Not yet implemented.",
        impl: "stub",
        effect: "write",
      },
      {
        name: "zzeffectstub_create",
        description: "Create an item.",
        method: "POST",
        effect: "write",
        path: "/v1/items",
        args: { title: { type: "string", min: 1 } },
      },
    ],
  };

  /**
   * The servers target's two files, read as a pair. Rewritten from the pre-move "shim" suite
   * (Task 10), which read a single-file frame plus an optional `./tools.ts`: that layout is no
   * longer read, and every case below is the same question asked of the layout that replaced it
   * — the bootstrap is read whole, and every tool, helper and import is read in `tools.ts` and
   * blocks THERE, under that file's name.
   */
  describe("the servers target's bootstrap + tools.ts pair", () => {
    const SHIM_SERVER = [
      'import { runReadOnlyMcpConnector } from "../../../shared/run-read-only-mcp-connector.ts";',
      'import { registerZzshimTools } from "./tools.ts";',
      "",
      'await runReadOnlyMcpConnector("nimbus-zzshim", (reg) => registerZzshimTools(reg));',
    ].join("\n");

    /** The read-only-kit `tools.ts` this repo's emitter writes for a one-tool "zzshim". */
    const SHIM_TOOLS = [
      'import { z } from "zod";',
      'import { mcpJsonResult as jsonResult } from "../../../shared/mcp-tool-kit.ts";',
      'import type { ZodToolRegistrar } from "../../../shared/run-read-only-mcp-connector.ts";',
      "",
      "function headers(): Record<string, string> {",
      '  const zzshimToken = process.env["ZZSHIM_TOKEN"]?.trim();',
      '  if (zzshimToken === undefined || zzshimToken === "") {',
      '    throw new Error("ZZSHIM_TOKEN is not set");',
      "  }",
      '  return { Authorization: `Bearer ${zzshimToken}`, Accept: "application/json" };',
      "}",
      "",
      "async function zzGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.zzshim.test${path}`, { headers: headers() });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`ZZ Shim ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
      "",
      'export const ZZSHIM_TOOL_NAMES = ["zzshim_list"] as const;',
      "",
      "export function registerZzshimTools(reg: ZodToolRegistrar): void {",
      '  reg("zzshim_list", "List things.", z.object({}), async () =>',
      '    jsonResult(await zzGet("/v1/things")),',
      "  );",
      "}",
      "",
    ].join("\n");

    /** A `tools.ts` frame around `body`: the type import, the names const and the register function. */
    function toolsAround(body: readonly string[], prologue: readonly string[] = []): string {
      return [
        'import type { ZodToolRegistrar } from "../../../shared/run-read-only-mcp-connector.ts";',
        ...prologue,
        'export const ZZSHIM_TOOL_NAMES = ["zzshim_list"] as const;',
        "export function registerZzshimTools(reg: ZodToolRegistrar): void {",
        ...body,
        "}",
        "",
      ].join("\n");
    }

    it("blocks a bootstrap whose tools.ts was not supplied, naming the missing file", () => {
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["missing-file:src/tools.ts"]);
    });

    it("refuses a bootstrap whose call names something the import does not bind", () => {
      const server = SHIM_SERVER.replace("registerZzshimTools(reg));", "somethingElse(reg));");
      const result = deriveSpec({ server, tools: SHIM_TOOLS, manifest: MANIFEST });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["bootstrap:unrecognized"]);
    });

    it("refuses a bootstrap whose tools import is not ./tools.ts", () => {
      const server = SHIM_SERVER.replace('"./tools.ts"', '"some-package"');
      const result = deriveSpec({ server, tools: SHIM_TOOLS, manifest: MANIFEST });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["bootstrap:unrecognized"]);
    });

    it("refuses a bootstrap with one statement more than the emitter writes", () => {
      const server = `${SHIM_SERVER}\nextraCall();`;
      const result = deriveSpec({ server, tools: SHIM_TOOLS, manifest: MANIFEST });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["bootstrap:unrecognized"]);
    });

    it("ignores a supplied tools.ts entirely for a standalone connector, which is one file", () => {
      // The standalone target never reads a second file. SHIM_TOOLS is deliberately a tools.ts
      // that WOULD derive beside a bootstrap, so a regression that read it would show up as a
      // difference rather than as "nothing happened either way". Deep equality, not just `ok`.
      const files = formatAll(
        generate(parseSpecSansWriteSafety(JSON.parse(MANIFEST_SPEC_JSON)), {
          target: "standalone",
        }),
      );
      const server = pick(files, "src/server.ts");
      const manifest = pick(files, "nimbus.extension.json");
      const withTools = deriveSpec({ server, manifest, tools: SHIM_TOOLS });
      const without = deriveSpec({ server, manifest });
      expect(withTools).toEqual(without);
      // Non-vacuity: two identical failures would also be equal.
      expect(without.ok).toBe(true);
    });

    it("feeds tools.ts to the tool recognizers, deriving the pair end-to-end", () => {
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools: SHIM_TOOLS });
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      // The tool itself, not merely `ok` — the registration lives in the OTHER file, so its
      // presence is the whole claim being made.
      expect((result.spec["tools"] as { name: string }[]).map((t) => t.name)).toEqual([
        "zzshim_list",
      ]);
    });

    it("blocks a registration whose fetch helper is nowhere, in tools.ts", () => {
      // With no helper recognized `recognizeTools` refuses before claiming anything, so the
      // registration reaches the totality rule as its own blocker — in the file it is in.
      const tools = toolsAround([
        '  reg("zzshim_list", "List things.", {}, async () => ({ ok: true }));',
      ]);
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["call:reg"]);
      expect(result.blockers[0]?.file).toBe("src/tools.ts");
    });

    it("blocks on a statement inside the register function that is not a registration", () => {
      // recognizeTools SKIPS a statement that is not a reg() call; the register function's body is
      // spliced into what the totality rule walks, so this hoisted const is still verified.
      const tools = SHIM_TOOLS.replace(
        "export function registerZzshimTools(reg: ZodToolRegistrar): void {",
        [
          "export function registerZzshimTools(reg: ZodToolRegistrar): void {",
          '  const prefix = "/v1";',
        ].join("\n"),
      );
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      const [blocker] = result.blockers;
      expect(blocker?.file).toBe("src/tools.ts");
      expect(blocker?.detail).toContain('const prefix = "/v1"');
    });

    it("blocks on a helper tools.ts declares, and says which file it is in", () => {
      // Claiming is NOT transitive: a helper called from a claimed registration is still unclaimed.
      const tools = toolsAround(
        ['  reg("zzshim_list", "List things.", {}, async () => ({ ok: shorten("xyz") }));'],
        ["function shorten(s: string) { return s.slice(0, 5); }"],
      );
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools });

      expect(result.ok).toBe(false);
      const blocker = (result as { blockers: Blocker[] }).blockers.find((b) =>
        b.kind.startsWith("function:"),
      );
      expect(blocker).toBeDefined();
      expect(blocker!.file).toBe("src/tools.ts");
      // Content, not merely presence: a blocker built against the WRONG source still has a
      // non-empty detail, which is what would let a byte-offset bug survive this test.
      expect(blocker!.detail).toContain("function shorten");
    });

    it("blocks on an import tools.ts makes, rather than treating an external one as free", () => {
      const tools = toolsAround(
        [
          '  reg("zzshim_list", "List things.", {}, async () => ({ ok: readFileSync !== undefined }));',
        ],
        ['import { readFileSync } from "node:fs";'],
      );
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools });
      expect(result.ok).toBe(false);
      expect(
        (result as { blockers: Blocker[] }).blockers.some((b) => b.file === "src/tools.ts"),
      ).toBe(true);
    });

    it("says tools.ts was read and refused when the register function is arrow-bound", () => {
      const arrow = "export const registerZzshimTools = (reg: ZodToolRegistrar) => {};\n";
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools: arrow });
      const [blocker] = (result as { blockers: Blocker[] }).blockers;

      expect(blocker!.kind).toBe("frame:registrar-not-a-declaration");
      expect(blocker!.detail).toContain("read and refused");
      expect(blocker!.detail).not.toContain("not supplied");
    });

    it("says tools.ts was not supplied when it was not, rather than that it was refused", () => {
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST });
      const [blocker] = (result as { blockers: Blocker[] }).blockers;
      expect(blocker!.kind).toBe("missing-file:src/tools.ts");
      expect(blocker!.detail).toContain("not supplied");
    });

    it("blocks when the exported tool names disagree with the registrations", () => {
      const tools = SHIM_TOOLS.replace('["zzshim_list"]', '["zzshim_other"]');
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["frame:tool-names-mismatch"]);
    });

    it("refuses a tools.ts with no exported tool names", () => {
      const tools = SHIM_TOOLS.replace(
        'export const ZZSHIM_TOOL_NAMES = ["zzshim_list"] as const;',
        "",
      );
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers.map((b) => b.kind)).toEqual(["frame:no-tool-names"]);
    });

    it("reports an unparseable tools.ts as a blocker rather than throwing", () => {
      const result = deriveSpec({ server: SHIM_SERVER, manifest: MANIFEST, tools: "const = ;" });
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.blockers[0]?.kind).toBe("parse-error:src/tools.ts");
    });
  });

  it("attaches $effectAmbiguity when a stub sits beside a write tool competing for the same declared effect", () => {
    const files = formatAll(generate(parseSpecSansWriteSafety(STUB_AMBIGUITY_SPEC)));
    const server = pick(files, "src/server.ts");
    const tools = pick(files, "src/tools.ts");
    const manifest = pick(files, "nimbus.extension.json");

    const result = deriveSpec({ server, tools, manifest });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.$effectAmbiguity).toEqual(["write"]);

    // Byte-safe, not wrong: emitManifest's hitlRequired is a deduplicated SET, so it reproduces
    // "write" whichever tool the derived spec attributes it to, and src/server.ts never reads
    // `effect` at all — the ambiguity is real (a human editing this spec cannot tell which tool
    // the author meant) without costing a single byte.
    const reFiles = formatAll(generate(parseSpecSansWriteSafety(result.spec)));
    expect(pick(reFiles, "src/server.ts")).toBe(server);
    expect(pick(reFiles, "src/tools.ts")).toBe(tools);
    expect(pick(reFiles, "nimbus.extension.json")).toBe(manifest);
  });
});

/**
 * The handshake lives in two files that are read apart: `src/server.ts` connects through
 * `./handshake.js` or does not, and `nimbus.extension.json` declares `contractVersions` or does
 * not. `recognizeFrame` never sees the manifest, so the agreement is checked where both meet, and
 * either disagreement is a module this generator cannot have written.
 */
describe("deriveSpec holds the handshake against the manifest", () => {
  const fixture = async (name: string): Promise<Record<string, unknown>> =>
    JSON.parse(await Bun.file(`${import.meta.dir}/../../fixtures/${name}.spec.json`).text());

  async function emittedStandalone(name: string): Promise<{ server: string; manifest: string }> {
    const files = formatAll(
      generate(parseSpecSansWriteSafety(await fixture(name)), { target: "standalone" }),
    );
    return { server: pick(files, "src/server.ts"), manifest: pick(files, "nimbus.extension.json") };
  }

  function withoutContractVersions(manifest: string): string {
    const { contractVersions: _dropped, ...rest } = JSON.parse(manifest) as Record<string, unknown>;
    expect(_dropped).toEqual(["1"]);
    return JSON.stringify(rest, null, 2);
  }

  it("blocks a server that handshakes under a manifest that declares no contractVersions", async () => {
    const files = await emittedStandalone("zzhandshake");
    const result = deriveSpec({ ...files, manifest: withoutContractVersions(files.manifest) });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["handshake:manifest-mismatch"]);
    expect(result.blockers[0]?.detail).toContain("src/server.ts");
    expect(result.blockers[0]?.detail).toContain("nimbus.extension.json");
  });

  it("blocks a manifest that declares contractVersions over a server that never handshakes", async () => {
    const files = await emittedStandalone("zzstandalone");
    const manifest = JSON.stringify({ ...JSON.parse(files.manifest), contractVersions: ["1"] });
    const result = deriveSpec({ ...files, manifest });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.blockers.map((b) => b.kind)).toEqual(["handshake:manifest-mismatch"]);
  });

  it("blocks a servers-target manifest that declares contractVersions — that bootstrap cannot handshake", () => {
    const manifest = JSON.stringify({ ...JSON.parse(MANIFEST), contractVersions: ["1"] });
    const result = deriveSpec({ server: SERVER, tools: TOOLS, manifest });
    expect(result.ok).toBe(false);
    if (!result.ok)
      expect(result.blockers.map((b) => b.kind)).toEqual(["handshake:manifest-mismatch"]);
  });
});
