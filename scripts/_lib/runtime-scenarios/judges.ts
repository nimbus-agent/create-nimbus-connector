/** The checks that judge each scenario's recorded traffic. */

import type { Check } from "../checks.ts";
import type { Recorded } from "../fake-api.ts";
import type { ToolCall } from "../mcp-frames.ts";
import { describeAuth, describeFormFields } from "../redact.ts";

/** One `tools/call` result, in call order — what scripts/_lib/mcp-driver.ts's `callTools` returns. */
export type ToolResult = { isError: boolean; text: string };

/**
 * A request body parsed as a JSON object, or `undefined` when there is none or it is not one.
 *
 * Total on purpose: a judge that threw on a malformed body would abort the run with a stack trace
 * instead of reporting the one check that body fails, which hides every verdict after it.
 */
function jsonObject(body: string | undefined): Record<string, unknown> | undefined {
  if (body === undefined) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return undefined;
  }
  return typeof parsed === "object" && parsed !== null && !Array.isArray(parsed)
    ? (parsed as Record<string, unknown>)
    : undefined;
}

/* ------------------------------------------------------------------------------------------ *
 * Judges
 * ------------------------------------------------------------------------------------------ */

export const BEARER_CALLS: readonly ToolCall[] = [
  { name: "rt_list", args: {} },
  { name: "rt_get", args: { id: "a b/c" } },
  { name: "rt_create", args: { title: "hello", draft: true } },
  { name: "rt_patch", args: { id: "x1", title: "renamed" } },
  { name: "rt_remove", args: { id: "x1" } },
  { name: "rt_boom", args: {} },
];

/**
 * The bearer connector: auth, the URL and body halves of the optional-boolean asymmetry README.md
 * explains, defaults, path encoding, the D5 path-arg exclusion, and the error branch.
 *
 * The `rt_boom` result is found by the call's NAME, not its position, so reordering
 * `BEARER_CALLS` cannot quietly point this check at a different tool's result.
 */
export function bearerChecks(
  traffic: readonly Recorded[],
  results: readonly ToolResult[],
): Check[] {
  const list = traffic.find((r) => r.path.startsWith("/items?"));
  const created = traffic.find((r) => r.method === "POST");
  const createdBody = jsonObject(created?.body);
  const got = traffic.find((r) => r.method === "GET" && r.path.startsWith("/items/"));
  const patched = traffic.find((r) => r.method === "PATCH");
  const patchedBody = jsonObject(patched?.body);
  const removed = traffic.find((r) => r.method === "DELETE");
  const boom = results[BEARER_CALLS.findIndex((c) => c.name === "rt_boom")];

  return [
    {
      name: "bearer token reaches the wire as an Authorization header",
      ok: list?.auth === "Bearer tok-123",
      output: `Authorization: ${describeAuth(list?.auth, "Bearer tok-123")}`,
    },
    // The URL half of the asymmetry, observed rather than argued.
    {
      name: "unset optional boolean renders false in the URL",
      ok: list?.path === "/items?flag=false",
      output: `GET ${list?.path ?? "(no request)"}`,
    },
    {
      name: 'a boolean in a JSON body is a real boolean, not the string "true"',
      ok: createdBody?.draft === true,
      output: `POST body: ${created?.body ?? "(none)"}`,
    },
    {
      name: "a defaulted arg is sent with its default applied",
      ok: createdBody?.size === 20,
      output: `POST body: ${created?.body ?? "(none)"}`,
    },
    {
      name: "a write sends Content-Type: application/json",
      ok: created?.contentType?.includes("application/json") === true,
      output: `Content-Type: ${created?.contentType ?? "(none)"}`,
    },
    {
      name: "path args are percent-encoded at runtime",
      ok: got?.path === "/items/a%20b%2Fc",
      output: `GET ${got?.path ?? "(no request)"}`,
    },
    {
      name: "a path arg is excluded from the default write body (D5)",
      ok: patchedBody !== undefined && !("id" in patchedBody) && patchedBody.title === "renamed",
      output: `PATCH ${patched?.path ?? "?"} body: ${patched?.body ?? "(none)"}`,
    },
    {
      name: "a DELETE whose only arg is in the path sends no body",
      ok: removed?.body === "",
      output: `DELETE ${removed?.path ?? "?"} body: ${JSON.stringify(removed?.body ?? null)}`,
    },
    {
      name: "a non-2xx response surfaces as a tool error naming the status",
      ok: boom?.isError === true && boom.text.includes("500"),
      output: `rt_boom → ${boom?.text ?? "(no result)"}`,
    },
  ];
}

export const CC_CALLS: readonly ToolCall[] = [
  { name: "cc_list", args: {} },
  { name: "cc_list", args: {} },
];

/**
 * client-credentials: the exchange precedes the API call, carries the credentials where
 * `credentialsIn: "body"` says, and is cached.
 *
 * The caching check requires BOTH calls to have reached the API, not only one exchange. Counting
 * exchanges alone passed a connector whose second call never made a request at all — one
 * exchange, one API call, and a green "two tool calls, one exchange" over a run that never asked
 * the cache anything.
 */
export function clientCredentialsChecks(traffic: readonly Recorded[]): Check[] {
  const exchanges = traffic.filter((r) => r.path.startsWith("/oauth/token"));
  const apiCalls = traffic.filter((r) => r.path === "/items");

  return [
    {
      name: "the token exchange happens before the API call",
      ok: traffic[0]?.path.startsWith("/oauth/token") === true && traffic[1]?.path === "/items",
      output: traffic.map((r) => `${r.method} ${r.path}`).join(" → ") || "(no requests)",
    },
    {
      name: "credentialsIn: body puts the id and secret in the form body",
      ok:
        exchanges[0]?.body.includes("client_id=id-1") === true &&
        exchanges[0].body.includes("client_secret=secret-1"),
      output: `token body: ${describeFormFields(exchanges[0]?.body, ["grant_type", "client_id", "client_secret"])}`,
    },
    {
      name: "the exchanged token is used for the API call",
      ok: traffic[1]?.auth === "Bearer exchanged-token-abc",
      output: `Authorization: ${describeAuth(traffic[1]?.auth, "Bearer exchanged-token-abc")}`,
    },
    {
      name: "the token is cached — two tool calls, one exchange",
      ok: exchanges.length === 1 && apiCalls.length === CC_CALLS.length,
      output: `${exchanges.length} exchange(s) for ${apiCalls.length} API call(s)`,
    },
  ];
}

/**
 * rest-kit: a different code path end to end. makeRestToolRegistrar builds the request from
 * the emitted `buildInit` callback, so none of the hand-rolled fetch helper runs.
 */
export function restKitChecks(traffic: readonly Recorded[]): Check[] {
  const listed = traffic.find((r) => r.method === "GET");
  const posted = traffic.find((r) => r.method === "POST");
  const postedBody = jsonObject(posted?.body);
  const patched = traffic.find((r) => r.method === "PATCH");
  const patchedBody = jsonObject(patched?.body);

  return [
    {
      name: "rest-kit sends the bearer token the registrar resolves itself",
      ok: listed?.auth === "Bearer rest-tok",
      output: `Authorization: ${describeAuth(listed?.auth, "Bearer rest-tok")}`,
    },
    {
      name: "rest-kit buildInit produces the declared method and a JSON body",
      ok: posted?.method === "POST" && postedBody?.title === "made" && postedBody.draft === true,
      output: `POST ${posted?.path ?? "?"} body: ${posted?.body ?? "(none)"}`,
    },
    {
      name: "rest-kit applies the D5 path-arg exclusion too",
      ok: patchedBody !== undefined && !("id" in patchedBody) && patched?.path === "/items/p1",
      output: `PATCH ${patched?.path ?? "?"} body: ${patched?.body ?? "(none)"}`,
    },
  ];
}

/**
 * The check Critical 1 of Task 4's round-1 review asked for: every other gate in this repo
 * looks at emitted SOURCE (a shape check, a string assertion, a byte-diff), and none of them
 * observed the actual REQUEST — which is exactly how a doubled base URL survived a green
 * board. `querySpec`'s base carries a path component precisely so this can fail: if the
 * request lands at "/v2/v2/items" the assertion below catches it directly, rather than
 * inferring correctness from the emitted text.
 */
export function queryChecks(traffic: readonly Recorded[]): Check[] {
  const list = traffic[0];
  return [
    {
      name: "a query tool's request path carries the base's path component exactly once",
      ok: list?.path === "/v2/items?limit=10&after=abc",
      output: `GET ${list?.path ?? "(no request)"}`,
    },
    {
      name: "the base's own path segment is not duplicated in the request",
      ok: (list?.path.match(/\/v2/g) ?? []).length === 1,
      output: `GET ${list?.path ?? "(no request)"}`,
    },
  ];
}

/** auth: "headers" sends the header the spec names, and nothing in Authorization. */
export function headerAuthChecks(traffic: readonly Recorded[]): Check[] {
  const hdr = traffic[0];
  return [
    {
      name: 'auth: "headers" sends the named header, not Authorization',
      ok: hdr?.apiKey === "key-9" && hdr.auth === undefined,
      output: `X-Api-Key: ${describeAuth(hdr?.apiKey, "key-9")} / Authorization: ${describeAuth(hdr?.auth, "")}`,
    },
  ];
}

/**
 * Token expiry. The cache used to be unconditional: `if (cachedToken !== null) return
 * cachedToken`, with expires_in never read — correct only while connectors stayed
 * short-lived, which is a property of the caller, not of this code. Observed here rather
 * than argued.
 *
 * "Carries the NEW token" requires the last call to carry one at all. Comparing the first and
 * last Authorization alone passed a connector that dropped the header after re-exchanging, since
 * an absent header differs from every token.
 */
export function tokenExpiryChecks(traffic: readonly Recorded[]): Check[] {
  const exchanges = traffic.filter((r) => r.path.startsWith("/oauth/token"));
  const apiCalls = traffic.filter((r) => r.path === "/items");
  const first = apiCalls[0];
  const last = apiCalls.at(-1);

  return [
    {
      name: 'credentialsIn: "basic" sends the credentials as an Authorization: Basic header',
      ok:
        exchanges[0]?.auth?.startsWith("Basic ") === true &&
        !exchanges[0].body.includes("client_secret"),
      output:
        `Basic scheme: ${exchanges[0]?.auth?.startsWith("Basic ") === true}; ` +
        `secret kept out of the body: ${exchanges[0]?.body.includes("client_secret") === false}`,
    },
    {
      name: "an expired token is re-exchanged rather than reused",
      ok: exchanges.length > 1,
      output: `${exchanges.length} exchange(s) for ${apiCalls.length} API call(s)`,
    },
    {
      name: "the API call after re-exchange carries the NEW token",
      ok: last?.auth !== undefined && last.auth !== first?.auth,
      output:
        `last call carries Authorization: ${last?.auth !== undefined}; ` +
        `first and last Authorization differ: ${last?.auth !== first?.auth}`,
    },
  ];
}
