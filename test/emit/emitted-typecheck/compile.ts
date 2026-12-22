/** Compiler options, stand-ins and the compile step the emitted-typecheck tests share. */

import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tempDirs } from "../../support/tmp.ts";

/**
 * This project's OWN pinned `@biomejs/biome` binary — the same version
 * src/emit/biome-json.ts's BIOME_VERSION bakes into every emitted standalone package's
 * biome.json. Used to lint an emitted package's `src/` under its OWN emitted biome.json (via
 * cwd, which Biome walks up from to find config) without a real `bun install` in a throwaway
 * dir: Biome's checks are syntactic (import order, unused bindings), not type-driven, so they
 * do not need the package's real dependencies actually installed to be meaningful.
 */
export const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..");
export const BIOME_BIN = join(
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

export const tmp = tempDirs();

/**
 * Nimbus's `tsconfig.base.json` compilerOptions, by value.
 *
 * These are the settings the Gateway typechecks its own `src/connectors/*.ts` under, and
 * `--gateway-wiring` writes directly into that directory — so the emitted files have to
 * satisfy them, not this repository's. Configuration values only: no Nimbus source is
 * reproduced here, and nothing in that repository is read or run at test time.
 */
export const NIMBUS_COMPILER_OPTIONS = {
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
 * Stand-ins for the pre-move `packages/mcp-connectors/shared/*.ts` (now `shared/*.ts` in
 * nimbus-mcp-servers), written from the shapes
 * src/emit/server/index.ts and src/emit/server/search.ts assume — NOT copies of the real
 * (AGPL-3.0-only) files. Loosely typed on purpose: their only job is to let a servers-target
 * server.ts resolve its imports so `tsc --noEmit` reaches the check that matters here —
 * `noUnusedLocals` on the import list itself — not to reproduce every real overload.
 */
export const MCP_TOOL_KIT_STANDIN = `export type ZodToolRegistrar = (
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
export const ENV_JSON_API_STANDIN = `export interface JsonApiConfig {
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

export const MCP_SEARCH_TOOL_STANDIN = `export type SearchFilter = (item: unknown, query: string) => boolean;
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

export const RUN_READ_ONLY_STANDIN = `import type { ZodToolRegistrar } from "./mcp-tool-kit.ts";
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
export const CONNECTOR_SERVER_STANDIN = `export function createConnectorServer(_info: { name: string; version: string }): {
  server: { tool: (...args: never) => unknown };
  start(): Promise<void>;
} {
  throw new Error("stub");
}
`;
