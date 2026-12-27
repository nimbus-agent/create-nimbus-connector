import { type ConnectorSpec, titleIdentifier } from "../../spec.ts";
import type { GeneratedFile } from "../../types.ts";
import { renderWriteRegistrar } from "./consent.ts";

/**
 * The servers target's `src/server.ts`: nothing but the bootstrap. Every connector in
 * nimbus-mcp-servers splits its entry point this way — `server.ts` builds the transport and
 * hands it to `register<Title>Tools` from `./tools.ts`, which owns every registration — so the
 * tool surface can be imported (by a contract test, or by the bundled-connector runner) without
 * starting a stdio server as a side effect of the import.
 *
 * The specifiers are three levels up because the package sits at `connectors/<id>/` and the
 * file at `connectors/<id>/src/`, beside the repository's root `shared/`.
 */
const CONNECTOR_SERVER = "../../../shared/connector-server.ts";
const RUN_READ_ONLY = "../../../shared/run-read-only-mcp-connector.ts";

/**
 * `<ID>_TOOL_NAMES`: the connector id upper-cased with its hyphens turned to underscores, so
 * `google-meet` becomes `GOOGLE_MEET_TOOL_NAMES` — the spelling the corpus uses for its
 * hyphenated connectors. Built from `name`, not `title`: `title` is free text ("Google Meet"),
 * while `name` is already a validated lowercase id.
 */
export function toolNamesConst(spec: ConnectorSpec): string {
  return `${spec.name.toUpperCase().replaceAll("-", "_")}_TOOL_NAMES`;
}

/**
 * `register<Title>Tools`, through `titleIdentifier` like every other title-built name, so a
 * hyphen or space in `title` cannot reach an identifier. A spec without a `title` defaults it
 * to `capitalize(name)` (`google-meet` → `Google-meet` → `registerGooglemeetTools`); that default
 * belongs to parseSpec and is not changed here.
 */
export function registerToolsFn(spec: ConnectorSpec): string {
  return `register${titleIdentifier(spec.title)}Tools`;
}

/**
 * Three statements per style. read-only-kit hands the registrar to the shared helper, which
 * owns the server and the transport; hand-rolled and rest-kit take the server from
 * `createConnectorServer` and start it once their tools are registered. The call names the server
 * only: every connector there reports the version of the package that holds them all.
 */
export function emitBootstrap(spec: ConnectorSpec): GeneratedFile {
  const register = registerToolsFn(spec);
  const toolsImport = `import { ${register} } from "./tools.ts";`;
  const serverName = JSON.stringify(`nimbus-${spec.name}`);
  const body =
    spec.style === "read-only-kit"
      ? [
          `import { runReadOnlyMcpConnector } from "${RUN_READ_ONLY}";`,
          toolsImport,
          "",
          // The shared runner hands its callback the server as a second argument; a connector
          // with a write tool takes it, to build its consent registrar (consent.ts).
          renderWriteRegistrar(spec) === undefined
            ? `await runReadOnlyMcpConnector(${serverName}, (reg) => ${register}(reg));`
            : `await runReadOnlyMcpConnector(${serverName}, (reg, server) => ${register}(reg, server));`,
        ]
      : [
          `import { createConnectorServer } from "${CONNECTOR_SERVER}";`,
          toolsImport,
          "",
          `const { server, start } = createConnectorServer({ name: ${serverName} });`,
          "",
          `${register}(server);`,
          "",
          "await start();",
        ];
  return { path: ["src", "server.ts"], content: `${body.join("\n")}\n` };
}
