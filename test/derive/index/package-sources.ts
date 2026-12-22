/** Hand-written packages and specs that deriveSpec is run over. */

import { displayPath, type GeneratedFile } from "../../../src/types.ts";

/** One file's content out of an emitted set, by its displayed path. */
export function pick(files: readonly GeneratedFile[], path: string): string {
  const f = files.find((x) => displayPath(x.path) === path);
  if (f === undefined) throw new Error(`no ${path} emitted`);
  return f.content;
}

export const MANIFEST = JSON.stringify({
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
export const SERVER = [
  'import { createConnectorServer } from "../../../shared/connector-server.ts";',
  'import { registerNewrelicTools } from "./tools.ts";',
  "",
  'const { server, start } = createConnectorServer({ name: "nimbus-newrelic", version: "0.1.0" });',
  "",
  "registerNewrelicTools(server);",
  "",
  "await start();",
].join("\n");

export const TOOLS = [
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
export const MANIFEST_SPEC_JSON = JSON.stringify({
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
