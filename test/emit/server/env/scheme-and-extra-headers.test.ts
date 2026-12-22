/** authScheme and extraHeaders, emitted and refused. */

import { describe, expect, it } from "bun:test";
import { renderEnvAccessor } from "../../../../src/emit/server/env.ts";
import { env } from "./env-entry.ts";

describe("authScheme", () => {
  it("replaces the Bearer literal on a fused accessor", () => {
    const out = renderEnvAccessor(
      env({
        vars: ["DBT_TOKEN"],
        local: "authHeader",
        bindings: ["t"],
        auth: "bearer",
        authScheme: "Token",
      }),
    );
    expect(out).toContain('  return { Authorization: `Token ${t}`, Accept: "application/json" };');
  });

  it("replaces the Bearer literal on a split accessor", () => {
    const out = renderEnvAccessor(
      env({
        vars: ["READWISE_TOKEN"],
        local: "authHeader",
        tokenLocal: "apiToken",
        bindings: ["t"],
        auth: "bearer",
        authScheme: "Token",
      }),
    );
    expect(out).toContain(
      '  return { Authorization: `Token ${apiToken()}`, Accept: "application/json" };',
    );
  });

  it("accepts a lowercase scheme, which snyk writes", () => {
    const out = renderEnvAccessor(
      env({
        vars: ["SNYK_TOKEN"],
        local: "authHeader",
        bindings: ["t"],
        auth: "bearer",
        authScheme: "token",
      }),
    );
    expect(out).toContain("Authorization: `token ${t}`");
  });
});

describe("authScheme rejections", () => {
  const base = { vars: ["A"], local: "authHeader", bindings: ["t"], auth: "bearer" };

  it("refuses the default spelling", () => {
    expect(() => env({ ...base, authScheme: "Bearer" })).toThrow(/omit it/);
  });

  it("refuses a scheme with a space", () => {
    expect(() => env({ ...base, authScheme: "Token " })).toThrow();
  });

  it("refuses an interpolation opener", () => {
    expect(() => env({ ...base, authScheme: "${process.exit(1)}" })).toThrow();
  });

  it("refuses a scheme on a non-bearer entry", () => {
    expect(
      () =>
        env({
          vars: ["A", "B"],
          local: "authHeader",
          bindings: ["u", "p"],
          auth: "basic",
          authScheme: "Token",
        }),
      // `env()` calls `EnvSchema.parse` directly rather than `parseSpec`, so the thrown
      // ZodError's `.message` is zod's own JSON-encoded issue list — the refine message's
      // embedded quotes come back backslash-escaped, same as the "exactly two \"vars\"" case
      // above. `toThrow` matches against that raw string, hence the escaped quotes here.
    ).toThrow(/only valid when auth is \\"bearer\\"/);
  });
});

describe("extraHeaders", () => {
  it("emits a static header between Authorization and Accept, expanding the object", () => {
    const out = renderEnvAccessor(
      env({
        vars: ["INTERCOM_TOKEN"],
        local: "authHeader",
        tokenLocal: "apiToken",
        bindings: ["t"],
        auth: "bearer",
        extraHeaders: { "Intercom-Version": "2.11" },
      }),
    );
    expect(out).toContain(`  return {
    Authorization: \`Bearer \${apiToken()}\`,
    "Intercom-Version": "2.11",
    Accept: "application/json",
  };`);
  });

  it("emits a static header on a fused accessor", () => {
    const out = renderEnvAccessor(
      env({
        vars: ["SNOWFLAKE_TOKEN"],
        local: "authHeader",
        bindings: ["t"],
        auth: "bearer",
        extraHeaders: { "Content-Type": "application/json" },
      }),
    );
    expect(out).toContain(`  return {
    Authorization: \`Bearer \${t}\`,
    "Content-Type": "application/json",
    Accept: "application/json",
  };`);
  });

  it("emits an identifier-safe key bare", () => {
    const out = renderEnvAccessor(
      env({
        vars: ["A_TOKEN"],
        local: "authHeader",
        bindings: ["t"],
        auth: "bearer",
        extraHeaders: { Version: "3" },
      }),
    );
    expect(out).toContain('    Version: "3",');
  });
});

describe("extraHeaders rejections", () => {
  const base = { vars: ["A"], local: "authHeader", bindings: ["t"], auth: "bearer" };

  it("refuses a key colliding with Accept, case-insensitively", () => {
    expect(() => env({ ...base, extraHeaders: { accept: "text/plain" } })).toThrow(/Accept/);
  });

  it("refuses a key colliding with Authorization, case-insensitively", () => {
    expect(() => env({ ...base, extraHeaders: { AUTHORIZATION: "x" } })).toThrow(/Authorization/);
  });

  it("refuses a key colliding with a headerNames entry", () => {
    expect(() =>
      env({
        vars: ["A"],
        local: "headers",
        bindings: ["k"],
        auth: "headers",
        headerNames: ["X-Api-Key"],
        extraHeaders: { "x-api-key": "y" },
      }),
    ).toThrow(/headerNames/);
  });

  it("refuses an integer-like key", () => {
    expect(() => env({ ...base, extraHeaders: { "1": "x" } })).toThrow();
  });

  // The sibling case of the three above, and the one the first spelling of this rule missed: it
  // seeded `reserved` with Accept/Authorization/headerNames and never added the extraHeaders keys
  // it walked, so a key could collide with an emitted header but not with another extraHeaders
  // key. Both spellings reach the SAME emitted defect — `extraProps` writes two properties, and
  // fetch's Headers merges them into one header carrying both values — so a rule that catches one
  // and not the other is drawing a line the runtime does not.
  it("refuses two extraHeaders keys differing only in case", () => {
    expect(() => env({ ...base, extraHeaders: { "X-Api": "1", "x-api": "2" } })).toThrow(/X-Api/);
  });

  it("accepts two extraHeaders keys that differ by more than case", () => {
    expect(() =>
      env({ ...base, extraHeaders: { "X-Api": "1", "X-Api-Version": "2" } }),
    ).not.toThrow();
  });

  it("refuses extraHeaders on client-credentials", () => {
    expect(() =>
      env({
        vars: ["ID", "SECRET"],
        local: "authHeader",
        bindings: ["i", "s"],
        auth: "client-credentials",
        tokenUrl: "https://example.test/token",
        credentialsIn: "body",
        extraHeaders: { "X-Thing": "1" },
      }),
    ).toThrow(/client-credentials/);
  });

  it("refuses extraHeaders with no auth mode set, which would otherwise be silently dropped at emission", () => {
    // With `auth` absent, `renderEnvAccessor` dispatches to the plain `(): string` branch —
    // `returnLines`' bare-scalar return, which never calls `extraProps` — so an entry that
    // validated here would emit with the field silently gone. `required: true` is set only to
    // clear the PRE-EXISTING "no auth and no default" refine, so this test isolates the new rule.
    expect(() =>
      env({
        vars: ["A"],
        local: "value",
        bindings: ["v"],
        required: true,
        extraHeaders: { "X-Thing": "1" },
      }),
    ).toThrow(/silently dropped/);
  });
});
