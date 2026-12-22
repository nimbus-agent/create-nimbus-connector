/** Real tsc over generated packages with a conditional query parameter or a pathWhen guard ladder. */

import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generate } from "../../../src/emit/index.ts";
import { emitTools } from "../../../src/emit/server/index.ts";
import { formatAll, initFormatter } from "../../../src/format.ts";
import { run } from "../../../src/golden/run.ts";
import { parseSpecSansWriteSafety } from "../../support/write-safety.ts";
import {
  CONNECTOR_SERVER_STANDIN,
  ENV_JSON_API_STANDIN,
  NIMBUS_COMPILER_OPTIONS,
  REPO_ROOT,
  RUN_READ_ONLY_STANDIN,
  tmp,
} from "./compile.ts";

afterAll(tmp.cleanup);

/**
 * A second, generically-typed stand-in for `shared/mcp-tool-kit.ts`, used by the
 * conditional-query-parameter compile below and the pathWhen guard-ladder compile that
 * follows it — NOT a replacement for MCP_TOOL_KIT_STANDIN above, which every other describe
 * block in this file keeps using unchanged.
 *
 * MCP_TOOL_KIT_STANDIN's `ZodToolRegistrar` deliberately types its handler's argument as
 * `never` ("loosely typed on purpose... not to reproduce every real overload" — see that
 * const's own comment) because no test that uses it ever reads a field off the handler
 * argument. The query test below was the first one that does: `p.limit`, `p.channelId`,
 * `p.after`. A `never`-typed `p` would fail every one of those with `TS2339` — confirmed by
 * hand, since `never` absorbs everything else TypeScript permits *except* a property read
 * (`p.foo` on a `never`-typed `p` is `TS2339`, unlike `p` typed `unknown`) — which is not the
 * defect either test exists to catch; both exist to catch a wrong emitted shape, not the
 * stand-in's own looseness. `T` is inferred from the emitted `z.object({...})` schema
 * argument, exactly as the real generated call site expects.
 */
const QUERY_TOOL_KIT_STANDIN = `import type { ZodObject, ZodRawShape, z } from "zod";
export type ZodToolRegistrar = <T extends ZodRawShape>(
  name: string,
  description: string,
  schema: ZodObject<T>,
  handler: (args: z.infer<ZodObject<T>>) => Promise<unknown>,
) => void;
export function createRegisterSimpleTool(_server: unknown): unknown {
  throw new Error("stub");
}
export function createZodToolRegistrar(_register: unknown): ZodToolRegistrar {
  throw new Error("stub");
}
export function mcpJsonResult(_data: unknown): unknown {
  throw new Error("stub");
}
`;

describe("a generated package with a conditional query parameter typechecks", () => {
  /**
   * A read-only-kit spec with one tool carrying both an unconditional query parameter
   * (`limit`) and a conditional one (`after`, omitWhen: "empty") — the only CI-runnable gate
   * that compiles the emitted `new URL(...)`/`searchParams` shape rather than string-matching
   * it. `fetchHelper.baseConst` is set deliberately: renderBaseConst (fetch-helper.ts) emits
   * the module-scope base const only when a read or write helper is also emitted, on the
   * theory that a spec whose tools are all stubs would otherwise declare a const nothing
   * reads. A query tool is a third reader of that const (baseExpr(spec) is spliced into the
   * path template's `prefix` so `new URL(...)` gets an absolute URL) — this spec's only tool
   * is a non-stub GET, which is also what makes renderReadHelper emit a helper, so the const
   * is never actually unreachable. Compiling here, rather than asserting the string, is what
   * would catch it if that reasoning were ever wrong: an unemitted `DISCORD_API` const would
   * fail as `TS2304: Cannot find name 'DISCORD_API'`, not silently pass a substring check.
   *
   * `handWritten: true` keeps this on the hand-written helpers, the only form that writes the
   * `new URL` run on the servers target; the shared JSON client's `URLSearchParams` run compiles in
   * the consent matrix below (`zzjsonquery`).
   */
  const spec = parseSpecSansWriteSafety({
    name: "discord",
    displayName: "Discord",
    description: "Discord connector.",
    serviceLabel: "Discord",
    style: "read-only-kit",
    fetchHelper: {
      local: "discordGet",
      base: "https://discord.com/api/v10",
      baseConst: "DISCORD_API",
      inlineHeaders: { Accept: "application/json" },
      handWritten: true,
    },
    tools: [
      {
        name: "discord_channel_messages",
        description: "List recent messages in a channel.",
        path: "/channels/${arg.channelId|enc}/messages",
        args: {
          channelId: { type: "string", min: 1 },
          limit: { type: "number", optional: true, default: 50 },
          after: { type: "string", optional: true },
        },
        query: [
          { name: "limit", arg: "limit" },
          { name: "after", arg: "after", omitWhen: "empty" },
        ],
      },
    ],
  });

  it("emits the module-scope base const the query branch's prefix references", () => {
    const out = emitTools(spec).content;
    expect(out).toContain('const DISCORD_API = "https://discord.com/api/v10";');
    expect(out).toContain("new URL(`${DISCORD_API}/channels/");
  });

  it("compiles clean under Nimbus's own compilerOptions", async () => {
    const dir = tmp.make("cnc-query-tc-");
    mkdirSync(join(dir, "shared"), { recursive: true });
    mkdirSync(join(dir, "connectors", "discord", "src"), { recursive: true });
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    writeFileSync(join(dir, "shared", "mcp-tool-kit.ts"), QUERY_TOOL_KIT_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "env-json-api.ts"), ENV_JSON_API_STANDIN, "utf8");
    writeFileSync(
      join(dir, "shared", "run-read-only-mcp-connector.ts"),
      RUN_READ_ONLY_STANDIN,
      "utf8",
    );
    writeFileSync(join(dir, "shared", "connector-server.ts"), CONNECTOR_SERVER_STANDIN, "utf8");
    // This is the first compile in this file whose spec has a non-search tool with declared
    // args, so it is the first that actually needs `zod` to resolve — every earlier compile's
    // spec is either wiring-only or a zero-arg search tool (usesZod is false for those; see
    // src/emit/server/index.ts). `moduleResolution: "bundler"` walks up through node_modules
    // directories from the compiled file, same as classic Node resolution, so a junction here
    // is enough to reach this project's own real `zod` dependency without a `bun install` in
    // the throwaway temp dir — same real-dependency approach standalone-acceptance uses, just
    // without a package manager in the loop.
    symlinkSync(
      join(REPO_ROOT, "node_modules", "zod"),
      join(dir, "node_modules", "zod"),
      "junction",
    );

    await initFormatter();
    const srcFiles = generate(spec, { target: "servers" }).filter((f) => f.path[0] === "src");
    expect(srcFiles.map((f) => f.path.join("/")).sort()).toEqual(["src/server.ts", "src/tools.ts"]);
    for (const f of formatAll(srcFiles)) {
      writeFileSync(join(dir, "connectors", "discord", ...f.path), f.content, "utf8");
    }
    const tsconfigPath = join(dir, "connectors", "discord", "tsconfig.json");
    // Same DOM-lib substitution as the other servers compiles above, and for the same
    // reason: this tsconfig lives in a throwaway temp dir with no node_modules/@types/bun to
    // resolve `types: ["bun"]` against.
    writeFileSync(
      tsconfigPath,
      `${JSON.stringify(
        {
          compilerOptions: { ...NIMBUS_COMPILER_OPTIONS, types: [], lib: ["ESNext", "DOM"] },
          include: ["src/**/*.ts"],
        },
        undefined,
        2,
      )}\n`,
      "utf8",
    );

    const { ok, output } = run(["bunx", "tsc", "--noEmit", "-p", tsconfigPath], dir);
    expect(output).not.toContain("TS6133"); // declared but never read (unused import/local)
    expect(output).not.toContain("TS2304"); // cannot find name (the base const gate)
    expect(output).not.toContain("TS2345"); // argument not assignable
    expect(output).toBe("");
    expect(ok).toBe(true);
  }, 120_000);
});

describe("a generated package with a pathWhen guard ladder typechecks", () => {
  /**
   * Closes the gap `docs/ROADMAP.md`'s *Known limitations* names under "An unguarded optional
   * argument interpolated into a path emits a package that does not typecheck": that bullet's
   * own text says "No gate in the merge gate catches it" and names this exact fix — "a
   * read-only-kit x servers case in emitted-typecheck.test.ts — that path IS compiled". Before
   * this test, `pathWhen`'s emitted `if` ladder (`tools-hand.ts`'s `renderTool`) was verified
   * only by the since-retired `diff:golden`'s byte comparison against real connectors, none of
   * which used it, and by the fixture round trip, which could not run until the deriver read a
   * ladder. Neither proves the emitted TypeScript actually compiles.
   *
   * `fetchHelper.local` is called through a plain accessor path (`isHandStyle` routes
   * `pathWhen` through `renderHandRolledTools` for BOTH `hand-rolled` and `read-only-kit`, per
   * that function's own header), so `read-only-kit` is the style that lets this compile against
   * local stand-ins the same way the query test above does — no `McpServer`/`StdioServerTransport`
   * import to fake.
   *
   * The spec mirrors `fixtures/zzcond.spec.json`'s shape (one guard, `buildId` absent selects
   * `/apps/${arg.appId|enc}`, the fallthrough `path` reads `buildId` itself) but declares
   * `style: "read-only-kit"` where the fixture is `"hand-rolled"`, since only the former is
   * compiled in this file.
   */
  const spec = parseSpecSansWriteSafety({
    name: "zzcond",
    displayName: "ZZ Conditional",
    description: "Synthetic fixture exercising pathWhen.",
    serviceLabel: "ZZCond",
    style: "read-only-kit",
    fetchHelper: {
      local: "zzcondGet",
      base: "https://api.zzcond.test",
      inlineHeaders: { Accept: "application/json" },
    },
    tools: [
      {
        name: "zzcond_get",
        description: "Fetch a build, or the app when no build is named.",
        path: "/builds/${arg.buildId|enc}",
        pathWhen: [{ absent: "buildId", path: "/apps/${arg.appId|enc}" }],
        args: {
          appId: { type: "string", min: 1 },
          buildId: { type: "string", min: 1, optional: true },
        },
      },
    ],
  });

  it("emits the guard's if statement ahead of the fallthrough return", () => {
    const out = emitTools(spec).content;
    expect(out).toContain("if (p.buildId === undefined) {");
    expect(out).toContain("encodeURIComponent(p.appId)");
    expect(out).toContain("encodeURIComponent(p.buildId)");
  });

  it("compiles clean under Nimbus's own compilerOptions", async () => {
    const dir = tmp.make("cnc-pathwhen-tc-");
    mkdirSync(join(dir, "shared"), { recursive: true });
    mkdirSync(join(dir, "connectors", "zzcond", "src"), { recursive: true });
    mkdirSync(join(dir, "node_modules"), { recursive: true });
    writeFileSync(join(dir, "shared", "mcp-tool-kit.ts"), QUERY_TOOL_KIT_STANDIN, "utf8");
    writeFileSync(join(dir, "shared", "env-json-api.ts"), ENV_JSON_API_STANDIN, "utf8");
    writeFileSync(
      join(dir, "shared", "run-read-only-mcp-connector.ts"),
      RUN_READ_ONLY_STANDIN,
      "utf8",
    );
    writeFileSync(join(dir, "shared", "connector-server.ts"), CONNECTOR_SERVER_STANDIN, "utf8");
    // Same junction as the query compile above, and for the same reason: this spec's tool
    // declares args, so its schema needs the real `zod` package to resolve.
    symlinkSync(
      join(REPO_ROOT, "node_modules", "zod"),
      join(dir, "node_modules", "zod"),
      "junction",
    );

    await initFormatter();
    const srcFiles = generate(spec, { target: "servers" }).filter((f) => f.path[0] === "src");
    expect(srcFiles.map((f) => f.path.join("/")).sort()).toEqual(["src/server.ts", "src/tools.ts"]);
    for (const f of formatAll(srcFiles)) {
      writeFileSync(join(dir, "connectors", "zzcond", ...f.path), f.content, "utf8");
    }
    const tsconfigPath = join(dir, "connectors", "zzcond", "tsconfig.json");
    // Same DOM-lib substitution as the other servers compiles above, and for the same
    // reason: this tsconfig lives in a throwaway temp dir with no node_modules/@types/bun to
    // resolve `types: ["bun"]` against.
    writeFileSync(
      tsconfigPath,
      `${JSON.stringify(
        {
          compilerOptions: { ...NIMBUS_COMPILER_OPTIONS, types: [], lib: ["ESNext", "DOM"] },
          include: ["src/**/*.ts"],
        },
        undefined,
        2,
      )}\n`,
      "utf8",
    );

    const { ok, output } = run(["bunx", "tsc", "--noEmit", "-p", tsconfigPath], dir);
    expect(output).not.toContain("TS6133"); // declared but never read (unused import/local)
    expect(output).not.toContain("TS2345"); // argument not assignable (encodeURIComponent vs string | undefined)
    expect(output).not.toContain("TS2339"); // property does not exist (a `never`-typed handler arg)
    expect(output).toBe("");
    expect(ok).toBe(true);
  }, 120_000);
});
