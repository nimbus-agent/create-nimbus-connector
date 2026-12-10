import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { BIOME_VERSION, emitBiomeJson } from "../../src/emit/biome-json.ts";
import { generate } from "../../src/emit/index.ts";
import { emitPackageJson } from "../../src/emit/package-json.ts";
import { emitReadme } from "../../src/emit/readme.ts";
import { emitSandboxTest } from "../../src/emit/sandbox-test.ts";
import { emitTsconfig } from "../../src/emit/tsconfig.ts";
import { biomeVersion, FORMATTER_CONFIG } from "../../src/format.ts";
import { parseSpec } from "../../src/spec.ts";
import { displayPath } from "../../src/types.ts";

const spec = parseSpec({
  name: "newrelic",
  displayName: "New Relic",
  description: "d.",
  serviceLabel: "New Relic",
  style: "hand-rolled",
  env: [{ vars: ["NEW_RELIC_API_KEY"], local: "apiKey", bindings: ["k"], required: true }],
  fetchHelper: {
    local: "nrGet",
    base: "https://api.newrelic.com",
    inlineHeaders: { "X-Api-Key": "${env.apiKey}" },
  },
  // One fetching tool, so the fetch helper (and the accessor its header calls) is emitted.
  tools: [
    { name: "newrelic_application_list", description: "List.", path: "/v2/applications.json" },
  ],
});

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** A devDependency range this repository pins, read from its own package.json. */
function pinnedDevRange(name: string): string {
  const pkg = JSON.parse(readFileSync(join(REPO_ROOT, "package.json"), "utf8")) as {
    devDependencies: Record<string, string>;
  };
  const range = pkg.devDependencies[name];
  if (range === undefined) throw new Error(`package.json declares no ${name} devDependency`);
  return range;
}

/**
 * The `@biomejs/biome` range this repository pins, READ from package.json rather than restated
 * here — the whole point being that a second hand-maintained copy of the version is the defect,
 * not the check.
 *
 * The two guards this replaced compared the emitted `$schema` and the emitted devDependency
 * range against `BIOME_VERSION` itself, so both held for any value the constant took and neither
 * could ever fail. BIOME_VERSION sat at 2.5.6 while package.json pinned ^2.5.7 and every gate
 * stayed green.
 */
function pinnedBiomeRange(): string {
  return pinnedDevRange("@biomejs/biome");
}

/** The same pin as a bare version, for the `$schema` URL's path segment. */
function pinnedBiomeVersion(): string {
  return pinnedBiomeRange().replace(/^\^/, "");
}

describe("emitPackageJson", () => {
  it("takes the checkout's ranges on the servers target, and ignores them for standalone", () => {
    const ranges = { mcpSdk: "9.9.9", nimbusSdk: "^9.0.0", zod: "^9.1.0" };
    const servers = JSON.parse(emitPackageJson(spec, "servers", undefined, ranges).content);
    expect(servers.dependencies).toEqual({
      "@modelcontextprotocol/sdk": "9.9.9",
      "@nimbus-dev/sdk": "^9.0.0",
      zod: "^9.1.0",
    });
    const standalone = JSON.parse(emitPackageJson(spec, "standalone", undefined, ranges).content);
    expect(standalone.dependencies["@nimbus-dev/sdk"]).not.toBe("^9.0.0");
  });

  it("names the package nimbus-mcp-<name>, is AGPL, and is private on the servers target", () => {
    const pkg = JSON.parse(emitPackageJson(spec, "servers").content);
    expect(pkg.name).toBe("nimbus-mcp-newrelic");
    expect(pkg.license).toBe("AGPL-3.0-only");
    // A package inside nimbus-mcp-servers is never published on its own.
    expect(pkg.private).toBe(true);
    // Standalone is a package of its own, and stays publishable.
    expect(JSON.parse(emitPackageJson(spec, "standalone").content).private).toBe(false);
    expect(pkg.type).toBe("module");
  });

  it("declares exactly the three connector dependencies", () => {
    const pkg = JSON.parse(emitPackageJson(spec, "servers").content);
    expect(pkg.dependencies).toEqual({
      "@modelcontextprotocol/sdk": "1.32.2",
      "@nimbus-dev/sdk": "^2.3.0",
      zod: "^4.6.7",
    });
  });

  it("ends with a trailing newline", () => {
    expect(emitPackageJson(spec, "servers").content.endsWith("}\n")).toBe(true);
  });
});

describe("emitTsconfig", () => {
  it("extends the nimbus-mcp-servers base two levels up (connectors/<id>/)", () => {
    const cfg = JSON.parse(emitTsconfig("servers").content);
    expect(cfg.extends).toBe("../../tsconfig.base.json");
    expect(cfg.include).toEqual(["src/**/*"]);
  });
});

describe("emitSandboxTest", () => {
  it("is placed at test/sandbox.test.ts and gated on NIMBUS_TEST_HARNESS", () => {
    const f = emitSandboxTest();
    expect(f.path).toEqual(["test", "sandbox.test.ts"]);
    expect(f.content).toContain("NIMBUS_TEST_HARNESS");
    expect(f.content).toContain("runSandboxContractTests");
  });
});

describe("standalone package.json", () => {
  const pkg = () => JSON.parse(emitPackageJson(spec, "standalone").content);

  it("depends on the SDK's current major, whose first release carries connector-kit", () => {
    expect(pkg().dependencies["@nimbus-dev/sdk"]).toBe("^3.0.0");
  });

  it("pins the latest MCP SDK and zod, not the servers target's corpus-locked ranges", () => {
    // The two targets shared these literals, which held every standalone package on whatever
    // the corpus pinned. the since-retired diff:golden byte-locked the corpus side only, so only it
    // could lag; "declares exactly the three connector dependencies" above holds that side still.
    expect(pkg().dependencies["@modelcontextprotocol/sdk"]).toBe("1.32.0");
    expect(pkg().dependencies.zod).toBe("^4.6.5");
    expect(Object.keys(pkg().dependencies)).toEqual(
      Object.keys(JSON.parse(emitPackageJson(spec, "servers").content).dependencies),
    );
  });

  it("adds dev and build scripts producing the manifest's declared entrypoint", () => {
    expect(pkg().scripts.build).toBe("bun build src/server.ts --outdir dist --target bun");
    expect(pkg().scripts.dev).toBe("bun run --watch src/server.ts");
  });

  it("declares no bin — a connector is spawned via its manifest entrypoint", () => {
    expect(pkg().bin).toBeUndefined();
  });

  it("declares the tools its own lint and typecheck scripts invoke", () => {
    // A servers connector finds biome and tsc in the workspace root's node_modules/.bin.
    // A standalone package has no root, so `bun run lint` / `bun run typecheck` are
    // "command not found" on a clean registry install unless these are declared here.
    expect(pkg().scripts.lint).toBe("biome check src/");
    expect(pkg().scripts.typecheck).toBe("tsc --noEmit");
    expect(pkg().devDependencies["@biomejs/biome"]).toBe(pinnedBiomeRange());
    expect(pkg().devDependencies.typescript).toBeDefined();
    expect(pkg().devDependencies["@types/bun"]).toBe("latest");
  });

  it("typechecks with the TypeScript this repository pins, not a hand-kept second copy", () => {
    // `^5.6.0` sat in the emitter two majors behind this repository's own TypeScript with
    // nothing comparing the two — the assertion above only asks that some range is present.
    // Held together the way BIOME_VERSION is held to the Biome pin. What proves an emitted
    // package actually typechecks under that compiler is `standalone-acceptance --registry`.
    expect(pkg().devDependencies.typescript).toBe(pinnedDevRange("typescript"));
  });

  it("leaves the servers target untouched", () => {
    const mono = JSON.parse(emitPackageJson(spec, "servers").content);
    expect(mono.dependencies["@nimbus-dev/sdk"]).toBe("^2.3.0");
    expect(mono.scripts.build).toBeUndefined();
    // The workspace root supplies both — declaring them here would change golden bytes.
    expect(mono.devDependencies).toEqual({ "@types/bun": "latest" });
  });
});

describe("license stamping", () => {
  it("defaults a standalone package to UNLICENSED, not the servers target's AGPL stamp", () => {
    expect(JSON.parse(emitPackageJson(spec, "standalone").content).license).toBe("UNLICENSED");
  });

  it("keeps the servers package on AGPL-3.0-only", () => {
    expect(JSON.parse(emitPackageJson(spec, "servers").content).license).toBe("AGPL-3.0-only");
  });

  it("stamps an explicit license into package.json and the standalone README", () => {
    const files = generate(spec, { target: "standalone", license: "MIT" });
    const pkg = JSON.parse(files.find((f) => displayPath(f.path) === "package.json")!.content);
    const readme = files.find((f) => displayPath(f.path) === "README.md")!.content;
    expect(pkg.license).toBe("MIT");
    expect(readme).toContain("## License\n\nMIT\n");
    expect(readme).not.toContain("AGPL");
  });

  it("explains UNLICENSED in the README rather than leaving a bare word", () => {
    const readme = generate(spec, { target: "standalone" }).find(
      (f) => displayPath(f.path) === "README.md",
    )!.content;
    expect(readme).toContain("UNLICENSED — no license is granted");
    expect(readme).toContain("--license <spdx>");
  });

  it("refuses a license on the servers target instead of silently dropping it", () => {
    expect(() => generate(spec, { target: "servers", license: "MIT" })).toThrow(
      /only configurable for the standalone target/i,
    );
    expect(() => generate(spec, { license: "MIT" })).toThrow(/AGPL-3\.0-only unconditionally/);
  });

  it("refuses contractVersions on the servers target and accepts it standalone", () => {
    const declared = { ...spec, contractVersions: ["1"] };
    expect(() => generate(declared)).toThrow(/contractVersions/);
    expect(() => generate(declared)).toThrow(/--standalone/);
    expect(() => generate(declared, { target: "standalone" })).not.toThrow();
  });

  it("leaves the servers README's byte-locked License section alone", () => {
    // The real connectors' README.md says "AGPL-3.0" under the heading, not the SPDX id.
    expect(emitReadme(spec, "servers").content).toContain("## License\n\nAGPL-3.0\n");
  });
});

describe("emitBiomeJson", () => {
  const cfg = () => JSON.parse(emitBiomeJson().content);

  it("is written to the package root", () => {
    expect(emitBiomeJson().path).toEqual(["biome.json"]);
  });

  it("mirrors the formatter settings src/format.ts applies", () => {
    // Not a restatement from memory: any drift between the generator's own formatter and
    // the config it ships means `biome check src/` reformats what the generator produced.
    expect(cfg().formatter).toEqual(FORMATTER_CONFIG.formatter);
    expect(cfg().javascript).toEqual(FORMATTER_CONFIG.javascript);
  });

  it("BIOME_VERSION matches the Biome this repo actually pins", () => {
    // The emitted $schema URL and devDependency range are produced by BIOME_VERSION; the bytes
    // they describe are produced by the Biome in devDependencies. A constant that drifts behind
    // the pin emits a connector whose biome.json points at a schema for a different formatter.
    expect(`^${BIOME_VERSION}`).toBe(pinnedBiomeRange());
  });

  it("matches the Biome ENGINE that produced the bytes, not merely the declared range", () => {
    // The strongest form of the check above. `@biomejs/biome` (devDependencies) is the CLI the
    // generated package's own `lint` script runs; `@biomejs/wasm-nodejs` (optionalDependencies)
    // is what src/format.ts actually formats WITH, and biomeVersion() reads its installed
    // package.json rather than a range. A caret range admits a newer patch, so the range can
    // agree with BIOME_VERSION while node_modules does not — and it is the engine, not the
    // range, that decided the bytes the emitted $schema claims to describe. bun.lock is
    // committed, so this resolves to one version on every machine and in CI.
    expect(biomeVersion()).toBe(BIOME_VERSION);
    expect(`^${biomeVersion()}`).toBe(pinnedBiomeRange());
  });

  it("pins its $schema to the Biome this repo installs, not to whatever the constant says", () => {
    expect(cfg().$schema).toBe(`https://biomejs.dev/schemas/${pinnedBiomeVersion()}/schema.json`);
    expect(
      JSON.parse(emitPackageJson(spec, "standalone").content).devDependencies["@biomejs/biome"],
    ).toBe(pinnedBiomeRange());
  });

  it("keeps this repo's OWN biome.json on the same release it emits", () => {
    // Not covered by the two above: those read emitted bytes. This repo's biome.json is the
    // config `bun run lint` here resolves, and its $schema drifted to 2.5.6 alongside the
    // constant with nothing asserting on it at all.
    const own = JSON.parse(readFileSync(join(REPO_ROOT, "biome.json"), "utf8")) as {
      $schema: string;
    };
    expect(own.$schema).toBe(`https://biomejs.dev/schemas/${pinnedBiomeVersion()}/schema.json`);
  });

  it("enables the linter, so `biome check src/` is a real gate and not a format-only pass", () => {
    expect(cfg().linter.enabled).toBe(true);
    expect(cfg().linter.rules.recommended).toBe(true);
  });
});

describe("SDK floor", () => {
  const searchSpec = parseSpec({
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
    tools: [
      {
        name: "mercury_search",
        description: "Search.",
        impl: "search",
        path: "/api/v1/accounts",
        filter: { export: "filterThing", fields: ["id"] },
      },
    ],
  });

  const plainSpec = parseSpec({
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
    tools: [
      {
        name: "mercury_list",
        description: "List.",
        path: "/api/v1/accounts",
      },
    ],
  });

  // The search kit (search-filter.ts, matchesResult) arrived in 1.15.0 — `git ls-tree
  // typescript-v1.14.0 sdks/typescript/src/connector-kit/` shows no search-filter.ts — so a
  // search spec was once the one spec raised to ^1.15.0 while every other stayed at ^1.11.0.
  // 2.0.0 still exports the kit (connector-kit/index.ts is byte-identical from 1.15.0), so the
  // floor at the start of the 2.x line serves both, and the two cases below must agree.
  it("gives a standalone search spec the ^3.0.0 floor, which already carries the search kit", () => {
    const pkg = JSON.parse(emitPackageJson(searchSpec, "standalone", "MIT").content);
    expect(pkg.dependencies["@nimbus-dev/sdk"]).toBe("^3.0.0");
  });

  it("gives a standalone spec with no search tool the same floor", () => {
    const pkg = JSON.parse(emitPackageJson(plainSpec, "standalone", "MIT").content);
    expect(pkg.dependencies["@nimbus-dev/sdk"]).toBe("^3.0.0");
  });

  it("leaves the servers floor at ^2.3.0 regardless of search", () => {
    const pkg = JSON.parse(emitPackageJson(searchSpec, "servers", "AGPL-3.0-only").content);
    expect(pkg.dependencies["@nimbus-dev/sdk"]).toBe("^2.3.0");
  });
});

describe("standalone tsconfig", () => {
  const cfg = () => JSON.parse(emitTsconfig("standalone").content);

  it("is self-contained, not extending the servers base", () => {
    expect(cfg().extends).toBeUndefined();
    expect(cfg().compilerOptions.strict).toBe(true);
    expect(cfg().compilerOptions.target).toBe("ESNext");
    expect(cfg().compilerOptions.moduleResolution).toBe("bundler");
  });

  it("omits customConditions so the SDK resolves to dist like a real consumer", () => {
    expect(cfg().compilerOptions.customConditions).toBeUndefined();
  });

  it("omits allowImportingTsExtensions — no .ts imports remain", () => {
    expect(cfg().compilerOptions.allowImportingTsExtensions).toBeUndefined();
  });

  it("leaves the servers target extending the base", () => {
    expect(JSON.parse(emitTsconfig("servers").content).extends).toBe("../../tsconfig.base.json");
  });
});
