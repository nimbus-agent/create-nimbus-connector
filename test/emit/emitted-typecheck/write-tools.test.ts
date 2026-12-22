/** Real tsc over servers-target write tools, against stand-ins for the consent registrar. */

import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generate } from "../../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../../src/format.ts";
import { run } from "../../../src/golden/run.ts";
import { parseSpec } from "../../../src/spec.ts";
import {
  BIOME_BIN,
  ENV_JSON_API_STANDIN,
  NIMBUS_COMPILER_OPTIONS,
  REPO_ROOT,
  tmp,
} from "./compile.ts";

afterAll(tmp.cleanup);

/**
 * Stand-ins for the shared modules a servers-target WRITE connector imports, written here as
 * type signatures from the shapes src/emit/server/consent.ts assumes — NOT copies of the real
 * (AGPL-3.0-only) `shared/consent-kit.ts`, `shared/mcp-tool-kit.ts` or
 * `shared/rest-tool-kit.ts`. `declare` only: nothing here runs.
 *
 * Unlike MCP_TOOL_KIT_STANDIN these are typed as strictly as the registration contract is,
 * because the defects this block exists for are type defects: a config argument in the wrong
 * position, a `scopeTargetOf` value that can be `undefined`, a `capturePreState` that does not
 * return a record, a handler that does not resolve to an MCP result. `WriteToolRegistrar` takes
 * its config SECOND, as the target's does. Whether these stand-ins still match the real modules
 * is the acceptance run's question, not this file's.
 */
const CONSENT_TOOL_KIT_STANDIN = `export type McpListResult = { content: Array<{ type: "text"; text: string }> };
export type ZodObjectSchema<T> = {
  readonly shape: Record<string, unknown>;
  safeParse: (
    args: unknown,
  ) => { success: true; data: T } | { success: false; error: { message: string } };
};
export type ZodToolRegistrar = <T>(
  name: string,
  description: string,
  schema: ZodObjectSchema<T>,
  handler: (args: T) => Promise<McpListResult>,
) => void;
export type HttpJsonBodyResponse = { ok: boolean; status: number; json: unknown; text: string };
export declare function createRegisterSimpleTool(server: { tool: (...args: never) => unknown }): unknown;
export declare function createZodToolRegistrar(register: unknown): ZodToolRegistrar;
export declare function encodeBasicAuthHeader(id: string, secret: string): string;
export declare function mcpJsonResult(data: unknown): McpListResult;
export declare function mcpJsonResultIfOk(
  serviceLabel: string,
  res: HttpJsonBodyResponse,
  snippetMax?: number,
): McpListResult;
export declare function requireProcessEnv(name: string): string;
`;

const CONSENT_KIT_STANDIN = `import type { McpListResult, ZodObjectSchema } from "./mcp-tool-kit.ts";
type Tool = (...args: never) => unknown;
export type ConsentServer =
  | { tool: Tool; registerTool: Tool; sendLoggingMessage: Tool }
  | { layer: unknown; tool: Tool };
export type WriteToolConfig<T> = {
  readonly mutates: string;
  readonly recoverable: boolean;
  readonly capturePreState?: (args: T) => Promise<Record<string, unknown>>;
  readonly scopeTargetOf: (args: T) => { kind: string; value: string };
  readonly scopeTargetsOf?: (args: T) => ReadonlyArray<{ kind: string; value: string }>;
  readonly refuseBefore?: (args: T) => string | undefined;
};
export type WriteToolRegistrar = <T>(
  name: string,
  cfg: WriteToolConfig<T>,
  description: string,
  schema: ZodObjectSchema<T>,
  handler: (args: T) => Promise<McpListResult>,
) => void;
export declare function createWriteToolRegistrar(
  server: ConsentServer,
  cfg: { readonly connector: string; readonly scopeEnv: string; readonly scopeKinds: readonly string[] },
): WriteToolRegistrar;
`;

const CONSENT_REST_TOOL_KIT_STANDIN = `import type { WriteToolConfig, WriteToolRegistrar } from "./consent-kit.ts";
import type { HttpJsonBodyResponse, ZodObjectSchema, ZodToolRegistrar } from "./mcp-tool-kit.ts";
export declare function makeRestToolRegistrar(cfg: {
  readonly registrar: ZodToolRegistrar;
  readonly tokenEnv: string;
  readonly serviceLabel: string;
  readonly fetch: (token: string, path: string, init?: RequestInit) => Promise<HttpJsonBodyResponse>;
}): <T>(
  name: string,
  description: string,
  schema: ZodObjectSchema<T>,
  buildPath: (args: T) => string,
  buildInit?: (args: T) => RequestInit,
) => void;
export declare function makeRestWriteToolRegistrar(cfg: {
  readonly registerWriteTool: WriteToolRegistrar;
  readonly tokenEnv: string;
  readonly serviceLabel: string;
  readonly fetch: (token: string, path: string, init?: RequestInit) => Promise<HttpJsonBodyResponse>;
  readonly snippetMax?: number;
}): <T>(
  name: string,
  cfg: WriteToolConfig<T>,
  description: string,
  schema: ZodObjectSchema<T>,
  buildPath: (args: T) => string,
  buildInit?: (args: T) => RequestInit,
) => void;
`;

const CONSENT_RUN_READ_ONLY_STANDIN = `import type { ZodToolRegistrar } from "./mcp-tool-kit.ts";
export type { ZodToolRegistrar };
export declare function runReadOnlyMcpConnector(
  serverName: string,
  register: (reg: ZodToolRegistrar, server: unknown) => void,
): Promise<void>;
`;

/** The servers-target bootstrap's server, which in the target is a `ConsentServer`. */
const CONSENT_CONNECTOR_SERVER_STANDIN = `import type { ConsentServer } from "./consent-kit.ts";
export declare function createConnectorServer(info: { name: string; version: string }): {
  server: ConsentServer;
  start(): Promise<void>;
};
`;

describe("servers-target write tools typecheck against the consent registrar", () => {
  /**
   * Every write fixture, plus a read-only-kit connector with one read and one write tool — the
   * only shape whose bootstrap hands the server over as a second callback argument. Parsed with
   * the real parseSpec: the write-safety fields ARE the subject here.
   */
  const readOnlyKit = {
    name: "zzrok",
    displayName: "Zz Rok",
    description: "d.",
    serviceLabel: "Zz Rok",
    style: "read-only-kit",
    fetchHelper: { local: "zzrokGet", base: "https://api.zzrok.test", inlineHeaders: {} },
    writeScope: { kinds: ["board"] },
    tools: [
      { name: "zzrok_board_list", description: "List boards.", path: "/v1/boards" },
      {
        name: "zzrok_board_delete",
        description: "Delete a board.",
        method: "DELETE",
        effect: "delete",
        mutates: "board.delete",
        recoverable: false,
        scopeTarget: { kind: "board", arg: "boardId" },
        preState: { path: "/v1/boards/${arg.boardId|enc}?view=${arg.view}" },
        args: {
          boardId: { type: "string", min: 1 },
          view: { type: "string", optional: true, default: "full" },
        },
        path: "/v1/boards/${arg.boardId|enc}",
      },
    ],
  };
  const fixtureDoc = (name: string): unknown =>
    JSON.parse(readFileSync(join(REPO_ROOT, "fixtures", `${name}.spec.json`), "utf8"));
  /**
   * zzwriterest with its tools replaced — the three rest-kit write shapes no fixture has: a write
   * whose URL is a query block, a write whose path and init callbacks read no arg (`body: {}`),
   * and a connector whose every tool is a write or a write stub, so it builds no read factory
   * and imports nothing from rest-tool-kit but the write registrar.
   */
  const restWrite = {
    description: "Remove.",
    method: "DELETE",
    effect: "delete",
    mutates: "item.remove",
    recoverable: true,
    scopeTarget: { kind: "item", arg: "itemId" },
    args: { itemId: { type: "string", min: 1 } },
  };
  const restWith = (tools: unknown[]): unknown => {
    const raw = fixtureDoc("zzwriterest") as { tools: unknown[] };
    return { ...raw, tools };
  };
  const restList = { name: "zzwriterest_item_list", description: "List items.", path: "/v1/items" };
  const cases: [string, unknown][] = [
    ["zzwrite", fixtureDoc("zzwrite")],
    ["zzwriteonly", fixtureDoc("zzwriteonly")],
    ["zzwriterest", fixtureDoc("zzwriterest")],
    ["zzrok", readOnlyKit],
    // A hand-rolled getter and sender sharing one `JsonApiConfig`, its `headers` a named env
    // accessor passed by reference — zzrok covers the inline-headers arrow.
    [
      "zzjson",
      {
        name: "zzjson",
        displayName: "ZZ Json",
        description: "d.",
        serviceLabel: "ZZ Json",
        style: "hand-rolled",
        env: [{ vars: ["ZZJSON_TOKEN"], local: "authHeaders", auth: "bearer" }],
        fetchHelper: { local: "zzGet", base: "https://api.zzjson.test", headers: "authHeaders" },
        writeScope: { kinds: ["item"] },
        tools: [
          { name: "zzjson_item_list", description: "List items.", path: "/v1/items" },
          {
            name: "zzjson_item_create",
            description: "Create an item.",
            method: "POST",
            effect: "write",
            mutates: "item.create",
            recoverable: true,
            scopeTarget: { kind: "item", arg: "title" },
            path: "/v1/items",
            args: { title: { type: "string", min: 1 } },
          },
        ],
      },
    ],
    // The shared JSON client's query run (`renderSearchRun`): a mixed query (`?` written outright),
    // an all-guarded one (`qs` and the conditional `?`), a write carrying a query through the
    // sender, and a `pathWhen` guard with its own query.
    [
      "zzjsonquery",
      {
        name: "zzjsonquery",
        displayName: "ZZ Json Query",
        description: "d.",
        serviceLabel: "ZZ Json Query",
        style: "hand-rolled",
        env: [{ vars: ["ZZJSONQUERY_TOKEN"], local: "authHeaders", auth: "bearer" }],
        fetchHelper: {
          local: "zzGet",
          base: "https://api.zzjsonquery.test",
          headers: "authHeaders",
        },
        writeScope: { kinds: ["item"] },
        tools: [
          {
            name: "zzjsonquery_item_list",
            description: "List items.",
            path: "/v1/items",
            args: {
              limit: { type: "number", optional: true, default: 50 },
              after: { type: "string", optional: true },
            },
            query: [
              { name: "limit", arg: "limit" },
              { name: "after", arg: "after", omitWhen: "empty" },
            ],
          },
          {
            name: "zzjsonquery_item_page",
            description: "Page items.",
            path: "/v1/items/${arg.kind|enc}",
            args: {
              kind: { type: "string", min: 1 },
              after: { type: "string", optional: true },
            },
            query: [{ name: "after", arg: "after", omitWhen: "absent" }],
          },
          {
            name: "zzjsonquery_build_list",
            description: "List builds, of one app or of every app.",
            path: "/apps/${arg.appId|enc}/builds",
            pathWhen: [
              {
                absent: "appId",
                path: "/builds",
                query: [{ name: "state", arg: "state", omitWhen: "absent" }],
              },
            ],
            args: {
              appId: { type: "string", min: 1, optional: true },
              state: { type: "string", optional: true },
            },
          },
          {
            name: "zzjsonquery_item_create",
            description: "Create an item.",
            method: "POST",
            effect: "write",
            mutates: "item.create",
            recoverable: true,
            scopeTarget: { kind: "item", arg: "title" },
            path: "/v1/items",
            args: { title: { type: "string", min: 1 }, dryRun: { type: "boolean" } },
            query: [{ name: "dry_run", arg: "dryRun" }],
          },
        ],
      },
    ],
    [
      "zzrestquery",
      restWith([
        restList,
        {
          ...restWrite,
          name: "zzwriterest_item_remove",
          path: "/v1/items",
          query: [{ name: "id", arg: "itemId" }],
        },
      ]),
    ],
    [
      "zzrestnoparam",
      restWith([
        restList,
        { ...restWrite, name: "zzwriterest_item_remove", path: "/v1/items", body: {} },
      ]),
    ],
    [
      "zzrestallwrite",
      restWith([
        {
          ...restWrite,
          name: "zzwriterest_item_remove",
          recoverable: false,
          preState: { path: "/v1/items/${arg.itemId|enc}" },
          path: "/v1/items/${arg.itemId|enc}",
        },
        // `GET` with a write effect only because it is a stub: a stub issues no request, so it must
        // keep the default method, and a non-stub GET with a write effect is refused (src/spec.ts).
        {
          ...restWrite,
          name: "zzwriterest_item_purge",
          method: "GET",
          mutates: "item.purge",
          impl: "stub",
        },
      ]),
    ],
  ];

  for (const [name, doc] of cases) {
    it(`${name} compiles clean under Nimbus's own compilerOptions and lints clean`, async () => {
      const dir = tmp.make(`cnc-consent-tc-${name}-`);
      mkdirSync(join(dir, "shared"), { recursive: true });
      mkdirSync(join(dir, "connectors", name, "src"), { recursive: true });
      mkdirSync(join(dir, "node_modules"), { recursive: true });
      const shared: [string, string][] = [
        ["mcp-tool-kit.ts", CONSENT_TOOL_KIT_STANDIN],
        ["consent-kit.ts", CONSENT_KIT_STANDIN],
        ["env-json-api.ts", ENV_JSON_API_STANDIN],
        ["rest-tool-kit.ts", CONSENT_REST_TOOL_KIT_STANDIN],
        ["run-read-only-mcp-connector.ts", CONSENT_RUN_READ_ONLY_STANDIN],
        ["connector-server.ts", CONSENT_CONNECTOR_SERVER_STANDIN],
      ];
      for (const [file, content] of shared) writeFileSync(join(dir, "shared", file), content);
      symlinkSync(
        join(REPO_ROOT, "node_modules", "zod"),
        join(dir, "node_modules", "zod"),
        "junction",
      );

      await initFormatter();
      const spec = parseSpec(doc);
      const srcFiles = generate(spec, { target: "servers" }).filter((f) => f.path[0] === "src");
      for (const f of formatAll(srcFiles)) {
        writeFileSync(join(dir, "connectors", name, ...f.path), f.content, "utf8");
      }
      const tools = srcFiles.find((f) => f.path.join("/") === "src/tools.ts")!.content;
      // Every case is a write connector: the consent registrar is what is under test.
      expect(tools).toContain("createWriteToolRegistrar(");
      if (name === "zzrestallwrite") {
        // The shape this case exists for: no read factory, and no import of one.
        expect(tools).not.toContain("makeRestToolRegistrar");
        expect(tools).not.toContain("const reg =");
      }

      // The env accessors read `process.env`; the target resolves it from @types/bun, which this
      // throwaway directory has no install of. One ambient line, no more than the code reads.
      writeFileSync(
        join(dir, "connectors", name, "process.d.ts"),
        "declare const process: { env: Record<string, string | undefined> };\n",
        "utf8",
      );
      const tsconfigPath = join(dir, "connectors", name, "tsconfig.json");
      writeFileSync(
        tsconfigPath,
        `${JSON.stringify(
          {
            compilerOptions: { ...NIMBUS_COMPILER_OPTIONS, types: [], lib: ["ESNext", "DOM"] },
            include: ["src/**/*.ts", "process.d.ts"],
          },
          undefined,
          2,
        )}\n`,
        "utf8",
      );
      const tsc = run(["bunx", "tsc", "--noEmit", "-p", tsconfigPath], dir);
      expect(tsc.output).toBe("");
      expect(tsc.ok).toBe(true);

      // The servers target inherits the repository root's biome.json; the standalone one is the
      // closest stand-in this repository has for it, and it carries the two rules that matter
      // here — organizeImports and noUnusedVariables at "error".
      const biomeJson = generate(spec, { target: "standalone" }).find(
        (f) => f.path.join("/") === "biome.json",
      )!;
      writeFileSync(join(dir, "connectors", name, "biome.json"), biomeJson.content, "utf8");
      const biome = run([BIOME_BIN, "check", "src/"], join(dir, "connectors", name));
      expect(biome.output).not.toContain("organizeImports");
      expect(biome.ok).toBe(true);
    }, 120_000);
  }
});
