import { describe, expect, it } from "bun:test";
import { generate } from "../src/emit/index.ts";
import { parseSpec } from "../src/spec.ts";
import { validateSpec } from "../src/validate.ts";
import { specWith } from "./validate/spec-with.ts";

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

  it("correctly strips non-alphanumerics from title in registrar name", () => {
    const s = restKitSpecWith({
      title: "Google Meet",
      env: [{ vars: ["A"], local: "registerGoogleMeetTool", bindings: ["a"], auth: "bearer" }],
    });
    expect(() => validateSpec(s)).toThrow(/registerGoogleMeetTool/);
  });
});
