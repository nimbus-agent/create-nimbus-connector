/** Line breaks, the trimTrailingSlash helper and the key and string spellings. */

import { describe, expect, it } from "bun:test";
import {
  objectKey,
  renderEnvAccessor,
  renderEnvAccessors,
  tsString,
} from "../../../../src/emit/server/env.ts";
import { parseSpec } from "../../../../src/spec.ts";
import { env } from "./env-entry.ts";

describe("header object line breaks (characterisation)", () => {
  it("keeps a fused bearer object on one line", () => {
    const out = renderEnvAccessor(
      env({ vars: ["A_TOKEN"], local: "authHeader", bindings: ["t"], auth: "bearer" }),
    );
    expect(out).toContain('  return { Authorization: `Bearer ${t}`, Accept: "application/json" };');
  });

  it("keeps a split bearer wrapper on one line", () => {
    const out = renderEnvAccessor(
      env({
        vars: ["A_TOKEN"],
        local: "authHeader",
        tokenLocal: "apiToken",
        bindings: ["t"],
        auth: "bearer",
      }),
    );
    expect(out).toContain(
      '  return { Authorization: `Bearer ${apiToken()}`, Accept: "application/json" };',
    );
  });

  it("expands a two-var fused basic object", () => {
    const out = renderEnvAccessor(
      env({
        vars: ["ZENDESK_EMAIL", "ZENDESK_API_TOKEN"],
        local: "authHeader",
        bindings: ["email", "token"],
        auth: "basic",
        suffix: "/token",
      }),
    );
    expect(out).toContain(`  return {
    Authorization: encodeBasicAuthHeader(\`\${email}/token\`, token),
    Accept: "application/json",
  };`);
  });

  it("expands a two-var headers object and keeps a one-var one inline", () => {
    const two = renderEnvAccessor(
      env({
        vars: ["DD_API_KEY", "DD_APP_KEY"],
        local: "headers",
        bindings: ["k", "a"],
        auth: "headers",
        headerNames: ["DD-API-KEY", "DD-APPLICATION-KEY"],
      }),
    );
    expect(two).toContain(`  return {
    "DD-API-KEY": k,
    "DD-APPLICATION-KEY": a,
    Accept: "application/json",
  };`);

    const one = renderEnvAccessor(
      env({
        vars: ["CODEMAGIC_TOKEN"],
        local: "authHeader",
        bindings: ["t"],
        auth: "headers",
        headerNames: ["x-auth-token"],
      }),
    );
    expect(one).toContain('  return { "x-auth-token": t, Accept: "application/json" };');
  });
});

describe("renderEnvAccessors, trimTrailingSlashFn", () => {
  function spec(entries: unknown[]) {
    return parseSpec({
      name: "zendesk",
      displayName: "Zendesk",
      description: "d.",
      serviceLabel: "Zendesk",
      style: "read-only-kit",
      env: entries,
      fetchHelper: { local: "zendeskGet", base: "${env.baseUrl}", headers: "baseUrl" },
    });
  }

  const URL_ENTRY = {
    vars: ["ZENDESK_URL"],
    local: "baseUrl",
    bindings: ["v"],
    required: true,
    transform: "trimTrailingSlashFn",
  };

  it("emits the shared helper ahead of the accessor that calls it", () => {
    expect(
      renderEnvAccessors(spec([URL_ENTRY])),
    ).toBe(`function trimTrailingSlash(s: string): string {
  return s.endsWith("/") ? s.slice(0, -1) : s;
}

function baseUrl(): string {
  const v = process.env["ZENDESK_URL"]?.trim();
  if (v === undefined || v === "") {
    throw new Error("ZENDESK_URL is not set");
  }
  return trimTrailingSlash(v);
}`);
  });

  it("emits the helper once however many accessors call it", () => {
    const out = renderEnvAccessors(
      spec([
        URL_ENTRY,
        { ...URL_ENTRY, vars: ["ZENDESK_ALT_URL"], local: "altUrl", bindings: ["w"] },
      ]),
    );
    expect(out.split("function trimTrailingSlash(").length - 1).toBe(1);
    expect(out).toContain("return trimTrailingSlash(w);");
  });

  it("leaves the inline .replace form — grafana's and sentry's — untouched", () => {
    const out = renderEnvAccessors(spec([{ ...URL_ENTRY, transform: "stripTrailingSlash" }]));
    expect(out).not.toContain("function trimTrailingSlash(");
    expect(out).toContain(String.raw`return v.replace(/\/$/, "");`);
  });
});

/**
 * `objectKey` is the emitter's one spelling of a spec-supplied object key — this module's header
 * names, fetch-helper.ts's inline headers and body.ts's body fields all go through it, and the
 * deriver refuses either spelling where the other was due (src/derive/read.ts's
 * `quoteMinimalProps`), so a wrong answer here is a connector that cannot be read back.
 */
describe("objectKey", () => {
  it("writes a valid identifier bare", () => {
    for (const name of ["Accept", "Authorization", "_private", "$ref", "v2"]) {
      expect(objectKey(name)).toBe(name);
    }
  });

  it("JSON-quotes every name that is not one", () => {
    expect(objectKey("DD-API-KEY")).toBe('"DD-API-KEY"');
    expect(objectKey("Intercom-Version")).toBe('"Intercom-Version"');
    expect(objectKey("2fa")).toBe('"2fa"');
    expect(objectKey("display name")).toBe('"display name"');
  });
});

describe("tsString", () => {
  it("is JSON.stringify for an ordinary value", () => {
    for (const v of ["https://api.example.com/v1", 'a "quoted" \\ value', "x-api-key", ""]) {
      expect(tsString(v)).toBe(JSON.stringify(v));
    }
  });

  it("escapes the characters that could close a surrounding context, to the same string", () => {
    const v = "</script>\u2028\u2029<b>";
    const out = tsString(v);
    expect(out).not.toMatch(/[<>\u2028\u2029]/);
    expect(out).toBe(String.raw`"\u003c/script\u003e\u2028\u2029\u003cb\u003e"`);
    expect(JSON.parse(out)).toBe(v);
  });
});
