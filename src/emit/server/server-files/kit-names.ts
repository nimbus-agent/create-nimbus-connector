/** Which shared-kit names a server file imports, and the order Biome keeps them in. */

import type { ConnectorSpec, ToolSpec } from "../../../spec.ts";
import type { GenerateTarget } from "../../index.ts";
import { needsReadRegistrar } from "../consent.ts";

export const KIT = "@nimbus-dev/sdk/connector-kit";
export const MCP_TOOL_KIT = "../../../shared/mcp-tool-kit.ts";
export const ENV_JSON_API = "../../../shared/env-json-api.ts";
export const RUN_READ_ONLY = "../../../shared/run-read-only-mcp-connector.ts";
export const SEARCH_TOOL = "../../../shared/mcp-search-tool.ts";
export const REST_TOOL_KIT = "../../../shared/rest-tool-kit.ts";
export const ZOD_IMPORT = 'import { z } from "zod";';
export const HANDSHAKE = "./handshake.js";
export const HANDSHAKE_IMPORT = `import { openMcpInput } from "${HANDSHAKE}";`;

/** Lexicographic order of two strings, as a `sort` comparator result. */
export function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/**
 * Whether src/server.ts connects through src/handshake.ts (src/emit/handshake.ts). Every caller
 * here is on the standalone target already: generate() refuses the field on the servers target.
 */
export function declaresHandshake(spec: ConnectorSpec): boolean {
  return spec.contractVersions !== undefined;
}

/**
 * The statements that connect `v` to stdio, shared by the module-scope tail and the read-only-kit
 * glue so the two connect sites cannot answer differently.
 *
 * Without contractVersions, the bare transport, byte for byte what it has always been. With it,
 * the handshake runs first — nothing before it writes stdout, and the hello has to be the first
 * byte there — and MCP reads the stream it returns, which replays whatever the gateway sent past
 * its hello. `undefined` is a refusal whose exit code is already set, so nothing connects.
 */
export function connectLines(spec: ConnectorSpec, v: string): string[] {
  if (!declaresHandshake(spec)) {
    return ["const transport = new StdioServerTransport();", `await ${v}.connect(transport);`];
  }
  return [
    "const input = await openMcpInput();",
    "if (input !== undefined) {",
    "const transport = new StdioServerTransport(input, process.stdout);",
    `await ${v}.connect(transport);`,
    "}",
  ];
}

export function isHandStyle(spec: ConnectorSpec): boolean {
  return spec.style === "hand-rolled" || spec.style === "read-only-kit";
}

/**
 * Stub handlers only throw, and a search tool calls only `matchesResult` (see
 * renderSearchTool) — jsonResult(...) is emitted only by a hand-style tool whose impl is
 * "rest" (the transformed enum is "rest" | "stub" | "search", so this is precise, not just
 * "not stub"). Getting this wrong the other way — counting search tools here — imports
 * `mcpJsonResult as jsonResult` into a search-only connector that never calls it, an unused
 * import the generated package's own noUnusedLocals/noUnusedVariables reject.
 */
function usesJsonResult(spec: ConnectorSpec): boolean {
  // A `cli` tool returns `jsonResult(...)` too: a read wraps the runner's JSON, a write `{ ok: true }`.
  return isHandStyle(spec) && spec.tools.some((t) => t.impl === "rest" || t.impl === "cli");
}

/**
 * The two ways an emitted server names encodeBasicAuthHeader: an `auth: "basic"` accessor
 * always calls it, and the client-credentials token exchange calls it only on its "basic"
 * branch — a "body" entry never references it, so gating on credentialsIn (rather than
 * merely "a client-credentials entry exists") is what keeps the import used, satisfying
 * noUnusedLocals.
 */
function usesEncodeBasicAuthHeader(spec: ConnectorSpec): boolean {
  return spec.env.some(
    (e) => e.auth === "basic" || (e.auth === "client-credentials" && e.credentialsIn === "basic"),
  );
}

/**
 * The tool-kit names the emitted server references, in the order Biome's organizeImports
 * demands of the generated package's own `bun run lint`.
 *
 * Alphabetical insertion point: "encodeBasicAuthHeader" sorts after "createZodToolRegistrar"
 * and before "makeRestToolRegistrar" / "mcpJsonResult as jsonResult". The servers target's
 * hand-rolled branch shares the constraint against the same export set, since
 * "../../../shared/mcp-tool-kit.ts" also exports encodeBasicAuthHeader — but it never asks for
 * makeRestToolRegistrar, which lives in a second, separate shared module there.
 */
export function kitImportNames(
  spec: ConnectorSpec,
  withRestRegistrar: boolean,
  target: GenerateTarget,
): string[] {
  // Servers-target read-only-kit delegates to the shared helper and names neither primitive;
  // standalone emits the glue itself, so it needs both, plus the two types the glue's
  // signature references.
  // On the servers target a connector whose every tool is a write builds no `reg` (see
  // consent.ts's needsReadRegistrar), so it names neither primitive either.
  const names =
    target === "servers" && (spec.style === "read-only-kit" || !needsReadRegistrar(spec))
      ? []
      : ["createRegisterSimpleTool", "createZodToolRegistrar"];
  if (spec.style === "read-only-kit" && target === "standalone") {
    names.push("type McpListResult", "type ZodObjectSchema");
  }
  if (usesEncodeBasicAuthHeader(spec)) names.push("encodeBasicAuthHeader");
  if (usesJsonResult(spec)) names.push("mcpJsonResult as jsonResult");
  if (withRestRegistrar && spec.style === "rest-kit") names.push("makeRestToolRegistrar");
  return names;
}

/** One line when the import is the bare two-name default, a wrapped block otherwise. */
export function renderNamedImport(names: readonly string[], from: string): string[] {
  if (names.length === 0) return [];
  if (names.length <= 2) return [`import { ${names.join(", ")} } from "${from}";`];
  return ["import {", ...names.map((n) => `  ${n},`), `} from "${from}";`];
}

export function searchTools(spec: ConnectorSpec): ToolSpec[] {
  return spec.tools.filter((t) => t.impl === "search");
}

/**
 * Whether this server must define searchToolInputSchema itself.
 *
 * Only a zero-arg search tool calls the helper at all — one that declares args inlines its
 * merged z.object instead (renderSchema in search.ts). On the servers target the helper is
 * imported from shared/mcp-search-tool.ts; on standalone it CANNOT be, because it is the one
 * search symbol the SDK deliberately does not export: it constructs a zod schema, and
 * `@nimbus-dev/sdk` ships an empty `dependencies` so that installing it pulls nothing in —
 * exporting a schema constructor would put zod back in that list (the SDK-side commit says the
 * same). Emitting the import anyway is what standalone acceptance
 * caught — `TS2305: Module '"@nimbus-dev/sdk/connector-kit"' has no exported member
 * 'searchToolInputSchema'`, and a matching bundler error, on both search fixtures.
 */
export function needsSearchSchemaGlue(spec: ConnectorSpec, target: GenerateTarget): boolean {
  return target === "standalone" && searchTools(spec).some((t) => Object.keys(t.args).length === 0);
}

/**
 * matchesResult is always needed by a search connector; searchToolInputSchema only by a
 * search tool that declares no args of its own — bitrise inlines its schema and never
 * calls the helper, so importing it unconditionally would be an unused import under the
 * generated package's own noUnusedLocals. On standalone it is never imported at all; see
 * needsSearchSchemaGlue.
 */
export function searchKitNames(spec: ConnectorSpec, target: GenerateTarget): string[] {
  const tools = searchTools(spec);
  if (tools.length === 0) return [];
  const names = ["matchesResult"];
  if (target === "servers" && tools.some((t) => Object.keys(t.args).length === 0)) {
    names.push("searchToolInputSchema");
  }
  // The two types the emitted glue's signature names. ZodObjectSchema may already be in the
  // list from kitImportNames (standalone read-only-kit names it for the runReadOnly glue), so
  // the standalone caller dedupes before rendering.
  if (needsSearchSchemaGlue(spec, target)) {
    names.push("type SearchMatchOptions", "type ZodObjectSchema");
  }
  return names;
}

/**
 * The specifier src/server.ts uses to reach src/search-filter.ts — the only relative import a
 * generated connector has, and the only place the two targets disagree about an extension.
 *
 * The nimbus-mcp-servers corpus writes "./search-filter.ts" and the servers tsconfig allows it. A
 * standalone package's tsconfig deliberately does not: `allowImportingTsExtensions` is absent
 * by design (see static.test.ts, "omits allowImportingTsExtensions — no .ts imports remain"),
 * and until Stage D no emitted standalone file had a relative import at all, so nothing tested
 * the claim. A search spec is the first one that does, and it failed exactly there — `TS5097:
 * An import path can only end with a '.ts' extension when 'allowImportingTsExtensions' is
 * enabled`. ".js" is the standard TypeScript-ESM spelling: tsc resolves it to the .ts source
 * under `moduleResolution: "bundler"`, and both `bun` and `bun build` apply the same rewrite,
 * which the two tools/list checks (source and bundled dist) prove rather than assume.
 */
export function filterSpecifier(target: GenerateTarget): string {
  return target === "servers" ? "./search-filter.ts" : "./search-filter.js";
}

/**
 * Replicates Biome 2.5.6's `assist/source/organizeImports` ordering for the names inside a
 * single `import { ... } from "@nimbus-dev/sdk/connector-kit";` clause on the standalone
 * target — confirmed directly against the pinned `@biomejs/biome` binary for every pair this
 * generator can actually co-emit (see task-7-report.md, "Finding A" verification). It is not
 * a plain string sort: Biome buckets names by the case-folded first character of their LOCAL
 * binding (the alias after " as " for `mcpJsonResult as jsonResult`, the name after `type `
 * for a type-only import), puts every `type` import ahead of every value import that shares
 * its bucket, and alphabetizes within each of those two subgroups. A single string compare
 * gets this wrong: "type McpListResult" sorts before "matchesResult" (both bucket on 'm',
 * and type wins the bucket) despite 'a' < 'c' at the second character, while "type
 * ZodObjectSchema" sorts after "searchToolInputSchema" (buckets 'z' and 's' don't tie, so
 * plain alphabetical order applies and type-precedence never enters into it).
 */
export function biomeNamedImportOrder(names: readonly string[]): string[] {
  const key = (raw: string): { isType: boolean; local: string } => {
    const isType = raw.startsWith("type ");
    const bare = isType ? raw.slice("type ".length) : raw;
    const asIdx = bare.indexOf(" as ");
    return { isType, local: asIdx === -1 ? bare : bare.slice(asIdx + 4) };
  };
  return [...names].sort((a, b) => {
    const ka = key(a);
    const kb = key(b);
    const la = ka.local.charAt(0).toLowerCase();
    const lb = kb.local.charAt(0).toLowerCase();
    if (la !== lb) return la < lb ? -1 : 1;
    if (ka.isType !== kb.isType) return ka.isType ? -1 : 1;
    return compareStrings(ka.local, kb.local);
  });
}
