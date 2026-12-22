/** Accessors as src/emit/server/env.ts writes them, which the env tests corrupt one way at a time. */

// --- Task 4: the split-bearer pair, exact bytes from mercury's own emitted output.
export const SPLIT_BEARER_READER = [
  "function apiToken(): string {",
  '  const t = process.env["MERCURY_TOKEN"]?.trim();',
  '  if (t === undefined || t === "") {',
  '    throw new Error("MERCURY_TOKEN is not set");',
  "  }",
  "  return t;",
  "}",
].join("\n");

export const SPLIT_BEARER_WRAPPER = [
  "function authHeader(): Record<string, string> {",
  '  return { Authorization: `Bearer ${apiToken()}`, Accept: "application/json" };',
  "}",
].join("\n");

/**
 * The datadog `auth: "headers"` shape, the one accessor in this file whose keys are a SPEC FIELD
 * (`headerNames`) rather than constants — so it is the one where both spellings are producible and
 * `quoteMinimalProps`, not `bareKeyedProps`, is the rule. Mirrors the "recovers auth: headers with
 * headerNames" test above; kept as its own constant so the two spelling directions can corrupt it.
 */
export const HEADERS_AUTH = [
  "function headers(): Record<string, string> {",
  '  const ak = process.env["DD_API_KEY"]?.trim();',
  '  const app = process.env["DD_APP_KEY"]?.trim();',
  '  if (ak === undefined || ak === "" || app === undefined || app === "") {',
  '    throw new Error("DD_API_KEY and DD_APP_KEY must be set");',
  "  }",
  "  return {",
  '    "DD-API-KEY": ak,',
  '    "DD-APPLICATION-KEY": app,',
  '    Accept: "application/json",',
  "  };",
  "}",
].join("\n");

export const BEARER_AUTH = [
  "function authHeaders(): Record<string, string> {",
  '  const tok = process.env["GRAFANA_API_TOKEN"]?.trim();',
  '  if (tok === undefined || tok === "") {',
  '    throw new Error("GRAFANA_API_TOKEN is not set");',
  "  }",
  '  return { Authorization: `Bearer ${tok}`, Accept: "application/json" };',
  "}",
].join("\n");

export const BASIC_AUTH = [
  "function authHeader(): Record<string, string> {",
  '  const user = process.env["AIRFLOW_USER"]?.trim();',
  '  if (user === undefined || user === "") {',
  '    throw new Error("AIRFLOW_USER is not set");',
  "  }",
  '  const pass = process.env["AIRFLOW_PASSWORD"]?.trim();',
  '  if (pass === undefined || pass === "") {',
  '    throw new Error("AIRFLOW_PASSWORD is not set");',
  "  }",
  "  return {",
  "    Authorization: encodeBasicAuthHeader(user, pass),",
  '    Accept: "application/json",',
  "  };",
  "}",
].join("\n");
