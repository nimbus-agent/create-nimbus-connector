/** Real tsc over generated read-only-kit packages with a stub filter or a bespoke fieldsOf extractor. */

import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generate } from "../../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../../src/format.ts";
import { run } from "../../../src/golden/run.ts";
import { parseSpecSansWriteSafety } from "../../support/write-safety.ts";
import {
  CONNECTOR_SERVER_STANDIN,
  ENV_JSON_API_STANDIN,
  MCP_SEARCH_TOOL_STANDIN,
  MCP_TOOL_KIT_STANDIN,
  NIMBUS_COMPILER_OPTIONS,
  RUN_READ_ONLY_STANDIN,
  tmp,
} from "./compile.ts";

afterAll(tmp.cleanup);

/**
 * Stand-in for the pre-move `packages/mcp-connectors/shared/search-filter.ts` (now `shared/` in
 * nimbus-mcp-servers), written from the shapes
 * src/emit/search-filter.ts assumes — NOT a copy of the real (AGPL-3.0-only) file. Deliberately
 * does NOT export `SearchFilter` (that lives in mcp-search-tool.ts, per MCP_SEARCH_TOOL_STANDIN
 * above): the split is the exact thing under test for the stub-filter path.
 */
const SEARCH_FILTER_SHARED_STANDIN = `export type SearchMatchOptions = { readonly query: string };
// Widened to allow null: the emitted Stage E extractor is
// \`function fieldsOf(item: unknown): readonly string[] | null\`, returning null when
// asObjectish's guard fails — that shape must be assignable to this type, or every extractor
// branch fails makeQueryFilter's own call with a TS2345 no test here would otherwise catch.
export type FieldExtractor = (item: unknown) => readonly string[] | null;
export function fieldsFromKeys(
  _keys: readonly string[],
  _opts?: { tags?: boolean },
): FieldExtractor {
  throw new Error("stub");
}
export function makeQueryFilter(
  _fields: FieldExtractor,
): (item: unknown, query: string) => boolean {
  throw new Error("stub");
}
// Stage E's extractor branch. Signatures match the real shared/search-filter.ts primitives —
// written from src/emit/search-filter.ts's assumptions, NOT copied from the AGPL-3.0-only
// Nimbus checkout. One deliberate exception: FieldExtractor above is narrower than the real
// type (\`readonly (string | null | undefined)[] | null\`, vs. this stand-in's \`readonly
// string[] | null\`). Safe because narrowing a PARAMETER type can only make this stand-in
// over-reject something the real primitives would accept, never under-reject something they
// would not — so it cannot hide a genuine incompatibility.
export function asObjectish(_value: unknown): Record<string, unknown> | undefined {
  throw new Error("stub");
}
export function stringField(_row: Record<string, unknown>, _key: string): string {
  throw new Error("stub");
}
export function nestedString(_root: Record<string, unknown>, _path: readonly string[]): string {
  throw new Error("stub");
}
export function tagText(_row: Record<string, unknown>): string {
  throw new Error("stub");
}
export function tagNamesFromObjects(_row: Record<string, unknown>): string {
  throw new Error("stub");
}
`;

describe("a generated package containing a stub filter typechecks", () => {
  /**
   * The stub path is the likeliest place for an unused or unresolved import: it is the ONLY
   * shape that adds a second relative-import line (SearchFilter from mcp-search-tool.ts,
   * split from SearchMatchOptions in search-filter.ts — see src/emit/search-filter.ts's
   * top-of-file comment), and it is the only shape that must NOT import fieldsFromKeys /
   * makeQueryFilter at all. Neither defect is visible to a substring assertion that only
   * checks for the presence of the correct imports; this compiles the real emitted
   * src/server.ts + src/search-filter.ts pair, via generate(), against local stand-ins for
   * every shared module the pair can reach.
   */
  const stubSpec = parseSpecSansWriteSafety({
    name: "mercury",
    displayName: "Mercury",
    description: "Mercury connector.",
    serviceLabel: "Mercury",
    style: "read-only-kit",
    fetchHelper: {
      local: "mercuryGet",
      base: "https://api.mercury.com",
      inlineHeaders: { Accept: "application/json" },
    },
    tools: [
      {
        name: "mercury_search",
        description: "Search accounts.",
        impl: "search",
        path: "/api/v1/accounts",
        // fields deliberately omitted — this is the stub-filter shape.
        filter: { export: "filterMercuryAccounts" },
      },
    ],
  });

  it("compiles clean under Nimbus's own compilerOptions", async () => {
    const dir = tmp.make("cnc-search-stub-tc-");
    mkdirSync(join(dir, "shared"), { recursive: true });
    mkdirSync(join(dir, "connectors", "mercury", "src"), { recursive: true });
    writeFileSync(join(dir, "shared", "mcp-tool-kit.ts"), MCP_TOOL_KIT_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "env-json-api.ts"), ENV_JSON_API_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "mcp-search-tool.ts"), MCP_SEARCH_TOOL_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "search-filter.ts"), SEARCH_FILTER_SHARED_STANDIN, "utf8");
    writeFileSync(
      join(dir, "shared", "run-read-only-mcp-connector.ts"),
      RUN_READ_ONLY_STANDIN,
      "utf8",
    );
    writeFileSync(join(dir, "shared", "connector-server.ts"), CONNECTOR_SERVER_STANDIN, "utf8");

    await initFormatter();
    // Only the src/ files generate() returns — package.json, nimbus.extension.json,
    // tsconfig.json, README.md and test/sandbox.test.ts play no part in this compile.
    const srcFiles = generate(stubSpec, { target: "servers" }).filter((f) => f.path[0] === "src");
    expect(srcFiles.map((f) => f.path.join("/")).sort()).toEqual([
      "src/search-filter.ts",
      "src/server.ts",
      "src/tools.ts",
    ]);
    for (const f of formatAll(srcFiles)) {
      writeFileSync(join(dir, "connectors", "mercury", ...f.path), f.content, "utf8");
    }
    const tsconfigPath = join(dir, "connectors", "mercury", "tsconfig.json");
    // Same DOM-lib substitution as the search-only compile test above, and for the same
    // reason: this tsconfig lives in a throwaway temp dir with no node_modules/@types/bun to
    // resolve `types: ["bun"]` against.
    writeFileSync(
      tsconfigPath,
      `${JSON.stringify(
        {
          compilerOptions: {
            ...NIMBUS_COMPILER_OPTIONS,
            types: [],
            lib: ["ESNext", "DOM"],
          },
          include: ["src/**/*.ts"],
        },
        undefined,
        2,
      )}\n`,
      "utf8",
    );

    const { ok, output } = run(["bunx", "tsc", "--noEmit", "-p", tsconfigPath], dir);
    expect(output).not.toContain("TS6133"); // declared but never read (unused import)
    expect(output).not.toContain("TS2307"); // cannot find module (unresolved import)
    expect(output).toBe("");
    expect(ok).toBe(true);
  }, 120_000);
});

describe("a generated package containing a bespoke fieldsOf extractor typechecks", () => {
  /**
   * Beyond this test, the extractor branch's emitted source is proven only by `acceptance` (the
   * target's own checks) and standalone-acceptance --registry — one needs an AGPL
   * nimbus-mcp-servers checkout, the other the network. Neither runs in a bare `bun test`. This
   * spec forces every one of the branch's five new primitives into both the import list and the
   * emitted body: a plain key (stringField), a two-segment path (nestedString), a non-trailing
   * `{"tags":"objects"}` (tagNamesFromObjects) and a trailing `{"tags":"text"}` (tagText) — the
   * guard (asObjectish) is unconditional. A wrong import name or a signature mismatch between the
   * emitted `fieldsOf` and the shared primitives (e.g. the null return asObjectish's guard
   * produces) now fails here — but only against the stand-in above, written from this emitter's own
   * assumptions. As with the wiring stand-in in ../emitted-typecheck.test.ts, a mismatch against Nimbus's
   * actual `shared/search-filter.ts` does NOT fail here: there is no `wiring-conformance`-style
   * check for these primitives, so upstream drift in the real signatures is caught only by
   * `acceptance` and `standalone-acceptance --registry`, not by this test.
   */
  const extractorSpec = parseSpecSansWriteSafety({
    name: "zzextract",
    displayName: "ZZ Extract",
    description: "Extractor connector.",
    serviceLabel: "ZZ Extract",
    style: "read-only-kit",
    fetchHelper: {
      local: "zzGet",
      base: "https://api.zzextract.test",
      inlineHeaders: { Accept: "application/json" },
    },
    tools: [
      {
        name: "zzextract_app_search",
        description: "Search apps.",
        impl: "search",
        path: "/v1/apps",
        filter: {
          export: "filterZzextractApps",
          fields: ["name", { path: ["profile", "email"] }, { tags: "objects" }, { tags: "text" }],
        },
      },
    ],
  });

  it("compiles clean under Nimbus's own compilerOptions", async () => {
    const dir = tmp.make("cnc-search-extract-tc-");
    mkdirSync(join(dir, "shared"), { recursive: true });
    mkdirSync(join(dir, "connectors", "zzextract", "src"), { recursive: true });
    writeFileSync(join(dir, "shared", "mcp-tool-kit.ts"), MCP_TOOL_KIT_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "env-json-api.ts"), ENV_JSON_API_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "mcp-search-tool.ts"), MCP_SEARCH_TOOL_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "search-filter.ts"), SEARCH_FILTER_SHARED_STANDIN, "utf8");
    writeFileSync(
      join(dir, "shared", "run-read-only-mcp-connector.ts"),
      RUN_READ_ONLY_STANDIN,
      "utf8",
    );
    writeFileSync(join(dir, "shared", "connector-server.ts"), CONNECTOR_SERVER_STANDIN, "utf8");

    await initFormatter();
    // Only the src/ files generate() returns — package.json, nimbus.extension.json,
    // tsconfig.json, README.md and test/sandbox.test.ts play no part in this compile.
    const srcFiles = generate(extractorSpec, { target: "servers" }).filter(
      (f) => f.path[0] === "src",
    );
    expect(srcFiles.map((f) => f.path.join("/")).sort()).toEqual([
      "src/search-filter.ts",
      "src/server.ts",
      "src/tools.ts",
    ]);
    for (const f of formatAll(srcFiles)) {
      writeFileSync(join(dir, "connectors", "zzextract", ...f.path), f.content, "utf8");
    }
    const tsconfigPath = join(dir, "connectors", "zzextract", "tsconfig.json");
    // Same DOM-lib substitution as the search-only and stub-filter compiles above, and for the
    // same reason: this tsconfig lives in a throwaway temp dir with no node_modules/@types/bun
    // to resolve `types: ["bun"]` against.
    writeFileSync(
      tsconfigPath,
      `${JSON.stringify(
        {
          compilerOptions: {
            ...NIMBUS_COMPILER_OPTIONS,
            types: [],
            lib: ["ESNext", "DOM"],
          },
          include: ["src/**/*.ts"],
        },
        undefined,
        2,
      )}\n`,
      "utf8",
    );

    const { ok, output } = run(["bunx", "tsc", "--noEmit", "-p", tsconfigPath], dir);
    expect(output).not.toContain("TS6133"); // declared but never read (unused import)
    expect(output).not.toContain("TS2307"); // cannot find module (unresolved import)
    expect(output).not.toContain("TS2345"); // argument not assignable (fieldsOf vs FieldExtractor)
    expect(output).toBe("");
    expect(ok).toBe(true);
  }, 120_000);
});
