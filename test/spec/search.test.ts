/** parseSpec's rules for `impl: search` tools, their filters and the read-only-kit style. */

import { describe, expect, it } from "bun:test";
import { parseSpec } from "../../src/spec.ts";

describe("style: read-only-kit", () => {
  it("is accepted and inherits the hand-rolled fetchHelper rule", () => {
    const spec = parseSpec({
      name: "mercury",
      displayName: "Mercury",
      description: "d.",
      serviceLabel: "Mercury",
      style: "read-only-kit",
      fetchHelper: {
        local: "mercuryGet",
        base: "https://api.mercury.com",
        inlineHeaders: { Accept: "application/json" },
      },
      tools: [],
    });
    expect(spec.style).toBe("read-only-kit");
  });

  it("rejects a read-only-kit spec declaring neither headers nor inlineHeaders", () => {
    expect(() =>
      parseSpec({
        name: "mercury",
        displayName: "Mercury",
        description: "d.",
        serviceLabel: "Mercury",
        style: "read-only-kit",
        fetchHelper: { local: "mercuryGet", base: "https://api.mercury.com" },
        tools: [],
      }),
    ).toThrow(/exactly one of fetchHelper.headers or fetchHelper.inlineHeaders/);
  });
});

describe("impl: search", () => {
  function tool(extra: Record<string, unknown> = {}) {
    return {
      name: "mercury_search",
      description: "Search accounts.",
      impl: "search",
      path: "/api/v1/accounts",
      filter: { export: "filterMercuryAccounts", fields: ["id", "name"] },
      ...extra,
    };
  }
  function make(t: unknown, style = "read-only-kit") {
    return parseSpec({
      name: "mercury",
      displayName: "Mercury",
      description: "d.",
      serviceLabel: "Mercury",
      style,
      fetchHelper: {
        local: "mercuryGet",
        base: "https://api.mercury.com",
        inlineHeaders: { Accept: "application/json" },
      },
      tools: [t],
    });
  }

  it("defaults maxLimit to 100 and tags to false", () => {
    const t = make(tool()).tools[0]!;
    expect(t.maxLimit).toBe(100);
    expect(t.filter?.tags).toBe(false);
  });

  it("accepts rows and a custom maxLimit", () => {
    const t = make(tool({ rows: "accounts", maxLimit: 2000 })).tools[0]!;
    expect(t.rows).toBe("accounts");
    expect(t.maxLimit).toBe(2000);
  });

  it("requires a filter", () => {
    expect(() => make({ ...tool(), filter: undefined })).toThrow(/"filter" is required/);
  });

  it("rejects an empty fields list", () => {
    expect(() => make(tool({ filter: { export: "f", fields: [] } }))).toThrow(/at least one field/);
  });

  it("rejects method and body", () => {
    expect(() => make(tool({ method: "POST" }))).toThrow(/issues a GET/);
    expect(() => make(tool({ body: { a: "b" } }))).toThrow(/issues a GET/);
  });

  it("rejects a non-read effect", () => {
    expect(() => make(tool({ effect: "write" }))).toThrow(/cannot mutate/);
  });

  it("rejects a non-identifier filter.export", () => {
    expect(() => make(tool({ filter: { export: "not a name", fields: ["id"] } }))).toThrow(
      /must be a valid JS identifier/,
    );
  });

  it("accepts an ordinary GET tool that never mentions maxLimit", () => {
    const t = make({
      name: "mercury_get_account",
      description: "Get an account.",
      impl: "rest",
      path: "/api/v1/accounts/:id",
    }).tools[0]!;
    expect(t.maxLimit).toBe(100);
    expect(t.rows).toBeUndefined();
  });

  it("rejects rows/maxLimit on a non-search tool", () => {
    expect(() =>
      make({
        name: "mercury_get_account",
        description: "Get an account.",
        impl: "rest",
        path: "/api/v1/accounts/:id",
        maxLimit: 50,
      }),
    ).toThrow(/"rows" and "maxLimit" are only valid on a tool with "impl": "search"/);
  });
});

describe("search and style interaction", () => {
  const searchTool = {
    name: "s_search",
    description: "Search.",
    impl: "search",
    path: "/items",
    filter: { export: "filterItems", fields: ["id"] },
  };

  it("rejects a search tool on style rest-kit", () => {
    expect(() =>
      parseSpec({
        name: "s",
        displayName: "S",
        description: "d.",
        serviceLabel: "S",
        style: "rest-kit",
        env: [{ vars: ["S_TOKEN"], local: "token", auth: "bearer" }],
        fetchHelper: { local: "sGet", base: "https://api.s.com" },
        tools: [searchTool],
      }),
    ).toThrow(/no seam/);
  });

  it("rejects two tools sharing one filter.export", () => {
    expect(() =>
      parseSpec({
        name: "s",
        displayName: "S",
        description: "d.",
        serviceLabel: "S",
        style: "read-only-kit",
        fetchHelper: {
          local: "sGet",
          base: "https://api.s.com",
          inlineHeaders: { Accept: "application/json" },
        },
        tools: [searchTool, { ...searchTool, name: "s_search_two", path: "/others" }],
      }),
    ).toThrow(/filterItems/);
  });
});

describe("SearchFilterSchema field entries", () => {
  const withFilter = (filter: unknown) =>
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
        inlineHeaders: { Accept: "application/json" },
      },
      tools: [{ name: "s", description: "S.", impl: "search", path: "/v1/x", filter }],
    });

  it("accepts a plain key, a path entry and a tag entry together", () => {
    const spec = withFilter({
      export: "filterX",
      fields: ["name", { path: ["spec", "source", "repoURL"] }, { tags: "objects" }],
    });
    expect(spec.tools[0]!.filter!.fields).toEqual([
      "name",
      { path: ["spec", "source", "repoURL"] },
      { tags: "objects" },
    ]);
  });

  it("rejects a single-segment path and names the plain-string spelling", () => {
    expect(() => withFilter({ export: "filterX", fields: [{ path: ["name"] }] })).toThrow(/"name"/);
  });

  it("rejects an empty path segment", () => {
    expect(() => withFilter({ export: "filterX", fields: [{ path: ["spec", ""] }] })).toThrow();
  });

  it("accepts a whitespace-only path segment, which is a legal JSON key", () => {
    const spec = withFilter({ export: "filterX", fields: [{ path: ["spec", " "] }] });
    expect(spec.tools[0]!.filter!.fields).toEqual([{ path: ["spec", " "] }]);
  });

  it("rejects an unknown key inside an entry object", () => {
    expect(() =>
      withFilter({ export: "filterX", fields: [{ path: ["a", "b"], tag: "objects" }] }),
    ).toThrow();
  });

  it("rejects an unknown tag format", () => {
    expect(() => withFilter({ export: "filterX", fields: [{ tags: "nope" }] })).toThrow();
  });

  it("rejects legacy tags:true alongside a tag entry, naming both", () => {
    expect(() =>
      withFilter({ export: "filterX", fields: ["name", { tags: "text" }], tags: true }),
    ).toThrow(/tags/);
  });

  it('reports a malformed entry with the three legal shapes, not "Invalid input"', () => {
    // Verified against zod 4.4.2: an untagged union reports ONE issue, not one per branch,
    // and its default message is the useless "Invalid input". The custom error is what makes
    // the failure actionable.
    expect(() => withFilter({ export: "filterX", fields: [{ pat: ["a", "b"] }] })).toThrow(
      /a field entry must be a key string/,
    );
  });

  it("still accepts the flat 0.4.0 shape unchanged", () => {
    const spec = withFilter({ export: "filterX", fields: ["id", "name"], tags: true });
    expect(spec.tools[0]!.filter!.fields).toEqual(["id", "name"]);
    expect(spec.tools[0]!.filter!.tags).toBe(true);
  });

  /**
   * Fix round 1, CRITICAL 2: extractorFilter reads only "fields" and never consults "tags", so
   * legacy "tags": true silently vanishes when a filter's entries force the extractor branch —
   * the connector compiles and passes every gate while silently failing to match on tags.
   * Rejected here rather than appended silently, symmetric with the existing
   * tags-alongside-a-tags-entry rejection above.
   */
  it('rejects legacy "tags": true on a filter forced onto the extractor branch by a path entry', () => {
    expect(() =>
      withFilter({
        export: "filterX",
        fields: ["id", { path: ["spec", "source", "repoURL"] }],
        tags: true,
      }),
    ).toThrow(/"tags": true.*extractor|extractor.*"tags"/s);
  });

  it("names the replacement spelling in the rejection message", () => {
    expect(() =>
      withFilter({
        export: "filterX",
        fields: ["id", { path: ["spec", "source", "repoURL"] }],
        tags: true,
      }),
    ).toThrow(/\{ "tags": "text" \}/);
  });

  it('accepts a trailing { "tags": "text" } entry with no legacy "tags": true — the converging form', () => {
    expect(() =>
      withFilter({
        export: "filterX",
        fields: ["id", { path: ["spec", "source", "repoURL"] }, { tags: "text" }],
      }),
    ).not.toThrow();
  });

  it('accepts legacy "tags": true on a filter that stays on the keyed branch', () => {
    expect(() =>
      withFilter({ export: "filterX", fields: ["id", "name"], tags: true }),
    ).not.toThrow();
  });
});
