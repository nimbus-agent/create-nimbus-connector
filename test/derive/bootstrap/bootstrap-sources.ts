/** The bootstrap, tools and manifest sources the bootstrap tests read. */

export const READ_ONLY_SERVER = [
  'import { runReadOnlyMcpConnector } from "../../../shared/run-read-only-mcp-connector.ts";',
  'import { registerAcmeTools } from "./tools.ts";',
  "",
  'await runReadOnlyMcpConnector("nimbus-acme", (reg) => registerAcmeTools(reg));',
  "",
].join("\n");

export const CONNECTOR_SERVER = [
  'import { createConnectorServer } from "../../../shared/connector-server.ts";',
  'import { registerAcmeTools } from "./tools.ts";',
  "",
  'const { server, start } = createConnectorServer({ name: "nimbus-acme", version: "0.1.0" });',
  "",
  "registerAcmeTools(server);",
  "",
  "await start();",
  "",
].join("\n");
