import {
  authHeadersEntry,
  type ConnectorSpec,
  emitsReadHelper,
  emitsWriteHelper,
  fetchHelperOf,
  isEnvRefHeaderValue,
  usesJsonApiKit,
} from "../../spec.ts";
import { envKitImportNames, objectKey, renderAuthHeadersCall } from "./env.ts";

/** Replace ${env.X} with X() inside a base or header template. */
function resolveEnvRefs(tpl: string): string {
  return tpl.replaceAll(/\$\{env\.(\w+)\}/g, "${$1()}");
}

/**
 * The module-scope base const, or undefined when the spec does not ask for one — or when
 * nothing would read it.
 *
 * Emitted ahead of the env accessors (see emitServer), which is where mercury's `BASE` and
 * bitrise's `BITRISE_API` sit. FetchHelperSchema guarantees `base` is fully static here, so
 * no resolveEnvRefs() call is needed or reachable.
 *
 * Gated on the helpers for exactly the reason renderReadHelper and usesJsonResult are: the
 * const is referenced only from a fetch helper's URL template, so a spec that declares
 * `baseConst` and whose tools are all stubs would emit a module-scope const nothing reads —
 * a TS6133 under the generated package's own `noUnusedLocals` and a `noUnusedVariables`
 * error under its biome.json. The question is asked of the two functions that decide rather
 * than restated, so the gate cannot drift from what is actually emitted.
 */
export function renderBaseConst(spec: ConnectorSpec, consent = false): string | undefined {
  // Every connector asks; a `cli`-only one has no fetch helper and so no base to hoist.
  if (spec.fetchHelper === undefined) return undefined;
  const { baseConst, base } = spec.fetchHelper;
  if (baseConst === undefined) return undefined;
  const emitsHelper =
    renderReadHelper(spec, consent) !== undefined || renderWriteHelper(spec) !== undefined;
  return emitsHelper ? `const ${baseConst} = ${JSON.stringify(base)};` : undefined;
}

/**
 * The base as it appears INSIDE a template literal — `${BASE}` when hoisted, the resolved
 * literal otherwise. One helper so the read helper, the write helper and the rest-kit
 * helper cannot disagree about which form they use.
 */
export function baseExpr(spec: ConnectorSpec): string {
  const { baseConst, base } = fetchHelperOf(spec);
  return baseConst === undefined ? resolveEnvRefs(base) : `\${${baseConst}}`;
}

/**
 * Whether any tool in this spec declares "query" — the only shape whose handler/buildPath
 * callback (tools-hand.ts / tools-rest.ts) returns an ABSOLUTE URL rather than a bare path,
 * to avoid double-prefixing the base (see those files' own comments at the `` `${u}` ``
 * return). `renderFetchHelper` and `renderWriteHelper` below gate their own
 * `path.startsWith("http")` passthrough on this: it is new code neither function needs for a
 * spec with no query tool, and gating on it is what keeps every existing fixture's read/write
 * helper byte-identical. `renderRestKitFetchHelper` needs no such gate — its passthrough
 * predates this feature and was already unconditional.
 */
function hasQueryTool(spec: ConnectorSpec): boolean {
  // A guard's own query builds the same absolute URL, so it needs the same passthrough.
  return spec.tools.some(
    (t) => t.query !== undefined || (t.pathWhen ?? []).some((g) => g.query !== undefined),
  );
}

/** `fetchHelper.inlineHeaders` as an object literal, `{ Accept: "…", "X-Key": key() }`. */
function inlineHeadersObject(inlineHeaders: Readonly<Record<string, string>>): string {
  const fields = Object.entries(inlineHeaders)
    .map(([k, v]) => {
      const key = objectKey(k);
      // isEnvRefHeaderValue lives in src/spec.ts and is what FetchHelperSchema refuses a
      // MIXED value with — the same call, not a second copy of the pattern, so the branch
      // taken here and the value the schema admits cannot come apart.
      const inner = isEnvRefHeaderValue(v) ? resolveEnvRefs(v).slice(2, -1) : JSON.stringify(v);
      return `${key}: ${inner}`;
    })
    .join(", ");
  return `{ ${fields} }`;
}

function headerOption(spec: ConnectorSpec): string {
  const fh = fetchHelperOf(spec);
  if (fh.inlineHeaders !== undefined) return `headers: ${inlineHeadersObject(fh.inlineHeaders)}`;
  // A client-credentials accessor is `async` (it awaits the cached token exchange), so its
  // call must be awaited — every call site of headerOption is itself inside an `async`
  // function ($fh.local and $fh.localSend), so `await` is always valid here. Every other
  // auth mode's accessor is synchronous and unaffected.
  const entry = spec.env.find((e) => e.local === fh.headers);
  const call = entry?.auth === "client-credentials" ? `await ${fh.headers}()` : `${fh.headers}()`;
  return `headers: ${call}`;
}

/**
 * Style R: `makeRestToolRegistrar` resolves the token itself and passes it in, and
 * calls `mcpJsonResultIfOk` on the returned envelope — so this helper takes the token
 * as a parameter and does NOT throw on non-2xx.
 */
function renderRestKitFetchHelper(spec: ConnectorSpec): string {
  const fh = fetchHelperOf(spec);
  // Both fh.base and fh.inlineHeaders values are guaranteed free of ${env.X} references
  // here — ConnectorSpecSchema's rest-kit refine rejects any such reference at parse
  // time, since rest-kit emits no env accessors and the call would be undefined. No
  // resolveEnvRefs() call is needed or reachable for either.
  const base = baseExpr(spec);
  const extra =
    fh.inlineHeaders === undefined
      ? ""
      : Object.entries(fh.inlineHeaders)
          .map(([k, v]) => `      ${objectKey(k)}: ${JSON.stringify(v)},`)
          .join("\n");

  return [
    `async function ${fh.local}(`,
    "  token: string,",
    "  path: string,",
    "  init?: RequestInit,",
    "): Promise<{ ok: boolean; status: number; json: unknown; text: string }> {",
    `  const url = path.startsWith("http") ? path : \`${base}\${path}\`;`,
    "  const res = await fetch(url, {",
    "    ...init,",
    "    headers: {",
    "      Authorization: `Bearer ${token}`,",
    ...(extra === "" ? [] : [extra]),
    "      ...(init?.headers as Record<string, string> | undefined),",
    "    },",
    "  });",
    "  const text = await res.text();",
    "  let json: unknown;",
    "  try {",
    "    json = JSON.parse(text) as unknown;",
    "  } catch {",
    "    json = null;",
    "  }",
    "  return { ok: res.ok, status: res.status, json, text };",
    "}",
  ].join("\n");
}

/**
 * The write helper, or undefined when the spec has no non-GET tool.
 *
 * Emitting it conditionally is what makes Stage C byte-safe: a read-only spec never
 * reaches this function, so newrelic/datadog/grafana/sentry cannot move. It also mirrors
 * the corpus — argocd has agPost because argocd posts.
 */
export function renderWriteHelper(spec: ConnectorSpec): string | undefined {
  if (!emitsWriteHelper(spec)) return undefined;

  const fh = fetchHelperOf(spec);
  const base = baseExpr(spec);
  const passthrough = hasQueryTool(spec);
  const url = passthrough ? "url" : `\`${base}\${path}\``;
  // headerOption(spec) returns "headers: <expr>" where <expr> is either an inline object
  // literal or an accessor call (see FetchHelperSchema — headers and inlineHeaders are
  // mutually exclusive). Strip the "headers: " prefix and spread the expression so the
  // write helper gets the same headers as the read helper, plus Content-Type.
  const headerExpr = headerOption(spec).replace(/^headers: /, "");
  return [
    `async function ${fh.local}Send(`,
    "  path: string,",
    "  method: string,",
    "  body: string | undefined,",
    "): Promise<unknown> {",
    // See hasQueryTool's comment: only reached when a query tool exists, so this is never
    // an extra line in a spec that has none.
    ...(passthrough ? [`  const url = path.startsWith("http") ? path : \`${base}\${path}\`;`] : []),
    `  const res = await fetch(${url}, {`,
    "    method,",
    `    headers: { ...${headerExpr}, "Content-Type": "application/json" },`,
    "    ...(body === undefined ? {} : { body }),",
    "  });",
    "  const text = await res.text();",
    "  if (!res.ok) {",
    `    throw new Error(\`${spec.serviceLabel} \${String(res.status)}: \${text.slice(0, 400)}\`);`,
    "  }",
    "  try {",
    "    return JSON.parse(text) as unknown;",
    "  } catch {",
    "    return null;",
    "  }",
    "}",
  ].join("\n");
}

/**
 * The module-scope config name when a connector builds both the getter and the sender: the two
 * share one `JsonApiConfig` object, as nimbus-mcp-servers' own connectors write it (bitrise,
 * netlify). Reserved in src/validate.ts.
 */
export const JSON_API_CONFIG = "apiConfig";

/**
 * Whether this module fetches through the target's shared JSON client — `usesJsonApiKit` on the
 * servers target, which is what `consent` means here (the standalone target passes false).
 */
export function jsonApiHelpers(spec: ConnectorSpec, consent: boolean): boolean {
  return consent && usesJsonApiKit(spec);
}

/** `key: value`, or the shorthand `key` when the value is that same identifier. */
function property(key: string, value: string): string {
  return key === value ? key : `${key}: ${value}`;
}

/**
 * The `base` of a `JsonApiConfig`: the hoisted const, the env accessor itself when the base is
 * exactly one `${env.X}`, the string when it is fully static, and otherwise an arrow returning the
 * resolved template — a function, because the shared client resolves a function base per request,
 * which is when the hand-written helper read its env too.
 */
function jsonApiBase(spec: ConnectorSpec): string {
  const { baseConst, base } = fetchHelperOf(spec);
  if (baseConst !== undefined) return baseConst;
  const sole = /^\$\{env\.(\w+)\}$/.exec(base);
  if (sole?.[1] !== undefined) return sole[1];
  if (!base.includes("${env.")) return JSON.stringify(base);
  return `() => \`${resolveEnvRefs(base)}\``;
}

/** The `JsonApiConfig` literal: base, the service label, and the header factory. */
function jsonApiConfig(spec: ConnectorSpec): string {
  const fh = fetchHelperOf(spec);
  // An env accessor IS a header factory (`() => Record<string, string>`), passed by reference; an
  // inline header object becomes one. `usesJsonApiKit` has already refused the async accessor.
  // Or, for the one entry shape the shared module builds itself, `envAuthHeaders(...)` in place of
  // the accessor (`authHeadersEntry`).
  const inline = authHeadersEntry(spec, true);
  let headers: string;
  if (inline !== undefined) headers = renderAuthHeadersCall(inline);
  else if (fh.inlineHeaders === undefined) headers = fh.headers as string;
  else headers = `() => (${inlineHeadersObject(fh.inlineHeaders)})`;
  return [
    "{",
    `${property("base", jsonApiBase(spec))},`,
    `label: ${JSON.stringify(spec.serviceLabel)},`,
    `${property("headers", headers)},`,
    "}",
  ].join("\n");
}

/**
 * The servers target's fetch helpers through `shared/env-json-api.ts`: the getter, the sender, or
 * both sharing one config. Each only when something calls it, for the reason `renderReadHelper` and
 * `renderWriteHelper` give.
 */
export function renderJsonApiHelpers(spec: ConnectorSpec, consent: boolean): string | undefined {
  const read = emitsReadHelper(spec, consent);
  const write = emitsWriteHelper(spec);
  if (!read && !write) return undefined;
  const { local } = fetchHelperOf(spec);
  if (read && write) {
    return [
      `const ${JSON_API_CONFIG}: JsonApiConfig = ${jsonApiConfig(spec)};`,
      "",
      `const ${local} = createJsonGetter(${JSON_API_CONFIG});`,
      `const ${local}Send = createJsonSender(${JSON_API_CONFIG});`,
    ].join("\n");
  }
  const factory = read ? "createJsonGetter" : "createJsonSender";
  const name = read ? local : `${local}Send`;
  return `const ${name} = ${factory}(${jsonApiConfig(spec)});`;
}

/**
 * The names the module imports from `shared/env-json-api.ts`, in Biome's order (case-insensitive),
 * or none when it does not fetch through it: the clients, the config type they share, then the env
 * readers the accessors call (`envKitImportNames`).
 */
export function jsonApiImportNames(spec: ConnectorSpec, consent: boolean): string[] {
  if (!jsonApiHelpers(spec, consent)) return [];
  const read = emitsReadHelper(spec, consent);
  const write = emitsWriteHelper(spec);
  return [
    ...(read ? ["createJsonGetter"] : []),
    ...(write ? ["createJsonSender"] : []),
    ...(authHeadersEntry(spec, true) === undefined ? [] : ["envAuthHeaders"]),
    ...(read && write ? ["type JsonApiConfig"] : []),
    ...envKitImportNames(spec, true),
  ];
}

/**
 * The read helper, or undefined when nothing the emitted server contains would call it.
 *
 * Final fix wave, IMPORTANT 3: the read helper used to be emitted unconditionally, which is
 * exactly the defect `renderWriteHelper`'s own guard above exists to prevent, mirrored. A
 * hand-rolled spec whose only tool is a POST emits `async function <local>(path)` that
 * nothing calls — a write tool routes through `<local>Send`, a different function — and the
 * generated package's own tsconfig (`noUnusedLocals`) and biome.json (`noUnusedVariables`)
 * both reject it. The same holds for a hand-rolled spec that is all stubs, or has no tools:
 * a stub handler only throws.
 *
 * rest-kit is unconditional, and not for symmetry's sake: `makeRestToolRegistrar` is handed
 * the helper as its `fetch:` option, so the factory line references it whatever the tools
 * do — including for a spec with no tools at all. On the servers target a connector whose
 * every tool is a write has no read factory, but it has `makeRestWriteToolRegistrar`, which is
 * handed the same helper.
 *
 * Read-only and mixed specs are unaffected, which is what keeps newrelic/datadog/grafana/
 * sentry byte-identical.
 */
export function renderReadHelper(spec: ConnectorSpec, consent = false): string | undefined {
  // When it is emitted is decided in the spec language (emitsReadHelper), where src/validate.ts
  // asks the same question without importing an emitter.
  return emitsReadHelper(spec, consent) ? renderFetchHelper(spec) : undefined;
}

export function renderFetchHelper(spec: ConnectorSpec): string {
  if (spec.style === "rest-kit") return renderRestKitFetchHelper(spec);

  const fh = fetchHelperOf(spec);
  const pathVar = fh.normalizeLeadingSlash ? "pathPart" : "path";
  const base = baseExpr(spec);
  const passthrough = hasQueryTool(spec);
  const url = passthrough ? "url" : `\`${base}\${${pathVar}}\``;
  const opts = headerOption(spec);
  // Expanded form (matching grafana/newrelic) iff normalizeLeadingSlash asks for it or the
  // headers are an inline object literal; a bare `headers: headers()` accessor call (datadog,
  // sentry) stays inline. Biome preserves either shape as emitted — this is emitter-controlled.
  const expand = fh.normalizeLeadingSlash || fh.inlineHeaders !== undefined;

  const lines: string[] = [`async function ${fh.local}(path: string): Promise<unknown> {`];

  if (fh.normalizeLeadingSlash) {
    // The `startsWith("http")` arm only matters when a query tool exists (passthrough) —
    // without one `path` is never an absolute URL, so this stays byte-identical to before for
    // every existing fixture. With one, this guard has to run BEFORE the leading-slash rule
    // below: an absolute URL forced through `` `/${path}` `` would emit "/https://...".
    const guard = passthrough
      ? 'path.startsWith("http") || path.startsWith("/")'
      : 'path.startsWith("/")';
    lines.push(`  const pathPart = ${guard} ? path : \`/\${path}\`;`);
  }

  if (passthrough) {
    // See hasQueryTool's comment: mirrors makeRestToolRegistrar's own passthrough so a query
    // tool's absolute-URL return (tools-hand.ts) is used as-is instead of having the base
    // prepended a second time.
    lines.push(
      `  const url = ${pathVar}.startsWith("http") ? ${pathVar} : \`${base}\${${pathVar}}\`;`,
    );
  }

  if (expand) {
    lines.push(`  const res = await fetch(${url}, {`, `    ${opts},`, `  });`);
  } else {
    lines.push(`  const res = await fetch(${url}, { ${opts} });`);
  }

  lines.push(
    "  const text = await res.text();",
    "  if (!res.ok) {",
    `    throw new Error(\`${spec.serviceLabel} \${String(res.status)}: \${text.slice(0, 400)}\`);`,
    "  }",
  );

  if (fh.jsonFallbackRaw) {
    lines.push(
      "  try {",
      "    return JSON.parse(text) as unknown;",
      "  } catch {",
      "    return { raw: text };",
      "  }",
    );
  } else {
    lines.push("  return JSON.parse(text) as unknown;");
  }

  lines.push("}");
  return lines.join("\n");
}
