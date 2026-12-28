/** The import block of each style and target. */

import { byCodeUnit } from "../../../by-code-unit.ts";
import { type ConnectorSpec, consentWriteTools } from "../../../spec.ts";
import type { GenerateTarget } from "../../index.ts";
import {
  CLI_JSON_KIT,
  cliKitNames,
  emitsCliRunner,
  emitsCliWrite,
  NIMBUS_SPAWN,
  RUN_CLI_JSON,
} from "../cli.ts";
import {
  CONSENT_IMPORT,
  CONSENT_KIT,
  needsReadRegistrar,
  renderWriteRegistrar,
} from "../consent.ts";
import { jsonApiImportNames } from "../fetch-helper.ts";
import {
  biomeNamedImportOrder,
  declaresHandshake,
  ENV_JSON_API,
  filterSpecifier,
  HANDSHAKE,
  HANDSHAKE_IMPORT,
  KIT,
  kitImportNames,
  MCP_TOOL_KIT,
  needsSearchSchemaGlue,
  REST_TOOL_KIT,
  RUN_READ_ONLY,
  renderNamedImport,
  SEARCH_TOOL,
  searchKitNames,
  searchTools,
  ZOD_IMPORT,
} from "./kit-names.ts";

/**
 * One import line naming every filter this server calls.
 *
 * Alphabetised, not in declaration order: Biome's organizeImports sorts the names inside a
 * single clause, so a spec whose filter exports are declared out of order fails the generated
 * package's own `bun run lint`. zzsearchstub is exactly that spec — `filterZzsearchstubItems`
 * is declared before `filterZzsearchstubEvents` — and it is how this surfaced. Single-filter
 * connectors (mercury, zendesk, bitrise) cannot see the difference, which is why the golden
 * fixtures stayed green through it.
 */
function filterImport(spec: ConnectorSpec, target: GenerateTarget): string | undefined {
  const exports = biomeNamedImportOrder(searchTools(spec).map((t) => t.filter!.export));
  if (exports.length === 0) return undefined;
  return `import { ${exports.join(", ")} } from "${filterSpecifier(target)}";`;
}

/**
 * A relative-specifier import (one or more rendered lines) keyed by its module specifier, so
 * a set of them can be emitted in Biome's alphabetical order regardless of which order the
 * caller happened to build them in. "../../../shared/mcp-search-tool.ts" sorts before
 * "../../../shared/mcp-tool-kit.ts", which sorts before
 * "../../../shared/run-read-only-mcp-connector.ts" — and "./search-filter.ts" sorts after all
 * three, since "." < "/" makes every "../…" specifier sort before a "./…" one.
 */
type RelativeImportBlock = { readonly from: string; readonly lines: readonly string[] };

function sortedRelativeImportLines(blocks: readonly RelativeImportBlock[]): string[] {
  return [...blocks].sort((a, b) => byCodeUnit(a.from, b.from)).flatMap((b) => b.lines);
}

/**
 * A non-search tool (rest or stub) always renders a z.object({...}) schema, even an empty
 * one (see renderZodSchema) — but a search tool only does when it declares its own args
 * (renderSchema in search.ts); a zero-arg search tool calls searchToolInputSchema(...)
 * instead and never references `z` at all. A spec whose only tool(s) are zero-arg search
 * tools is the one shape that must NOT import zod, on pain of the same noUnusedLocals /
 * noUnusedVariables failure `usesJsonResult` (`kit-names.ts`) was fixed for.
 *
 * — except on standalone, where that same spec DOES need zod, because it defines
 * searchToolInputSchema itself and the definition is a z.object literal. The two conditions
 * are exact complements, so the whole rule is: zod is imported unless every tool is a zero-arg
 * search tool AND the glue that would reintroduce it is not being emitted.
 */
function usesZod(spec: ConnectorSpec, target: GenerateTarget): boolean {
  if (needsSearchSchemaGlue(spec, target)) return true;
  return spec.tools.some((t) => t.impl !== "search" || Object.keys(t.args).length > 0);
}

/**
 * The @modelcontextprotocol group a standalone server opens with, every style alike — it builds
 * its own McpServer and transport (read-only-kit inside its local runReadOnly glue). Empty on the
 * servers target, whose `tools.ts` never touches either: the bootstrap gets the server from
 * shared/connector-server.ts or shared/run-read-only-mcp-connector.ts.
 */
function packageImportHead(target: GenerateTarget): string[] {
  if (target === "servers") return [];
  return [
    'import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";',
    'import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";',
  ];
}

/**
 * Everything after the @modelcontextprotocol group on the standalone target.
 *
 * One barrel export, so one import regardless of style. Unlike the servers target's trailing
 * `../../../shared/*` import — a relative specifier, which Biome sorts into its own group behind
 * a blank line — the kit is a package specifier, and "@nimbus-dev/sdk/connector-kit" sorts
 * after the "@modelcontextprotocol/*" entries but BEFORE "zod". It therefore belongs inside
 * the first group, in that position.
 *
 * Deduped: a standalone read-only-kit spec with a zero-arg search tool reaches
 * "type ZodObjectSchema" twice — once for the runReadOnly glue's ZodToolRegistrar, once for
 * the searchToolInputSchema glue's return type. Two identical names in one clause is a TS2300
 * duplicate-identifier error, not merely untidy. zzsearch is that spec.
 */
function standaloneImportLines(spec: ConnectorSpec, target: GenerateTarget): string[] {
  const kitNames = biomeNamedImportOrder([
    ...new Set([...kitImportNames(spec, true, target), ...searchKitNames(spec, target)]),
  ]);
  const lines = renderNamedImport(kitNames, KIT);
  if (usesZod(spec, target)) lines.push(ZOD_IMPORT);
  // One relative group behind one blank line, sorted by specifier: Biome's organizeImports sorts
  // within a group and treats a blank line as a boundary, so two blocks would each pass alone
  // while the file reads as two import groups where the target's own lint expects one.
  const filters = filterImport(spec, target);
  const relative = sortedRelativeImportLines([
    ...(declaresHandshake(spec) ? [{ from: HANDSHAKE, lines: [HANDSHAKE_IMPORT] }] : []),
    ...(filters === undefined ? [] : [{ from: filterSpecifier(target), lines: [filters] }]),
  ]);
  if (relative.length > 0) lines.push("", ...relative);
  return lines;
}

/**
 * The search-kit and filter blocks, which every relative-import group ends with and which
 * read-only-kit and hand-rolled built separately until they disagreed: the hand-rolled copy of
 * the search block was reached by no test and no fixture (nothing in fixtures/ pairs
 * `style: "hand-rolled"` with an `impl: "search"` tool), so a hand-rolled connector losing it
 * would have emitted a server calling matchesResult/searchToolInputSchema without importing
 * them — a TS2304 in the generated package that no golden snapshot could see. One source, so
 * the two styles cannot answer this differently.
 *
 * Both blocks are conditional, and both conditions are the emitter's own: `searchKitNames`
 * returns nothing without a search tool, and `filterImport` nothing without a filter file.
 */
function searchAndFilterBlocks(spec: ConnectorSpec, target: GenerateTarget): RelativeImportBlock[] {
  const search = searchKitNames(spec, target);
  const filters = filterImport(spec, target);
  return [
    ...(search.length > 0
      ? [{ from: SEARCH_TOOL, lines: renderNamedImport(search, SEARCH_TOOL) }]
      : []),
    ...(filters === undefined ? [] : [{ from: filterSpecifier(target), lines: [filters] }]),
  ];
}

/**
 * The `shared/` imports a connector with a `cli` tool needs, each only while something calls it:
 * the cli kit's names (`cliKitNames`), `nimbusSpawn` beside the runner it is handed to, and
 * `runCliOkThrowing` for a write.
 */
function cliBlocks(spec: ConnectorSpec): RelativeImportBlock[] {
  const kit = biomeNamedImportOrder(cliKitNames(spec));
  return [
    ...(kit.length > 0
      ? [{ from: CLI_JSON_KIT, lines: renderNamedImport(kit, CLI_JSON_KIT) }]
      : []),
    ...(emitsCliRunner(spec)
      ? [{ from: NIMBUS_SPAWN, lines: [`import { nimbusSpawn } from "${NIMBUS_SPAWN}";`] }]
      : []),
    ...(emitsCliWrite(spec)
      ? [{ from: RUN_CLI_JSON, lines: [`import { runCliOkThrowing } from "${RUN_CLI_JSON}";`] }]
      : []),
  ];
}

/** The `shared/env-json-api.ts` import, as a block, when the module fetches through it. */
function jsonApiBlocks(spec: ConnectorSpec): RelativeImportBlock[] {
  const names = jsonApiImportNames(spec, true);
  return names.length === 0
    ? []
    : [{ from: ENV_JSON_API, lines: renderNamedImport(names, ENV_JSON_API) }];
}

/** The consent-kit import, as a block, for a connector with a write tool; empty otherwise. */
function consentBlocks(spec: ConnectorSpec): RelativeImportBlock[] {
  return renderWriteRegistrar(spec) === undefined
    ? []
    : [{ from: CONSENT_KIT, lines: [CONSENT_IMPORT] }];
}

/**
 * The relative-import group of a servers-target rest-kit `tools.ts`.
 *
 * Each rest factory's import only while that factory is emitted (see `renderRestKitTools`): the
 * read one while a read tool is left, the write one while a write tool exists. A before-state
 * read is the one call the write factory does not make for the tool, so it takes its own token
 * through `requireProcessEnv`.
 */
function restKitImportLines(spec: ConnectorSpec): string[] {
  const writes = consentWriteTools(spec);
  const withFactory = needsReadRegistrar(spec);
  const kit = [
    ...(withFactory ? ["createRegisterSimpleTool", "createZodToolRegistrar"] : []),
    ...(writes.some((t) => t.preState !== undefined) ? ["requireProcessEnv"] : []),
  ];
  const rest = [
    ...(withFactory ? ["makeRestToolRegistrar"] : []),
    ...(writes.length > 0 ? ["makeRestWriteToolRegistrar"] : []),
  ];
  return sortedRelativeImportLines([
    ...consentBlocks(spec),
    ...(kit.length > 0
      ? [{ from: MCP_TOOL_KIT, lines: renderNamedImport(kit, MCP_TOOL_KIT) }]
      : []),
    ...(rest.length > 0
      ? [{ from: REST_TOOL_KIT, lines: renderNamedImport(rest, REST_TOOL_KIT) }]
      : []),
  ]);
}

/**
 * The relative-import group of a servers-target read-only-kit `tools.ts`.
 *
 * Only the registrar's TYPE comes from the shared helper: `tools.ts` takes the registrar as its
 * parameter, and the call to `runReadOnlyMcpConnector` itself lives in the bootstrap
 * (`bootstrap.ts`). `shared/run-read-only-mcp-connector.ts` is the one shared module that
 * exports `ZodToolRegistrar`.
 */
function readOnlyKitImportLines(spec: ConnectorSpec, target: GenerateTarget): string[] {
  const kit = kitImportNames(spec, false, target);
  const blocks: RelativeImportBlock[] = [
    ...consentBlocks(spec),
    ...cliBlocks(spec),
    ...jsonApiBlocks(spec),
    ...(kit.length > 0
      ? [{ from: MCP_TOOL_KIT, lines: renderNamedImport(kit, MCP_TOOL_KIT) }]
      : []),
    {
      from: RUN_READ_ONLY,
      lines: [`import type { ZodToolRegistrar } from "${RUN_READ_ONLY}";`],
    },
    ...searchAndFilterBlocks(spec, target),
  ];
  return sortedRelativeImportLines(blocks);
}

/** The relative-import group of a servers-target hand-rolled `tools.ts`. */
function handRolledImportLines(spec: ConnectorSpec, target: GenerateTarget): string[] {
  return sortedRelativeImportLines([
    ...consentBlocks(spec),
    ...cliBlocks(spec),
    ...jsonApiBlocks(spec),
    {
      from: MCP_TOOL_KIT,
      lines: renderNamedImport(kitImportNames(spec, false, target), MCP_TOOL_KIT),
    },
    ...searchAndFilterBlocks(spec, target),
  ]);
}

/**
 * The import block of the standalone `src/server.ts` or the servers-target `src/tools.ts`.
 *
 * The servers target imports nothing from `@modelcontextprotocol/sdk`: the server and its
 * transport belong to the bootstrap. Its one package import is zod, run straight into the
 * relative group with no blank line between them — the shape every corpus `tools.ts` has
 * (newrelic, circleci, mercury, …), whatever the style.
 */
export function imports(spec: ConnectorSpec, target: GenerateTarget): string {
  const head = packageImportHead(target);

  if (target === "standalone") {
    head.push(...standaloneImportLines(spec, target));
    return head.join("\n");
  }

  if (usesZod(spec, target)) head.push(ZOD_IMPORT);

  if (spec.style === "read-only-kit") {
    head.push(...readOnlyKitImportLines(spec, target));
  } else if (spec.style === "hand-rolled") {
    head.push(...handRolledImportLines(spec, target));
  } else {
    head.push(...restKitImportLines(spec));
  }
  return head.join("\n");
}
