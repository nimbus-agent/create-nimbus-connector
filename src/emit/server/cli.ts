import {
  type CliSpec,
  type ConnectorSpec,
  cliArgRef,
  consentWriteTools,
  type ToolSpec,
} from "../../spec.ts";
import { hoistedLocals, inlineHoists, renderHoists, renderZodSchema } from "./args.ts";
import { isConsentWrite, renderWriteToolConfig } from "./consent.ts";
import { renderQueryLines, usedHoists } from "./query.ts";
import { registrationHead } from "./tools-hand.ts";

/**
 * The `cli` tool kind: a connector that reaches its service by running a command-line tool.
 *
 * Everything here builds on nimbus-mcp-servers' own `shared/` modules, imported and never copied:
 * `createCliJsonRunner` (`cli-json-kit.ts`) runs a read and parses its JSON, `runCliOkThrowing`
 * (`run-cli-json.ts`) runs a write, `nimbusSpawn` (`nimbus-spawn.ts`) is the one function a
 * connector there may start a process through — the target's `spawn-chokepoint` test refuses any
 * other — and `cliArg` / `awsCliArg` / `azCliArg` are the argument schemas that refuse a leading
 * `-`. The SDK has none of these, which is why a `cli` spec has no standalone form (`generate`
 * refuses it).
 *
 * The handler builds argv the way the target's CLI connectors do: the tool's fixed words, then
 * one guarded `args.push(<flag>, <value>)` per optional flag. The flag lines are the query
 * branch's own (`renderQueryLines`), with `args.push` in place of `u.searchParams.set`, so a flag
 * is guarded, wrapped and mapped by exactly the rules a query entry is.
 */

export const CLI_JSON_KIT = "../../../shared/cli-json-kit.ts";
export const NIMBUS_SPAWN = "../../../shared/nimbus-spawn.ts";
export const RUN_CLI_JSON = "../../../shared/run-cli-json.ts";

/** The env builder emitted for `cli.env: "aws"`. Reserved in src/validate.ts. */
export const AWS_CLI_ENV = "awsCliEnv";

/** The handler's argv local, which the flag lines push onto. */
const ARGV = "args";
const PARAM = "p";

/** The four variables the AWS CLI reads its credentials and region from. */
export const AWS_ENV_VARS = [
  "AWS_ACCESS_KEY_ID",
  "AWS_SECRET_ACCESS_KEY",
  "AWS_DEFAULT_REGION",
  "AWS_PROFILE",
];

export function cliTools(spec: ConnectorSpec): ToolSpec[] {
  return spec.tools.filter((t) => t.impl === "cli");
}

/** The shared schema every plain string argument of a `cli` tool is emitted through. */
export function guardSchema(cli: CliSpec): string {
  if (cli.argGuard === "aws") return "awsCliArg";
  if (cli.argGuard === "az") return "azCliArg";
  return "cliArg";
}

function isCliWrite(spec: ConnectorSpec, tool: ToolSpec): boolean {
  return tool.impl === "cli" && consentWriteTools(spec).includes(tool);
}

/**
 * Whether the JSON runner is emitted: a read `cli` tool calls it, and so does a write's
 * before-state read. A connector whose every `cli` tool is a recoverable write runs only
 * `runCliOkThrowing`, and a runner nothing calls is a TS6133 in the generated package.
 */
export function emitsCliRunner(spec: ConnectorSpec): boolean {
  return cliTools(spec).some((t) => !isCliWrite(spec, t) || t.preState?.command !== undefined);
}

/** Whether a `cli` write tool runs `runCliOkThrowing`. */
export function emitsCliWrite(spec: ConnectorSpec): boolean {
  return cliTools(spec).some((t) => isCliWrite(spec, t));
}

/** Whether any `cli` tool declares a plain (non-enum) string argument, so the guard is imported. */
function usesGuard(spec: ConnectorSpec): boolean {
  return cliTools(spec).some((t) =>
    Object.values(t.args).some((a) => a.type === "string" && a.values === undefined),
  );
}

/** The names a `tools.ts` imports from `shared/cli-json-kit.ts`, unordered. */
export function cliKitNames(spec: ConnectorSpec): string[] {
  const cli = spec.cli;
  if (cli === undefined || cliTools(spec).length === 0) return [];
  const runner = emitsCliRunner(spec);
  const write = emitsCliWrite(spec);
  return [
    ...(runner ? ["createCliJsonRunner"] : []),
    ...(usesGuard(spec) ? [guardSchema(cli)] : []),
    ...(cli.env === "gcloud" && (runner || write) ? ["gcloudEnv"] : []),
    ...(cli.projectArgs === "gcloud" ? ["gcloudProjectArgs"] : []),
  ];
}

/** Whether the AWS env builder is emitted: `env: "aws"`, and something spawns. */
export function emitsAwsEnv(spec: ConnectorSpec): boolean {
  return spec.cli?.env === "aws" && (emitsCliRunner(spec) || emitsCliWrite(spec));
}

/**
 * `function awsCliEnv()`: the four AWS variables, each only when set and non-blank, trimmed.
 * `nimbusSpawn` merges what it returns over the process environment, so a variable set with a
 * stray newline (a pasted key) reaches the CLI clean and an unset one is left to the CLI's own
 * configuration.
 */
export function renderAwsEnv(): string {
  return [
    `function ${AWS_CLI_ENV}(): Record<string, string | undefined> {`,
    "  const env: Record<string, string | undefined> = {};",
    `  for (const name of [${AWS_ENV_VARS.map((v) => JSON.stringify(v)).join(", ")}]) {`,
    "    const value = process.env[name]?.trim();",
    '    if (value !== undefined && value !== "") {',
    "      env[name] = value;",
    "    }",
    "  }",
    "  return env;",
    "}",
  ].join("\n");
}

/** The full argv around a tool's own words: `cli.command`, the words, project args, suffix. */
function argvAround(cli: CliSpec, middle: string): string {
  return [
    ...cli.command.map((w) => JSON.stringify(w)),
    middle,
    ...(cli.projectArgs === "gcloud" ? ["...gcloudProjectArgs()"] : []),
    ...cli.suffix.map((w) => JSON.stringify(w)),
  ].join(", ");
}

/** The environment a spawn passes, as an expression — `{}` adds nothing to the process's. */
function envCall(cli: CliSpec): string {
  if (cli.env === "aws") return `${AWS_CLI_ENV}()`;
  if (cli.env === "gcloud") return "gcloudEnv()";
  return "{}";
}

/** The `env:` expression a runner is built with, `undefined` when it adds nothing. */
function runnerEnvExpr(cli: CliSpec): string | undefined {
  if (cli.env === "aws") return AWS_CLI_ENV;
  if (cli.env === "gcloud") return "gcloudEnv";
  return undefined;
}

/** `const <local> = createCliJsonRunner({ … }, nimbusSpawn);` — undefined when nothing calls it. */
export function renderCliRunner(spec: ConnectorSpec): string | undefined {
  const cli = spec.cli;
  if (cli === undefined || !emitsCliRunner(spec)) return undefined;
  const env = runnerEnvExpr(cli);
  const argvSpread = argvAround(cli, `...${ARGV}`);
  return [
    `const ${cli.local} = createCliJsonRunner(`,
    "  {",
    `    argv: (${ARGV}) => [${argvSpread}],`,
    // The prefix of a failed command's error: the connector's serviceLabel, as a REST
    // connector's fetch helper prefixes its own.
    `    label: ${JSON.stringify(spec.serviceLabel)},`,
    `    emptyResult: ${cli.empty === "array" ? "[]" : "{}"},`,
    ...(env === undefined ? [] : [`    env: ${env},`]),
    "  },",
    "  nimbusSpawn,",
    ");",
  ].join("\n");
}

/**
 * A command's elements as an array literal's contents. A literal word is quoted; a `${arg.X}`
 * element is the argument's value — its hoist where one is in scope — and a number goes through
 * `String(...)`, since argv is strings.
 */
function commandElements(
  command: readonly string[],
  tool: ToolSpec,
  param: string,
  hoisted: ReadonlyMap<string, string>,
): string {
  return command
    .map((element) => {
      const ref = cliArgRef(element);
      if (ref === undefined) return JSON.stringify(element);
      const value = hoisted.get(ref) ?? `${param}.${ref}`;
      return tool.args[ref]?.type === "number" ? `String(${value})` : value;
    })
    .join(", ");
}

/** The args a command names, for the hoists and for whether the handler needs its parameter. */
function commandRefs(command: readonly string[]): string[] {
  return command.map(cliArgRef).filter((r): r is string => r !== undefined);
}

/**
 * `capturePreState` for a `cli` write: the before-state command run through the JSON runner,
 * its result under `before`, as the REST form does. It is a separate arrow with its own
 * parameter, so a defaulted arg is rendered as its value rather than as a hoist.
 */
export function renderCliCapturePreState(
  spec: ConnectorSpec,
  tool: ToolSpec,
  command: readonly string[],
): string[] {
  const local = spec.cli?.local;
  if (local === undefined) throw new Error(`${tool.name}: a "cli" preState needs "cli"`);
  const param = "args";
  const elements = commandElements(command, tool, param, inlineHoists(tool.args, param));
  const head = commandRefs(command).length > 0 ? `(${param})` : "()";
  return [`  capturePreState: async ${head} => ({ before: await ${local}([${elements}]) }),`];
}

/** One `cli` tool's registration, read or write. */
export function renderCliTool(spec: ConnectorSpec, tool: ToolSpec, consent: boolean): string {
  const cli = spec.cli;
  const command = tool.command;
  if (cli === undefined || command === undefined) {
    throw new Error(`${tool.name}: a "cli" tool needs "command" and the connector's "cli"`);
  }
  const schema = renderZodSchema(tool.args, spec.argsSchemaStyle, guardSchema(cli));
  const write = consent && isConsentWrite(spec, tool);
  const head = registrationHead(
    write ? "registerWriteTool" : "reg",
    tool,
    schema,
    write ? renderWriteToolConfig(spec, tool) : undefined,
  );

  const hoisted = hoistedLocals(tool.args);
  const flags = tool.flags ?? [];
  const refs = commandRefs(command);
  const used = usedHoists(
    refs.map((name) => ({ kind: "arg" as const, name, mode: "raw" as const })),
    hoisted,
    flags,
    [],
  );
  const needsParam = used.size > 0 || refs.length > 0 || flags.length > 0;

  const flagLines = renderQueryLines(
    flags,
    { param: PARAM, hoisted, args: tool.args },
    (key, value) => `${ARGV}.push(${key}, ${value});`,
  );
  const argvSpread = argvAround(cli, `...${ARGV}`);
  const run = write
    ? [
        `await runCliOkThrowing([${argvSpread}], ${envCall(cli)});`,
        "return jsonResult({ ok: true });",
      ]
    : [`return jsonResult(await ${cli.local}(${ARGV}));`];
  const body = [
    ...renderHoists(tool.args, PARAM, used),
    // Annotated: a command of enum args alone infers a union-literal array, which a flag's
    // `push` of any other string does not typecheck against.
    `const ${ARGV}: string[] = [${commandElements(command, tool, PARAM, hoisted)}];`,
    ...flagLines,
    ...run,
  ];
  const params = needsParam ? `(${PARAM})` : "()";
  return [...head, `  async ${params} => {`, ...body.map((l) => `    ${l}`), "  },", ");"].join(
    "\n",
  );
}
