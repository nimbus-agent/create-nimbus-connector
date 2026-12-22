/** parseSpec's rules for `auth: client-credentials` env entries. */

import { describe, expect, it } from "bun:test";
import { parseSpec } from "../../src/spec.ts";
import { stageCBase } from "./tool-fields.test.ts";

/**
 * Final fix wave, IMPORTANT 4. These five refines had zero coverage: replacing any of them
 * with `.refine((_e) => true)` left 374 tests passing. Two of them are load-bearing beyond
 * schema tidiness — `renderTokenFunction` (src/emit/server/env.ts) does both `e.credentialsIn!`
 * and `JSON.stringify(e.tokenUrl)`, so without them a spec omitting either emits
 * `const res = await fetch(undefined, {...})`. One test per refine, each written so that
 * only its own refine can produce the asserted message.
 */
const ccEnvSpec = (mutate: (e: Record<string, unknown>) => void) => {
  const e: Record<string, unknown> = {
    vars: ["ZZ_CLIENT_ID", "ZZ_CLIENT_SECRET"],
    local: "headers",
    bindings: ["id", "secret"],
    auth: "client-credentials",
    tokenUrl: "https://api.zz.test/oauth/token",
    credentialsIn: "basic",
  };
  mutate(e);
  return { ...stageCBase, env: [e], tools: [{ name: "zz_a", description: "A.", path: "/a" }] };
};

/** Reduce the entry to a plain single-var bearer, leaving only the field under test behind. */
const asBearer = (e: Record<string, unknown>) => {
  e.auth = "bearer";
  e.vars = ["ZZ_TOKEN"];
  e.bindings = ["t"];
};

describe("client-credentials env validation", () => {
  it("accepts a complete client-credentials entry", () => {
    expect(() => parseSpec(ccEnvSpec(() => {}))).not.toThrow();
  });

  it('requires "tokenUrl" — without it the emitted token exchange is fetch(undefined, ...)', () => {
    expect(() =>
      parseSpec(
        ccEnvSpec((e) => {
          delete e.tokenUrl;
        }),
      ),
    ).toThrow(/"tokenUrl" is required/);
  });

  it('requires "credentialsIn" — env.ts dereferences it with a non-null assertion', () => {
    expect(() =>
      parseSpec(
        ccEnvSpec((e) => {
          delete e.credentialsIn;
        }),
      ),
    ).toThrow(/"credentialsIn" is required/);
  });

  it('rejects "tokenUrl" on a non-client-credentials entry', () => {
    expect(() =>
      parseSpec(
        ccEnvSpec((e) => {
          asBearer(e);
          delete e.credentialsIn;
        }),
      ),
    ).toThrow(/"tokenUrl" is only valid/);
  });

  it('rejects "scope" on a non-client-credentials entry', () => {
    expect(() =>
      parseSpec(
        ccEnvSpec((e) => {
          asBearer(e);
          delete e.tokenUrl;
          delete e.credentialsIn;
          e.scope = "items:read";
        }),
      ),
    ).toThrow(/"scope" is only valid/);
  });

  it('rejects "credentialsIn" on a non-client-credentials entry', () => {
    expect(() =>
      parseSpec(
        ccEnvSpec((e) => {
          asBearer(e);
          delete e.tokenUrl;
        }),
      ),
    ).toThrow(/"credentialsIn" is only valid/);
  });
});

describe("at most one client-credentials env entry", () => {
  const twoCc = {
    ...stageCBase,
    env: [
      {
        vars: ["ZZ_A_ID", "ZZ_A_SECRET"],
        local: "headers",
        bindings: ["aId", "aSecret"],
        auth: "client-credentials",
        tokenUrl: "https://api.zz.test/oauth/a",
        credentialsIn: "basic",
      },
      {
        vars: ["ZZ_B_ID", "ZZ_B_SECRET"],
        local: "otherHeaders",
        bindings: ["bId", "bSecret"],
        auth: "client-credentials",
        tokenUrl: "https://api.zz.test/oauth/b",
        credentialsIn: "body",
      },
    ],
    tools: [{ name: "zz_a", description: "A.", path: "/a" }],
  };

  it("rejects a second entry — both would emit `token` and `cachedToken` at module scope", () => {
    expect(() => parseSpec(twoCc)).toThrow(/at most one env entry with auth: "client-credentials"/);
  });

  it("accepts one client-credentials entry alongside other auth kinds", () => {
    expect(() =>
      parseSpec({
        ...twoCc,
        env: [
          twoCc.env[0]!,
          { vars: ["ZZ_SITE"], local: "siteHost", bindings: ["s"], default: "zz.test" },
        ],
      }),
    ).not.toThrow();
  });
});
