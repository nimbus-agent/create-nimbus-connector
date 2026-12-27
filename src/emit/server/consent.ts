import {
  type ConnectorSpec,
  consentWriteTools,
  fetchHelperOf,
  parsePathTemplate,
  type ToolSpec,
  tokenEnvVar,
} from "../../spec.ts";
import { inlineHoists } from "./args.ts";
import { renderCliCapturePreState } from "./cli.ts";
import { renderPath } from "./path-template.ts";

/**
 * The servers target's consent registrar: every write or delete tool in nimbus-mcp-servers is
 * registered through `createWriteToolRegistrar` from the repository's `shared/consent-kit.ts`,
 * never through the plain `reg`. In gateway mode that registrar registers the raw handler (the
 * gateway's executor is the gate there); in standalone mode it adds the consent prompt, the
 * write-scope allow-list, the budget and the audit record. Emitting a write through `reg` would
 * compile and run, and ship a mutation with none of that — which is why the spec language
 * requires the declarations this module turns into the registrar's arguments.
 *
 * Standalone output does not use any of this. `@nimbus-dev/sdk/connector-kit` exports no
 * equivalent registrar (checked at 4.1.0), so a standalone write tool stays on `reg` exactly as
 * before.
 */
export const CONSENT_KIT = "../../../shared/consent-kit.ts";

/** The parameter both config arrows take — `scopeTargetOf` and `capturePreState`. */
const ARGS = "args";

/** The servers-target import line, needed exactly when `renderWriteRegistrar` emits something. */
export const CONSENT_IMPORT = `import { type ConsentServer, createWriteToolRegistrar } from "${CONSENT_KIT}";`;

/** Whether this one tool registers through `registerWriteTool`. */
export function isConsentWrite(spec: ConnectorSpec, tool: ToolSpec): boolean {
  return consentWriteTools(spec).includes(tool);
}

/**
 * Whether the plain registrar (`reg`, and rest-kit's factory built on it) registers anything.
 *
 * A connector whose every tool is a write would otherwise declare a `const reg` — or, on
 * read-only-kit, take a `reg` parameter — that nothing reads: a TS6133 under the generated
 * package's `noUnusedLocals` / `noUnusedParameters`. A connector with no tools at all keeps it,
 * which is what it emitted before write tools existed.
 */
export function needsReadRegistrar(spec: ConnectorSpec): boolean {
  return spec.tools.length === 0 || consentWriteTools(spec).length < spec.tools.length;
}

/**
 * The variable that lists what the write tools may change when the connector runs without the
 * gateway, or undefined when it has no write tool. The name is the connector id upper-cased with
 * hyphens turned to underscores — the spelling `toolNamesConst` uses.
 */
export function writeScopeEnv(spec: ConnectorSpec): string | undefined {
  if (spec.writeScope === undefined || consentWriteTools(spec).length === 0) return undefined;
  return `NIMBUS_MCP_${spec.name.toUpperCase().replaceAll("-", "_")}_WRITE_SCOPE`;
}

/**
 * The `const registerWriteTool = createWriteToolRegistrar(...)` statement, or undefined when the
 * connector has no write tool. Emitted inside `register<Title>Tools`, after `reg`.
 *
 * The server is passed as the corpus passes it. On hand-rolled and rest-kit the register
 * function's parameter is typed `ConsentServer & { tool: … }` (see `registerServerParam`), so it
 * goes in uncast and a server that is not a `ConsentServer` fails the generated package's own
 * typecheck. On read-only-kit the server arrives as the shared runner's second callback
 * argument, typed `unknown`, so it is cast there — the form the corpus's read-only-kit write
 * connectors use.
 */
export function renderWriteRegistrar(spec: ConnectorSpec): string | undefined {
  const scopeEnv = writeScopeEnv(spec);
  if (spec.writeScope === undefined || scopeEnv === undefined) return undefined;
  const server = spec.style === "read-only-kit" ? "server as ConsentServer" : "server";
  return [
    `const registerWriteTool = createWriteToolRegistrar(${server}, {`,
    `  connector: ${JSON.stringify(spec.name)},`,
    `  scopeEnv: ${JSON.stringify(scopeEnv)},`,
    `  scopeKinds: [${spec.writeScope.kinds.map((k) => JSON.stringify(k)).join(", ")}],`,
    "});",
  ].join("\n");
}

/**
 * The scope target's value. `scopeTarget.arg` is a string arg that is either required or has a
 * string default (the schema refuses anything else), and the zod schema emits `.optional()`
 * without the default — the handler applies it — so a defaulted arg is filled here the same way.
 */
function scopeValue(tool: ToolSpec, arg: string): string {
  const declared = tool.args[arg];
  if (declared?.default === undefined) return `${ARGS}.${arg}`;
  return `${ARGS}.${arg} ?? ${JSON.stringify(declared.default)}`;
}

/** The before-state read's path, rendered for an arrow with no hoisted const in scope. */
function preStatePath(
  spec: ConnectorSpec,
  tool: ToolSpec,
  path: string,
): {
  expr: string;
  param: string;
} {
  const segments = parsePathTemplate(path);
  const expr = renderPath(segments, {
    param: ARGS,
    hoisted: inlineHoists(tool.args, ARGS),
    staticStyle: fetchHelperOf(spec).staticPathStyle,
  });
  // A static path reads no arg, and an unread parameter is a TS6133 under noUnusedParameters.
  const readsArg = segments.some((s) => s.kind === "arg");
  return { expr, param: readsArg ? `(${ARGS})` : "()" };
}

/**
 * `capturePreState`, which the registrar requires when `recoverable` is false. Its result is
 * audited verbatim as the before-state, so it must be a record: the read's JSON goes under
 * `before`.
 *
 * Hand-rolled and read-only-kit read through the read helper, which already throws on a non-2xx.
 * rest-kit's fetch does not throw — it returns the envelope `makeRestToolRegistrar` inspects — so
 * this checks `res.ok` itself, with the message `mcpJsonResultIfOk` throws for the write that
 * follows it — `<label> <status>: <body>`, the body cut at that function's default 300 characters:
 * a before-state read that failed must stop the write, not record an error body as the prior
 * state.
 */
function renderCapturePreState(spec: ConnectorSpec, tool: ToolSpec, path: string): string[] {
  const { expr, param } = preStatePath(spec, tool, path);
  const fetch = fetchHelperOf(spec).local;
  if (spec.style !== "rest-kit") {
    return [`  capturePreState: async ${param} => ({ before: await ${fetch}(${expr}) }),`];
  }
  const token = `requireProcessEnv(${JSON.stringify(tokenEnvVar(spec))})`;
  return [
    `  capturePreState: async ${param} => {`,
    `    const res = await ${fetch}(${token}, ${expr});`,
    "    if (!res.ok) {",
    `      throw new Error(\`${spec.serviceLabel} \${String(res.status)}: \${res.text.slice(0, 300)}\`);`,
    "    }",
    "    return { before: res.json };",
    "  },",
  ];
}

/**
 * The config literal a write tool passes `registerWriteTool` as its second argument. The three
 * declarations are required on every write tool by the schema; a tool that reaches here without
 * them did not come through `parseSpec`, and is refused rather than registered without a scope.
 */
export function renderWriteToolConfig(spec: ConnectorSpec, tool: ToolSpec): string {
  const { mutates, recoverable, scopeTarget, preState } = tool;
  if (mutates === undefined || recoverable === undefined || scopeTarget === undefined) {
    throw new Error(
      `${tool.name}: a write tool needs "mutates", "recoverable" and "scopeTarget" to register ` +
        "through the consent registrar",
    );
  }
  return [
    "{",
    `  mutates: ${JSON.stringify(mutates)},`,
    `  recoverable: ${String(recoverable)},`,
    `  scopeTargetOf: (${ARGS}) => ({ kind: ${JSON.stringify(scopeTarget.kind)}, value: ${scopeValue(tool, scopeTarget.arg)} }),`,
    ...(preState?.path === undefined ? [] : renderCapturePreState(spec, tool, preState.path)),
    ...(preState?.command === undefined
      ? []
      : renderCliCapturePreState(spec, tool, preState.command)),
    "}",
  ].join("\n");
}
