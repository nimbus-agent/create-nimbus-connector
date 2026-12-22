/** validateSpec's rules for search tools and for the identifier derived from title. */

import { describe, expect, it } from "bun:test";
import { parseSpec } from "../../src/spec.ts";
import { validateSpec } from "../../src/validate.ts";
import { specWith } from "./spec-with.ts";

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
