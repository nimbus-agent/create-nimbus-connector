/** The split reader/wrapper accessors and HTTP Basic. */

import { describe, expect, it } from "bun:test";
import { renderEnvAccessor } from "../../../../src/emit/server/env.ts";
import { env } from "./env-entry.ts";

describe("renderEnvAccessor, split bearer (tokenLocal)", () => {
  const split = () =>
    env({
      vars: ["MERCURY_TOKEN"],
      local: "authHeader",
      tokenLocal: "apiToken",
      bindings: ["t"],
      auth: "bearer",
    });

  it("emits the raw-token accessor and the header wrapper that calls it", () => {
    expect(renderEnvAccessor(split())).toBe(`function apiToken(): string {
  const t = process.env["MERCURY_TOKEN"]?.trim();
  if (t === undefined || t === "") {
    throw new Error("MERCURY_TOKEN is not set");
  }
  return t;
}

function authHeader(): Record<string, string> {
  return { Authorization: \`Bearer \${apiToken()}\`, Accept: "application/json" };
}`);
  });

  it("leaves the fused single-function form untouched when tokenLocal is absent", () => {
    const out = renderEnvAccessor(
      env({ vars: ["GRAFANA_API_TOKEN"], local: "authHeaders", bindings: ["tok"], auth: "bearer" }),
    );
    expect(out).toBe(`function authHeaders(): Record<string, string> {
  const tok = process.env["GRAFANA_API_TOKEN"]?.trim();
  if (tok === undefined || tok === "") {
    throw new Error("GRAFANA_API_TOKEN is not set");
  }
  return { Authorization: \`Bearer \${tok}\`, Accept: "application/json" };
}`);
  });
});

describe("renderEnvAccessor, HTTP Basic", () => {
  it("reads and guards each variable separately, naming only the missing one", () => {
    const out = renderEnvAccessor(
      env({
        vars: ["AIRFLOW_USERNAME", "AIRFLOW_PASSWORD"],
        local: "authHeader",
        bindings: ["user", "password"],
        auth: "basic",
      }),
    );
    expect(out).toBe(`function authHeader(): Record<string, string> {
  const user = process.env["AIRFLOW_USERNAME"]?.trim();
  if (user === undefined || user === "") {
    throw new Error("AIRFLOW_USERNAME is not set");
  }
  const password = process.env["AIRFLOW_PASSWORD"]?.trim();
  if (password === undefined || password === "") {
    throw new Error("AIRFLOW_PASSWORD is not set");
  }
  return {
    Authorization: encodeBasicAuthHeader(user, password),
    Accept: "application/json",
  };
}`);
  });

  it("decorates the username with a suffix, which is what zendesk's /token is", () => {
    const out = renderEnvAccessor(
      env({
        vars: ["ZENDESK_EMAIL", "ZENDESK_API_TOKEN"],
        local: "authHeader",
        bindings: ["email", "token"],
        auth: "basic",
        suffix: "/token",
      }),
    );
    expect(out).toContain("Authorization: encodeBasicAuthHeader(`${email}/token`, token),");
  });

  it("refuses three vars — basic takes one or two, never more", () => {
    expect(() => env({ vars: ["A", "B", "C"], local: "authHeader", auth: "basic" })).toThrow(
      /one or two \\"vars\\"/,
    );
  });
});

describe("split accessors over non-bearer modes", () => {
  it("emits basic over a single var with a literal empty password", () => {
    const out = renderEnvAccessor(
      env({
        vars: ["LEVER_API_KEY"],
        local: "authHeader",
        tokenLocal: "apiKey",
        bindings: ["t"],
        auth: "basic",
      }),
    );
    expect(out).toBe(`function apiKey(): string {
  const t = process.env["LEVER_API_KEY"]?.trim();
  if (t === undefined || t === "") {
    throw new Error("LEVER_API_KEY is not set");
  }
  return t;
}

function authHeader(): Record<string, string> {
  return { Authorization: encodeBasicAuthHeader(apiKey(), ""), Accept: "application/json" };
}`);
  });

  it("emits a named header over a split reader", () => {
    const out = renderEnvAccessor(
      env({
        vars: ["ZOTERO_API_KEY"],
        local: "authHeader",
        tokenLocal: "apiKey",
        bindings: ["t"],
        auth: "headers",
        headerNames: ["Zotero-API-Key"],
        extraHeaders: { "Zotero-API-Version": "3" },
      }),
    );
    expect(out).toContain(`  return {
    "Zotero-API-Key": apiKey(),
    "Zotero-API-Version": "3",
    Accept: "application/json",
  };`);
  });

  it("emits one-var basic on a fused accessor too", () => {
    const out = renderEnvAccessor(
      env({ vars: ["K"], local: "authHeader", bindings: ["k"], auth: "basic" }),
    );
    expect(out).toContain('Authorization: encodeBasicAuthHeader(k, ""),');
  });
});

describe("tokenLocal rejections", () => {
  it("refuses tokenLocal on a multi-var entry", () => {
    expect(() =>
      env({
        vars: ["U", "P"],
        local: "authHeader",
        tokenLocal: "creds",
        bindings: ["u", "p"],
        auth: "basic",
      }),
    ).toThrow(/single \\"vars\\" entry/);
  });

  it("refuses tokenLocal with no auth mode", () => {
    expect(() =>
      env({ vars: ["U"], local: "baseUrl", tokenLocal: "raw", bindings: ["u"], required: true }),
    ).toThrow(/auth/);
  });

  it("refuses tokenLocal combined with prefix, even under auth: basic", () => {
    // auth: "basic" is the one mode whose prefix/suffix refine stays enabled with an auth set,
    // so this combination is schema-valid EXCEPT for this rule — and the shape it would emit
    // (a decorated call spliced into encodeBasicAuthHeader's username argument) is one no
    // recognizer reads back: matchSplitWrapperShape's basic arm only matches a bare call.
    expect(() =>
      env({
        vars: ["K"],
        local: "authHeader",
        tokenLocal: "apiKey",
        bindings: ["k"],
        auth: "basic",
        prefix: "svc_",
      }),
    ).toThrow(/cannot be combined with \\"prefix\\"/);
  });

  it("refuses tokenLocal combined with suffix, even under auth: basic", () => {
    expect(() =>
      env({
        vars: ["K"],
        local: "authHeader",
        tokenLocal: "apiKey",
        bindings: ["k"],
        auth: "basic",
        suffix: "/token",
      }),
    ).toThrow(/cannot be combined with \\"prefix\\"/);
  });
});
