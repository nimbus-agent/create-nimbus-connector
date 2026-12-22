/** parseSpec's rules for env entries, their auth modes and the fetch helper each style may declare. */

import { describe, expect, it } from "bun:test";
import { parseSpec } from "../../src/spec.ts";
import { MINIMAL } from "./minimal-spec.ts";

describe("parseSpec", () => {
  it("rejects auth: bearer with prefix", () => {
    const bad = {
      ...MINIMAL,
      env: [{ vars: ["X"], local: "tok", bindings: ["t"], auth: "bearer", prefix: "tok_" }],
    };
    expect(() => parseSpec(bad)).toThrow(/auth/);
  });

  it("rejects auth: bearer with transform", () => {
    const bad = {
      ...MINIMAL,
      env: [
        {
          vars: ["X"],
          local: "tok",
          bindings: ["t"],
          auth: "bearer",
          transform: "stripTrailingSlash",
        },
      ],
    };
    expect(() => parseSpec(bad)).toThrow(/auth/);
  });

  it("rejects auth: headers with suffix", () => {
    const bad = {
      ...MINIMAL,
      env: [
        {
          vars: ["X"],
          local: "h",
          bindings: ["x"],
          auth: "headers",
          headerNames: ["X-Header"],
          suffix: "/end",
        },
      ],
    };
    expect(() => parseSpec(bad)).toThrow(/auth/);
  });

  it("accepts auth: bearer with no transform/prefix/suffix", () => {
    const ok = {
      ...MINIMAL,
      env: [{ vars: ["SENTRY_AUTH_TOKEN"], local: "headers", bindings: ["t"], auth: "bearer" }],
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("accepts two vars with auth: headers", () => {
    const ok = {
      ...MINIMAL,
      env: [
        {
          vars: ["DD_API_KEY", "DD_APP_KEY"],
          local: "headers",
          bindings: ["ak", "app"],
          auth: "headers",
          headerNames: ["DD-API-KEY", "DD-APPLICATION-KEY"],
        },
      ],
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("rejects two vars with auth: bearer", () => {
    const bad = {
      ...MINIMAL,
      env: [{ vars: ["A", "B"], local: "foo", bindings: ["a", "b"], auth: "bearer" }],
    };
    expect(() => parseSpec(bad)).toThrow(/multiple/);
  });

  it("rejects two vars with no auth", () => {
    const bad = {
      ...MINIMAL,
      env: [{ vars: ["A", "B"], local: "foo", bindings: ["a", "b"], required: true }],
    };
    expect(() => parseSpec(bad)).toThrow(/multiple/);
  });

  it("rejects a hand-rolled spec whose fetchHelper declares both headers and inlineHeaders", () => {
    const bad = {
      ...MINIMAL,
      fetchHelper: {
        local: "nrGet",
        base: "https://api.newrelic.com",
        headers: "headers",
        inlineHeaders: { "X-Api-Key": "${env.apiKey}" },
      },
    };
    expect(() => parseSpec(bad)).toThrow(/exactly one of/);
  });

  it("rejects a hand-rolled spec whose fetchHelper declares neither headers nor inlineHeaders", () => {
    const bad = {
      ...MINIMAL,
      fetchHelper: { local: "nrGet", base: "https://api.newrelic.com" },
    };
    expect(() => parseSpec(bad)).toThrow(/exactly one of/);
  });

  it("accepts a hand-rolled spec whose fetchHelper declares only headers", () => {
    const ok = {
      ...MINIMAL,
      fetchHelper: { local: "sentryGet", base: "${env.apiRoot}", headers: "headers" },
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("accepts a hand-rolled spec whose fetchHelper declares only inlineHeaders (newrelic shape)", () => {
    expect(() => parseSpec(MINIMAL)).not.toThrow();
  });

  it("accepts a rest-kit spec whose fetchHelper declares neither headers nor inlineHeaders", () => {
    const { style, env, ...rest } = MINIMAL;
    const ok = {
      ...rest,
      style: "rest-kit",
      env: [
        { vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" },
      ],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("rejects a rest-kit spec whose fetchHelper declares headers (hand-rolled-only field)", () => {
    const { style, env, ...rest } = MINIMAL;
    const bad = {
      ...rest,
      style: "rest-kit",
      env: [
        { vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" },
      ],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10", headers: "h" },
    };
    expect(() => parseSpec(bad)).toThrow(/hand-rolled/);
  });

  it("rejects a rest-kit spec whose fetchHelper sets normalizeLeadingSlash: true", () => {
    const { style, env, ...rest } = MINIMAL;
    const bad = {
      ...rest,
      style: "rest-kit",
      env: [
        { vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" },
      ],
      fetchHelper: {
        local: "discordFetch",
        base: "https://discord.com/api/v10",
        normalizeLeadingSlash: true,
      },
    };
    expect(() => parseSpec(bad)).toThrow(/hand-rolled/);
  });

  it("rejects a rest-kit spec whose fetchHelper sets jsonFallbackRaw: true", () => {
    const { style, env, ...rest } = MINIMAL;
    const bad = {
      ...rest,
      style: "rest-kit",
      env: [
        { vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" },
      ],
      fetchHelper: {
        local: "discordFetch",
        base: "https://discord.com/api/v10",
        jsonFallbackRaw: true,
      },
    };
    expect(() => parseSpec(bad)).toThrow(/hand-rolled/);
  });

  it("accepts a rest-kit spec whose fetchHelper declares only inlineHeaders", () => {
    const { style, env, ...rest } = MINIMAL;
    const ok = {
      ...rest,
      style: "rest-kit",
      env: [
        { vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" },
      ],
      fetchHelper: {
        local: "discordFetch",
        base: "https://discord.com/api/v10",
        inlineHeaders: { "X-Extra": "yes" },
      },
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("accepts a hand-rolled spec with normalizeLeadingSlash and jsonFallbackRaw both true (grafana shape)", () => {
    const ok = {
      ...MINIMAL,
      fetchHelper: {
        local: "grafanaGet",
        base: "${env.baseUrl}",
        headers: "authHeaders",
        normalizeLeadingSlash: true,
        jsonFallbackRaw: true,
      },
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("accepts one var with transform and suffix and no auth", () => {
    const ok = {
      ...MINIMAL,
      env: [
        {
          vars: ["SENTRY_URL"],
          local: "apiRoot",
          bindings: ["u"],
          default: "https://sentry.io",
          transform: "stripTrailingSlash",
          suffix: "/api/0",
        },
      ],
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  // rest-kit specific env validation
  it("accepts rest-kit with exactly one auth: bearer single-var entry (discord shape)", () => {
    const ok = {
      ...MINIMAL,
      style: "rest-kit",
      env: [
        { vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" },
      ],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  // The three fields the auth-expressiveness work added are all read by `renderEnvAccessor`, and
  // a rest-kit connector emits no env accessor at all (`renderEnvAccessors` is gated on
  // `isHandStyle` in src/emit/server/index.ts) — `makeRestToolRegistrar` resolves the credential
  // itself and writes its own `Authorization`. So each would validate and then vanish at emission,
  // the same failure the "no auth mode set" rule refuses one layer down and the same one the
  // fetchHelper rule above refuses for `headers`/`normalizeLeadingSlash`/`jsonFallbackRaw`.
  //
  // Only these three, deliberately. `local` is REQUIRED by EnvSchema and `discord` sets it, so
  // rest-kit cannot refuse it without refusing every rest-kit spec; `prefix`/`suffix`/`transform`
  // are already refused beside any `auth`, and `headerNames`/`tokenUrl` need a mode the rule
  // above already denies rest-kit. Under rest-kit's one-bearer-entry shape these are the only
  // optional env fields left that emit nothing.
  for (const [field, value] of [
    ["authScheme", "Bot"],
    ["extraHeaders", { "X-Extra": "yes" }],
    ["tokenLocal", "apiToken"],
  ] as const) {
    it(`rejects rest-kit whose env entry declares ${field}, which emits nothing`, () => {
      const bad = {
        ...MINIMAL,
        style: "rest-kit",
        env: [
          {
            vars: ["DISCORD_BOT_TOKEN"],
            local: "tokenHeaders",
            bindings: ["t"],
            auth: "bearer",
            [field]: value,
          },
        ],
        fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
      };
      expect(() => parseSpec(bad)).toThrow(field);
    });
  }

  it("rejects rest-kit with two env entries, one auth bearer and one plain", () => {
    const bad = {
      ...MINIMAL,
      style: "rest-kit",
      env: [
        { vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" },
        { vars: ["CONFIG_VAR"], local: "config", bindings: ["c"] },
      ],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
    };
    expect(() => parseSpec(bad)).toThrow(/exactly one env entry/);
  });

  it("rejects rest-kit with two env entries both declaring auth", () => {
    const bad = {
      ...MINIMAL,
      style: "rest-kit",
      env: [
        { vars: ["TOKEN_1"], local: "h1", bindings: ["t1"], auth: "bearer" },
        { vars: ["TOKEN_2"], local: "h2", bindings: ["t2"], auth: "bearer" },
      ],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
    };
    expect(() => parseSpec(bad)).toThrow(/exactly one env entry/);
  });

  it("rejects rest-kit with one auth: headers entry", () => {
    const bad = {
      ...MINIMAL,
      style: "rest-kit",
      env: [
        {
          vars: ["API_KEY"],
          local: "headers",
          bindings: ["k"],
          auth: "headers",
          headerNames: ["X-API-Key"],
        },
      ],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
    };
    expect(() => parseSpec(bad)).toThrow(/exactly one env entry/);
  });

  it("rejects rest-kit with one auth: bearer entry having two vars", () => {
    const bad = {
      ...MINIMAL,
      style: "rest-kit",
      env: [
        {
          vars: ["TOKEN_A", "TOKEN_B"],
          local: "tokens",
          bindings: ["a", "b"],
          auth: "bearer",
        },
      ],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
    };
    expect(() => parseSpec(bad)).toThrow(/exactly one env entry/);
  });

  it("rejects rest-kit with zero env entries", () => {
    const bad = {
      ...MINIMAL,
      style: "rest-kit",
      env: [],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
    };
    expect(() => parseSpec(bad)).toThrow(/exactly one env entry/);
  });

  it("rejects a rest-kit spec whose fetchHelper.base references ${env.X}", () => {
    const { style, env, ...rest } = MINIMAL;
    const bad = {
      ...rest,
      style: "rest-kit",
      env: [
        { vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" },
      ],
      fetchHelper: { local: "discordFetch", base: "${env.x}" },
    };
    expect(() => parseSpec(bad)).toThrow(/env accessors/);
  });

  it("rejects a rest-kit spec whose fetchHelper.inlineHeaders references ${env.X}", () => {
    const { style, env, ...rest } = MINIMAL;
    const bad = {
      ...rest,
      style: "rest-kit",
      env: [
        { vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" },
      ],
      fetchHelper: {
        local: "discordFetch",
        base: "https://discord.com/api/v10",
        inlineHeaders: { "X-A": "${env.x}" },
      },
    };
    expect(() => parseSpec(bad)).toThrow(/env accessors/);
  });

  it("accepts a rest-kit spec with a literal base and literal inlineHeaders values", () => {
    const { style, env, ...rest } = MINIMAL;
    const ok = {
      ...rest,
      style: "rest-kit",
      env: [
        { vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" },
      ],
      fetchHelper: {
        local: "discordFetch",
        base: "https://discord.com/api/v10",
        inlineHeaders: { "X-Extra": "yes" },
      },
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("accepts a hand-rolled spec referencing ${env.X} in base and inlineHeaders (sentry/newrelic shape)", () => {
    const ok = {
      ...MINIMAL,
      fetchHelper: {
        local: "nrGet",
        base: "${env.apiRoot}",
        inlineHeaders: { "X-Api-Key": "${env.apiKey}" },
      },
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("accepts hand-rolled with three env entries, mixed auth and non-auth (sentry shape)", () => {
    const ok = {
      ...MINIMAL,
      env: [
        { vars: ["SENTRY_URL"], local: "apiRoot", bindings: ["u"], default: "https://sentry.io" },
        { vars: ["SENTRY_ORG"], local: "org", bindings: ["o"], required: true },
        {
          vars: ["SENTRY_AUTH_TOKEN"],
          local: "headers",
          bindings: ["t"],
          auth: "bearer",
        },
      ],
      fetchHelper: { local: "sentryGet", base: "${env.apiRoot}", headers: "headers" },
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });
});
