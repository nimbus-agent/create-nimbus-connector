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
 * WHAT THE EMITTED-TYPECHECK TESTS (this file and emitted-typecheck/) ACTUALLY COMPILE, by style x
 * target. Stated by name because their own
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
 * NOT compiled anywhere in `bun test`, apart from the servers-target write tools in
 * emitted-typecheck/write-tools.test.ts: hand-rolled `src/server.ts` and rest-kit
 * `src/server.ts`, at EITHER target. The "read helper emission is conditional on a call site"
 * block below is the only coverage those two styles have here, and it asserts substrings —
 * exactly the shape these tests exist because a substring cannot see through. Measured, not
 * assumed: emitting `const zzProbeUnusedLocal: number = 1;` from the non-read-only-kit `wiring()`
 * branch in src/emit/server/index.ts — a guaranteed `TS6133` under NIMBUS_COMPILER_OPTIONS'
 * `noUnusedLocals` — left all 13 tests then in this suite passing, while the identical line emitted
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
