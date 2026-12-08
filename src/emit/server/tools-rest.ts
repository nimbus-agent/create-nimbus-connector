import {
  type ConnectorSpec,
  fetchHelperOf,
  parsePathTemplate,
  registrarName,
  restWriteRegistrarName,
  tokenEnvVar,
} from "../../spec.ts";
import { hoistedLocals, renderHoists, renderZodSchema } from "./args.ts";
import { renderBodyExpr } from "./body.ts";
import {
  isConsentWrite,
  needsReadRegistrar,
  renderWriteRegistrar,
  renderWriteToolConfig,
} from "./consent.ts";
import { baseExpr } from "./fetch-helper.ts";
import { renderPath } from "./path-template.ts";
import { renderQueryBlock, usedHoists } from "./query.ts";
import { registrationHead, renderStubTool } from "./tools-hand.ts";

const PARAM = "parsed";

/**
 * The registrar call's closing lines: the optional init-callback argument, then `);`. All
 * three body shapes below (query block, expression body, hoist block) end the same way.
 */
function closeCall(lines: readonly string[], initArg: string | undefined): string {
  return [...lines, ...(initArg === undefined ? [] : [initArg]), ");"].join("\n");
}

/**
 * One registration. A read tool goes through the `register<Title>Tool` factory; a write tool on
 * the servers target (`writeConfig` set) through `register<Title>WriteTool`, the
 * `makeRestWriteToolRegistrar` twin, which takes the same path and init callbacks with the consent
 * config as its second argument — so the two differ in the callee and that one argument only.
 */
function renderTool(
  spec: ConnectorSpec,
  tool: ConnectorSpec["tools"][number],
  writeConfig?: string,
): string {
  const name = writeConfig === undefined ? registrarName(spec) : restWriteRegistrarName(spec);
  const schema = renderZodSchema(tool.args, spec.argsSchemaStyle);
  const head = registrationHead(name, tool, schema, writeConfig);

  // tools-hand.ts's stub with a non-async callback — see `renderStubTool`.
  if (tool.impl === "stub") return renderStubTool(head, tool, false);

  // Schema guarantees "path" is present here — ToolSchema's refine rejects any
  // impl !== "stub" tool with no path.
  const path = tool.path!;

  const hoisted = hoistedLocals(tool.args);
  const query = tool.query;
  const segments = parsePathTemplate(path);
  const pathExpr = renderPath(segments, {
    param: PARAM,
    hoisted,
    staticStyle: fetchHelperOf(spec).staticPathStyle,
    ...(query === undefined ? {} : { prefix: baseExpr(spec) }),
  });

  // The path's hoists plus the query's — see usedHoists for why each contributes. The empty
  // seed is the fact that the init callback below contributes nothing: it is a separate arrow
  // with its own scope, so a hoist only it named would be declared and never read.
  const used = usedHoists(segments, hoisted, query, []);

  const needsParam =
    used.size > 0 ||
    segments.some((s) => s.kind === "arg" && !hoisted.has(s.name)) ||
    (query ?? []).some((q) => !hoisted.has(q.arg));
  const param = needsParam ? `(${PARAM})` : "()";

  // Empty `hoisted`, deliberately: nothing the path callback declares is in scope inside the
  // init callback, so renderBodyExpr inlines any `?? default` itself rather than naming a
  // const that does not exist there. The value is identical to the path's.
  const body = renderBodyExpr(tool, { param: PARAM, hoisted: new Map() });
  const bodyExpr = body?.expr;
  // A GET emits no 5th argument at all, so read-only rest-kit output is unchanged. A non-GET
  // with no body (e.g. a DELETE whose only arg is in the path) still needs its method conveyed,
  // but the arrow it's built from must take no parameter — the generated package's tsconfig
  // sets noUnusedParameters, and an unreferenced ${PARAM} would fail its own typecheck.
  const initParam = bodyExpr === undefined ? "()" : `(${PARAM})`;
  const bodyPart = bodyExpr === undefined ? "" : `, body: ${bodyExpr}`;
  const initArg =
    tool.method === "GET"
      ? undefined
      : `  ${initParam} => ({ method: ${JSON.stringify(tool.method)}${bodyPart} }),`;

  if (query !== undefined) {
    const lines = [
      ...head,
      `  ${param} => {`,
      ...renderQueryBlock(query, { param: PARAM, hoisted, args: tool.args, used, pathExpr }),
      // The absolute URL, NOT `${u.pathname}${u.search}` — that drops only the origin and
      // keeps `u.pathname`, which still carries the base's OWN path component (e.g.
      // "/api/v10"), because `pathExpr` was built with the base spliced in as a `new URL(...)`
      // prefix, not as the URL's origin alone. Returning the pathname+search reintroduces that
      // component as a plain string, and the fetch helper then prepends the base a second time
      // — "/api/v10/api/v10/...". `makeRestToolRegistrar`'s buildPath return type is exactly
      // "a path OR a full URL", and every fetch helper short-circuits on `path.startsWith
      // ("http")`, so the absolute form is the intended use of that contract, not a workaround.
      "    return `${u}`;",
      "  },",
    ];
    return closeCall(lines, initArg);
  }

  if (used.size === 0) {
    return closeCall([...head, `  ${param} => ${pathExpr},`], initArg);
  }

  const hoists = renderHoists(tool.args, PARAM, used).map((l) => `    ${l}`);
  const lines = [...head, `  ${param} => {`, ...hoists, `    return ${pathExpr};`, "  },"];
  return closeCall(lines, initArg);
}

/**
 * `consent` is true on the servers target, where a write tool registers through
 * `register<Title>WriteTool` — built by `makeRestWriteToolRegistrar` from shared/rest-tool-kit.ts
 * over the consent registrar's `registerWriteTool`, as the target's rest connectors (github,
 * gitlab) build theirs. That registrar hands the tool's config to `registerWriteTool` unchanged,
 * `capturePreState` included, and runs the same token -> fetch -> `mcpJsonResultIfOk` body the read
 * factory does. Each factory is emitted only while a tool is left to use it — an unread factory
 * const is a TS6133 in the generated package. Standalone passes false and registers every tool
 * through the read factory.
 */
export function renderRestKitTools(spec: ConnectorSpec, consent = false): string {
  const shared = [
    `  tokenEnv: ${JSON.stringify(tokenEnvVar(spec))},`,
    `  serviceLabel: ${JSON.stringify(spec.serviceLabel)},`,
    `  fetch: ${fetchHelperOf(spec).local},`,
    "});",
  ];
  const factory = [
    `const ${registrarName(spec)} = makeRestToolRegistrar({`,
    "  registrar: reg,",
    ...shared,
  ].join("\n");
  const writeFactory = [
    `const ${restWriteRegistrarName(spec)} = makeRestWriteToolRegistrar({`,
    "  registerWriteTool,",
    ...shared,
  ].join("\n");

  const writes = consent && renderWriteRegistrar(spec) !== undefined;
  const tools = spec.tools.map((t) =>
    writes && isConsentWrite(spec, t)
      ? renderTool(spec, t, renderWriteToolConfig(spec, t))
      : renderTool(spec, t),
  );
  return [
    ...(!consent || needsReadRegistrar(spec) ? [factory] : []),
    ...(writes ? [writeFactory] : []),
    ...tools,
  ].join("\n\n");
}
