/** What surrounds the tool registrations: wiring, wrappers, inlined helpers. */

import type { ConnectorSpec } from "../../../spec.ts";
import { registerToolsFn, toolNamesConst } from "../bootstrap.ts";
import { emitsAwsEnv, renderAwsEnv, renderCliRunner } from "../cli.ts";
import { needsReadRegistrar, renderWriteRegistrar } from "../consent.ts";
import { renderEnvAccessors } from "../env.ts";
import {
  jsonApiHelpers,
  renderBaseConst,
  renderJsonApiHelpers,
  renderReadHelper,
  renderWriteHelper,
} from "../fetch-helper.ts";
import { renderHandRolledTools } from "../tools-hand.ts";
import { renderRestKitTools } from "../tools-rest.ts";
import { connectLines, isHandStyle } from "./kit-names.ts";

/** Standalone only: the servers target's server is built by the bootstrap. */
export function wiring(spec: ConnectorSpec): string | undefined {
  if (spec.style === "read-only-kit") return undefined;
  const v = spec.style === "hand-rolled" ? "mcp" : "server";
  return [
    `const ${v} = new McpServer({ name: "nimbus-${spec.name}", version: "0.1.0" });`,
    `const reg = createZodToolRegistrar(createRegisterSimpleTool(${v}));`,
  ].join("\n");
}

/** Standalone only, like `wiring`. */
export function tail(spec: ConnectorSpec): string | undefined {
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
export function renderStandaloneTools(spec: ConnectorSpec): string {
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
export function renderToolSurface(spec: ConnectorSpec): string {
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
export function renderRunReadOnlyGlue(spec: ConnectorSpec): string {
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
export function renderSearchSchemaGlue(): string {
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
export function helperSections(spec: ConnectorSpec, consent = false): string[] {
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

export function joinSections(sections: readonly string[]): string {
  return `${sections.filter((s) => s.trim() !== "").join("\n\n")}\n`;
}
