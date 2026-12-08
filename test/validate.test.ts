import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { generate } from "../src/emit/index.ts";
import { authHeadersEntry, parseSpec, usesJsonApiKit } from "../src/spec.ts";
import { validateSpec } from "../src/validate.ts";

function specWith(over: Record<string, unknown>) {
  return parseSpec({
    name: "sentry",
    displayName: "Sentry",
    description: "Sentry connector.",
    serviceLabel: "Sentry",
    style: "hand-rolled",
    env: [{ vars: ["SENTRY_ORG_SLUG"], local: "org", bindings: ["o"], required: true }],
    fetchHelper: { local: "sentryGet", base: "${env.org}", headers: "headers" },
    // One fetching tool, so the fetch helper is emitted and the accessors its base and headers
    // name are called (src/validate.ts refuses an accessor nothing calls).
    tools: [{ name: "sentry_issue_list", description: "List issues.", path: "/issues/" }],
    ...over,
  });
}

function restKitSpecWith(over: Record<string, unknown>) {
  return parseSpec({
    name: "discord",
    title: "Discord",
    displayName: "Discord",
    description: "Discord connector.",
    serviceLabel: "Discord",
    style: "rest-kit",
    env: [
      // Not "token": that is now a reserved emitter identifier — the client-credentials
      // branch emits `token()` at module scope.
      {
        vars: ["DISCORD_TOKEN"],
        local: "tokenHeaders",
        bindings: ["t"],
        required: true,
        auth: "bearer",
      },
    ],
    fetchHelper: { local: "discordGet", base: "https://discord.com/api/v10" },
    tools: [],
    ...over,
  });
}

describe("validateSpec", () => {
  it("accepts a spec with no collisions", () => {
    expect(() => validateSpec(specWith({}))).not.toThrow();
  });

  it("rejects a hoisted arg local that shadows an env accessor", () => {
    const s = specWith({
      tools: [
        {
          name: "sentry_issue_list",
          description: "List issues.",
          args: { limit: { type: "number", optional: true, default: 20, local: "org" } },
          path: "/projects/${env.org}/issues/",
        },
      ],
    });
    expect(() => validateSpec(s)).toThrow(/org/);
  });

  describe("hoisted argument locals are scoped to their own tool", () => {
    // renderHoists declares each one inside its own tool's handler, so two tools sharing a name
    // can never collide — but every module-scope name is still visible from inside a handler.
    const pageSize = { type: "number", optional: true, default: 50 };

    it("lets two tools hoist the same name", () => {
      const s = specWith({
        tools: [
          { name: "sentry_a", description: "A.", args: { pageSize }, path: "/a/" },
          { name: "sentry_b", description: "B.", args: { pageSize }, path: "/b/" },
        ],
      });
      expect(() => validateSpec(s)).not.toThrow();
      // And the generated package typechecks that way: emit both targets without a throw here,
      // with test/emit/emitted-typecheck.test.ts covering the compile of the shape itself.
      expect(() => generate(s)).not.toThrow();
    });

    it("still rejects two args of ONE tool hoisting the same name", () => {
      const s = specWith({
        tools: [
          {
            name: "sentry_a",
            description: "A.",
            args: { pageSize, limit: { ...pageSize, local: "pageSize" } },
            path: "/a/",
          },
        ],
      });
      expect(() => validateSpec(s)).toThrow(/Identifier collision: "pageSize"/);
    });

    it("still rejects a hoisted name that shadows a LATER tool's filter export", () => {
      // The filter export is an import at module scope, visible inside the earlier tool's handler
      // — so module-scope claims must all land before any tool's hoists are checked.
      const s = parseSpec({
        name: "mercury",
        title: "Mercury",
        displayName: "Mercury",
        description: "d.",
        serviceLabel: "Mercury",
        style: "read-only-kit",
        fetchHelper: { local: "mercuryGet", base: "https://api.mercury.com", inlineHeaders: {} },
        tools: [
          {
            name: "a",
            description: "A.",
            args: { pageSize: { ...pageSize, local: "itemFilter" } },
            path: "/v1/a",
          },
          {
            name: "s",
            description: "S.",
            impl: "search",
            path: "/v1/x",
            filter: { export: "itemFilter", fields: ["id"] },
          },
        ],
      });
      expect(() => validateSpec(s)).toThrow(/Identifier collision: "itemFilter"/);
    });

    // The shared JSON client's query run declares `const search` and, all-guarded, `const qs` in
    // the same handler block as the hoists (src/emit/server/query.ts's `renderSearchRun`).
    // test/emitted-globals.test.ts cannot pin these: it sees only FREE identifiers, and both are
    // declared in the module it parses.
    it.each(["search", "qs"])("rejects a hoisted argument named %s", (name) => {
      const s = specWith({
        tools: [
          {
            name: "sentry_a",
            description: "A.",
            args: { [name]: { type: "string", optional: true, default: "x" } },
            path: "/a/",
            query: [{ name: "q", arg: name }],
          },
        ],
      });
      expect(() => validateSpec(s)).toThrow(new RegExp(`"${name}".*reserved|reserved.*"${name}"`));
    });
  });

  it("rejects two env accessors with the same local", () => {
    const s = specWith({
      env: [
        { vars: ["A"], local: "dup", bindings: ["a"], required: true },
        { vars: ["B"], local: "dup", bindings: ["b"], required: true },
      ],
    });
    expect(() => validateSpec(s)).toThrow(/dup/);
  });

  it("rejects an env local colliding with a reserved emitter name", () => {
    const s = specWith({ env: [{ vars: ["A"], local: "reg", bindings: ["a"], required: true }] });
    expect(() => validateSpec(s)).toThrow(/reg/);
  });

  it("rejects a fetchHelper local colliding with an env local", () => {
    const s = specWith({ fetchHelper: { local: "org", base: "https://x", headers: "headers" } });
    expect(() => validateSpec(s)).toThrow(/org/);
  });

  // src/tools.ts declares both at module scope on the servers target, so a spec identifier of
  // either name is a duplicate declaration there.
  it("rejects a fetchHelper local colliding with the register function", () => {
    const s = specWith({
      fetchHelper: { local: "registerSentryTools", base: "https://x", headers: "headers" },
    });
    expect(() => validateSpec(s)).toThrow(/registerSentryTools/);
  });

  it("rejects a base const colliding with the tool-names const", () => {
    const s = specWith({
      fetchHelper: {
        local: "sentryGet",
        base: "https://x",
        headers: "headers",
        baseConst: "SENTRY_TOOL_NAMES",
      },
    });
    expect(() => validateSpec(s)).toThrow(/SENTRY_TOOL_NAMES/);
  });

  it("rejects duplicate tool names", () => {
    const t = { name: "dup_tool", description: "d.", path: "/a" };
    expect(() => validateSpec(specWith({ tools: [t, t] }))).toThrow(/dup_tool/);
  });

  it("rejects a rest-kit spec whose env local collides with the registrar name", () => {
    const s = restKitSpecWith({
      title: "Foo",
      env: [{ vars: ["A"], local: "registerFooTool", bindings: ["a"], auth: "bearer" }],
    });
    expect(() => validateSpec(s)).toThrow(/registerFooTool/);
  });

  it("accepts a hand-rolled spec whose env local matches what rest-kit would claim", () => {
    const s = specWith({
      title: "Foo",
      style: "hand-rolled",
      env: [{ vars: ["A"], local: "registerFooTool", bindings: ["a"], required: true }],
      // A base of its own, because this case renames the ONLY env local away from `org` and
      // `specWith`'s default base is "${env.org}". Before the fetch-helper reference check
      // existed, that mismatch was accepted and this spec quietly described a connector whose
      // generated source called an undeclared `org()`. The subject here is the registrar-name
      // collision, so the base is made irrelevant to it rather than the new rule loosened.
      // `headers` names the one accessor, which every non-rest-kit accessor must have a caller.
      fetchHelper: { local: "sentryGet", base: "https://example.test", headers: "registerFooTool" },
    });
    expect(() => validateSpec(s)).not.toThrow();
  });

  // F2: tool path placeholders must resolve against the spec that declared them.
  it("rejects a rest-kit tool path referencing ${env.X} — rest-kit emits no env accessors", () => {
    const s = restKitSpecWith({
      tools: [
        {
          name: "discord_guild_list",
          description: "d.",
          path: "/guilds/${env.anything}",
        },
      ],
    });
    expect(() => validateSpec(s)).toThrow(/env accessors/);
  });

  it("rejects a hand-rolled tool path referencing an env local the spec never declares", () => {
    const s = specWith({
      tools: [
        {
          name: "sentry_issue_list",
          description: "d.",
          path: "/projects/${env.nosuch}/issues/",
        },
      ],
    });
    expect(() => validateSpec(s)).toThrow(/nosuch/);
  });

  it("rejects a tool path referencing an arg the tool never declares", () => {
    const s = specWith({
      tools: [
        {
          name: "sentry_issue_list",
          description: "d.",
          path: "/projects/${env.org}/${arg.typo}/issues/",
        },
      ],
    });
    expect(() => validateSpec(s)).toThrow(/typo/);
  });

  it("accepts a hand-rolled tool path whose env and arg references both resolve", () => {
    const s = specWith({
      tools: [
        {
          name: "sentry_issue_list",
          description: "d.",
          args: { projectSlug: { type: "string" } },
          path: "/projects/${env.org}/${arg.projectSlug}/issues/",
        },
      ],
    });
    expect(() => validateSpec(s)).not.toThrow();
  });

  // Issue #39: validateEnvSegment has asked this of tool paths since Stage A, and the fetch
  // helper was never asked. `resolveEnvRefs` rewrites `${env.X}` to `${X()}` without checking
  // that X exists, so an unresolved reference reached the generated package and failed its `tsc`.
  it("rejects a fetchHelper.base referencing an env local the spec never declares", () => {
    const s = specWith({
      fetchHelper: { local: "sentryGet", base: "https://${env.nosuch}", headers: "headers" },
    });
    expect(() => validateSpec(s)).toThrow(/base references "\$\{env\.nosuch\}"/);
  });

  it("rejects an inline header referencing an env local the spec never declares", () => {
    const s = specWith({
      fetchHelper: {
        local: "sentryGet",
        base: "https://example.test",
        inlineHeaders: { "X-Api-Key": "${env.nosuch}" },
      },
    });
    expect(() => validateSpec(s)).toThrow(/Inline header "X-Api-Key" references/);
  });

  it("names the declared locals, so the message says what could have been meant", () => {
    // The failure mode this guards is a typo, where the fix is almost always one of the names
    // already in the spec. A message that only repeats the bad name makes the author go looking.
    const s = specWith({
      fetchHelper: { local: "sentryGet", base: "https://${env.ogr}", headers: "headers" },
    });
    expect(() => validateSpec(s)).toThrow(/declared: "org"/);
  });

  it("accepts declared env references in the base and in a whole-value inline header", () => {
    const s = specWith({
      fetchHelper: {
        local: "sentryGet",
        base: "https://${env.org}/api",
        inlineHeaders: { "X-Org": "${env.org}", Accept: "application/json" },
      },
    });
    expect(() => validateSpec(s)).not.toThrow();
  });

  it("leaves the mixed-value rule to parseSpec rather than restating it", () => {
    // The layering, pinned: a value that mixes text with a reference is refused by
    // FetchHelperSchema's superRefine (via isEnvRefHeaderValue, the emitter's own predicate),
    // one layer BEFORE validateSpec runs. This test exists so that a future reader who adds a
    // second check here sees it already has an owner — and so that removing the schema rule
    // fails a test that names it, rather than silently moving the rejection.
    expect(() =>
      specWith({
        fetchHelper: {
          local: "sentryGet",
          base: "https://example.test",
          inlineHeaders: { Authorization: "Token ${env.org}" },
        },
      }),
    ).toThrow(/mixes text with an interpolation/);
  });

  it("accepts a rest-kit tool path whose arg references resolve and has no env reference", () => {
    const s = restKitSpecWith({
      tools: [
        {
          name: "discord_channel_list",
          description: "d.",
          args: { guildId: { type: "string" } },
          path: "/guilds/${arg.guildId|enc}/channels",
        },
      ],
    });
    expect(() => validateSpec(s)).not.toThrow();
  });

  // F7: |bool is restricted to boolean-typed args.
  it("rejects a |bool placeholder applied to a non-boolean arg", () => {
    const s = specWith({
      tools: [
        {
          name: "sentry_issue_list",
          description: "d.",
          args: { projectSlug: { type: "string" } },
          path: "/projects/${env.org}/issues/?flag=${arg.projectSlug|bool}",
        },
      ],
    });
    expect(() => validateSpec(s)).toThrow(/"projectSlug".*boolean/s);
  });

  it("accepts a |bool placeholder applied to a boolean arg", () => {
    const s = specWith({
      tools: [
        {
          name: "sentry_issue_list",
          description: "d.",
          args: { onlyOpen: { type: "boolean", optional: true } },
          path: "/projects/${env.org}/issues/?open=${arg.onlyOpen|bool}",
        },
      ],
    });
    expect(() => validateSpec(s)).not.toThrow();
  });

  /**
   * A `pathWhen` guard's `path` is the same path DSL in a second position, and
   * src/emit/server/tools-hand.ts renders it the same way — so every check `tools[].path` gets
   * must reach it too. These live here, not in test/spec.test.ts, because the placeholder rules
   * are `validateSpec`'s (they need the tool's args and the spec's env locals, which a zod
   * refinement on one guard cannot see); a test calling only `parseSpec` passes either way.
   *
   * Every guard below is otherwise legal — same tool, same args, only the guard path varies —
   * so the rejection asserted is the one named. In particular no guard interpolates the arg it
   * tests: that shape is already refused by ConnectorSpecSchema, which would make these pass
   * while proving nothing about the placeholder checks.
   */
  describe("a pathWhen guard's path is checked like any other tool path", () => {
    const withGuardPath = (guardPath: string, args: Record<string, unknown>) =>
      specWith({
        tools: [
          {
            name: "sentry_issue_list",
            description: "d.",
            args: { projectSlug: { type: "string", optional: true }, ...args },
            path: "/projects/${env.org}/${arg.projectSlug|enc}/issues/",
            pathWhen: [{ absent: "projectSlug", path: guardPath }],
          },
        ],
      });

    it("accepts a guard path whose placeholders all resolve", () => {
      expect(() =>
        validateSpec(withGuardPath("/organizations/${env.org}/issues/", {})),
      ).not.toThrow();
    });

    // Emitted as `encodeURIComponent(p.nosuch)` — TS2339 in the generated package.
    it("rejects a guard path referencing an undeclared arg", () => {
      const s = withGuardPath("/organizations/${env.org}/${arg.nosuch|enc}", {});
      expect(() => validateSpec(s)).toThrow(/declares no arg named "nosuch"/);
    });

    // Emitted as a call to an accessor no env entry declares — TS2304.
    it("rejects a guard path referencing an undeclared env local", () => {
      const s = withGuardPath("/organizations/${env.nosuch}/issues/", {});
      expect(() => validateSpec(s)).toThrow(/no env entry has local "nosuch"/);
    });

    // The silent one: |bool on a non-boolean arg falls back to a raw reference, so the package
    // compiles and requests the wrong URL. Nothing downstream reports it.
    it("rejects a |bool guard placeholder applied to a non-boolean arg", () => {
      const s = withGuardPath("/organizations/${env.org}/issues/${arg.flag|bool}", {
        flag: { type: "string" },
      });
      expect(() => validateSpec(s)).toThrow(/"flag".*boolean/s);
    });
  });

  it("rejects an env local colliding with the reserved global `fetch` (F6)", () => {
    const s = specWith({ env: [{ vars: ["A"], local: "fetch", bindings: ["a"], required: true }] });
    expect(() => validateSpec(s)).toThrow(/fetch/);
  });

  /**
   * Final fix wave, MINOR 1. Stage C introduced three module-scope names — `token`,
   * `cachedToken` and `<fetchHelper.local>Send` — and registered none of them, so a spec
   * could name an env accessor after one and emit two declarations of it.
   */
  describe("Stage C's emitted module-scope names are reserved", () => {
    for (const name of ["token", "cachedToken", "encodeBasicAuthHeader", "URLSearchParams"]) {
      it(`rejects an env local named "${name}"`, () => {
        const s = specWith({
          env: [{ vars: ["A"], local: name, bindings: ["a"], required: true }],
        });
        expect(() => validateSpec(s)).toThrow(new RegExp(`"${name}"`));
      });
    }

    it("rejects an env local colliding with the write helper's derived name", () => {
      // The write helper is `<fetchHelper.local>Send`, so "sentryGetSend" is taken by
      // fetchHelper.local "sentryGet" even though no spec field spells it out.
      const s = specWith({
        env: [{ vars: ["A"], local: "sentryGetSend", bindings: ["a"], required: true }],
      });
      expect(() => validateSpec(s)).toThrow(/sentryGetSend/);
    });

    it("rejects a hoisted arg local colliding with the write helper's derived name", () => {
      const s = specWith({
        tools: [
          {
            name: "sentry_issue_list",
            description: "d.",
            args: {
              limit: { type: "number", optional: true, default: 20, local: "sentryGetSend" },
            },
            path: "/issues/?limit=${arg.limit|num}",
          },
        ],
      });
      expect(() => validateSpec(s)).toThrow(/sentryGetSend/);
    });
  });

  it("correctly strips non-alphanumerics from title in registrar name", () => {
    const s = restKitSpecWith({
      title: "Google Meet",
      env: [{ vars: ["A"], local: "registerGoogleMeetTool", bindings: ["a"], auth: "bearer" }],
    });
    expect(() => validateSpec(s)).toThrow(/registerGoogleMeetTool/);
  });
});

describe("validateSpec, identifiers the new Stage D conventions introduce", () => {
  it("rejects a base const that collides with an env accessor", () => {
    expect(() =>
      validateSpec(
        specWith({
          fetchHelper: {
            local: "sentryGet",
            base: "https://sentry.io",
            baseConst: "org",
            headers: "org",
          },
        }),
      ),
    ).toThrow(/Identifier collision: "org"/);
  });

  it("rejects a raw-token accessor that collides with the fetch helper", () => {
    expect(() =>
      validateSpec(
        specWith({
          env: [
            {
              vars: ["SENTRY_AUTH_TOKEN"],
              local: "authHeader",
              tokenLocal: "sentryGet",
              bindings: ["t"],
              auth: "bearer",
            },
          ],
          fetchHelper: { local: "sentryGet", base: "https://sentry.io", headers: "authHeader" },
        }),
      ),
    ).toThrow(/Identifier collision: "sentryGet"/);
  });

  // Stage D added module-scope declarations that nothing claimed. Each of these is a name the
  // emitter itself declares or binds in src/server.ts, so a spec reusing one emits two
  // declarations of it and the collision surfaces only at the generated package's own tsc —
  // which is precisely what this list exists to pull forward to parse time.
  describe("Stage D reserved identifiers", () => {
    for (const name of [
      "runReadOnlyMcpConnector",
      "ZodToolRegistrar",
      "searchToolInputSchema",
      "matchesResult",
      "McpListResult",
      "ZodObjectSchema",
      "SearchMatchOptions",
      "root",
    ]) {
      it(`rejects an env local named ${name}`, () => {
        expect(() =>
          validateSpec(
            specWith({
              env: [{ vars: ["SENTRY_TOKEN"], local: name, bindings: ["t"], auth: "bearer" }],
            }),
          ),
        ).toThrow(new RegExp(`Identifier collision: "${name}"`));
      });
    }
  });

  it("accepts the mercury shape, where the two names differ", () => {
    expect(() =>
      validateSpec(
        specWith({
          env: [
            {
              vars: ["MERCURY_TOKEN"],
              local: "authHeader",
              tokenLocal: "apiToken",
              bindings: ["t"],
              auth: "bearer",
            },
          ],
          fetchHelper: {
            local: "mercuryGet",
            base: "https://api.mercury.com",
            baseConst: "BASE",
            headers: "authHeader",
          },
        }),
      ),
    ).not.toThrow();
  });

  // The brief's spec for this pair used a bare `parseSpec(...)` and omitted
  // fetchHelper.headers/.inlineHeaders. Neither works as written: parseSpec() alone never
  // calls validateSpec — only generate() does (src/emit/index.ts:37) — so the collision this
  // test exists to catch would never surface; and style "read-only-kit" is a hand-style per
  // isHandStyle(), which requires exactly one of fetchHelper.headers/.inlineHeaders at the
  // schema level, so the spec would fail to parse for an unrelated reason first. Fixed by
  // wrapping in validateSpec(parseSpec(...)) — the pattern every other test in this file
  // uses via specWith() — and adding inlineHeaders so the spec parses.
  it("rejects a filter export that collides with the fetch helper", () => {
    expect(() =>
      validateSpec(
        parseSpec({
          name: "mercury",
          title: "Mercury",
          displayName: "Mercury",
          description: "d.",
          serviceLabel: "Mercury",
          style: "read-only-kit",
          fetchHelper: {
            local: "mercuryGet",
            base: "https://api.mercury.com",
            inlineHeaders: {},
          },
          tools: [
            {
              name: "s",
              description: "S.",
              impl: "search",
              path: "/v1/x",
              filter: { export: "mercuryGet", fields: ["id"] },
            },
          ],
        }),
      ),
    ).toThrow(/mercuryGet/);
  });

  it.each([
    "fieldsOf",
    "stringField",
    "nestedString",
    "tagText",
    "tagNamesFromObjects",
    "asObjectish",
    "makeQueryFilter",
    "fieldsFromKeys",
  ])("reserves %s against a filter export", (name) => {
    expect(() =>
      validateSpec(
        parseSpec({
          name: "mercury",
          title: "Mercury",
          displayName: "Mercury",
          description: "d.",
          serviceLabel: "Mercury",
          style: "read-only-kit",
          fetchHelper: {
            local: "mercuryGet",
            base: "https://api.mercury.com",
            inlineHeaders: {},
          },
          tools: [
            {
              name: "s",
              description: "S.",
              impl: "search",
              path: "/v1/x",
              filter: { export: name, fields: ["id"] },
            },
          ],
        }),
      ),
    ).toThrow(/reserved/);
  });

  it.each(["u", "URL", "url"])("reserves %s against a fetch helper local", (name) => {
    expect(() =>
      validateSpec(
        parseSpec({
          name: "discord",
          title: "Discord",
          displayName: "Discord",
          description: "d.",
          serviceLabel: "Discord",
          style: "read-only-kit",
          fetchHelper: {
            local: name,
            base: "https://discord.com/api/v10",
            inlineHeaders: {},
          },
          tools: [{ name: "t", description: "T.", path: "/x" }],
        }),
      ),
    ).toThrow(/reserved/);
  });

  /**
   * Task 4 fix round 2: "url" is emitted at function scope by the query branch's absolute-URL
   * passthrough in ALL THREE fetch-helper shapes (rest-kit unconditionally, hand-rolled/
   * read-only-kit's read and write helpers whenever a query tool exists), not only as a
   * fetch helper's own `local`. Pins the two exact collision shapes the reviewer reproduced
   * by hand — an env accessor and a baseConst, not the fetch helper's own name.
   */
  it("rejects an env accessor local named url — the same shape as fetchHelper.local, a different field", () => {
    expect(() =>
      validateSpec(
        parseSpec({
          name: "discord",
          title: "Discord",
          displayName: "Discord",
          description: "d.",
          serviceLabel: "Discord",
          style: "read-only-kit",
          env: [{ vars: ["D_TOKEN"], local: "url", auth: "bearer" }],
          fetchHelper: {
            local: "discordGet",
            base: "https://discord.com/api/v10",
            headers: "url",
          },
          tools: [
            {
              name: "t",
              description: "T.",
              path: "/x",
              args: { q: { type: "string" } },
              query: [{ name: "q", arg: "q" }],
            },
          ],
        }),
      ),
    ).toThrow(/reserved/);
  });

  it("rejects a baseConst named url", () => {
    expect(() =>
      validateSpec(
        parseSpec({
          name: "discord",
          title: "Discord",
          displayName: "Discord",
          description: "d.",
          serviceLabel: "Discord",
          style: "read-only-kit",
          fetchHelper: {
            local: "discordGet",
            base: "https://discord.com/api/v10",
            baseConst: "url",
            inlineHeaders: {},
          },
          tools: [
            {
              name: "t",
              description: "T.",
              path: "/x",
              args: { q: { type: "string" } },
              query: [{ name: "q", arg: "q" }],
            },
          ],
        }),
      ),
    ).toThrow(/reserved/);
  });
});

/**
 * Fix round 1, CRITICAL 1: extractorFilter hardcodes "function fieldsOf", and
 * emitSearchFilter maps it over every tool taking the extractor branch — a connector with two
 * such tools emits two `function fieldsOf(...)` declarations in one module (TS2393, and the
 * second silently wins for both makeQueryFilter calls, since both hoist). Rejected at
 * validateSpec rather than resolved with a spec field to name the extractor or an
 * auto-suffix — see the ruling in src/validate.ts.
 */
describe("at most one extractor-branch search filter per connector", () => {
  function specWithFilters(filters: Record<string, unknown>[]) {
    return parseSpec({
      name: "mercury",
      title: "Mercury",
      displayName: "Mercury",
      description: "d.",
      serviceLabel: "Mercury",
      style: "read-only-kit",
      fetchHelper: {
        local: "mercuryGet",
        base: "https://api.mercury.com",
        inlineHeaders: {},
      },
      tools: filters.map((filter, i) => ({
        name: `s_${i}`,
        description: "S.",
        impl: "search",
        path: `/v1/x${i}`,
        filter,
      })),
    });
  }

  it("rejects two tools that both need the fieldsOf extractor, naming both", () => {
    const spec = specWithFilters([
      { export: "filterA", fields: ["id", { path: ["spec", "source"] }] },
      { export: "filterB", fields: ["name", { tags: "objects" }] },
    ]);
    expect(() => validateSpec(spec)).toThrow(/"s_0"/);
    expect(() => validateSpec(spec)).toThrow(/"s_1"/);
    expect(() => validateSpec(spec)).toThrow(/at most one/);
  });

  it("accepts one extractor-branch tool alongside a keyed tool", () => {
    const spec = specWithFilters([
      { export: "filterA", fields: ["id", { path: ["spec", "source"] }] },
      { export: "filterB", fields: ["id", "name"] },
    ]);
    expect(() => validateSpec(spec)).not.toThrow();
  });

  it("accepts two keyed tools — neither takes the extractor branch", () => {
    const spec = specWithFilters([
      { export: "filterA", fields: ["id"] },
      { export: "filterB", fields: ["name"], tags: true },
    ]);
    expect(() => validateSpec(spec)).not.toThrow();
  });

  it("accepts a single extractor-branch tool", () => {
    const spec = specWithFilters([
      { export: "filterA", fields: ["id", { path: ["spec", "source"] }] },
    ]);
    expect(() => validateSpec(spec)).not.toThrow();
  });
});

/**
 * `rows` names a const the search handler declares, and it was the one field that could collide
 * with `root` and `p` — both already on RESERVED_IDENTIFIERS, `root`'s entry citing this exact
 * emitter — while never being checked against the list.
 */
describe('a search tool\'s "rows"', () => {
  function searchSpec(rows: string, over: Record<string, unknown> = {}) {
    return parseSpec({
      name: "zzrows",
      displayName: "ZZ Rows",
      description: "d.",
      serviceLabel: "ZZ Rows",
      style: "read-only-kit",
      env: [{ vars: ["ZZROWS_TOKEN"], local: "headers", auth: "bearer" }],
      fetchHelper: { local: "zzGet", base: "https://api.zzrows.test", headers: "headers" },
      tools: [
        {
          name: "zz_search",
          description: "S.",
          impl: "search",
          path: "/v1/items",
          rows,
          filter: { export: "zzFilter", fields: ["id"] },
        },
      ],
      ...over,
    });
  }

  it('rejects "root", which the handler already declares one line above', () => {
    // Reproduced before this check existed: `const root = await zzGet("/v1/items");` followed by
    // `const root = (root as { root?: unknown[] } | null)?.root;` — a duplicate `const` in one
    // block that Biome formatted without complaint.
    expect(() => validateSpec(searchSpec("root"))).toThrow(/"root"[\s\S]*reserved/);
  });

  it('rejects "p", the handler parameter', () => {
    expect(() => validateSpec(searchSpec("p"))).toThrow(/"p"[\s\S]*reserved/);
  });

  it("rejects the fetch helper's own name, which the declaration would shadow", () => {
    expect(() => validateSpec(searchSpec("zzGet"))).toThrow(/zzGet/);
  });

  it("accepts an ordinary envelope key", () => {
    expect(() => validateSpec(searchSpec("items"))).not.toThrow();
  });

  it("lets two search tools use the SAME rows name, since each is function-scoped", () => {
    // fixtures/zzextract.spec.json does exactly this. Claiming `rows` in the shared map — the
    // obvious fix, and the one the review suggested — would reject that fixture.
    const spec = parseSpec({
      name: "zzrows",
      displayName: "ZZ Rows",
      description: "d.",
      serviceLabel: "ZZ Rows",
      style: "read-only-kit",
      env: [{ vars: ["ZZROWS_TOKEN"], local: "headers", auth: "bearer" }],
      fetchHelper: { local: "zzGet", base: "https://api.zzrows.test", headers: "headers" },
      tools: [0, 1].map((i) => ({
        name: `zz_search_${i}`,
        description: "S.",
        impl: "search",
        path: `/v1/items${i}`,
        rows: "items",
        filter: { export: `zzFilter${i}`, fields: ["id"] },
      })),
    });
    expect(() => validateSpec(spec)).not.toThrow();
  });
});

/**
 * Four emitted names are built by wrapping the stripped title, and ONE of them — the
 * `export type <X>SearchMatchOptions` alias — puts it at the start of an identifier. That
 * position is the whole reason for the rule; the other three embed it, where a leading digit is
 * perfectly legal (compiled to confirm: `register1PasswordTool` and its two siblings are valid,
 * `export type 1PasswordSearchMatchOptions` is TS2457).
 */
describe("the identifier derived from title", () => {
  it("accepts a two-word title, which strips to a usable identifier", () => {
    expect(() => validateSpec(specWith({ title: "Google Meet" }))).not.toThrow();
  });

  it("rejects a title starting with a digit, which stripping cannot rescue", () => {
    expect(() => validateSpec(specWith({ title: "1Password" }))).toThrow(/"1Password"/);
  });

  it("names the alias position, which is the one that actually breaks", () => {
    // The rejection is right and the reason given for it was not: the message used to say the
    // stripped title "cannot be part of an emitted identifier", which is false for three of the
    // four names built from it. Pinned so the true reason cannot be traded back for the tidy one.
    expect(() => validateSpec(specWith({ title: "1Password" }))).toThrow(
      /SearchMatchOptions[\s\S]*start of an identifier/,
    );
    expect(() => validateSpec(specWith({ title: "1Password" }))).toThrow(
      /embed it, and a leading digit is legal there/,
    );
  });

  it("rejects a title with no alphanumeric character, which strips to nothing", () => {
    // Emits `export type SearchMatchOptions = SearchMatchOptions;` — a circular alias, TS2456.
    expect(() => validateSpec(specWith({ title: "!!!" }))).toThrow(/""/);
  });

  it("checks the DEFAULTED title too, which is the half a user never writes", () => {
    // parseSpec fills `title` from capitalize(spec.name), so a refine on the optional field
    // would leave this case unchecked. `name` is lower-kebab, so this needs a leading digit.
    expect(() => validateSpec(specWith({ name: "1password", title: undefined }))).toThrow(
      /1password/,
    );
  });
});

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
  const dir = join(import.meta.dir, "..", "fixtures");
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
