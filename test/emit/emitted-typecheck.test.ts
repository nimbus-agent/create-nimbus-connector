import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generate } from "../../src/emit/index.ts";
import { emitServer, emitTools } from "../../src/emit/server/index.ts";
import { emitWiring } from "../../src/emit/wiring.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import { run } from "../../src/golden/run.ts";
import { parseSpecSansWriteSafety } from "../support/write-safety.ts";
import {
  CONNECTOR_SERVER_STANDIN,
  ENV_JSON_API_STANDIN,
  MCP_SEARCH_TOOL_STANDIN,
  MCP_TOOL_KIT_STANDIN,
  NIMBUS_COMPILER_OPTIONS,
  RUN_READ_ONLY_STANDIN,
  tmp,
} from "./emitted-typecheck/compile.ts";

afterAll(tmp.cleanup);

/**
 * A stand-in for `packages/gateway/src/sync/types.ts`, written here from the shape the
 * emitted skeleton uses. Deliberately NOT a copy of the real file: this repository is MIT
 * and the Nimbus monorepo is AGPL-3.0-only. Its only job is to let the emitted file resolve
 * its one type-only import so the compiler reaches the checks that matter.
 */
const SYNC_TYPES_STANDIN = `export type SyncContext = { readonly serviceId: string };
export type SyncResult = {
  readonly cursor: string | null;
  readonly itemsUpserted: number;
  readonly itemsDeleted: number;
  readonly hasMore: boolean;
  readonly durationMs: number;
};
export type Syncable = {
  readonly serviceId: string;
  readonly defaultIntervalMs: number;
  readonly initialSyncDepthDays: number;
  sync(ctx: SyncContext, cursor: string | null): Promise<SyncResult>;
};
`;

describe("emitted --gateway-wiring output typechecks", () => {
  it("compiles clean under Nimbus's own compilerOptions", async () => {
    const spec = parseSpecSansWriteSafety({
      name: "newrelic",
      displayName: "New Relic",
      description: "New Relic connector.",
      serviceLabel: "New Relic",
      style: "hand-rolled",
      env: [{ vars: ["NEW_RELIC_API_KEY"], local: "apiKey", required: true }],
      fetchHelper: {
        local: "nrGet",
        base: "https://api.newrelic.com",
        inlineHeaders: { "X-Api-Key": "${env.apiKey}" },
      },
      tools: [{ name: "newrelic_application_list", description: "List applications.", path: "/a" }],
    });

    const dir = tmp.make("cnc-wiring-tc-");
    mkdirSync(join(dir, "connectors"), { recursive: true });
    mkdirSync(join(dir, "sync"), { recursive: true });
    writeFileSync(join(dir, "sync", "types.ts"), SYNC_TYPES_STANDIN, "utf8");

    await initFormatter();
    for (const f of formatAll(emitWiring(spec))) {
      writeFileSync(join(dir, "connectors", ...f.path), f.content, "utf8");
    }
    writeFileSync(
      join(dir, "tsconfig.json"),
      `${JSON.stringify(
        {
          compilerOptions: NIMBUS_COMPILER_OPTIONS,
          include: ["connectors/**/*.ts", "sync/**/*.ts"],
        },
        undefined,
        2,
      )}\n`,
      "utf8",
    );

    const { ok, output } = run(["bunx", "tsc", "--noEmit", "-p", join(dir, "tsconfig.json")], dir);
    // Named explicitly: before the fix this was
    // `connectors/newrelic-sync.ts(4,7): error TS6133: 'LIST_TOOL_ID' is declared but its
    // value is never read.`
    expect(output).not.toContain("TS6133");
    expect(output).toBe("");
    expect(ok).toBe(true);
  }, 120_000);
});

describe("read helper emission is conditional on a call site", () => {
  /**
   * A hand-rolled spec whose ONLY tool is a POST. It calls `<local>Send`, never `<local>`,
   * so an unconditionally-emitted read helper has no call site — `TS6133` under the
   * generated package's own tsconfig, and a biome `noUnusedVariables` error under its own
   * biome.json. `fixtures/zzwriteonly.spec.json` is this spec, and the standalone acceptance
   * run compiles it for real.
   */
  const writeOnly = {
    name: "zzwriteonly",
    displayName: "ZZ Write Only",
    description: "Write-only connector.",
    serviceLabel: "ZZ Write Only",
    style: "hand-rolled",
    env: [{ vars: ["ZZWRITEONLY_TOKEN"], local: "headers", bindings: ["t"], auth: "bearer" }],
    fetchHelper: { local: "zzGet", base: "https://api.zzwriteonly.test", headers: "headers" },
    tools: [
      {
        name: "zzwriteonly_item_create",
        description: "Create an item.",
        method: "POST",
        effect: "write",
        args: { title: { type: "string", min: 1 } },
        path: "/v1/items",
      },
    ],
  };

  const serverOf = (spec: Record<string, unknown>) =>
    generate(parseSpecSansWriteSafety(spec), { target: "standalone" }).find(
      (f) => f.path.join("/") === "src/server.ts",
    )?.content ?? "";

  it("emits no read helper for a write-only hand-rolled spec", () => {
    const out = serverOf(writeOnly);
    expect(out).not.toContain("async function zzGet(");
    expect(out).toContain("async function zzGetSend(");
  });

  it("emits no read helper for an all-stub hand-rolled spec — a stub handler only throws", () => {
    const out = serverOf({
      ...writeOnly,
      // A spec with no fetching tool emits no fetch helper, so its env accessor would be called by
      // nothing and validation refuses it (src/validate.ts). This case has no use for one.
      env: [],
      fetchHelper: {
        local: "zzGet",
        base: "https://api.zzwriteonly.test",
        inlineHeaders: { Accept: "application/json" },
      },
      tools: [{ name: "zzwriteonly_todo", description: "Later.", impl: "stub" }],
    });
    expect(out).not.toContain("async function zzGet(");
  });

  it("still emits the read helper for a mixed spec — read-only and mixed output must not move", () => {
    const out = serverOf({
      ...writeOnly,
      tools: [
        ...writeOnly.tools,
        { name: "zzwriteonly_item_list", description: "List items.", path: "/v1/items" },
      ],
    });
    expect(out).toContain("async function zzGet(");
    expect(out).toContain("async function zzGetSend(");
  });

  it("still emits the read helper for a rest-kit spec with no GET at all — the registrar factory references it", () => {
    const out = serverOf({
      name: "zzrestwrite",
      displayName: "ZZ Rest Write",
      description: "Rest-kit write-only connector.",
      serviceLabel: "ZZ Rest Write",
      style: "rest-kit",
      env: [{ vars: ["ZZRESTWRITE_TOKEN"], local: "authHeaders", bindings: ["t"], auth: "bearer" }],
      fetchHelper: { local: "zzFetch", base: "https://api.zzrestwrite.test" },
      tools: [
        {
          name: "zzrestwrite_item_create",
          description: "Create an item.",
          method: "POST",
          effect: "write",
          args: { title: { type: "string", min: 1 } },
          path: "/v1/items",
        },
      ],
    });
    expect(out).toContain("async function zzFetch(");
    expect(out).toContain("  fetch: zzFetch,");
  });
});

describe("a search-only connector imports only what it calls", () => {
  /**
   * A read-only-kit spec whose ONLY tool is impl: "search". renderSearchTool emits
   * matchesResult(...) and never jsonResult(...) — usesJsonResult used to gate on
   * `impl !== "stub"`, which a search tool also satisfies, so this shape used to import
   * `mcpJsonResult as jsonResult` into a file that never calls it: TS6133 under the generated
   * package's own tsconfig (noUnusedLocals), and a biome noUnusedVariables error under its own
   * biome.json. Neither is visible to a substring assertion that only checks for the presence
   * of the *correct* imports — this compiles the emitted servers-target server.ts for real, against
   * local stand-ins for the shared modules, to catch the declared-but-unread case too.
   */
  const spec = parseSpecSansWriteSafety({
    name: "mercury",
    displayName: "Mercury",
    description: "Mercury connector.",
    serviceLabel: "Mercury",
    style: "read-only-kit",
    fetchHelper: {
      local: "mercuryGet",
      base: "https://api.mercury.com",
      inlineHeaders: { Accept: "application/json" },
    },
    tools: [
      {
        name: "mercury_search",
        description: "Search accounts.",
        impl: "search",
        path: "/api/v1/accounts",
        filter: { export: "filterMercuryAccounts", fields: ["id"] },
      },
    ],
  });

  it("emits no jsonResult import — the cheap, direct statement of the rule", () => {
    const out = emitTools(spec).content;
    expect(out).not.toContain("jsonResult");
    expect(out).toContain("matchesResult");
  });

  it("compiles clean under Nimbus's own compilerOptions — the check a substring assertion cannot make", async () => {
    const dir = tmp.make("cnc-search-only-tc-");
    mkdirSync(join(dir, "shared"), { recursive: true });
    mkdirSync(join(dir, "connectors", "mercury", "src"), { recursive: true });
    writeFileSync(join(dir, "shared", "mcp-tool-kit.ts"), MCP_TOOL_KIT_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "env-json-api.ts"), ENV_JSON_API_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "mcp-search-tool.ts"), MCP_SEARCH_TOOL_STANDIN, "utf8");
    writeFileSync(
      join(dir, "shared", "run-read-only-mcp-connector.ts"),
      RUN_READ_ONLY_STANDIN,
      "utf8",
    );
    writeFileSync(join(dir, "shared", "connector-server.ts"), CONNECTOR_SERVER_STANDIN, "utf8");
    writeFileSync(
      join(dir, "connectors", "mercury", "src", "search-filter.ts"),
      "export function filterMercuryAccounts(_item: unknown, _query: string): boolean {\n" +
        "  return true;\n}\n",
      "utf8",
    );

    await initFormatter();
    for (const f of formatAll([emitServer(spec, "servers"), emitTools(spec)])) {
      writeFileSync(join(dir, "connectors", "mercury", ...f.path), f.content, "utf8");
    }
    const tsconfigPath = join(dir, "connectors", "mercury", "tsconfig.json");
    // Real emitTsconfig() sets `types: ["bun"]` for the servers target, so `fetch` resolves
    // from @types/bun — but `types` resolves via typeRoots, which walks UP from the tsconfig's
    // own directory through node_modules/@types, and this tsconfig lives in a throwaway OS
    // temp directory with no node_modules to find. Substituting the "DOM" lib for the same
    // global-fetch guarantee is a deliberate, local-only deviation from NIMBUS_COMPILER_OPTIONS
    // — not a claim that Nimbus's real tsconfig uses it — and does not affect the check that
    // matters here, which is `noUnusedLocals` on the import list.
    writeFileSync(
      tsconfigPath,
      `${JSON.stringify(
        {
          compilerOptions: {
            ...NIMBUS_COMPILER_OPTIONS,
            types: [],
            lib: ["ESNext", "DOM"],
          },
          include: ["src/**/*.ts"],
        },
        undefined,
        2,
      )}\n`,
      "utf8",
    );

    const { ok, output } = run(["bunx", "tsc", "--noEmit", "-p", tsconfigPath], dir);
    // Named explicitly: before the fix this was
    // `src/server.ts(3,25): error TS6133: 'jsonResult' is declared but its value is never
    // read.`
    expect(output).not.toContain("TS6133");
    expect(output).toBe("");
    expect(ok).toBe(true);
  }, 120_000);
});
