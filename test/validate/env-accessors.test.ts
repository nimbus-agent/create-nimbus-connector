/** validateSpec's rules for env bindings and for accessors nothing calls. */

import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { generate } from "../../src/emit/index.ts";
import { authHeadersEntry, parseSpec, usesJsonApiKit } from "../../src/spec.ts";
import { validateSpec } from "../../src/validate.ts";

/**
 * `bindings` had the injection guard (`identifierField()`, so no executable payload reaches the
 * `const`) and not the collision guard — `readLines` declares the binding inside an accessor body
 * that also reads module-scope declarations and globals, and nothing compared the two.
 */
describe("an env entry's bindings", () => {
  function envSpec(entry: Record<string, unknown>) {
    return parseSpec({
      name: "zzbind",
      displayName: "ZZ Bind",
      description: "d.",
      serviceLabel: "ZZ Bind",
      style: "hand-rolled",
      env: [{ ...entry }, { vars: ["ZZBIND_TOKEN"], local: "headers", auth: "bearer" }],
      fetchHelper: { local: "zzGet", base: "https://api.zzbind.test", headers: "headers" },
      // The entry under test needs a caller, or the unused-accessor rule refuses every case here
      // before the binding rule is reached. A path reference is the caller that names it.
      tools: [{ name: "zzbind_item_get", description: "d.", path: "/v1/${env.v}" }],
    });
  }

  it('rejects "process", whose read line would initialise the const from itself', () => {
    // `const process = process.env["ZZBIND_V"]?.trim();` — TS7022 + TS2448.
    expect(() =>
      validateSpec(
        envSpec({ vars: ["ZZBIND_V"], local: "v", required: true, bindings: ["process"] }),
      ),
    ).toThrow(/"const process"[\s\S]*already references "process"/);
  });

  it('rejects "trimTrailingSlash" on the entry whose transform CALLS it', () => {
    // `return trimTrailingSlash(trimTrailingSlash);` — TS2349.
    expect(() =>
      validateSpec(
        envSpec({
          vars: ["ZZBIND_URL"],
          local: "v",
          required: true,
          transform: "trimTrailingSlashFn",
          bindings: ["trimTrailingSlash"],
        }),
      ),
    ).toThrow(/trimTrailingSlash/);
  });

  it('rejects "cachedToken" on a client-credentials entry, read one line above the const', () => {
    // Declared inside `async function token()` below `if (cachedToken !== null && …)` — TS2448,
    // and TS2588 for the `cachedToken = parsed.access_token` assignment to a const.
    expect(() =>
      validateSpec(
        envSpec({
          vars: ["ZZBIND_ID", "ZZBIND_SECRET"],
          local: "v",
          auth: "client-credentials",
          tokenUrl: "https://api.zzbind.test/oauth/token",
          credentialsIn: "basic",
          bindings: ["id", "cachedToken"],
        }),
      ),
    ).toThrow(/cachedToken/);
  });

  it('rejects "undefined", which typechecks and then throws on every call', () => {
    // The one in this set no compiler sees. The guard becomes `if (undefined === undefined || …)`
    // — the const compared with itself — so the accessor reports "ZZBIND_V is not set" however it
    // is configured. Confirmed by running the emitted accessor.
    expect(() =>
      validateSpec(
        envSpec({ vars: ["ZZBIND_V"], local: "v", auth: "bearer", bindings: ["undefined"] }),
      ),
    ).toThrow(/undefined/);
  });

  it('rejects "res", a const the token exchange declares further down the same block', () => {
    expect(() =>
      validateSpec(
        envSpec({
          vars: ["ZZBIND_ID", "ZZBIND_SECRET"],
          local: "v",
          auth: "client-credentials",
          tokenUrl: "https://api.zzbind.test/oauth/token",
          credentialsIn: "body",
          bindings: ["res", "secret"],
        }),
      ),
    ).toThrow(/"res"/);
  });

  it('accepts "u", which four fixtures use and a shared-map check would reject', () => {
    // grafana, sentry, zzscratch and zzstandalonehand all write bindings: ["u"], and "u" is on
    // RESERVED_IDENTIFIERS for the conditional-query branch's URL const. Two of the four are
    // byte-locked. Checking `bindings` against `seen` — the obvious fix — breaks all four.
    expect(() =>
      validateSpec(
        envSpec({
          vars: ["ZZBIND_URL"],
          local: "v",
          required: true,
          transform: "stripTrailingSlash",
          bindings: ["u"],
        }),
      ),
    ).not.toThrow();
  });

  it('accepts "token" on a BASIC entry, which is what zendesk writes', () => {
    // Nothing named `token` is emitted anywhere in renderBasic's output. `token` is reserved at
    // module scope for the client-credentials branch, which this entry is not.
    expect(() =>
      validateSpec(
        envSpec({
          vars: ["ZZBIND_EMAIL", "ZZBIND_TOKEN"],
          local: "v",
          auth: "basic",
          bindings: ["email", "token"],
        }),
      ),
    ).not.toThrow();
  });

  it('accepts "token" on the client-credentials entry too, and states why', () => {
    // `renderTokenFunction` names the enclosing function `token`, and that function's body never
    // calls it — only the wrapper accessor beneath it does, from another scope. Compiled clean
    // under tsc --strict. Refusing it would need a reason that is not true; the reproduction that
    // named it, ["token", "cachedToken"], fails on the second name.
    expect(() =>
      validateSpec(
        envSpec({
          vars: ["ZZBIND_ID", "ZZBIND_SECRET"],
          local: "v",
          auth: "client-credentials",
          tokenUrl: "https://api.zzbind.test/oauth/token",
          credentialsIn: "body",
          bindings: ["token", "secret"],
        }),
      ),
    ).not.toThrow();
  });

  it('rejects "encodeBasicAuthHeader" for credentialsIn "basic" and accepts it for "body"', () => {
    // The rule is entry-scoped down to `credentialsIn`. The basic form splices the binding into
    // `Authorization: encodeBasicAuthHeader(id, secret)`; the body form puts the credentials in
    // the form body and emits no call at all, so there is nothing there to shadow.
    const cc = (credentialsIn: string, bindings: string[]) =>
      envSpec({
        vars: ["ZZBIND_ID", "ZZBIND_SECRET"],
        local: "v",
        auth: "client-credentials",
        tokenUrl: "https://api.zzbind.test/oauth/token",
        credentialsIn,
        bindings,
      });
    expect(() => validateSpec(cc("basic", ["encodeBasicAuthHeader", "secret"]))).toThrow(
      /encodeBasicAuthHeader/,
    );
    expect(() => validateSpec(cc("body", ["encodeBasicAuthHeader", "secret"]))).not.toThrow();
  });
});

/**
 * An env accessor nothing calls. nimbus-mcp-servers' lint (`noUnusedVariables`) and typecheck
 * (TS6133) both refuse the uncalled function the emitter would declare, so the spec is refused
 * first, naming the accessor. Found by `bun run acceptance` on the zzauth fixture.
 */
describe("an env accessor nothing calls", () => {
  const base = {
    name: "zzunused",
    displayName: "ZZ Unused",
    description: "d.",
    serviceLabel: "ZZ Unused",
    style: "hand-rolled",
    fetchHelper: { local: "zzGet", base: "https://api.zzunused.test", headers: "authHeaders" },
    tools: [{ name: "zzunused_item_list", description: "d.", path: "/v1/items" }],
  };
  const auth = { vars: ["ZZUNUSED_TOKEN"], local: "authHeaders", bindings: ["t"], auth: "bearer" };
  const spare = { vars: ["ZZUNUSED_KEY"], local: "basicHeaders", bindings: ["k"], auth: "basic" };

  it("is refused, naming the accessor and its variable", () => {
    const s = parseSpec({ ...base, env: [auth, spare] });
    expect(() => validateSpec(s)).toThrow(/"basicHeaders" \(for ZZUNUSED_KEY\) is never called/);
  });

  it("is refused when only the fetch helper names it and every tool is a stub", () => {
    // No helper is emitted for an all-stub spec (src/emit/server/fetch-helper.ts), so
    // fetchHelper.headers and a ${env.X} in its base or inline headers call nothing.
    const tools = [{ name: "zzunused_item_list", description: "d.", impl: "stub" }];
    expect(() => validateSpec(parseSpec({ ...base, env: [auth], tools }))).toThrow(
      /"authHeaders" \(for ZZUNUSED_TOKEN\) is never called/,
    );
    const inline = {
      local: "zzGet",
      base: "https://${env.authHeaders}",
      inlineHeaders: { "X-Key": "${env.authHeaders}" },
    };
    expect(() =>
      validateSpec(parseSpec({ ...base, env: [auth], tools, fetchHelper: inline })),
    ).toThrow(/"authHeaders" \(for ZZUNUSED_TOKEN\) is never called/);
  });

  it("is accepted once a tool path calls it", () => {
    const tools = [
      { name: "zzunused_item_list", description: "d.", path: "/v1/${env.basicHeaders}" },
    ];
    expect(() => validateSpec(parseSpec({ ...base, env: [auth, spare], tools }))).not.toThrow();
  });

  it("is accepted when the fetch helper's base or an inline header calls it", () => {
    const viaBase = { ...base.fetchHelper, base: "https://${env.basicHeaders}" };
    expect(() =>
      validateSpec(parseSpec({ ...base, env: [auth, spare], fetchHelper: viaBase })),
    ).not.toThrow();
    const inline = {
      local: "zzGet",
      base: "https://api.zzunused.test",
      inlineHeaders: { Authorization: "${env.authHeaders}", "X-Key": "${env.basicHeaders}" },
    };
    expect(() =>
      validateSpec(parseSpec({ ...base, env: [auth, spare], fetchHelper: inline })),
    ).not.toThrow();
  });

  it("is accepted when a guard path or a before-state path is the only caller", () => {
    const guarded = {
      name: "zzunused_item_list",
      description: "d.",
      args: { q: { type: "string", optional: true } },
      path: "/v1/items",
      pathWhen: [{ absent: "q", path: "/v1/${env.basicHeaders}" }],
    };
    expect(() =>
      validateSpec(parseSpec({ ...base, env: [auth, spare], tools: [guarded] })),
    ).not.toThrow();
  });
});

/**
 * The rule above names the callers from the SPEC. This checks it against the emitter: in every
 * fixture's emitted source, each non-rest-kit accessor appears more than once — declared, and
 * called. If the emitter gained a caller the rule does not know, a valid spec would be refused;
 * if the rule credited a caller the emitter does not write, an uncalled function would slip by.
 */
describe("the unused-accessor rule agrees with the emitter", () => {
  const dir = join(import.meta.dir, "..", "..", "fixtures");
  const fixtures = readdirSync(dir).filter((f) => f.endsWith(".spec.json"));

  it("finds fixtures with accessors at all", () => {
    expect(fixtures.length).toBeGreaterThan(20);
  });

  for (const f of fixtures) {
    it(`${f}: every accessor is called in the emitted source`, () => {
      const spec = parseSpec(JSON.parse(readFileSync(join(dir, f), "utf8")));
      if (spec.style === "rest-kit") return;
      const src = generate(spec)
        .filter((g) => g.path.at(-1)?.endsWith(".ts"))
        .map((g) => g.content)
        .join("\n");
      // The entry a shared-client config hands to `envAuthHeaders` is no accessor at all.
      const inline = authHeadersEntry(spec, usesJsonApiKit(spec));
      const uncalled = spec.env
        .filter((e) => e !== inline)
        .map((e) => e.local)
        .filter((l) => src.split(/[^A-Za-z0-9_$]+/).filter((w) => w === l).length < 2);
      expect(uncalled).toEqual([]);
    });
  }
});
