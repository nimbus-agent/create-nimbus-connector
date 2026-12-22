import { describe, expect, it } from "bun:test";
import { renderHandRolledTools } from "../../../src/emit/server/tools-hand.ts";
import { parseSpecSansWriteSafety } from "../../support/write-safety.ts";
import { make } from "./tools-hand/render-tools.ts";

describe("renderHandRolledTools", () => {
  it("renders a no-arg tool as a concise arrow with no parameter", () => {
    const out = renderHandRolledTools(
      make([
        {
          name: "nr_app_list",
          description: "List APM applications.",
          path: "/v2/applications.json",
        },
      ]),
    );
    expect(out).toBe(
      'reg("nr_app_list", "List APM applications.", z.object({}), async () =>\n' +
        '  jsonResult(await nrGet("/v2/applications.json")),\n);',
    );
  });

  it("renders an arg tool with no hoists as a concise arrow taking p", () => {
    const out = renderHandRolledTools(
      make([
        {
          name: "s_release_list",
          description: "List releases for a project.",
          args: { projectSlug: { type: "string", min: 1 } },
          path: "/projects/${arg.projectSlug}/releases/",
        },
      ]),
    );
    expect(out).toContain(
      "async (p) => jsonResult(await nrGet(`/projects/${p.projectSlug}/releases/`)),",
    );
  });

  it("renders a hoisting tool as a block body", () => {
    const out = renderHandRolledTools(
      make([
        {
          name: "nr_alert_violations",
          description: "List recent alert violations.",
          args: { only_open: { type: "boolean", optional: true, local: "only" } },
          path: "/v2/alerts_violations.json?only_open=${arg.only_open|bool}",
        },
      ]),
    );
    expect(out).toContain("async (p) => {");
    expect(out).toContain('const only = p.only_open === true ? "true" : "false";');
    expect(out).toContain(
      "return jsonResult(await nrGet(`/v2/alerts_violations.json?only_open=${only}`));",
    );
  });

  it("renders a stub tool that throws", () => {
    const out = renderHandRolledTools(
      make([{ name: "nr_write", description: "Write.", impl: "stub" }]),
    );
    expect(out).toContain('throw new Error("nr_write is not implemented");');
  });

  it("separates multiple tools with a blank line", () => {
    const out = renderHandRolledTools(
      make([
        { name: "a", description: "A.", path: "/a" },
        { name: "b", description: "B.", path: "/b" },
      ]),
    );
    expect(out.split("\n\n")).toHaveLength(2);
  });

  it("stub tool with args emits no parameter", () => {
    const out = renderHandRolledTools(
      make([
        {
          name: "nr_write",
          description: "Write data.",
          args: { data: { type: "string", min: 1 } },
          impl: "stub",
        },
      ]),
    );
    expect(out).toContain("async () => {");
    expect(out).toContain('throw new Error("nr_write is not implemented");');
  });

  it("get tool with unreferenced argument emits no parameter", () => {
    const out = renderHandRolledTools(
      make([
        {
          name: "nr_unused_arg",
          description: "Endpoint that ignores args.",
          args: { unused: { type: "string", min: 1 } },
          path: "/v2/data.json",
        },
      ]),
    );
    expect(out).toContain("async () =>");
    expect(out).toContain('jsonResult(await nrGet("/v2/data.json")),');
  });

  it("get tool with referenced argument emits parameter", () => {
    const out = renderHandRolledTools(
      make([
        {
          name: "nr_ref_arg",
          description: "Endpoint that uses args.",
          args: { id: { type: "string", min: 1 } },
          path: "/v2/resource/${arg.id}",
        },
      ]),
    );
    expect(out).toContain("async (p) => jsonResult(await nrGet(`/v2/resource/${p.id}`)),");
  });

  it("hoisted argument requires parameter for hoist line", () => {
    const out = renderHandRolledTools(
      make([
        {
          name: "nr_hoisted",
          description: "Endpoint with hoisted arg.",
          args: { enabled: { type: "boolean", optional: true } },
          path: "/v2/data?enabled=${arg.enabled|bool}",
        },
      ]),
    );
    expect(out).toContain("async (p) => {");
    expect(out).toContain('const enabled = p.enabled === true ? "true" : "false";');
  });

  it("literal p. in path with unreferenced arg emits no parameter", () => {
    const out = renderHandRolledTools(
      make([
        {
          name: "nr_literal_p",
          description: "File endpoint.",
          args: { unused: { type: "string", min: 1 } },
          path: "/files/p.json",
        },
      ]),
    );
    expect(out).toContain("async () =>");
    expect(out).toContain('jsonResult(await nrGet("/files/p.json")),');
  });

  it("renders a static path as a template literal end-to-end when fetchHelper.staticPathStyle is 'template'", () => {
    const spec = parseSpecSansWriteSafety({
      name: "mercury",
      displayName: "Mercury",
      description: "d.",
      serviceLabel: "Mercury",
      style: "hand-rolled",
      fetchHelper: {
        local: "mercuryGet",
        base: "https://api.mercury.com",
        inlineHeaders: {},
        staticPathStyle: "template",
      },
      tools: [
        {
          name: "mercury_list",
          description: "List accounts.",
          path: "/api/v1/accounts",
        },
        {
          name: "mercury_get",
          description: "Get one account.",
          args: { id: { type: "string", min: 1 } },
          path: "/api/v1/account/${arg.id|enc}",
        },
      ],
    });
    const out = renderHandRolledTools(spec);
    // Static path: template style overrides renderPath's quoted default.
    expect(out).toContain("jsonResult(await mercuryGet(`/api/v1/accounts`))");
    expect(out).not.toContain('mercuryGet("/api/v1/accounts")');
    // Dynamic path: already a template literal under the default, unaffected either way.
    expect(out).toContain(
      "jsonResult(await mercuryGet(`/api/v1/account/${encodeURIComponent(p.id)}`))",
    );
  });
});

describe("hand-rolled query parameters", () => {
  const spec = (tools: unknown[]) =>
    parseSpecSansWriteSafety({
      name: "discord",
      title: "Discord",
      displayName: "Discord",
      description: "d.",
      serviceLabel: "Discord",
      style: "read-only-kit",
      fetchHelper: {
        local: "discordGet",
        base: "https://discord.com/api/v10",
        inlineHeaders: { Accept: "application/json" },
      },
      tools,
    });

  it("emits the URL block for a tool declaring query parameters", () => {
    const out = renderHandRolledTools(
      spec([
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
      ]),
    );
    expect(out).toContain("const lim = p.limit ?? 50;");
    expect(out).toContain(
      "const u = new URL(`https://discord.com/api/v10/channels/${encodeURIComponent(p.channelId)}/messages`);",
    );
    expect(out).toContain('u.searchParams.set("limit", String(lim));');
    expect(out).toContain('if (p.after !== undefined && p.after !== "") {');
    // The absolute URL — NOT `${u.pathname}${u.search}` — or the fetch helper prepends the
    // base a second time, since `pathExpr` already had it spliced in for `new URL(...)`. See
    // this shape's emission site (tools-hand.ts) for the doubling this avoids.
    expect(out).toContain("const path = `${u}`;");
    expect(out).toContain("return jsonResult(await discordGet(path));");
  });

  it("leaves a tool with no query on the unchanged path branch", () => {
    const out = renderHandRolledTools(
      spec([{ name: "discord_guilds", description: "List guilds.", path: "/users/@me/guilds" }]),
    );
    expect(out).not.toContain("new URL(");
    expect(out).toContain('jsonResult(await discordGet("/users/@me/guilds")),');
  });

  // The bug this brief exists to prevent: "query" is legal on a non-GET tool (rejected only
  // on a stub — see spec.ts), and this file builds its call with a GET/non-GET split. A
  // second, hand-duplicated call expression for the query branch would be free to disagree
  // with that split — exactly the kind of silent divergence a substring test on the GET case
  // alone would never catch. `title` is a genuine body field, alongside the `query` arg that
  // is consumed only by the query string — proving both that the write helper is used AND
  // that the query arg is excluded from the default body (see body.ts's urlArgs exclusion).
  it("routes a non-GET query tool through discordSend with its method, excluding the query arg from the body", () => {
    const out = renderHandRolledTools(
      spec([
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
      ]),
    );
    expect(out).toContain(
      'return jsonResult(await discordGetSend(path, "POST", JSON.stringify({ title: p.title })));',
    );
    expect(out).not.toContain("discordGet(path)");
    expect(out).not.toContain("query: p.query");
  });

  // Important 3's "pairs.length === 0" case: a non-GET tool whose only non-path arg is a
  // query parameter must fall through to the existing no-body path, exactly like a DELETE
  // whose only arg is its path id — not manufacture an empty-but-present body.
  it("a non-GET query tool with no other args sends no body at all", () => {
    const out = renderHandRolledTools(
      spec([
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
      ]),
    );
    expect(out).toContain('return jsonResult(await discordGetSend(path, "POST", undefined));');
  });
});
