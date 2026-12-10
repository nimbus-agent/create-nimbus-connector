import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { generate } from "../../src/emit/index.ts";
import { emitServer, emitTools } from "../../src/emit/server/index.ts";
import { emitWiring } from "../../src/emit/wiring.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import { run } from "../../src/golden/run.ts";
import { parseSpec } from "../../src/spec.ts";
import { tempDirs } from "../support/tmp.ts";
import { parseSpecSansWriteSafety } from "../support/write-safety.ts";

/**
 * This project's OWN pinned `@biomejs/biome` binary — the same version
 * src/emit/biome-json.ts's BIOME_VERSION bakes into every emitted standalone package's
 * biome.json. Used to lint an emitted package's `src/` under its OWN emitted biome.json (via
 * cwd, which Biome walks up from to find config) without a real `bun install` in a throwaway
 * dir: Biome's checks are syntactic (import order, unused bindings), not type-driven, so they
 * do not need the package's real dependencies actually installed to be meaningful.
 */
const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const BIOME_BIN = join(
  REPO_ROOT,
  "node_modules",
  ".bin",
  process.platform === "win32" ? "biome.exe" : "biome",
);

/**
 * Typechecks EMITTED output, not the emitter.
 *
 * Two defects survived a whole branch because every other test here asserts substrings of
 * the generated text, and a substring assertion cannot see an identifier that is declared
 * and never read:
 *
 *   - `--gateway-wiring` emitted `const LIST_TOOL_ID` referenced only from a comment.
 *   - a hand-rolled connector whose only tool is a POST emitted a read helper nothing calls.
 *
 * Both are `TS6133`, both fail `bun run typecheck` and `bun run lint` in the package they
 * land in, and both are invisible to `toContain`. The only assertion that sees them is a
 * compiler.
 *
 * The wiring pair is compiled here, in full, because it is the one emitted artifact this
 * project writes into a foreign package and never installs anything for: its sole import is
 * type-only, so a small locally-written stand-in is all it needs to compile.
 *
 * What that stand-in does and does not prove: it is written from the shape the skeleton
 * uses, NOT copied from the real `packages/gateway/src/sync/types.ts` — this repository is
 * MIT and the Nimbus monorepo is AGPL-3.0-only — so its member names are ours, not theirs
 * (the real `SyncResult` spells them `itemsUpserted`/`itemsDeleted`). This test therefore
 * proves the emitted skeleton is internally well-typed and free of unread declarations. It
 * cannot prove the skeleton matches Nimbus's current interface; the emitted bodies only
 * throw, so there is nothing here for a member-name mismatch to break, and a real drift in
 * `Syncable` would have to be caught by `wiring:conformance` against a Nimbus checkout.
 *
 * WHAT THIS FILE ACTUALLY COMPILES, by style x target. Stated by name because the file's own
 * coverage was previously described only as "a generated connector package is not typechecked
 * here", which stopped being true once the servers compiles below were added, and left the
 * remaining gaps unnamed:
 *
 *   - `emitWiring` output (the Gateway sync pair) — `tsc --noEmit`. One case. Its spec says
 *     `style: "hand-rolled"`, but `emitWiring` does not read `spec.style`; no `server.ts` is
 *     compiled by that case.
 *   - read-only-kit x servers `src/server.ts` (+ `src/search-filter.ts` where emitted) —
 *     `tsc --noEmit`, five cases: search-only, stub filter, bespoke `fieldsOf` extractor,
 *     conditional query parameter, conditional-endpoint (`pathWhen`) guard ladder.
 *   - read-only-kit x standalone, whole package — a real `biome check src/` under the emitted
 *     biome.json. That is a LINT, not a typecheck: no `tsc` runs against a standalone
 *     `server.ts` anywhere in `bun test`.
 *
 * NOT compiled anywhere in `bun test`: hand-rolled `src/server.ts` and rest-kit
 * `src/server.ts`, at EITHER target. The "read helper emission is conditional on a call site"
 * block below is the only coverage those two styles have here, and it asserts substrings —
 * exactly the shape this file exists because a substring cannot see through. Measured, not
 * assumed: emitting `const zzProbeUnusedLocal: number = 1;` from the non-read-only-kit `wiring()`
 * branch in src/emit/server/index.ts — a guaranteed `TS6133` under NIMBUS_COMPILER_OPTIONS'
 * `noUnusedLocals` — leaves all 13 tests in this file passing, while the identical line emitted
 * into the read-only-kit path fails four of them with
 * `error TS6133: 'zzProbeUnusedLocal' is declared but its value is never read`.
 * (The full `bun test` does notice that particular probe, but through the deriver's round-trip
 * and the checked-in snapshots — byte comparisons. A type-level defect that leaves the bytes
 * derivable would pass.) Those two styles are typechecked only by `bun run standalone-acceptance`
 * (standalone) and `bun run acceptance --servers-root <path>` (servers, which runs the target's own
 * `tsc` and `biome` over every fixture), NEITHER OF WHICH IS IN THE MERGE GATE — and the two are
 * not absent for the same reason. `acceptance` needs a nimbus-mcp-servers checkout (AGPL) and can
 * never run in Actions at all. `standalone-acceptance --registry` DOES run in Actions, in
 * .github/workflows/acceptance.yml, daily and on pull requests touching src/, scripts/ or
 * fixtures/; it is kept out of ci.yml and off the required-checks list deliberately, because it
 * installs from npm and a registry outage must not red-X an unrelated pull request. So a defect
 * these two styles carry can survive a merge in either case, but only one of them is unfixable.
 *
 * Why the gap is not closed by simply adding two more cases. Measured across all six style x
 * target combinations: read-only-kit x servers is the ONLY one whose `server.ts` does not
 * import `@modelcontextprotocol/sdk` — there, `runReadOnlyMcpConnector` owns the McpServer and
 * the stdio transport, so the whole file resolves against locally-written stand-ins. The other
 * five (hand-rolled and rest-kit at both targets, AND read-only-kit x standalone, which emits
 * the runReadOnly glue itself) all construct `new McpServer(...)` and `new
 * StdioServerTransport()` directly. Stubbing that surface would mean asserting against a shape
 * this project made up, which is how a check ends up green against a fiction. That is also why
 * the standalone case below reaches for `biome check` rather than `tsc`: Biome's checks are
 * syntactic and need no resolvable imports, so it is the strongest gate available on emitted
 * standalone source without inventing the MCP SDK.
 *
 * `bun run standalone-acceptance` installs the real dependencies and runs the package's own
 * `tsc --noEmit` and `bun run lint`; the `zzwriteonly` fixture there exists for this defect
 * specifically. `bun run acceptance` covers hand-rolled and rest-kit servers output by running the
 * target's own checks. Neither is in the merge gate — see above for the two different reasons.
 */

const tmp = tempDirs();
afterAll(tmp.cleanup);

/**
 * Nimbus's `tsconfig.base.json` compilerOptions, by value.
 *
 * These are the settings the Gateway typechecks its own `src/connectors/*.ts` under, and
 * `--gateway-wiring` writes directly into that directory — so the emitted files have to
 * satisfy them, not this repository's. Configuration values only: no Nimbus source is
 * reproduced here, and nothing in that repository is read or run at test time.
 */
const NIMBUS_COMPILER_OPTIONS = {
  target: "ESNext",
  module: "ESNext",
  moduleResolution: "bundler",
  lib: ["ESNext"],
  types: [] as string[],
  strict: true,
  noUnusedLocals: true,
  noUnusedParameters: true,
  exactOptionalPropertyTypes: true,
  noUncheckedIndexedAccess: true,
  noImplicitOverride: true,
  noPropertyAccessFromIndexSignature: true,
  forceConsistentCasingInFileNames: true,
  noImplicitReturns: true,
  noFallthroughCasesInSwitch: true,
  allowUnreachableCode: false,
  allowUnusedLabels: false,
  esModuleInterop: true,
  allowSyntheticDefaultImports: true,
  resolveJsonModule: true,
  isolatedModules: true,
  skipLibCheck: true,
  declaration: true,
  declarationMap: true,
  sourceMap: true,
  allowImportingTsExtensions: true,
  noEmit: true,
};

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

/**
 * Stand-ins for the pre-move `packages/mcp-connectors/shared/*.ts` (now `shared/*.ts` in
 * nimbus-mcp-servers), written from the shapes
 * src/emit/server/index.ts and src/emit/server/search.ts assume — NOT copies of the real
 * (AGPL-3.0-only) files. Loosely typed on purpose: their only job is to let a servers-target
 * server.ts resolve its imports so `tsc --noEmit` reaches the check that matters here —
 * `noUnusedLocals` on the import list itself — not to reproduce every real overload.
 */
const MCP_TOOL_KIT_STANDIN = `export type ZodToolRegistrar = (
  name: string,
  description: string,
  schema: unknown,
  handler: (args: never) => Promise<unknown>,
) => void;
export function createRegisterSimpleTool(_server: unknown): unknown {
  throw new Error("stub");
}
export function createZodToolRegistrar(_register: unknown): ZodToolRegistrar {
  throw new Error("stub");
}
export function encodeBasicAuthHeader(_id: string, _secret: string): string {
  throw new Error("stub");
}
export function mcpJsonResult(_data: unknown): unknown {
  throw new Error("stub");
}
`;

/**
 * Stand-in for nimbus-mcp-servers' `shared/env-json-api.ts`, written from the contract
 * src/emit/server/fetch-helper.ts's `renderJsonApiHelpers` relies on — NOT a copy of the real
 * (AGPL-3.0-only) file. Typed as strictly as that contract is: a SYNCHRONOUS header factory (which
 * is why a client-credentials accessor keeps the hand-written helpers), a base that is a string or
 * a function returning one, and a sender whose body argument is required — so an emitted call that
 * drops it, or passes the path first and a method second in the wrong types, fails here.
 */
const ENV_JSON_API_STANDIN = `export interface JsonApiConfig {
  readonly base: string | (() => string);
  readonly label: string;
  readonly headers: () => Record<string, string>;
}
export function createJsonGetter(_config: JsonApiConfig): (path: string) => Promise<unknown> {
  throw new Error("stub");
}
export function createJsonSender(
  _config: JsonApiConfig,
): (method: string, path: string, body: unknown) => Promise<unknown> {
  throw new Error("stub");
}
export function requiredEnv(_name: string): string {
  throw new Error("stub");
}
export function optionalEnv(_name: string, _fallback: string): string {
  throw new Error("stub");
}
export function envAuthHeaders(_cfg: {
  readonly env: string;
  readonly scheme?: string;
  readonly header?: string;
  readonly extra?: Record<string, string>;
}): () => Record<string, string> {
  throw new Error("stub");
}
`;

const MCP_SEARCH_TOOL_STANDIN = `export type SearchFilter = (item: unknown, query: string) => boolean;
export function searchToolInputSchema(_maxLimit: number): unknown {
  throw new Error("stub");
}
export function matchesResult(
  _rows: unknown,
  _filter: (item: unknown, query: string) => boolean,
  _params: unknown,
): unknown {
  throw new Error("stub");
}
`;

/**
 * Stand-in for the pre-move `packages/mcp-connectors/shared/search-filter.ts` (now `shared/` in
 * nimbus-mcp-servers), written from the shapes
 * src/emit/search-filter.ts assumes — NOT a copy of the real (AGPL-3.0-only) file. Deliberately
 * does NOT export `SearchFilter` (that lives in mcp-search-tool.ts, per MCP_SEARCH_TOOL_STANDIN
 * above): the split is the exact thing under test for the stub-filter path.
 */
const SEARCH_FILTER_SHARED_STANDIN = `export type SearchMatchOptions = { readonly query: string };
// Widened to allow null: the emitted Stage E extractor is
// \`function fieldsOf(item: unknown): readonly string[] | null\`, returning null when
// asObjectish's guard fails — that shape must be assignable to this type, or every extractor
// branch fails makeQueryFilter's own call with a TS2345 no test here would otherwise catch.
export type FieldExtractor = (item: unknown) => readonly string[] | null;
export function fieldsFromKeys(
  _keys: readonly string[],
  _opts?: { tags?: boolean },
): FieldExtractor {
  throw new Error("stub");
}
export function makeQueryFilter(
  _fields: FieldExtractor,
): (item: unknown, query: string) => boolean {
  throw new Error("stub");
}
// Stage E's extractor branch. Signatures match the real shared/search-filter.ts primitives —
// written from src/emit/search-filter.ts's assumptions, NOT copied from the AGPL-3.0-only
// Nimbus checkout. One deliberate exception: FieldExtractor above is narrower than the real
// type (\`readonly (string | null | undefined)[] | null\`, vs. this stand-in's \`readonly
// string[] | null\`). Safe because narrowing a PARAMETER type can only make this stand-in
// over-reject something the real primitives would accept, never under-reject something they
// would not — so it cannot hide a genuine incompatibility.
export function asObjectish(_value: unknown): Record<string, unknown> | undefined {
  throw new Error("stub");
}
export function stringField(_row: Record<string, unknown>, _key: string): string {
  throw new Error("stub");
}
export function nestedString(_root: Record<string, unknown>, _path: readonly string[]): string {
  throw new Error("stub");
}
export function tagText(_row: Record<string, unknown>): string {
  throw new Error("stub");
}
export function tagNamesFromObjects(_row: Record<string, unknown>): string {
  throw new Error("stub");
}
`;

const RUN_READ_ONLY_STANDIN = `import type { ZodToolRegistrar } from "./mcp-tool-kit.ts";
export type { ZodToolRegistrar };
export async function runReadOnlyMcpConnector(
  _serverName: string,
  _register: (reg: ZodToolRegistrar, server: unknown) => void,
): Promise<void> {}
`;

/**
 * Stand-in for `shared/connector-server.ts`, written from the shape src/emit/server/bootstrap.ts
 * assumes — NOT a copy of the real file: a server whose `tool` the register function hands to
 * `createRegisterSimpleTool`, and a `start` the bootstrap awaits.
 */
const CONNECTOR_SERVER_STANDIN = `export function createConnectorServer(_info: { name: string; version: string }): {
  server: { tool: (...args: never) => unknown };
  start(): Promise<void>;
} {
  throw new Error("stub");
}
`;

/**
 * A second, generically-typed stand-in for `shared/mcp-tool-kit.ts`, used by the
 * conditional-query-parameter compile below and the pathWhen guard-ladder compile that
 * follows it — NOT a replacement for MCP_TOOL_KIT_STANDIN above, which every other describe
 * block in this file keeps using unchanged.
 *
 * MCP_TOOL_KIT_STANDIN's `ZodToolRegistrar` deliberately types its handler's argument as
 * `never` ("loosely typed on purpose... not to reproduce every real overload" — see that
 * const's own comment) because no test that uses it ever reads a field off the handler
 * argument. The query test below was the first one that does: `p.limit`, `p.channelId`,
 * `p.after`. A `never`-typed `p` would fail every one of those with `TS2339` — confirmed by
 * hand, since `never` absorbs everything else TypeScript permits *except* a property read
 * (`p.foo` on a `never`-typed `p` is `TS2339`, unlike `p` typed `unknown`) — which is not the
 * defect either test exists to catch; both exist to catch a wrong emitted shape, not the
 * stand-in's own looseness. `T` is inferred from the emitted `z.object({...})` schema
 * argument, exactly as the real generated call site expects.
 */
const QUERY_TOOL_KIT_STANDIN = `import type { ZodObject, ZodRawShape, z } from "zod";
export type ZodToolRegistrar = <T extends ZodRawShape>(
  name: string,
  description: string,
  schema: ZodObject<T>,
  handler: (args: z.infer<ZodObject<T>>) => Promise<unknown>,
) => void;
export function createRegisterSimpleTool(_server: unknown): unknown {
  throw new Error("stub");
}
export function createZodToolRegistrar(_register: unknown): ZodToolRegistrar {
  throw new Error("stub");
}
export function mcpJsonResult(_data: unknown): unknown {
  throw new Error("stub");
}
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

describe("a generated package containing a stub filter typechecks", () => {
  /**
   * The stub path is the likeliest place for an unused or unresolved import: it is the ONLY
   * shape that adds a second relative-import line (SearchFilter from mcp-search-tool.ts,
   * split from SearchMatchOptions in search-filter.ts — see src/emit/search-filter.ts's
   * top-of-file comment), and it is the only shape that must NOT import fieldsFromKeys /
   * makeQueryFilter at all. Neither defect is visible to a substring assertion that only
   * checks for the presence of the correct imports; this compiles the real emitted
   * src/server.ts + src/search-filter.ts pair, via generate(), against local stand-ins for
   * every shared module the pair can reach.
   */
  const stubSpec = parseSpecSansWriteSafety({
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
        // fields deliberately omitted — this is the stub-filter shape.
        filter: { export: "filterMercuryAccounts" },
      },
    ],
  });

  it("compiles clean under Nimbus's own compilerOptions", async () => {
    const dir = tmp.make("cnc-search-stub-tc-");
    mkdirSync(join(dir, "shared"), { recursive: true });
    mkdirSync(join(dir, "connectors", "mercury", "src"), { recursive: true });
    writeFileSync(join(dir, "shared", "mcp-tool-kit.ts"), MCP_TOOL_KIT_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "env-json-api.ts"), ENV_JSON_API_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "mcp-search-tool.ts"), MCP_SEARCH_TOOL_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "search-filter.ts"), SEARCH_FILTER_SHARED_STANDIN, "utf8");
    writeFileSync(
      join(dir, "shared", "run-read-only-mcp-connector.ts"),
      RUN_READ_ONLY_STANDIN,
      "utf8",
    );
    writeFileSync(join(dir, "shared", "connector-server.ts"), CONNECTOR_SERVER_STANDIN, "utf8");

    await initFormatter();
    // Only the src/ files generate() returns — package.json, nimbus.extension.json,
    // tsconfig.json, README.md and test/sandbox.test.ts play no part in this compile.
    const srcFiles = generate(stubSpec, { target: "servers" }).filter((f) => f.path[0] === "src");
    expect(srcFiles.map((f) => f.path.join("/")).sort()).toEqual([
      "src/search-filter.ts",
      "src/server.ts",
      "src/tools.ts",
    ]);
    for (const f of formatAll(srcFiles)) {
      writeFileSync(join(dir, "connectors", "mercury", ...f.path), f.content, "utf8");
    }
    const tsconfigPath = join(dir, "connectors", "mercury", "tsconfig.json");
    // Same DOM-lib substitution as the search-only compile test above, and for the same
    // reason: this tsconfig lives in a throwaway temp dir with no node_modules/@types/bun to
    // resolve `types: ["bun"]` against.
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
    expect(output).not.toContain("TS6133"); // declared but never read (unused import)
    expect(output).not.toContain("TS2307"); // cannot find module (unresolved import)
    expect(output).toBe("");
    expect(ok).toBe(true);
  }, 120_000);
});

describe("a generated package containing a bespoke fieldsOf extractor typechecks", () => {
  /**
   * Beyond this file, the extractor branch's emitted source is proven only by `acceptance` (the
   * target's own checks) and standalone-acceptance --registry — one needs an AGPL
   * nimbus-mcp-servers checkout, the other the network. Neither runs in a bare `bun test`. This
   * spec forces every one of the branch's five new primitives into both the import list and the
   * emitted body: a plain key (stringField), a two-segment path (nestedString), a non-trailing
   * `{"tags":"objects"}` (tagNamesFromObjects) and a trailing `{"tags":"text"}` (tagText) — the
   * guard (asObjectish) is unconditional. A wrong import name or a signature mismatch between the
   * emitted `fieldsOf` and the shared primitives (e.g. the null return asObjectish's guard
   * produces) now fails here — but only against the stand-in above, written from this emitter's own
   * assumptions. As with the wiring stand-in at the top of this file, a mismatch against Nimbus's
   * actual `shared/search-filter.ts` does NOT fail here: there is no `wiring-conformance`-style
   * check for these primitives, so upstream drift in the real signatures is caught only by
   * `acceptance` and `standalone-acceptance --registry`, not by this test.
   */
  const extractorSpec = parseSpecSansWriteSafety({
    name: "zzextract",
    displayName: "ZZ Extract",
    description: "Extractor connector.",
    serviceLabel: "ZZ Extract",
    style: "read-only-kit",
    fetchHelper: {
      local: "zzGet",
      base: "https://api.zzextract.test",
      inlineHeaders: { Accept: "application/json" },
    },
    tools: [
      {
        name: "zzextract_app_search",
        description: "Search apps.",
        impl: "search",
        path: "/v1/apps",
        filter: {
          export: "filterZzextractApps",
          fields: ["name", { path: ["profile", "email"] }, { tags: "objects" }, { tags: "text" }],
        },
      },
    ],
  });

  it("compiles clean under Nimbus's own compilerOptions", async () => {
    const dir = tmp.make("cnc-search-extract-tc-");
    mkdirSync(join(dir, "shared"), { recursive: true });
    mkdirSync(join(dir, "connectors", "zzextract", "src"), { recursive: true });
    writeFileSync(join(dir, "shared", "mcp-tool-kit.ts"), MCP_TOOL_KIT_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "env-json-api.ts"), ENV_JSON_API_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "mcp-search-tool.ts"), MCP_SEARCH_TOOL_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "search-filter.ts"), SEARCH_FILTER_SHARED_STANDIN, "utf8");
    writeFileSync(
      join(dir, "shared", "run-read-only-mcp-connector.ts"),
      RUN_READ_ONLY_STANDIN,
      "utf8",
    );
    writeFileSync(join(dir, "shared", "connector-server.ts"), CONNECTOR_SERVER_STANDIN, "utf8");

    await initFormatter();
    // Only the src/ files generate() returns — package.json, nimbus.extension.json,
    // tsconfig.json, README.md and test/sandbox.test.ts play no part in this compile.
    const srcFiles = generate(extractorSpec, { target: "servers" }).filter(
      (f) => f.path[0] === "src",
    );
    expect(srcFiles.map((f) => f.path.join("/")).sort()).toEqual([
      "src/search-filter.ts",
      "src/server.ts",
      "src/tools.ts",
    ]);
    for (const f of formatAll(srcFiles)) {
      writeFileSync(join(dir, "connectors", "zzextract", ...f.path), f.content, "utf8");
    }
    const tsconfigPath = join(dir, "connectors", "zzextract", "tsconfig.json");
    // Same DOM-lib substitution as the search-only and stub-filter compiles above, and for the
    // same reason: this tsconfig lives in a throwaway temp dir with no node_modules/@types/bun
    // to resolve `types: ["bun"]` against.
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
    expect(output).not.toContain("TS6133"); // declared but never read (unused import)
    expect(output).not.toContain("TS2307"); // cannot find module (unresolved import)
    expect(output).not.toContain("TS2345"); // argument not assignable (fieldsOf vs FieldExtractor)
    expect(output).toBe("");
    expect(ok).toBe(true);
  }, 120_000);
});

describe("a generated package with a conditional query parameter typechecks", () => {
  /**
   * A read-only-kit spec with one tool carrying both an unconditional query parameter
   * (`limit`) and a conditional one (`after`, omitWhen: "empty") — the only CI-runnable gate
   * that compiles the emitted `new URL(...)`/`searchParams` shape rather than string-matching
   * it. `fetchHelper.baseConst` is set deliberately: renderBaseConst (fetch-helper.ts) emits
   * the module-scope base const only when a read or write helper is also emitted, on the
   * theory that a spec whose tools are all stubs would otherwise declare a const nothing
   * reads. A query tool is a third reader of that const (baseExpr(spec) is spliced into the
   * path template's `prefix` so `new URL(...)` gets an absolute URL) — this spec's only tool
   * is a non-stub GET, which is also what makes renderReadHelper emit a helper, so the const
   * is never actually unreachable. Compiling here, rather than asserting the string, is what
   * would catch it if that reasoning were ever wrong: an unemitted `DISCORD_API` const would
   * fail as `TS2304: Cannot find name 'DISCORD_API'`, not silently pass a substring check.
   *
   * `handWritten: true` keeps this on the hand-written helpers, the only form that writes the
   * `new URL` run on the servers target; the shared JSON client's `URLSearchParams` run compiles in
   * the consent matrix below (`zzjsonquery`).
   */
  const spec = parseSpecSansWriteSafety({
    name: "discord",
    displayName: "Discord",
    description: "Discord connector.",
    serviceLabel: "Discord",
    style: "read-only-kit",
    fetchHelper: {
      local: "discordGet",
      base: "https://discord.com/api/v10",
      baseConst: "DISCORD_API",
      inlineHeaders: { Accept: "application/json" },
      handWritten: true,
    },
    tools: [
      {
        name: "discord_channel_messages",
        description: "List recent messages in a channel.",
        path: "/channels/${arg.channelId|enc}/messages",
        args: {
          channelId: { type: "string", min: 1 },
          limit: { type: "number", optional: true, default: 50 },
          after: { type: "string", optional: true },
        },
        query: [
          { name: "limit", arg: "limit" },
          { name: "after", arg: "after", omitWhen: "empty" },
        ],
      },
    ],
  });

  it("emits the module-scope base const the query branch's prefix references", () => {
    const out = emitTools(spec).content;
    expect(out).toContain('const DISCORD_API = "https://discord.com/api/v10";');
    expect(out).toContain("new URL(`${DISCORD_API}/channels/");
  });

  it("compiles clean under Nimbus's own compilerOptions", async () => {
    const dir = tmp.make("cnc-query-tc-");
    mkdirSync(join(dir, "shared"), { recursive: true });
    mkdirSync(join(dir, "connectors", "discord", "src"), { recursive: true });
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    writeFileSync(join(dir, "shared", "mcp-tool-kit.ts"), QUERY_TOOL_KIT_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "env-json-api.ts"), ENV_JSON_API_STANDIN, "utf8");
    writeFileSync(
      join(dir, "shared", "run-read-only-mcp-connector.ts"),
      RUN_READ_ONLY_STANDIN,
      "utf8",
    );
    writeFileSync(join(dir, "shared", "connector-server.ts"), CONNECTOR_SERVER_STANDIN, "utf8");
    // This is the first compile in this file whose spec has a non-search tool with declared
    // args, so it is the first that actually needs `zod` to resolve — every earlier compile's
    // spec is either wiring-only or a zero-arg search tool (usesZod is false for those; see
    // src/emit/server/index.ts). `moduleResolution: "bundler"` walks up through node_modules
    // directories from the compiled file, same as classic Node resolution, so a junction here
    // is enough to reach this project's own real `zod` dependency without a `bun install` in
    // the throwaway temp dir — same real-dependency approach standalone-acceptance uses, just
    // without a package manager in the loop.
    symlinkSync(
      join(REPO_ROOT, "node_modules", "zod"),
      join(dir, "node_modules", "zod"),
      "junction",
    );

    await initFormatter();
    const srcFiles = generate(spec, { target: "servers" }).filter((f) => f.path[0] === "src");
    expect(srcFiles.map((f) => f.path.join("/")).sort()).toEqual(["src/server.ts", "src/tools.ts"]);
    for (const f of formatAll(srcFiles)) {
      writeFileSync(join(dir, "connectors", "discord", ...f.path), f.content, "utf8");
    }
    const tsconfigPath = join(dir, "connectors", "discord", "tsconfig.json");
    // Same DOM-lib substitution as the other servers compiles above, and for the same
    // reason: this tsconfig lives in a throwaway temp dir with no node_modules/@types/bun to
    // resolve `types: ["bun"]` against.
    writeFileSync(
      tsconfigPath,
      `${JSON.stringify(
        {
          compilerOptions: { ...NIMBUS_COMPILER_OPTIONS, types: [], lib: ["ESNext", "DOM"] },
          include: ["src/**/*.ts"],
        },
        undefined,
        2,
      )}\n`,
      "utf8",
    );

    const { ok, output } = run(["bunx", "tsc", "--noEmit", "-p", tsconfigPath], dir);
    expect(output).not.toContain("TS6133"); // declared but never read (unused import/local)
    expect(output).not.toContain("TS2304"); // cannot find name (the base const gate)
    expect(output).not.toContain("TS2345"); // argument not assignable
    expect(output).toBe("");
    expect(ok).toBe(true);
  }, 120_000);
});

describe("a generated package with a pathWhen guard ladder typechecks", () => {
  /**
   * Closes the gap `docs/ROADMAP.md`'s *Known limitations* names under "An unguarded optional
   * argument interpolated into a path emits a package that does not typecheck": that bullet's
   * own text says "No gate in the merge gate catches it" and names this exact fix — "a
   * read-only-kit x servers case in emitted-typecheck.test.ts — that path IS compiled". Before
   * this test, `pathWhen`'s emitted `if` ladder (`tools-hand.ts`'s `renderTool`) was verified
   * only by the since-retired `diff:golden`'s byte comparison against real connectors, none of
   * which used it, and by the fixture round trip, which could not run until the deriver read a
   * ladder. Neither proves the emitted TypeScript actually compiles.
   *
   * `fetchHelper.local` is called through a plain accessor path (`isHandStyle` routes
   * `pathWhen` through `renderHandRolledTools` for BOTH `hand-rolled` and `read-only-kit`, per
   * that function's own header), so `read-only-kit` is the style that lets this compile against
   * local stand-ins the same way the query test above does — no `McpServer`/`StdioServerTransport`
   * import to fake.
   *
   * The spec mirrors `fixtures/zzcond.spec.json`'s shape (one guard, `buildId` absent selects
   * `/apps/${arg.appId|enc}`, the fallthrough `path` reads `buildId` itself) but declares
   * `style: "read-only-kit"` where the fixture is `"hand-rolled"`, since only the former is
   * compiled in this file.
   */
  const spec = parseSpecSansWriteSafety({
    name: "zzcond",
    displayName: "ZZ Conditional",
    description: "Synthetic fixture exercising pathWhen.",
    serviceLabel: "ZZCond",
    style: "read-only-kit",
    fetchHelper: {
      local: "zzcondGet",
      base: "https://api.zzcond.test",
      inlineHeaders: { Accept: "application/json" },
    },
    tools: [
      {
        name: "zzcond_get",
        description: "Fetch a build, or the app when no build is named.",
        path: "/builds/${arg.buildId|enc}",
        pathWhen: [{ absent: "buildId", path: "/apps/${arg.appId|enc}" }],
        args: {
          appId: { type: "string", min: 1 },
          buildId: { type: "string", min: 1, optional: true },
        },
      },
    ],
  });

  it("emits the guard's if statement ahead of the fallthrough return", () => {
    const out = emitTools(spec).content;
    expect(out).toContain("if (p.buildId === undefined) {");
    expect(out).toContain("encodeURIComponent(p.appId)");
    expect(out).toContain("encodeURIComponent(p.buildId)");
  });

  it("compiles clean under Nimbus's own compilerOptions", async () => {
    const dir = tmp.make("cnc-pathwhen-tc-");
    mkdirSync(join(dir, "shared"), { recursive: true });
    mkdirSync(join(dir, "connectors", "zzcond", "src"), { recursive: true });
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    writeFileSync(join(dir, "shared", "mcp-tool-kit.ts"), QUERY_TOOL_KIT_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "env-json-api.ts"), ENV_JSON_API_STANDIN, "utf8");
    writeFileSync(
      join(dir, "shared", "run-read-only-mcp-connector.ts"),
      RUN_READ_ONLY_STANDIN,
      "utf8",
    );
    writeFileSync(join(dir, "shared", "connector-server.ts"), CONNECTOR_SERVER_STANDIN, "utf8");
    // Same junction as the query compile above, and for the same reason: this spec's tool
    // declares args, so its schema needs the real `zod` package to resolve.
    symlinkSync(
      join(REPO_ROOT, "node_modules", "zod"),
      join(dir, "node_modules", "zod"),
      "junction",
    );

    await initFormatter();
    const srcFiles = generate(spec, { target: "servers" }).filter((f) => f.path[0] === "src");
    expect(srcFiles.map((f) => f.path.join("/")).sort()).toEqual(["src/server.ts", "src/tools.ts"]);
    for (const f of formatAll(srcFiles)) {
      writeFileSync(join(dir, "connectors", "zzcond", ...f.path), f.content, "utf8");
    }
    const tsconfigPath = join(dir, "connectors", "zzcond", "tsconfig.json");
    // Same DOM-lib substitution as the other servers compiles above, and for the same
    // reason: this tsconfig lives in a throwaway temp dir with no node_modules/@types/bun to
    // resolve `types: ["bun"]` against.
    writeFileSync(
      tsconfigPath,
      `${JSON.stringify(
        {
          compilerOptions: { ...NIMBUS_COMPILER_OPTIONS, types: [], lib: ["ESNext", "DOM"] },
          include: ["src/**/*.ts"],
        },
        undefined,
        2,
      )}\n`,
      "utf8",
    );

    const { ok, output } = run(["bunx", "tsc", "--noEmit", "-p", tsconfigPath], dir);
    expect(output).not.toContain("TS6133"); // declared but never read (unused import/local)
    expect(output).not.toContain("TS2345"); // argument not assignable (encodeURIComponent vs string | undefined)
    expect(output).not.toContain("TS2339"); // property does not exist (a `never`-typed handler arg)
    expect(output).toBe("");
    expect(ok).toBe(true);
  }, 120_000);
});

describe("a standalone package's merged KIT import lints clean under its own biome.json", () => {
  /**
   * Combines every optional branch of the standalone-target KIT import at once: the two base
   * names, the two `type` names (read-only-kit + standalone), `encodeBasicAuthHeader`
   * (client-credentials with credentialsIn: "basic"), and both search names (matchesResult +
   * searchToolInputSchema, since the one tool has zero args of its own). This is the exact
   * combination a plain `.sort()` got wrong: Biome 2.5.6's `assist/source/organizeImports`
   * — enabled by `linter.rules.recommended: true` even with no explicit `assist` block, which
   * is what src/emit/biome-json.ts emits — reported `Found 1 error` on the `.sort()`-ordered
   * output ("type McpListResult" needs to sort before "matchesResult", despite 'a' < 'c' at
   * the second character). See task-7-report.md, "Finding A", for the full derivation.
   *
   * This asserts against a real `biome check` run under the package's own emitted biome.json,
   * not a substring — the whole point being that a hand-picked example string can happen to
   * come out sorted correctly while the general rule is still wrong.
   */
  const spec = parseSpecSansWriteSafety({
    name: "zzfindinga",
    displayName: "ZZ Finding A",
    description: "Finding A repro.",
    serviceLabel: "ZZ Finding A",
    style: "read-only-kit",
    env: [
      {
        vars: ["ZZFA_CLIENT_ID", "ZZFA_CLIENT_SECRET"],
        local: "authHeaders",
        bindings: ["id", "secret"],
        auth: "client-credentials",
        tokenUrl: "https://api.zzfindinga.test/token",
        credentialsIn: "basic",
      },
    ],
    fetchHelper: { local: "zzfaGet", base: "https://api.zzfindinga.test", headers: "authHeaders" },
    tools: [
      {
        name: "zzfindinga_search",
        description: "Search things.",
        impl: "search",
        path: "/v1/things",
        filter: { export: "filterZzfindingaThings", fields: ["id"] },
      },
    ],
  });

  it("emits the KIT import in Biome's real order", () => {
    const out = emitServer(spec, "standalone").content;
    expect(out).toContain(
      [
        "import {",
        "  createRegisterSimpleTool,",
        "  createZodToolRegistrar,",
        "  encodeBasicAuthHeader,",
        "  type McpListResult,",
        "  matchesResult,",
        // Not searchToolInputSchema: the SDK does not export it (it builds a zod schema, and
        // the SDK carries no runtime dependencies), so the standalone target defines it
        // locally and imports the type its signature returns instead.
        "  type SearchMatchOptions,",
        "  type ZodObjectSchema,",
        '} from "@nimbus-dev/sdk/connector-kit";',
      ].join("\n"),
    );
  });

  it("passes a real `biome check src/` under the emitted biome.json", async () => {
    if (!existsSync(BIOME_BIN)) {
      throw new Error(
        `${BIOME_BIN} is missing — this project's own @biomejs/biome devDependency should provide it`,
      );
    }
    const dir = tmp.make("cnc-organize-imports-tc-");
    await initFormatter();
    for (const f of formatAll(generate(spec, { target: "standalone" }))) {
      const p = join(dir, ...f.path);
      mkdirSync(join(p, ".."), { recursive: true });
      writeFileSync(p, f.content, "utf8");
    }

    const { ok, output } = run([BIOME_BIN, "check", "src/"], dir);
    expect(output).not.toContain("organizeImports");
    expect(ok).toBe(true);
  });
});

describe("a standalone package that declares contractVersions lints clean under its own biome.json", () => {
  /**
   * The only emitted file that exists for a declaring spec alone is src/handshake.ts, and the
   * only import block that exists for one is `./handshake.js` beside `./search-filter.js` in a
   * single relative group — so the spec has a search tool, or the merged block would not be
   * exercised at all. `biome check`, not `tsc`, for the reason the header gives: this repository
   * has no `@nimbus-dev/sdk` to resolve `@nimbus-dev/sdk/ipc` against. The handshake's behaviour
   * is `standalone-acceptance`'s, against an installed SDK.
   */
  const spec = parseSpec({
    name: "zzhandshake",
    displayName: "ZZ Handshake",
    description: "Handshake lint probe.",
    serviceLabel: "ZZ Handshake",
    style: "read-only-kit",
    contractVersions: ["1"],
    env: [{ vars: ["ZZHS_TOKEN"], local: "authHeaders", auth: "bearer" }],
    fetchHelper: { local: "zzhsGet", base: "https://api.zzhandshake.test", headers: "authHeaders" },
    tools: [
      {
        name: "zzhandshake_search",
        description: "Search things.",
        impl: "search",
        path: "/v1/things",
        filter: { export: "filterZzhandshakeThings", fields: ["id"] },
      },
    ],
  });

  it("passes a real `biome check src/` over src/handshake.ts and the merged relative block", async () => {
    if (!existsSync(BIOME_BIN)) {
      throw new Error(
        `${BIOME_BIN} is missing — this project's own @biomejs/biome devDependency should provide it`,
      );
    }
    const dir = tmp.make("cnc-handshake-lint-");
    await initFormatter();
    const files = formatAll(generate(spec, { target: "standalone" }));
    // Non-vacuity: the two things this case exists to lint are actually in what it lints.
    expect(files.map((f) => f.path.join("/"))).toContain("src/handshake.ts");
    expect(files.find((f) => f.path.join("/") === "src/server.ts")!.content).toContain(
      'import { openMcpInput } from "./handshake.js";\nimport { filterZzhandshakeThings } from "./search-filter.js";',
    );
    for (const f of files) {
      const p = join(dir, ...f.path);
      mkdirSync(join(p, ".."), { recursive: true });
      writeFileSync(p, f.content, "utf8");
    }

    const { ok, output } = run([BIOME_BIN, "check", "src/"], dir);
    expect(output).not.toContain("organizeImports");
    expect(ok).toBe(true);
  });
});

/**
 * Stand-ins for the shared modules a servers-target WRITE connector imports, written here as
 * type signatures from the shapes src/emit/server/consent.ts assumes — NOT copies of the real
 * (AGPL-3.0-only) `shared/consent-kit.ts`, `shared/mcp-tool-kit.ts` or
 * `shared/rest-tool-kit.ts`. `declare` only: nothing here runs.
 *
 * Unlike MCP_TOOL_KIT_STANDIN these are typed as strictly as the registration contract is,
 * because the defects this block exists for are type defects: a config argument in the wrong
 * position, a `scopeTargetOf` value that can be `undefined`, a `capturePreState` that does not
 * return a record, a handler that does not resolve to an MCP result. `WriteToolRegistrar` takes
 * its config SECOND, as the target's does. Whether these stand-ins still match the real modules
 * is the acceptance run's question, not this file's.
 */
const CONSENT_TOOL_KIT_STANDIN = `export type McpListResult = { content: Array<{ type: "text"; text: string }> };
export type ZodObjectSchema<T> = {
  readonly shape: Record<string, unknown>;
  safeParse: (
    args: unknown,
  ) => { success: true; data: T } | { success: false; error: { message: string } };
};
export type ZodToolRegistrar = <T>(
  name: string,
  description: string,
  schema: ZodObjectSchema<T>,
  handler: (args: T) => Promise<McpListResult>,
) => void;
export type HttpJsonBodyResponse = { ok: boolean; status: number; json: unknown; text: string };
export declare function createRegisterSimpleTool(server: { tool: (...args: never) => unknown }): unknown;
export declare function createZodToolRegistrar(register: unknown): ZodToolRegistrar;
export declare function encodeBasicAuthHeader(id: string, secret: string): string;
export declare function mcpJsonResult(data: unknown): McpListResult;
export declare function mcpJsonResultIfOk(
  serviceLabel: string,
  res: HttpJsonBodyResponse,
  snippetMax?: number,
): McpListResult;
export declare function requireProcessEnv(name: string): string;
`;

const CONSENT_KIT_STANDIN = `import type { McpListResult, ZodObjectSchema } from "./mcp-tool-kit.ts";
type Tool = (...args: never) => unknown;
export type ConsentServer =
  | { tool: Tool; registerTool: Tool; sendLoggingMessage: Tool }
  | { layer: unknown; tool: Tool };
export type WriteToolConfig<T> = {
  readonly mutates: string;
  readonly recoverable: boolean;
  readonly capturePreState?: (args: T) => Promise<Record<string, unknown>>;
  readonly scopeTargetOf: (args: T) => { kind: string; value: string };
  readonly scopeTargetsOf?: (args: T) => ReadonlyArray<{ kind: string; value: string }>;
  readonly refuseBefore?: (args: T) => string | undefined;
};
export type WriteToolRegistrar = <T>(
  name: string,
  cfg: WriteToolConfig<T>,
  description: string,
  schema: ZodObjectSchema<T>,
  handler: (args: T) => Promise<McpListResult>,
) => void;
export declare function createWriteToolRegistrar(
  server: ConsentServer,
  cfg: { readonly connector: string; readonly scopeEnv: string; readonly scopeKinds: readonly string[] },
): WriteToolRegistrar;
`;

const CONSENT_REST_TOOL_KIT_STANDIN = `import type { WriteToolConfig, WriteToolRegistrar } from "./consent-kit.ts";
import type { HttpJsonBodyResponse, ZodObjectSchema, ZodToolRegistrar } from "./mcp-tool-kit.ts";
export declare function makeRestToolRegistrar(cfg: {
  readonly registrar: ZodToolRegistrar;
  readonly tokenEnv: string;
  readonly serviceLabel: string;
  readonly fetch: (token: string, path: string, init?: RequestInit) => Promise<HttpJsonBodyResponse>;
}): <T>(
  name: string,
  description: string,
  schema: ZodObjectSchema<T>,
  buildPath: (args: T) => string,
  buildInit?: (args: T) => RequestInit,
) => void;
export declare function makeRestWriteToolRegistrar(cfg: {
  readonly registerWriteTool: WriteToolRegistrar;
  readonly tokenEnv: string;
  readonly serviceLabel: string;
  readonly fetch: (token: string, path: string, init?: RequestInit) => Promise<HttpJsonBodyResponse>;
  readonly snippetMax?: number;
}): <T>(
  name: string,
  cfg: WriteToolConfig<T>,
  description: string,
  schema: ZodObjectSchema<T>,
  buildPath: (args: T) => string,
  buildInit?: (args: T) => RequestInit,
) => void;
`;

const CONSENT_RUN_READ_ONLY_STANDIN = `import type { ZodToolRegistrar } from "./mcp-tool-kit.ts";
export type { ZodToolRegistrar };
export declare function runReadOnlyMcpConnector(
  serverName: string,
  register: (reg: ZodToolRegistrar, server: unknown) => void,
): Promise<void>;
`;

/** The servers-target bootstrap's server, which in the target is a `ConsentServer`. */
const CONSENT_CONNECTOR_SERVER_STANDIN = `import type { ConsentServer } from "./consent-kit.ts";
export declare function createConnectorServer(info: { name: string; version: string }): {
  server: ConsentServer;
  start(): Promise<void>;
};
`;

describe("servers-target write tools typecheck against the consent registrar", () => {
  /**
   * Every write fixture, plus a read-only-kit connector with one read and one write tool — the
   * only shape whose bootstrap hands the server over as a second callback argument. Parsed with
   * the real parseSpec: the write-safety fields ARE the subject here.
   */
  const readOnlyKit = {
    name: "zzrok",
    displayName: "Zz Rok",
    description: "d.",
    serviceLabel: "Zz Rok",
    style: "read-only-kit",
    fetchHelper: { local: "zzrokGet", base: "https://api.zzrok.test", inlineHeaders: {} },
    writeScope: { kinds: ["board"] },
    tools: [
      { name: "zzrok_board_list", description: "List boards.", path: "/v1/boards" },
      {
        name: "zzrok_board_delete",
        description: "Delete a board.",
        method: "DELETE",
        effect: "delete",
        mutates: "board.delete",
        recoverable: false,
        scopeTarget: { kind: "board", arg: "boardId" },
        preState: { path: "/v1/boards/${arg.boardId|enc}?view=${arg.view}" },
        args: {
          boardId: { type: "string", min: 1 },
          view: { type: "string", optional: true, default: "full" },
        },
        path: "/v1/boards/${arg.boardId|enc}",
      },
    ],
  };
  const fixtureDoc = (name: string): unknown =>
    JSON.parse(readFileSync(join(REPO_ROOT, "fixtures", `${name}.spec.json`), "utf8"));
  /**
   * zzwriterest with its tools replaced — the three rest-kit write shapes no fixture has: a write
   * whose URL is a query block, a write whose path and init callbacks read no arg (`body: {}`),
   * and a connector whose every tool is a write or a write stub, so it builds no read factory
   * and imports nothing from rest-tool-kit but the write registrar.
   */
  const restWrite = {
    description: "Remove.",
    method: "DELETE",
    effect: "delete",
    mutates: "item.remove",
    recoverable: true,
    scopeTarget: { kind: "item", arg: "itemId" },
    args: { itemId: { type: "string", min: 1 } },
  };
  const restWith = (tools: unknown[]): unknown => {
    const raw = fixtureDoc("zzwriterest") as { tools: unknown[] };
    return { ...raw, tools };
  };
  const restList = { name: "zzwriterest_item_list", description: "List items.", path: "/v1/items" };
  const cases: [string, unknown][] = [
    ["zzwrite", fixtureDoc("zzwrite")],
    ["zzwriteonly", fixtureDoc("zzwriteonly")],
    ["zzwriterest", fixtureDoc("zzwriterest")],
    ["zzrok", readOnlyKit],
    // A hand-rolled getter and sender sharing one `JsonApiConfig`, its `headers` a named env
    // accessor passed by reference — zzrok covers the inline-headers arrow.
    [
      "zzjson",
      {
        name: "zzjson",
        displayName: "ZZ Json",
        description: "d.",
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
            mutates: "item.create",
            recoverable: true,
            scopeTarget: { kind: "item", arg: "title" },
            path: "/v1/items",
            args: { title: { type: "string", min: 1 } },
          },
        ],
      },
    ],
    // The shared JSON client's query run (`renderSearchRun`): a mixed query (`?` written outright),
    // an all-guarded one (`qs` and the conditional `?`), a write carrying a query through the
    // sender, and a `pathWhen` guard with its own query.
    [
      "zzjsonquery",
      {
        name: "zzjsonquery",
        displayName: "ZZ Json Query",
        description: "d.",
        serviceLabel: "ZZ Json Query",
        style: "hand-rolled",
        env: [{ vars: ["ZZJSONQUERY_TOKEN"], local: "authHeaders", auth: "bearer" }],
        fetchHelper: {
          local: "zzGet",
          base: "https://api.zzjsonquery.test",
          headers: "authHeaders",
        },
        writeScope: { kinds: ["item"] },
        tools: [
          {
            name: "zzjsonquery_item_list",
            description: "List items.",
            path: "/v1/items",
            args: {
              limit: { type: "number", optional: true, default: 50 },
              after: { type: "string", optional: true },
            },
            query: [
              { name: "limit", arg: "limit" },
              { name: "after", arg: "after", omitWhen: "empty" },
            ],
          },
          {
            name: "zzjsonquery_item_page",
            description: "Page items.",
            path: "/v1/items/${arg.kind|enc}",
            args: {
              kind: { type: "string", min: 1 },
              after: { type: "string", optional: true },
            },
            query: [{ name: "after", arg: "after", omitWhen: "absent" }],
          },
          {
            name: "zzjsonquery_build_list",
            description: "List builds, of one app or of every app.",
            path: "/apps/${arg.appId|enc}/builds",
            pathWhen: [
              {
                absent: "appId",
                path: "/builds",
                query: [{ name: "state", arg: "state", omitWhen: "absent" }],
              },
            ],
            args: {
              appId: { type: "string", min: 1, optional: true },
              state: { type: "string", optional: true },
            },
          },
          {
            name: "zzjsonquery_item_create",
            description: "Create an item.",
            method: "POST",
            effect: "write",
            mutates: "item.create",
            recoverable: true,
            scopeTarget: { kind: "item", arg: "title" },
            path: "/v1/items",
            args: { title: { type: "string", min: 1 }, dryRun: { type: "boolean" } },
            query: [{ name: "dry_run", arg: "dryRun" }],
          },
        ],
      },
    ],
    [
      "zzrestquery",
      restWith([
        restList,
        {
          ...restWrite,
          name: "zzwriterest_item_remove",
          path: "/v1/items",
          query: [{ name: "id", arg: "itemId" }],
        },
      ]),
    ],
    [
      "zzrestnoparam",
      restWith([
        restList,
        { ...restWrite, name: "zzwriterest_item_remove", path: "/v1/items", body: {} },
      ]),
    ],
    [
      "zzrestallwrite",
      restWith([
        {
          ...restWrite,
          name: "zzwriterest_item_remove",
          recoverable: false,
          preState: { path: "/v1/items/${arg.itemId|enc}" },
          path: "/v1/items/${arg.itemId|enc}",
        },
        // `GET` with a write effect only because it is a stub: a stub issues no request, so it must
        // keep the default method, and a non-stub GET with a write effect is refused (src/spec.ts).
        {
          ...restWrite,
          name: "zzwriterest_item_purge",
          method: "GET",
          mutates: "item.purge",
          impl: "stub",
        },
      ]),
    ],
  ];

  for (const [name, doc] of cases) {
    it(`${name} compiles clean under Nimbus's own compilerOptions and lints clean`, async () => {
      const dir = tmp.make(`cnc-consent-tc-${name}-`);
      mkdirSync(join(dir, "shared"), { recursive: true });
      mkdirSync(join(dir, "connectors", name, "src"), { recursive: true });
      mkdirSync(join(dir, "node_modules"), { recursive: true });
      const shared: [string, string][] = [
        ["mcp-tool-kit.ts", CONSENT_TOOL_KIT_STANDIN],
        ["consent-kit.ts", CONSENT_KIT_STANDIN],
        ["env-json-api.ts", ENV_JSON_API_STANDIN],
        ["rest-tool-kit.ts", CONSENT_REST_TOOL_KIT_STANDIN],
        ["run-read-only-mcp-connector.ts", CONSENT_RUN_READ_ONLY_STANDIN],
        ["connector-server.ts", CONSENT_CONNECTOR_SERVER_STANDIN],
      ];
      for (const [file, content] of shared) writeFileSync(join(dir, "shared", file), content);
      symlinkSync(
        join(REPO_ROOT, "node_modules", "zod"),
        join(dir, "node_modules", "zod"),
        "junction",
      );

      await initFormatter();
      const spec = parseSpec(doc);
      const srcFiles = generate(spec, { target: "servers" }).filter((f) => f.path[0] === "src");
      for (const f of formatAll(srcFiles)) {
        writeFileSync(join(dir, "connectors", name, ...f.path), f.content, "utf8");
      }
      const tools = srcFiles.find((f) => f.path.join("/") === "src/tools.ts")!.content;
      // Every case is a write connector: the consent registrar is what is under test.
      expect(tools).toContain("createWriteToolRegistrar(");
      if (name === "zzrestallwrite") {
        // The shape this case exists for: no read factory, and no import of one.
        expect(tools).not.toContain("makeRestToolRegistrar");
        expect(tools).not.toContain("const reg =");
      }

      // The env accessors read `process.env`; the target resolves it from @types/bun, which this
      // throwaway directory has no install of. One ambient line, no more than the code reads.
      writeFileSync(
        join(dir, "connectors", name, "process.d.ts"),
        "declare const process: { env: Record<string, string | undefined> };\n",
        "utf8",
      );
      const tsconfigPath = join(dir, "connectors", name, "tsconfig.json");
      writeFileSync(
        tsconfigPath,
        `${JSON.stringify(
          {
            compilerOptions: { ...NIMBUS_COMPILER_OPTIONS, types: [], lib: ["ESNext", "DOM"] },
            include: ["src/**/*.ts", "process.d.ts"],
          },
          undefined,
          2,
        )}\n`,
        "utf8",
      );
      const tsc = run(["bunx", "tsc", "--noEmit", "-p", tsconfigPath], dir);
      expect(tsc.output).toBe("");
      expect(tsc.ok).toBe(true);

      // The servers target inherits the repository root's biome.json; the standalone one is the
      // closest stand-in this repository has for it, and it carries the two rules that matter
      // here — organizeImports and noUnusedVariables at "error".
      const biomeJson = generate(spec, { target: "standalone" }).find(
        (f) => f.path.join("/") === "biome.json",
      )!;
      writeFileSync(join(dir, "connectors", name, "biome.json"), biomeJson.content, "utf8");
      const biome = run([BIOME_BIN, "check", "src/"], join(dir, "connectors", name));
      expect(biome.output).not.toContain("organizeImports");
      expect(biome.ok).toBe(true);
    }, 120_000);
  }
});
