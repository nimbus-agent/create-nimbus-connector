import { type ConnectorSpec, consentWriteTools, type ToolSpec } from "../../spec.ts";
import type { GeneratedFile } from "../../types.ts";
import type { GenerateTarget } from "../index.ts";
import { emitBootstrap, registerToolsFn, toolNamesConst } from "./bootstrap.ts";
import {
  CLI_JSON_KIT,
  cliKitNames,
  emitsAwsEnv,
  emitsCliRunner,
  emitsCliWrite,
  NIMBUS_SPAWN,
  RUN_CLI_JSON,
  renderAwsEnv,
  renderCliRunner,
} from "./cli.ts";
import {
  CONSENT_IMPORT,
  CONSENT_KIT,
  needsReadRegistrar,
  renderWriteRegistrar,
} from "./consent.ts";
import { renderEnvAccessors } from "./env.ts";
import {
  jsonApiHelpers,
  jsonApiImportNames,
  renderBaseConst,
  renderJsonApiHelpers,
  renderReadHelper,
  renderWriteHelper,
} from "./fetch-helper.ts";
import { renderHandRolledTools } from "./tools-hand.ts";
import { renderRestKitTools } from "./tools-rest.ts";

const KIT = "@nimbus-dev/sdk/connector-kit";
const MCP_TOOL_KIT = "../../../shared/mcp-tool-kit.ts";
const ENV_JSON_API = "../../../shared/env-json-api.ts";
const RUN_READ_ONLY = "../../../shared/run-read-only-mcp-connector.ts";
const SEARCH_TOOL = "../../../shared/mcp-search-tool.ts";
const REST_TOOL_KIT = "../../../shared/rest-tool-kit.ts";
const ZOD_IMPORT = 'import { z } from "zod";';
const HANDSHAKE = "./handshake.js";
const HANDSHAKE_IMPORT = `import { openMcpInput } from "${HANDSHAKE}";`;

/** Lexicographic order of two strings, as a `sort` comparator result. */
function compareStrings(a: string, b: string): number {
  if (a < b) return -1;
  return a > b ? 1 : 0;
}

/**
 * Whether src/server.ts connects through src/handshake.ts (src/emit/handshake.ts). Every caller
 * here is on the standalone target already: generate() refuses the field on the servers target.
 */
function declaresHandshake(spec: ConnectorSpec): boolean {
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
function connectLines(spec: ConnectorSpec, v: string): string[] {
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

function isHandStyle(spec: ConnectorSpec): boolean {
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
function kitImportNames(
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
function renderNamedImport(names: readonly string[], from: string): string[] {
  if (names.length === 0) return [];
  if (names.length <= 2) return [`import { ${names.join(", ")} } from "${from}";`];
  return ["import {", ...names.map((n) => `  ${n},`), `} from "${from}";`];
}

function searchTools(spec: ConnectorSpec): ToolSpec[] {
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
function needsSearchSchemaGlue(spec: ConnectorSpec, target: GenerateTarget): boolean {
  return target === "standalone" && searchTools(spec).some((t) => Object.keys(t.args).length === 0);
}

/**
 * matchesResult is always needed by a search connector; searchToolInputSchema only by a
 * search tool that declares no args of its own — bitrise inlines its schema and never
 * calls the helper, so importing it unconditionally would be an unused import under the
 * generated package's own noUnusedLocals. On standalone it is never imported at all; see
 * needsSearchSchemaGlue.
 */
function searchKitNames(spec: ConnectorSpec, target: GenerateTarget): string[] {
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
function filterSpecifier(target: GenerateTarget): string {
  return target === "servers" ? "./search-filter.ts" : "./search-filter.js";
}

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
  return [...blocks].sort((a, b) => compareStrings(a.from, b.from)).flatMap((b) => b.lines);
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
function biomeNamedImportOrder(names: readonly string[]): string[] {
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

/**
 * A non-search tool (rest or stub) always renders a z.object({...}) schema, even an empty
 * one (see renderZodSchema) — but a search tool only does when it declares its own args
 * (renderSchema in search.ts); a zero-arg search tool calls searchToolInputSchema(...)
 * instead and never references `z` at all. A spec whose only tool(s) are zero-arg search
 * tools is the one shape that must NOT import zod, on pain of the same noUnusedLocals /
 * noUnusedVariables failure `usesJsonResult` above was fixed for.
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
function imports(spec: ConnectorSpec, target: GenerateTarget): string {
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

/** Standalone only: the servers target's server is built by the bootstrap. */
function wiring(spec: ConnectorSpec): string | undefined {
  if (spec.style === "read-only-kit") return undefined;
  const v = spec.style === "hand-rolled" ? "mcp" : "server";
  return [
    `const ${v} = new McpServer({ name: "nimbus-${spec.name}", version: "0.1.0" });`,
    `const reg = createZodToolRegistrar(createRegisterSimpleTool(${v}));`,
  ].join("\n");
}

/** Standalone only, like `wiring`. */
function tail(spec: ConnectorSpec): string | undefined {
  if (spec.style === "read-only-kit") return undefined;
  const v = spec.style === "hand-rolled" ? "mcp" : "server";
  return connectLines(spec, v).join("\n");
}

/** `consent`: the servers target, which registers write tools through the consent registrar. */
function renderRegistrations(spec: ConnectorSpec, consent = false): string {
  return isHandStyle(spec)
    ? renderHandRolledTools(spec, consent)
    : renderRestKitTools(spec, consent);
}

/**
 * The standalone registrations, wrapped for read-only-kit. Indentation is deliberately NOT
 * applied here — generate() returns unformatted source and formatAll() reindents the block.
 */
function renderStandaloneTools(spec: ConnectorSpec): string {
  const body = renderRegistrations(spec);
  if (spec.style !== "read-only-kit") return body;
  return [`await runReadOnlyMcpConnector("nimbus-${spec.name}", (reg) => {`, body, "});"].join(
    "\n",
  );
}

/**
 * The servers target's exported tool surface: the names, then `register<Title>Tools`.
 *
 * read-only-kit receives the registrar from `runReadOnlyMcpConnector`; hand-rolled and rest-kit
 * receive the server and build the registrar inside the function. rest-kit's
 * `register<Title>Tool` factory moves inside with it, since it is built from `reg`. The server
 * parameter is typed structurally, `{ tool: (...args: never) => unknown }` — the shape the
 * corpus's own `tools.ts` files declare — so `tools.ts` imports no MCP SDK type.
 */
function renderToolSurface(spec: ConnectorSpec): string {
  const names = [
    `export const ${toolNamesConst(spec)} = [`,
    ...spec.tools.map((t) => `  ${JSON.stringify(t.name)},`),
    "] as const;",
  ].join("\n");
  const fn = registerToolsFn(spec);
  const body = renderRegistrations(spec, true);
  // The consent registrar is built from the server, so a connector with a write tool takes one —
  // on read-only-kit as the shared runner's second callback argument, typed `unknown` there.
  const writeRegistrar = renderWriteRegistrar(spec);
  const withReg = needsReadRegistrar(spec);
  const setup = [
    ...(withReg && spec.style !== "read-only-kit"
      ? ["const reg = createZodToolRegistrar(createRegisterSimpleTool(server));"]
      : []),
    ...(writeRegistrar === undefined ? [] : [writeRegistrar]),
  ];
  // read-only-kit: an unread `reg` parameter is a TS6133 under noUnusedParameters; the underscore
  // is what both tsc and Biome read as "deliberately unused".
  const regParam = withReg ? "reg" : "_reg";
  const serverParam = writeRegistrar === undefined ? "" : ", server: unknown";
  // Otherwise the corpus's own parameter type for a connector with a write tool, which hands the
  // server to createWriteToolRegistrar uncast; a read-only connector keeps the structural type,
  // byte for byte.
  const serverType = writeRegistrar === undefined ? "" : "ConsentServer & ";
  const params =
    spec.style === "read-only-kit"
      ? `${regParam}: ZodToolRegistrar${serverParam}`
      : `server: ${serverType}{ tool: (...args: never) => unknown }`;
  const register = [
    `export function ${fn}(${params}): void {`,
    ...(setup.length === 0 ? [] : [...setup, ""]),
    body,
    "}",
  ];
  return [names, register.join("\n")].join("\n\n");
}

/**
 * The standalone equivalent of shared/run-read-only-mcp-connector.ts, emitted into the
 * package rather than added to the SDK: the SDK core must not depend on
 * @modelcontextprotocol/sdk, and the generated package already does. The two registrar
 * primitives it builds on ARE SDK exports, so only this glue is local.
 */
function renderRunReadOnlyGlue(spec: ConnectorSpec): string {
  return [
    "type ZodToolRegistrar = <T>(",
    "  name: string,",
    "  description: string,",
    "  schema: ZodObjectSchema<T>,",
    "  handler: (args: T) => Promise<McpListResult>,",
    ") => void;",
    "",
    "async function runReadOnlyMcpConnector(",
    "  serverName: string,",
    "  register: (reg: ZodToolRegistrar) => void,",
    "): Promise<void> {",
    '  const mcp = new McpServer({ name: serverName, version: "0.1.0" });',
    "  register(createZodToolRegistrar(createRegisterSimpleTool(mcp)));",
    // Indented only so a non-declaring spec's unformatted source stays what it was; Biome
    // reindents either way.
    ...connectLines(spec, "mcp").map((l) => `  ${l}`),
    "}",
  ].join("\n");
}

/**
 * The standalone equivalent of shared/mcp-search-tool.ts's searchToolInputSchema, emitted for
 * the same reason the runReadOnly glue above is: the symbol cannot come from the SDK. Here the
 * obstacle is zod rather than @modelcontextprotocol/sdk — the helper's body IS a zod schema,
 * and the SDK ships with no runtime dependencies at all. matchesResult, which needs nothing
 * but the filter, is an SDK export and is imported normally.
 *
 * The explicit `ZodObjectSchema<SearchMatchOptions>` return type is not decoration. It is what
 * fixes `p` in every emitted `async (p) => …` search handler to SearchMatchOptions, which is
 * in turn what lets `matchesResult(rows, filter, p)` typecheck. Dropping it infers a
 * structurally-similar-but-distinct zod output type and the handler parameter degrades to
 * unknown at the registrar boundary. Copied verbatim from the shared module for that reason,
 * including the `maxLimit` parameter every call site passes explicitly.
 */
function renderSearchSchemaGlue(): string {
  return [
    "function searchToolInputSchema(maxLimit: number): ZodObjectSchema<SearchMatchOptions> {",
    "  return z.object({",
    "    query: z.string().min(1),",
    "    limit: z.number().int().min(1).max(maxLimit).optional(),",
    "  });",
    "}",
  ].join("\n");
}

/**
 * The module-scope sections both shapes share, after the imports: the base const, the env
 * accessors and the fetch helpers.
 */
function helperSections(spec: ConnectorSpec, consent = false): string[] {
  // On the servers target a spec the shared JSON client can carry fetches through it instead of the
  // two hand-written helpers (`usesJsonApiKit`).
  const jsonApi = jsonApiHelpers(spec, consent);
  const readHelper = jsonApi
    ? renderJsonApiHelpers(spec, consent)
    : renderReadHelper(spec, consent);
  const writeHelper = jsonApi ? undefined : renderWriteHelper(spec);
  const baseConst = renderBaseConst(spec, consent);
  const cliRunner = renderCliRunner(spec);
  return [
    // Ahead of the env accessors, where mercury's `BASE` and bitrise's `BITRISE_API` sit.
    // Undefined unless fetchHelper.baseConst asks for it.
    ...(baseConst === undefined ? [] : [baseConst]),
    // Env accessors are emitted for hand-rolled and read-only-kit (isHandStyle), never
    // rest-kit. Rest-kit's makeRestToolRegistrar resolves the credential itself via
    // requireProcessEnv(cfg.tokenEnv), so an accessor would never be called; calling
    // renderEnvAccessors unconditionally would emit dead code.
    // On the shared client the accessors read through its own `requiredEnv` / `optionalEnv`.
    // Empty when the one entry is the one the config hands to `envAuthHeaders` instead.
    ...(isHandStyle(spec) ? [renderEnvAccessors(spec, jsonApi)] : []).filter((s) => s !== ""),
    // Both helpers are conditional, on the same rule stated twice: emit it only if the
    // emitted module calls it. The read helper is skipped when no non-stub GET tool exists
    // (see renderReadHelper); the write helper is skipped when no non-GET tool exists (see
    // renderWriteHelper).
    ...(readHelper === undefined ? [] : [readHelper]),
    ...(writeHelper === undefined ? [] : [writeHelper]),
    // A `cli` connector's spawn environment and JSON runner: the runner names the env builder,
    // so the builder comes first.
    ...(emitsAwsEnv(spec) ? [renderAwsEnv()] : []),
    ...(cliRunner === undefined ? [] : [cliRunner]),
  ];
}

function joinSections(sections: readonly string[]): string {
  return `${sections.filter((s) => s.trim() !== "").join("\n\n")}\n`;
}

/**
 * The servers target's `src/tools.ts`: everything the single-file server used to hold except
 * the server and its transport, which `emitBootstrap` writes into `src/server.ts`.
 */
export function emitTools(spec: ConnectorSpec): GeneratedFile {
  const sections = [
    imports(spec, "servers"),
    ...helperSections(spec, true),
    renderToolSurface(spec),
  ];
  return { path: ["src", "tools.ts"], content: joinSections(sections) };
}

/**
 * `src/server.ts` for either target: the three-statement bootstrap on the servers target (see
 * `emitBootstrap`), the whole connector in one file on standalone.
 */
export function emitServer(spec: ConnectorSpec, target: GenerateTarget): GeneratedFile {
  if (target === "servers") return emitBootstrap(spec);
  const w = wiring(spec);
  const t = tail(spec);
  const sections = [
    imports(spec, target),
    ...helperSections(spec),
    ...(w === undefined ? [] : [w]),
    ...(spec.style === "read-only-kit" ? [renderRunReadOnlyGlue(spec)] : []),
    // Before the registrations that call it, and before the runReadOnly wrapper on the styles
    // that have one.
    ...(needsSearchSchemaGlue(spec, target) ? [renderSearchSchemaGlue()] : []),
    renderStandaloneTools(spec),
    ...(t === undefined ? [] : [t]),
  ];
  return { path: ["src", "server.ts"], content: joinSections(sections) };
}
