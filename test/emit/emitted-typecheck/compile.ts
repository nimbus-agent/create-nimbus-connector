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
