import { describe, expect, it } from "bun:test";
import { renderRestKitTools } from "../../../src/emit/server/tools-rest.ts";
import { parseSpecSansWriteSafety } from "../../support/write-safety.ts";

function restSpec(tools: unknown[]) {
  return parseSpecSansWriteSafety({
    name: "discord",
    title: "Discord",
    displayName: "Discord",
    description: "d.",
    serviceLabel: "Discord",
    style: "rest-kit",
    env: [{ vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" }],
    fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
    tools,
  });
}

const spec = parseSpecSansWriteSafety({
  name: "discord",
  title: "Discord",
  displayName: "Discord",
  description: "d.",
  serviceLabel: "Discord",
  style: "rest-kit",
  env: [{ vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" }],
  fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
  tools: [
    {
      name: "discord_guild_list",
      description: "List guilds the bot is a member of.",
      path: "/users/@me/guilds",
    },
    {
      name: "discord_channel_list",
      description: "List channels in a guild (id, type, name).",
      args: { guildId: { type: "string", min: 1 } },
      path: "/guilds/${arg.guildId|enc}/channels",
    },
  ],
});

const specWithUnusedArgs = parseSpecSansWriteSafety({
  name: "discord",
  title: "Discord",
  displayName: "Discord",
  description: "d.",
  serviceLabel: "Discord",
  style: "rest-kit",
  env: [{ vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" }],
  fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
  tools: [
    {
      name: "discord_unused_args",
      description: "Tool with unused args.",
      args: { unusedArg: { type: "string", min: 1 } },
      path: "/users/@me/guilds",
    },
  ],
});

const specWithStub = parseSpecSansWriteSafety({
  name: "discord",
  title: "Discord",
  displayName: "Discord",
  description: "d.",
  serviceLabel: "Discord",
  style: "rest-kit",
  env: [{ vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" }],
  fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
  tools: [
    {
      name: "discord_stub_tool",
      description: "A stub tool.",
      impl: "stub",
    },
  ],
});

describe("renderRestKitTools", () => {
  it("emits the registrar factory block", () => {
    const out = renderRestKitTools(spec);
    expect(out).toContain("const registerDiscordTool = makeRestToolRegistrar({");
    expect(out).toContain("  registrar: reg,");
    expect(out).toContain('  tokenEnv: "DISCORD_BOT_TOKEN",');
    expect(out).toContain('  serviceLabel: "Discord",');
    expect(out).toContain("  fetch: discordFetch,");
    expect(out).toContain("});");
  });

  it("emits a no-arg tool with an empty lambda", () => {
    expect(renderRestKitTools(spec)).toContain('  () => "/users/@me/guilds",');
  });

  it("emits an arg tool using the parsed parameter", () => {
    expect(renderRestKitTools(spec)).toContain(
      "  (parsed) => `/guilds/${encodeURIComponent(parsed.guildId)}/channels`,",
    );
  });

  it("emits a tool with unused args as a no-arg lambda", () => {
    const out = renderRestKitTools(specWithUnusedArgs);
    expect(out).toContain('  () => "/users/@me/guilds",');
  });

  it("emits a stub tool with an empty lambda", () => {
    const out = renderRestKitTools(specWithStub);
    expect(out).toContain("  () => {");
    expect(out).toContain('    throw new Error("discord_stub_tool is not implemented");');
  });
});

describe("rest-kit writes", () => {
  it("passes method and body as buildInit", () => {
    const out = renderRestKitTools(
      restSpec([
        {
          name: "zz_create",
          description: "C.",
          path: "/i",
          method: "POST",
          effect: "write",
          args: { title: { type: "string" } },
        },
      ]),
    );
    expect(out).toContain('({ method: "POST", body: JSON.stringify({ title: parsed.title }) })');
  });

  it("emits no 5th argument for a GET — read-only rest-kit output must not change", () => {
    const out = renderRestKitTools(restSpec([{ name: "zz_a", description: "A.", path: "/a" }]));
    expect(out).not.toContain("method:");
  });

  // Regression test for a bug the brief's own Step 3 snippet contained: an unconditional
  // `(parsed) => ({ ... })` buildInit arrow declares an unused "parsed" whenever the tool's
  // body is undefined. A DELETE whose only arg is in the path is exactly that case —
  // renderBodyExpr excludes the path arg, leaving no body, so the buildInit arrow must take
  // no parameter at all or the generated package's noUnusedParameters tsconfig rejects it.
  it("emits a parameterless buildInit for a DELETE whose only arg is in the path", () => {
    const out = renderRestKitTools(
      restSpec([
        {
          name: "zz_delete",
          description: "D.",
          path: "/i/${arg.id|enc}",
          method: "DELETE",
          effect: "delete",
          args: { id: { type: "string" } },
        },
      ]),
    );
    expect(out).toContain('() => ({ method: "DELETE" })');
    expect(out).not.toContain("body:");
  });

  // Pins the ordering in the hoisted-args return path specifically: buildInit must be
  // appended after the multi-line buildPath arrow's closing "},", not folded inside it.
  //
  // This case used to be written with `flag` absent from the path, which produced the
  // multi-line form only because the boolean's hoist was emitted — unread, i.e. the very
  // TS6133 the final fix wave removed. The path now names the hoisted arg, so the hoist has
  // a genuine consumer and the multi-line form is reached honestly.
  it("appends buildInit after the hoisted buildPath closes", () => {
    const out = renderRestKitTools(
      restSpec([
        {
          name: "zz_hoisted_write",
          description: "H.",
          path: "/i/${arg.id|enc}?draft=${arg.flag|bool}",
          method: "PATCH",
          effect: "write",
          args: {
            id: { type: "string" },
            flag: { type: "boolean" },
            title: { type: "string" },
          },
        },
      ]),
    );
    expect(out).toContain('    const flag = parsed.flag === true ? "true" : "false";');
    expect(out).toContain(
      '  },\n  (parsed) => ({ method: "PATCH", body: JSON.stringify({ title: parsed.title }) }),',
    );
  });

  // Final fix wave, IMPORTANT 2 (the "loud" half), for rest-kit.
  it("emits no hoist for a boolean arg the path never names — the init callback uses the raw arg", () => {
    const out = renderRestKitTools(
      restSpec([
        {
          name: "zz_flag_write",
          description: "F.",
          path: "/i",
          method: "POST",
          effect: "write",
          args: { draft: { type: "boolean" } },
        },
      ]),
    );
    expect(out).not.toContain("const draft =");
    expect(out).toContain('  () => "/i",');
    expect(out).toContain('({ method: "POST", body: JSON.stringify({ draft: parsed.draft }) })');
  });

  // Final fix wave, IMPORTANT 2 (the "silent" half), for rest-kit. The hoisted const lives
  // in the buildPath callback and is out of scope in buildInit, so the default is inlined
  // there rather than referenced — same value, two expressions.
  it("applies a defaulted arg's default in the body too, not just in the path", () => {
    const out = renderRestKitTools(
      restSpec([
        {
          name: "zz_scoped_write",
          description: "S.",
          path: "/i?scope=${arg.scope}",
          method: "POST",
          effect: "write",
          args: {
            title: { type: "string" },
            scope: { type: "string", optional: true, default: "all" },
          },
          body: { title: "title", scope: "scope" },
        },
      ]),
    );
    expect(out).toContain('    const scope = parsed.scope ?? "all";');
    expect(out).toContain(
      'body: JSON.stringify({ title: parsed.title, scope: parsed.scope ?? "all" })',
    );
  });
});

describe("rest-kit query parameters", () => {
  it("emits the URL block for a tool declaring query parameters", () => {
    const spec = parseSpecSansWriteSafety({
      name: "discord",
      title: "Discord",
      displayName: "Discord",
      description: "d.",
      serviceLabel: "Discord",
      style: "rest-kit",
      env: [{ vars: ["DISCORD_TOKEN"], local: "token", auth: "bearer" }],
      fetchHelper: {
        local: "discordFetch",
        base: "https://discord.com/api/v10",
        baseConst: "DISCORD_API",
      },
      tools: [
        {
          name: "discord_channel_messages",
          description: "List recent messages.",
          path: "/channels/${arg.channelId|enc}/messages",
          args: {
            channelId: { type: "string", min: 1 },
            limit: { type: "number", optional: true, default: 50, local: "lim" },
            after: { type: "string", optional: true },
          },
          query: [
            { name: "limit", arg: "limit" },
            { name: "after", arg: "after", omitWhen: "empty" },
          ],
        },
      ],
    });
    const out = renderRestKitTools(spec);
    expect(out).toContain("const lim = parsed.limit ?? 50;");
    expect(out).toContain(
      "const u = new URL(`${DISCORD_API}/channels/${encodeURIComponent(parsed.channelId)}/messages`);",
    );
    expect(out).toContain('u.searchParams.set("limit", String(lim));');
    expect(out).toContain('if (parsed.after !== undefined && parsed.after !== "") {');
    // The absolute URL — NOT `${u.pathname}${u.search}` — or the fetch helper prepends the
    // base a second time, since `pathExpr` already had it spliced in for `new URL(...)`. See
    // this shape's emission site (tools-rest.ts) for the doubling this avoids.
    expect(out).toContain("return `${u}`;");
  });

  it("leaves a tool with no query on the unchanged path branch", () => {
    const spec = parseSpecSansWriteSafety({
      name: "discord",
      title: "Discord",
      displayName: "Discord",
      description: "d.",
      serviceLabel: "Discord",
      style: "rest-kit",
      env: [{ vars: ["DISCORD_TOKEN"], local: "token", auth: "bearer" }],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
      tools: [{ name: "t", description: "T.", path: "/users/@me/guilds" }],
    });
    const out = renderRestKitTools(spec);
    expect(out).not.toContain("new URL(");
    expect(out).toContain('() => "/users/@me/guilds",');
  });

  // The query clause of `renderTool`'s `needsParam`, which no other case here reaches: every
  // query tool above also names an arg in its path or hoists one, and either already takes the
  // parameter. A static path with no hoist leaves the query line as the ONLY reader of `parsed`,
  // and without that clause the callback is written `() => {` around a `parsed.q` read — a
  // generated package that fails its own typecheck.
  it("takes the parameter when an unhoisted query entry is the only thing that reads it", () => {
    const out = renderRestKitTools(
      restSpec([
        {
          name: "discord_search",
          description: "Search.",
          path: "/search",
          args: { q: { type: "string" } },
          query: [{ name: "q", arg: "q" }],
        },
      ]),
    );
    expect(out).toContain("  (parsed) => {\n    const u = new URL(");
    expect(out).toContain('    u.searchParams.set("q", parsed.q);');
    expect(out).not.toContain("() => {");
  });

  // The bug this brief exists to prevent: a POST carrying query parameters must still route
  // through the write helper, not silently fall back to a read call because the query
  // branch's call expression was written separately from the method ternary. `title` is a
  // genuine body field, alongside the `query` arg that is consumed only by the query string
  // — proving both that buildInit still carries method+body AND that the query arg is
  // excluded from the default body (see body.ts's urlArgs exclusion).
  it("routes a non-GET query tool through buildInit with its method, excluding the query arg from the body", () => {
    const spec = parseSpecSansWriteSafety({
      name: "discord",
      title: "Discord",
      displayName: "Discord",
      description: "d.",
      serviceLabel: "Discord",
      style: "rest-kit",
      env: [{ vars: ["DISCORD_TOKEN"], local: "token", auth: "bearer" }],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
      tools: [
        {
          name: "discord_channel_messages_search",
          description: "Search messages.",
          path: "/channels/${arg.channelId|enc}/messages/search",
          method: "POST",
          effect: "write",
          args: {
            channelId: { type: "string", min: 1 },
            query: { type: "string" },
            title: { type: "string" },
          },
          query: [{ name: "q", arg: "query" }],
        },
      ],
    });
    const out = renderRestKitTools(spec);
    expect(out).toContain('({ method: "POST", body: JSON.stringify({ title: parsed.title }) })');
    expect(out).toContain("const u = new URL(");
    expect(out).not.toContain("query: parsed.query");
  });

  // Important 3's "pairs.length === 0" case: a non-GET tool whose only non-path arg is a
  // query parameter must fall through to the existing no-body path.
  it("a non-GET query tool with no other args sends no body at all", () => {
    const spec = parseSpecSansWriteSafety({
      name: "discord",
      title: "Discord",
      displayName: "Discord",
      description: "d.",
      serviceLabel: "Discord",
      style: "rest-kit",
      env: [{ vars: ["DISCORD_TOKEN"], local: "token", auth: "bearer" }],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
      tools: [
        {
          name: "discord_channel_messages_search",
          description: "Search messages.",
          path: "/channels/${arg.channelId|enc}/messages/search",
          method: "POST",
          effect: "write",
          args: {
            channelId: { type: "string", min: 1 },
            query: { type: "string" },
          },
          query: [{ name: "q", arg: "query" }],
        },
      ],
    });
    const out = renderRestKitTools(spec);
    expect(out).toContain('({ method: "POST" })');
    expect(out).not.toContain("body:");
  });
});

describe("renderRestKitTools, the auth-entry guard", () => {
  it("refuses a rest-kit spec whose env declares no auth entry", () => {
    // `tokenEnvVar` reads the one bearer var makeRestToolRegistrar is handed. Reaching this
    // throw needs a ConnectorSpec that never came through `parseSpec`: the schema refuses a
    // rest-kit connector without `auth: "bearer"` twice over — once per entry ("an env entry
    // with no auth and no default must set required: true") and once at the root ("a rest-kit
    // connector must declare exactly one env entry, with auth: bearer and a single var").
    //
    // Pinned anyway, and deliberately. The guard is the emitter's own restatement of a schema
    // rule, and the two can come apart: a future style that relaxes the root refine would reach
    // this line with `spec.env` holding entries but none of them an auth entry, and an
    // unguarded `authEntry.vars[0]` would emit a registrar reading `undefined` — a generated
    // package that compiles and resolves no token. Asserting the MESSAGE, not just that it
    // throws, so the failure names the spec field a caller has to fix.
    //
    // The empty `env` is built by overriding a parsed spec rather than by casting a literal:
    // no `as`, no `any`, and the rest of the spec stays exactly what the schema produced.
    expect(() => renderRestKitTools({ ...spec, env: [] })).toThrow(
      'style "rest-kit" requires one env entry with an "auth" field.',
    );
  });
});
