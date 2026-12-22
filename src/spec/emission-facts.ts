/** Questions about a parsed spec that the emitters and the deriver must answer alike. */

import type { ConnectorSpec } from "./connector.ts";
import type { EnvSpec } from "./env.ts";
import type { FetchHelperSpec } from "./fetch-helper.ts";
import { parsePathTemplate } from "./path-template.ts";
import type { ToolSpec } from "./tool.ts";

/**
 * The tools the servers target registers through the consent registrar: every write or delete
 * tool of a spec that declares `writeScope`.
 *
 * For a spec `parseSpec` accepted that is simply every non-read tool, because the schema requires
 * `writeScope` whenever one exists. The `writeScope` test is what keeps a spec assembled AROUND
 * `parseSpec` — the tests' `parseSpecSansWriteSafety`, which strips the declarations to test a
 * body or a hoist — on the plain registrar: such a tool has no mutation id or scope to register
 * with. One predicate, here beside the fields it reads, because the emitter asks it in four
 * modules (the imports, the read helper, both registration styles) and two copies of it could
 * disagree about which tools are gated.
 */
export function consentWriteTools(spec: Pick<ConnectorSpec, "writeScope" | "tools">): ToolSpec[] {
  return spec.writeScope === undefined ? [] : spec.tools.filter((t) => t.effect !== "read");
}

/** Whether any write tool reads a before-state — a caller of the read helper no GET tool is. */
export function readsPreState(spec: Pick<ConnectorSpec, "writeScope" | "tools">): boolean {
  return consentWriteTools(spec).some((t) => t.preState?.path !== undefined);
}

/**
 * The fetch helper, for code reached only by an HTTP tool — `rest` or `search` — or by a
 * `preState.path`. `ConnectorSpecSchema` requires `fetchHelper` whenever such a tool exists, so
 * reaching here without one means a spec that did not come through `parseSpec`.
 */
export function fetchHelperOf(spec: Pick<ConnectorSpec, "fetchHelper" | "name">): FetchHelperSpec {
  if (spec.fetchHelper === undefined) {
    throw new Error(`${spec.name}: an HTTP tool needs "fetchHelper", and this spec has none`);
  }
  return spec.fetchHelper;
}

/** Whether a tool issues an HTTP request through the fetch helper. */
export function isHttpTool(t: Pick<ToolSpec, "impl">): boolean {
  return t.impl === "rest" || t.impl === "search";
}

/**
 * Whether the connector emits a read fetch helper — the one question both the emitter
 * (src/emit/server/fetch-helper.ts's renderReadHelper) and the validator (which counts the
 * helper's header and base references as callers only when it exists) ask. Here, in the spec
 * language, so src/validate.ts reads it without importing an emitter and the two cannot disagree.
 *
 * rest-kit always has one. Otherwise a non-stub GET tool calls it, and so — on the servers target
 * (`consent`) — does a write tool's before-state read: an unrecoverable write reads its prior state
 * through this helper, so a write-only connector needs it the moment one write is unrecoverable.
 * Standalone registers no before-state read.
 */
export function emitsReadHelper(spec: ConnectorSpec, consent = false): boolean {
  if (spec.style === "rest-kit") return true;
  return (
    spec.tools.some((t) => t.method === "GET" && isHttpTool(t)) || (consent && readsPreState(spec))
  );
}

/**
 * Whether the connector emits a write fetch helper: it has a non-GET tool and is not rest-kit,
 * whose registrar's buildInit carries the write instead.
 */
export function emitsWriteHelper(spec: ConnectorSpec): boolean {
  return spec.style !== "rest-kit" && spec.tools.some((t) => t.method !== "GET");
}

/** A tool's own path and every `pathWhen` guard's, whichever exist. */
function toolPaths(t: ToolSpec): string[] {
  return [...(t.path === undefined ? [] : [t.path]), ...(t.pathWhen ?? []).map((g) => g.path)];
}

/**
 * Whether a query path can carry the shared client's query string as a plain suffix
 * (`searchSuffix`, src/emit/server/query.ts) and send what the `new URL` run sends. Not when it
 * holds a `#` — the suffix would land in the fragment, which `fetch` drops, where `searchParams`
 * puts the query ahead of it — nor a value rendered unencoded (a raw arg or an env accessor),
 * which may carry its own `?` or `#` at runtime: `new URL` parses those apart and then sets the
 * entries, while a suffix would run them into the value.
 */
function suffixableQueryPath(path: string): boolean {
  return parsePathTemplate(path).every((s) =>
    s.kind === "literal" ? !s.text.includes("#") : s.kind === "arg" && s.mode !== "raw",
  );
}

/**
 * Whether the servers target's fetch helpers are the target's shared JSON client —
 * `createJsonGetter` / `createJsonSender` from nimbus-mcp-servers' `shared/env-json-api.ts`, the
 * module its own connectors fetch through — rather than the hand-written `fetch` helpers this
 * generator used to write, which are the very shape that module replaced. The standalone target
 * never does: the SDK ships no such module.
 *
 * The shared client takes the base, a service label and a synchronous header factory, prepends the
 * base to every path and throws on a non-2xx. So a spec keeps the hand-written helpers when it asks
 * for something that contract cannot carry:
 * - `normalizeLeadingSlash` or `jsonFallbackRaw`, which change the helper's own body;
 * - a `client-credentials` header accessor, which is `async` and so is not a header factory;
 * - an absolute tool or guard path (`http…`), which the shared client would prefix with its base
 *   where the hand-written helpers pass it through (they carry that line beside a query tool);
 * - a query path the query string cannot simply be appended to (`suffixableQueryPath`).
 *
 * And `handWritten`, which asks for the hand-written helpers outright.
 *
 * A `query` tool is NOT on that list: under the shared client it builds a relative path with the
 * query string on the end (`renderSearchRun`, src/emit/server/query.ts) rather than the absolute
 * `new URL` the hand-written helpers pass through, which the client would prefix a second time.
 *
 * In `src/spec.ts` rather than the emitter so the deriver can hold a recognized helper to the same
 * question without importing an emitter.
 */
export function usesJsonApiKit(spec: ConnectorSpec): boolean {
  const fh = spec.fetchHelper;
  if (fh === undefined || spec.style === "rest-kit" || fh.handWritten === true) return false;
  if (fh.normalizeLeadingSlash === true || fh.jsonFallbackRaw === true) return false;
  if (spec.tools.some((t) => toolPaths(t).some((p) => p.startsWith("http")))) return false;
  const queryPaths = spec.tools.flatMap((t) => [
    ...(t.query === undefined || t.path === undefined ? [] : [t.path]),
    ...(t.pathWhen ?? []).flatMap((g) => (g.query === undefined ? [] : [g.path])),
  ]);
  if (queryPaths.some((p) => !suffixableQueryPath(p))) return false;
  const headers = spec.env.find((e) => e.local === fh.headers);
  return headers?.auth !== "client-credentials";
}

/**
 * Whether an env entry is exactly what `shared/env-json-api.ts`'s `envAuthHeaders` builds, so a
 * shared-client config can call that in place of the accessor: one required token, read through
 * `requiredEnv`, sent as `<scheme> <token>` in `Authorization` (`auth: "bearer"`, `authScheme` the
 * scheme) or bare in one named header (`auth: "headers"`, the call's `scheme: ""`), then `Accept`
 * and any `extraHeaders`. The header SET is the accessor's; only the object's key order moves,
 * since the shared helper spreads its `extra` after `Accept` (and `EnvSchema` refuses an extra
 * header named `Accept`, so nothing it adds can override that one).
 *
 * Not a defaulted read (the helper throws where `optionalEnv` would fall back), not a `tokenLocal`
 * split (its reader is a second function the helper has no seat for), and one var only. 30 of the
 * 36 live `envAuthHeaders` calls in nimbus-mcp-servers are this inline form (measured 2026-12-08
 * at 24ae1f0 by grepping its connectors' sources for `headers: envAuthHeaders`).
 *
 * In `src/spec.ts` for the reason `usesJsonApiKit` is: the deriver must refuse an accessor the
 * emitter would have inlined, without importing the emitter.
 */
export function inlinesAuthHeaders(e: EnvSpec): boolean {
  if (e.auth !== "bearer" && e.auth !== "headers") return false;
  return e.vars.length === 1 && e.default === undefined && e.tokenLocal === undefined;
}

/**
 * The env entry a shared-client module passes to `envAuthHeaders` instead of emitting as an
 * accessor: the one `fetchHelper.headers` names, when `inlinesAuthHeaders` holds. `jsonApi` is
 * whether the module fetches through that client at all — the servers target and `usesJsonApiKit`.
 */
export function authHeadersEntry(spec: ConnectorSpec, jsonApi: boolean): EnvSpec | undefined {
  if (!jsonApi) return undefined;
  const entry = spec.env.find((e) => e.local === spec.fetchHelper?.headers);
  return entry !== undefined && inlinesAuthHeaders(entry) ? entry : undefined;
}
