import { beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initParser, parseModule } from "../../src/derive/ast.ts";
import { type Bootstrap, recognizeBootstrap } from "../../src/derive/server/bootstrap.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import { parseSpec } from "../../src/spec.ts";
import { displayPath } from "../../src/types.ts";

const spec = parseSpec({
  name: "newrelic",
  displayName: "New Relic",
  description: "d.",
  serviceLabel: "New Relic",
  style: "hand-rolled",
  network: ["api.newrelic.com"],
  env: [{ vars: ["NEW_RELIC_API_KEY"], local: "apiKey", bindings: ["k"], required: true }],
  fetchHelper: {
    local: "nrGet",
    base: "https://api.newrelic.com",
    inlineHeaders: { "X-Api-Key": "${env.apiKey}", Accept: "application/json" },
  },
  tools: [
    {
      name: "newrelic_application_list",
      description: "List APM applications.",
      path: "/v2/applications.json",
    },
  ],
});

beforeAll(async () => {
  await initParser();
});

describe("generate", () => {
  beforeAll(async () => {
    await initFormatter();
  });
  it("emits exactly the seven-file connector tree", () => {
    expect(
      generate(spec)
        .map((f) => displayPath(f.path))
        .sort(),
    ).toEqual([
      "README.md",
      "nimbus.extension.json",
      "package.json",
      "src/server.ts",
      "src/tools.ts",
      "test/sandbox.test.ts",
      "tsconfig.json",
    ]);
  });

  it("wires the hand-rolled tools with relative shared imports and no MCP SDK import", () => {
    const src = generate(spec).find((f) => displayPath(f.path) === "src/tools.ts")!.content;
    expect(src).not.toContain("@modelcontextprotocol/sdk");
    expect(src).toContain('} from "../../../shared/mcp-tool-kit.ts";');
    expect(src).toContain(
      "export function registerNewrelicTools(server: { tool: (...args: never) => unknown }): void {",
    );
    expect(src).toContain("const reg = createZodToolRegistrar(createRegisterSimpleTool(server));");
    expect(src).not.toContain("transport");
  });

  it("uses server/rest-tool-kit wiring for rest-kit style", () => {
    const restSpec = parseSpec({
      ...JSON.parse(JSON.stringify({ ...spec, title: undefined, id: undefined })),
      style: "rest-kit",
      env: [{ vars: ["NR_TOKEN"], local: "hdrs", bindings: ["t"], auth: "bearer" }],
      // rest-kit cannot reference ${env.X} in fetchHelper — makeRestToolRegistrar resolves
      // the token itself, so no accessor exists to call. Literal-only fetchHelper here.
      fetchHelper: {
        local: "nrGet",
        base: "https://api.newrelic.com",
        inlineHeaders: { Accept: "application/json" },
      },
    });
    const tools = generate(restSpec).find((f) => displayPath(f.path) === "src/tools.ts")!.content;
    expect(tools).toContain('} from "../../../shared/rest-tool-kit.ts";');
    // The rest-kit registrar is built from `reg`, so it moves inside the register function.
    const fnAt = tools.indexOf("export function registerNewrelicTools(");
    expect(fnAt).toBeGreaterThan(-1);
    expect(tools.indexOf("const registerNewrelicTool = makeRestToolRegistrar({")).toBeGreaterThan(
      fnAt,
    );
    expect(bootstrapOf(restSpec)).toEqual({
      name: "newrelic",
      register: "registerNewrelicTools",
      entry: "connector-server",
      passesServer: false,
    });
  });

  it("propagates validation failures", () => {
    // Deviation from the brief's literal fixture: `{ local: "apiKey", base: "https://x" }`
    // drops `inlineHeaders`, which the hand-rolled schema refine requires, so parseSpec()
    // itself throws before generate() is ever reached. Preserving inlineHeaders keeps parseSpec
    // green and lets the fetchHelper.local/env.local "apiKey" collision surface from
    // validateSpec() inside generate(), which is what this test asserts on.
    const bad = parseSpec({ ...spec, fetchHelper: { ...spec.fetchHelper, local: "apiKey" } });
    expect(() => generate(bad)).toThrow(/apiKey/);
  });

  it("omits the jsonResult import for an all-stub hand-rolled spec", () => {
    const stubSpec = parseSpec({
      ...JSON.parse(JSON.stringify({ ...spec, title: undefined, id: undefined })),
      // A spec with no fetching tool emits no fetch helper, so its env accessor would be called by
      // nothing and validation refuses it (src/validate.ts). This case has no use for one.
      env: [],
      fetchHelper: {
        local: "nrGet",
        base: "https://api.newrelic.com",
        inlineHeaders: { Accept: "application/json" },
      },
      tools: [
        { name: "newrelic_application_list", description: "List APM applications.", impl: "stub" },
      ],
    });
    const src = generate(stubSpec).find((f) => displayPath(f.path) === "src/tools.ts")!.content;
    expect(src).not.toContain("jsonResult");
  });

  it("keeps the jsonResult import for a hand-rolled spec with one real tool", () => {
    const src = generate(spec).find((f) => displayPath(f.path) === "src/tools.ts")!.content;
    expect(src).toContain("mcpJsonResult as jsonResult");
  });

  it("omits the z import for a zero-tool spec", () => {
    const zeroToolSpec = parseSpec({
      ...JSON.parse(JSON.stringify({ ...spec, title: undefined, id: undefined })),
      // A spec with no fetching tool emits no fetch helper, so its env accessor would be called by
      // nothing and validation refuses it (src/validate.ts). This case has no use for one.
      env: [],
      fetchHelper: {
        local: "nrGet",
        base: "https://api.newrelic.com",
        inlineHeaders: { Accept: "application/json" },
      },
      tools: [],
    });
    const src = generate(zeroToolSpec).find((f) => displayPath(f.path) === "src/tools.ts")!.content;
    expect(src).not.toContain("import { z }");
  });

  it("keeps the z import for a spec with tools", () => {
    const src = generate(spec).find((f) => displayPath(f.path) === "src/tools.ts")!.content;
    expect(src).toContain("import { z }");
  });

  it("produces a formattable, well-seamed tools.ts for a full newrelic-shaped spec", () => {
    const files = formatAll(generate(spec));
    const src = files.find((f) => displayPath(f.path) === "src/tools.ts")!.content;
    expect(src.startsWith('import { z } from "zod";\nimport {')).toBe(true);
    expect(src).toContain("export const NEWRELIC_TOOL_NAMES = [");
    expect(src.endsWith("}\n")).toBe(true);
    expect(src).not.toContain("\n\n\n");
    const server = files.find((f) => displayPath(f.path) === "src/server.ts")!.content;
    expect(server.endsWith("await start();\n")).toBe(true);
    expect(server).not.toContain("\n\n\n");
  });
});

const handRolled = parseSpec({
  name: "acme",
  displayName: "Acme",
  description: "d.",
  serviceLabel: "Acme",
  style: "hand-rolled",
  env: [{ vars: ["ACME_TOKEN"], local: "headers", bindings: ["t"], auth: "bearer" }],
  fetchHelper: { local: "acmeGet", base: "https://api.acme.test", headers: "headers" },
  tools: [{ name: "acme_item_list", description: "List items.", path: "/v1/items" }],
});

const restKit = parseSpec({
  name: "acme",
  displayName: "Acme",
  description: "d.",
  serviceLabel: "Acme",
  style: "rest-kit",
  env: [{ vars: ["ACME_TOKEN"], local: "hdrs", bindings: ["t"], auth: "bearer" }],
  fetchHelper: { local: "acmeFetch", base: "https://api.acme.test" },
  tools: [{ name: "acme_item_list", description: "List items.", path: "/v1/items" }],
});

function server(spec: Parameters<typeof generate>[0], target?: "servers" | "standalone"): string {
  const opts = target === undefined ? undefined : { target };
  return generate(spec, opts).find((f) => displayPath(f.path) === "src/server.ts")!.content;
}

function tools(spec: Parameters<typeof generate>[0]): string {
  return generate(spec).find((f) => displayPath(f.path) === "src/tools.ts")!.content;
}

describe("generate target", () => {
  it("defaults to servers, keeping relative shared imports", () => {
    expect(tools(handRolled)).toContain('} from "../../../shared/mcp-tool-kit.ts";');
    expect(tools(handRolled)).not.toContain("@nimbus-dev/sdk/connector-kit");
    expect(server(handRolled)).toContain("../../../shared/connector-server.ts");
  });

  it("emits no src/tools.ts for standalone", () => {
    const paths = generate(handRolled, { target: "standalone" }).map((f) => displayPath(f.path));
    expect(paths).toContain("src/server.ts");
    expect(paths).not.toContain("src/tools.ts");
  });

  it("emits one kit import for standalone hand-rolled", () => {
    const src = server(handRolled, "standalone");
    expect(src).toContain('} from "@nimbus-dev/sdk/connector-kit";');
    expect(src).not.toContain("../../shared/");
    expect(src.match(/@nimbus-dev\/sdk\/connector-kit/g)).toHaveLength(1);
  });

  it("emits one kit import for standalone rest-kit, including makeRestToolRegistrar", () => {
    const src = server(restKit, "standalone");
    expect(src).toContain("makeRestToolRegistrar,");
    expect(src).not.toContain("../../shared/");
    expect(src.match(/@nimbus-dev\/sdk\/connector-kit/g)).toHaveLength(1);
  });

  it("omits jsonResult for an all-stub standalone hand-rolled spec", () => {
    const allStub = parseSpec({
      name: "acme",
      displayName: "Acme",
      description: "d.",
      serviceLabel: "Acme",
      style: "hand-rolled",
      // A spec with no fetching tool emits no fetch helper, so its env accessor would be called by
      // nothing and validation refuses it (src/validate.ts). This case has no use for one.
      env: [],
      fetchHelper: {
        local: "acmeGet",
        base: "https://api.acme.test",
        inlineHeaders: { Accept: "application/json" },
      },
      tools: [{ name: "acme_write", description: "Write.", impl: "stub" }],
    });
    const src = server(allStub, "standalone");
    expect(src).not.toContain("jsonResult");
    expect(src).toContain(
      'import { createRegisterSimpleTool, createZodToolRegistrar } from "@nimbus-dev/sdk/connector-kit";',
    );
  });

  it("no relative import escapes a standalone package", () => {
    for (const spec of [handRolled, restKit]) {
      const srcFiles = generate(spec, { target: "standalone" }).filter((f) => f.path[0] === "src");
      expect(srcFiles.length).toBeGreaterThan(0);
      for (const f of srcFiles) {
        // Only import specifiers matter. A filesystem path such as
        // resolve(fileURLToPath(import.meta.url), "../../nimbus.extension.json") is not an
        // import and is legitimate inside the package — the manifest sits at the package root
        // in both targets.
        const specifiers = [...f.content.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
        for (const s of specifiers) {
          expect(s?.startsWith("..")).toBe(false);
        }
      }
    }
  });

  it("adds biome.json to the standalone tree and only there", () => {
    const standalone = generate(handRolled, { target: "standalone" }).map((f) =>
      displayPath(f.path),
    );
    expect(standalone).toContain("biome.json");
    expect(generate(handRolled).map((f) => displayPath(f.path))).not.toContain("biome.json");
  });

  it("sorts the standalone import block the way `biome check` demands", () => {
    // The kit is a package specifier, so it sorts with the other packages — after
    // "@modelcontextprotocol/*" and before "zod" — not into the trailing relative-import
    // group where the servers target's "../../shared/*" import lives. Getting this wrong
    // makes every generated package fail its own `bun run lint` on the first run.
    for (const spec of [handRolled, restKit]) {
      const lines = server(spec, "standalone").split("\n");
      const kit = lines.findIndex((l) => l.includes("@nimbus-dev/sdk/connector-kit"));
      const stdio = lines.findIndex((l) => l.includes("server/stdio.js"));
      const zod = lines.indexOf('import { z } from "zod";');
      expect(stdio).toBeGreaterThanOrEqual(0);
      expect(zod).toBeGreaterThanOrEqual(0);
      expect(kit).toBeGreaterThan(stdio);
      expect(kit).toBeLessThan(zod);
      // No blank line anywhere inside the import block.
      expect(lines.slice(0, zod + 1).some((l) => l === "")).toBe(false);
    }
  });

  it("runs the servers-target import block straight from zod into the relative group", () => {
    for (const spec of [handRolled, restKit]) {
      const lines = tools(spec).split("\n");
      const zod = lines.indexOf('import { z } from "zod";');
      expect(zod).toBe(0);
      expect(lines[zod + 1]).toStartWith("import {");
    }
  });

  it("sandbox tests are identical for both targets", () => {
    for (const spec of [handRolled, restKit]) {
      const find = (target?: "standalone") =>
        generate(spec, target === undefined ? undefined : { target }).find(
          (f) => displayPath(f.path) === "test/sandbox.test.ts",
        );
      const serversSandbox = find();
      const standaloneSandbox = find("standalone");
      // Assert the file exists first. Comparing `?.content` alone passed as
      // `undefined === undefined` if emitSandboxTest were dropped from generate()
      // entirely — the exact deletion this test is supposed to catch.
      expect(serversSandbox).toBeDefined();
      expect(standaloneSandbox).toBeDefined();
      expect(serversSandbox?.content).toContain("runSandboxContractTests");
      expect(serversSandbox?.content).toBe(standaloneSandbox?.content);
    }
  });
});

function fixture(name: string): ReturnType<typeof parseSpec> {
  const path = join(import.meta.dir, "..", "..", "fixtures", `${name}.spec.json`);
  return parseSpec(JSON.parse(readFileSync(path, "utf8")));
}

function file(spec: ReturnType<typeof parseSpec>, path: string): string {
  const found = generate(spec).find((f) => displayPath(f.path) === path);
  if (found === undefined) throw new Error(`no ${path} emitted`);
  return found.content;
}

/**
 * The emitted `src/server.ts` as the bootstrap `--from-connector` accepts, which pins every
 * statement and argument of the parsed module, or undefined when it is anything else.
 */
function bootstrapOf(spec: ReturnType<typeof parseSpec>): Bootstrap | undefined {
  return recognizeBootstrap(parseModule(file(spec, "src/server.ts")));
}

describe("servers target (the nimbus-mcp-servers layout)", () => {
  const newrelicSpec = fixture("newrelic");

  it("servers target emits server.ts and tools.ts", () => {
    const paths = generate(newrelicSpec).map((f) => displayPath(f.path));
    expect(paths).toContain("src/server.ts");
    expect(paths).toContain("src/tools.ts");
  });

  it("bootstrap is the imports, the server, the register call and the start, per style", () => {
    for (const s of [newrelicSpec, fixture("discord"), fixture("mercury")]) {
      expect(bootstrapOf(s)).toEqual({
        name: s.name,
        register: `register${s.title.replaceAll(/[^A-Za-z0-9]/g, "")}Tools`,
        entry: s.name === "mercury" ? "read-only" : "connector-server",
        passesServer: false,
      });
    }
  });

  it("tools.ts exports the names and the register function", () => {
    const src = file(newrelicSpec, "src/tools.ts");
    expect(src).toContain("export const NEWRELIC_TOOL_NAMES = [");
    const names = newrelicSpec.tools.map((t) => JSON.stringify(t.name));
    const listed = src.slice(src.indexOf("NEWRELIC_TOOL_NAMES"), src.indexOf("] as const;"));
    expect([...listed.matchAll(/"[^"]+"/g)].map((m) => m[0])).toEqual(names);
    expect(src).toContain("export function registerNewrelicTools(");
  });

  it("hyphenated id", () => {
    const meet = fixture("google-meet");
    const src = file(meet, "src/tools.ts");
    expect(src).toContain("export const GOOGLE_MEET_TOOL_NAMES = [");
    expect(src).toContain("export function registerGoogleMeetTools(");
    expect(file(meet, "src/server.ts")).toContain("registerGoogleMeetTools(server)");
  });

  it("no pre-move paths", () => {
    for (const name of ["newrelic", "discord", "mercury", "zzsearch", "zzsearchstub"]) {
      const files = generate(fixture(name));
      for (const f of files) {
        expect(f.content).not.toMatch(/(?<!\.\.\/)\.\.\/\.\.\/shared\//);
        expect(f.content).not.toContain("../../../tsconfig.base.json");
      }
      const tsconfig = JSON.parse(file(fixture(name), "tsconfig.json")) as { extends: string };
      expect(tsconfig.extends).toBe("../../tsconfig.base.json");
      const pkg = JSON.parse(file(fixture(name), "package.json")) as { private: boolean };
      expect(pkg.private).toBe(true);
    }
  });
});

describe("a cli spec on the standalone target", () => {
  it("is refused by name, pointing at the target that can build it", () => {
    const raw = JSON.parse(
      readFileSync(join(import.meta.dir, "..", "..", "fixtures", "zzcli.spec.json"), "utf8"),
    ) as unknown;
    const cli = parseSpec(raw);
    expect(() => generate(cli, { target: "standalone" })).toThrow(
      /zzcli declares "cli", which the standalone target cannot build/,
    );
    expect(() => generate(cli, { target: "servers" })).not.toThrow();
  });
});
