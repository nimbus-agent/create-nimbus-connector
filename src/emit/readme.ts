import { byCodeUnit } from "../by-code-unit.ts";
import { DEFAULT_STANDALONE_LICENSE, defaultLicenseFor } from "../license.ts";
import type { ConnectorSpec } from "../spec.ts";
import type { GeneratedFile } from "../types.ts";
import { manifestCredentials, undeclaredVariables } from "./credentials.ts";
import type { GenerateTarget } from "./index.ts";
import { AWS_ENV_VARS, cliTools } from "./server/cli.ts";
import { writeScopeEnv } from "./server/consent.ts";

/**
 * `license` affects the standalone README only. The servers-target README says "AGPL-3.0", as every
 * connector in that repository does — that is the section's text, not the SPDX id in package.json.
 */
export function emitReadme(
  spec: ConnectorSpec,
  target: GenerateTarget,
  license: string = defaultLicenseFor(target),
): GeneratedFile {
  const t = spec.title;
  const content =
    target === "standalone" ? standaloneReadme(spec, t, license) : serversReadme(spec, t);
  return { path: ["README.md"], content };
}

/**
 * `runReadOnlyMcpConnector` is a bootstrap-helper name inherited from Nimbus; it does not
 * restrict a connector from declaring write tools. Nine corpus connectors use it while
 * declaring `hitlRequired: ["write"]` — say so in the README (a file this generator authors
 * outright) rather than as a server.ts comment, since no corpus connector carries one and
 * emitting one would forfeit byte-matching for exactly the connectors that need the caveat.
 *
 * Standalone-only: no README in nimbus-mcp-servers carries this text.
 */
function readOnlyKitCaveat(spec: ConnectorSpec): string {
  return spec.style === "read-only-kit"
    ? "\n\nThis connector registers its tools through `runReadOnlyMcpConnector`. That name is a " +
        "bootstrap convention inherited from Nimbus and **does not restrict** the connector " +
        "from declaring write tools — nine connectors in the Nimbus corpus use it while " +
        'declaring `hitlRequired: ["write"]`. Check `nimbus.extension.json` for the ' +
        "capabilities this connector actually declares."
    : "";
}

/** Shell lines as a block to paste, or "" when there are none. */
function exportBlock(lines: readonly string[], lead: string): string {
  if (lines.length === 0) return "";
  return `${lead}\n\n\`\`\`bash\n${lines.join("\n")}\n\`\`\`\n\n`;
}

const exportLine = (name: string): string => `export ${name}=...`;

/**
 * How the command-line tool behind a `cli` connector signs in. The connector reads no credential
 * itself, so without this its README said nothing about one, and nimbus-mcp-servers' tests refuse
 * a README that leaves the reader without an answer. `GOOGLE_APPLICATION_CREDENTIALS` is passed on
 * but not named: gcloud does not sign in with it.
 */
function cliSignIn(spec: ConnectorSpec): string {
  const cli = spec.cli;
  if (cli === undefined || cliTools(spec).length === 0) return "";
  const runs = `The tools run \`${cli.command[0]}\`, which uses its own sign-in`;
  if (cli.env === "aws") {
    const names = AWS_ENV_VARS.map((name) => `\`${name}\``).join(", ");
    return `${runs}. These variables are passed on to it when they are set: ${names}.\n\n`;
  }
  if (cli.env === "gcloud") {
    const project =
      cli.projectArgs === "gcloud"
        ? " `GOOGLE_CLOUD_PROJECT` chooses the project; without it, the configured one is used."
        : "";
    return `${runs}, or the credential file that \`CLOUDSDK_AUTH_CREDENTIAL_FILE_OVERRIDE\` names.${project}\n\n`;
  }
  return `${runs}. The connector reads no environment variable for it.\n\n`;
}

/**
 * nimbus-mcp-servers' own tests refuse a connector whose README does not name a variable its code
 * reads: outside the gateway, the README is the only place to learn it before the first error. The
 * names are sorted, because `--from-connector` recovers the variables but not the order of a spec.
 * The write scope comes last, with what it means: without it every write is refused there.
 */
function serversReadme(spec: ConnectorSpec, t: string): string {
  const scope = writeScopeEnv(spec);
  const targets = (spec.writeScope?.kinds ?? []).map((kind) => `${kind}:...`).join(",");
  const variables = exportBlock(
    [
      ...spec.env
        .flatMap((e) => e.vars)
        .sort(byCodeUnit)
        .map(exportLine),
      ...(scope === undefined ? [] : [`export ${scope}=${targets}`]),
    ],
    (spec.env.length === 0 ? "" : "The gateway passes the credentials to the connector. ") +
      "To run it without the gateway, set the variables it reads:",
  );
  const scopeNote =
    scope === undefined
      ? ""
      : `\`${scope}\` lists what the write tools may change, separated by commas. Without it they ` +
        "refuse every write.\n\n";
  return `# ${t} Connector

## What this is

Nimbus MCP connector for ${t}. Indexes and provides context from ${t} to the Nimbus agent.

## Install

Bundled with Nimbus — no separate install required.

## Quickstart

\`\`\`bash
nimbus connector auth ${spec.name}
nimbus ask "Summarize my recent activity in ${t}"
\`\`\`

${cliSignIn(spec)}${variables}${scopeNote}## See also

- [${t} Connector Documentation](https://nimbus-agent.dev/user-guide/connectors/)
- [Nimbus Architecture Overview](https://nimbus-agent.dev/architecture-overview/)
- [HITL and Safety](https://nimbus-agent.dev/user-guide/hitl-and-safety/)

## License

AGPL-3.0
`;
}

/** `nimbus connector tools` takes the id Nimbus derives from the manifest's. */
const extensionServiceId = (id: string): string =>
  `ext_${id.toLowerCase().replaceAll(/[^a-z0-9]/g, "_")}`;

/** The steps that let the connector run inside Nimbus, credentials included. */
function nimbusSteps(spec: ConnectorSpec): string {
  const names = Object.keys(manifestCredentials(spec));
  const optional = spec.env
    .filter((e) => e.default !== undefined)
    .flatMap((e) => e.vars)
    .sort(byCodeUnit);
  const undeclared = undeclaredVariables(spec);
  const list = (vars: readonly string[]): string => vars.map((v) => `\`${v}\``).join(", ");
  const steps = [
    "nimbus extension install .",
    `nimbus extension approve ${spec.id}`,
    ...names.map((name) => `nimbus extension credential set ${spec.id} ${name}`),
    `nimbus connector tools ${extensionServiceId(spec.id)}`,
  ];
  return (
    exportBlock(steps, "Install it in Nimbus, from this directory:") +
    (names.length === 0
      ? ""
      : "Nimbus asks for each credential and keeps it in its Vault. It does not pass on the " +
        "variables of your shell.\n\n") +
    (optional.length === 0
      ? ""
      : `These have a default and may stay unset: ${list(optional)}.\n\n`) +
    (undeclared.length === 0
      ? ""
      : `Nimbus does not accept these names, so they stay unset there: ${list(undeclared)}.\n\n`)
  );
}

function standaloneReadme(spec: ConnectorSpec, t: string, license: string): string {
  // UNLICENSED means "no license granted", which is easy to ship by accident. Say what it
  // implies and how to change it rather than leaving a bare word under the heading.
  const licenseText =
    license === DEFAULT_STANDALONE_LICENSE
      ? `${DEFAULT_STANDALONE_LICENSE} — no license is granted for this package. Regenerate with ` +
        "`--license <spdx>`, or edit `package.json` and this section, to publish under one."
      : license;
  // A hand-rolled spec with `env: []` and literal inlineHeaders is valid and reads nothing
  // from the environment.
  const credentials = exportBlock(
    spec.env.flatMap((e) => e.vars).map(exportLine),
    "To run it directly over stdio, set the variables it reads:",
  );
  return `# ${t} Connector

## What this is

Nimbus MCP connector for ${t}. Indexes and provides context from ${t} to the Nimbus agent.${readOnlyKitCaveat(spec)}

## Install

\`\`\`bash
bun install
bun run build
\`\`\`

## Quickstart

${nimbusSteps(spec)}${credentials}${credentials === "" ? "To run it directly over stdio:" : "Then start it:"}

\`\`\`bash
bun src/server.ts
\`\`\`

## See also

- [${t} Connector Documentation](https://nimbus-agent.dev/user-guide/connectors/)
- [Nimbus Architecture Overview](https://nimbus-agent.dev/architecture-overview/)
- [HITL and Safety](https://nimbus-agent.dev/user-guide/hitl-and-safety/)

## License

${licenseText}
`;
}
