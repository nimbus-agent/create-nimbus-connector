import type { AstNode } from "../ast.ts";
import { importNames, importSource, isTypeOnlyImport } from "../read.ts";

const MCP_TOOL_KIT = "../../../shared/mcp-tool-kit.ts";
const REST_TOOL_KIT = "../../../shared/rest-tool-kit.ts";
const CLI_JSON_KIT = "../../../shared/cli-json-kit.ts";
const NIMBUS_SPAWN = "../../../shared/nimbus-spawn.ts";
const RUN_CLI_JSON = "../../../shared/run-cli-json.ts";

/** The slice of a raw derived spec the kit-import rule reads. */
type RawSpec = {
  readonly style?: unknown;
  readonly writeScope?: unknown;
  readonly cli?: {
    readonly argGuard?: unknown;
    readonly env?: unknown;
    readonly projectArgs?: unknown;
  };
  readonly env?: readonly { readonly auth?: unknown; readonly credentialsIn?: unknown }[];
  readonly tools: readonly {
    readonly impl?: unknown;
    readonly effect?: unknown;
    readonly preState?: unknown;
    readonly args?: Readonly<
      Record<string, { readonly type?: unknown; readonly values?: unknown }>
    >;
  }[];
};

/** The arg-guard helper a spec's `cli.argGuard` selects; `cliArg` when it names no provider. */
function guardNameFor(argGuard: unknown): string {
  if (argGuard === "aws") return "awsCliArg";
  if (argGuard === "az") return "azCliArg";
  return "cliArg";
}

/** One expected specifier: the exported name and, when aliased, the local binding. */
type Name = { readonly imported: string; readonly local: string };

const plain = (name: string): Name => ({ imported: name, local: name });

/**
 * The names a servers-target `tools.ts` imports from each shared kit, in the order the emitter
 * writes them (src/emit/server/index.ts: `kitImportNames` for hand-rolled and read-only-kit,
 * `restKitImportLines` for rest-kit). Restated here rather than imported: the deriver is the
 * emitter's inverse and reads nothing from it, and the round-trip suite holds the two equal.
 *
 * Each name tracks one choice the spec makes, so a list that differs is a module some other
 * spec emits — or none does:
 * - the two registrar primitives exactly when the plain registrar is built, which is when a tool
 *   other than a consent write exists or there are no tools (and never on read-only-kit, whose
 *   runner builds it);
 * - `requireProcessEnv` (rest-kit) exactly when a consent write reads a before-state;
 * - `makeRestToolRegistrar` / `makeRestWriteToolRegistrar` exactly when their factory is built;
 * - `encodeBasicAuthHeader` and `mcpJsonResult as jsonResult` (hand styles) exactly when an env
 *   entry or a rest tool calls them.
 *
 * The spec is RAW, so an absent `effect` or `impl` is read as `parseSpec` defaults it: no
 * `effect` is a read (`isWrite`) and no `impl` is a rest tool. Both defaults are pinned by
 * test/derive/kit-imports.test.ts against `parseSpec` itself, so a change to either default
 * fails there instead of silently shifting which names this list expects.
 */
export function expectedKitImports(spec: RawSpec): Map<string, readonly Name[]> {
  const writes = spec.writeScope === undefined ? [] : spec.tools.filter((t) => isWrite(t.effect));
  const needsRead = spec.tools.length === 0 || writes.length < spec.tools.length;

  if (spec.style === "rest-kit") {
    return new Map([
      [
        MCP_TOOL_KIT,
        [
          ...(needsRead
            ? [plain("createRegisterSimpleTool"), plain("createZodToolRegistrar")]
            : []),
          ...(writes.some((t) => t.preState !== undefined) ? [plain("requireProcessEnv")] : []),
        ],
      ],
      [
        REST_TOOL_KIT,
        [
          ...(needsRead ? [plain("makeRestToolRegistrar")] : []),
          ...(writes.length > 0 ? [plain("makeRestWriteToolRegistrar")] : []),
        ],
      ],
    ]);
  }

  const basic = (spec.env ?? []).some(
    (e) => e.auth === "basic" || (e.auth === "client-credentials" && e.credentialsIn === "basic"),
  );
  const rest = spec.tools.some((t) => t.impl === undefined || t.impl === "rest");
  const cli = spec.tools.some((t) => t.impl === "cli");
  return new Map([
    ...cliKitImports(spec, writes),
    [
      MCP_TOOL_KIT,
      [
        ...(spec.style !== "read-only-kit" && needsRead
          ? [plain("createRegisterSimpleTool"), plain("createZodToolRegistrar")]
          : []),
        ...(basic ? [plain("encodeBasicAuthHeader")] : []),
        ...(rest || cli ? [{ imported: "mcpJsonResult", local: "jsonResult" }] : []),
      ],
    ],
    [REST_TOOL_KIT, []],
  ]);
}

/**
 * The three CLI kits' imports (src/emit/server/cli.ts's `cliKitNames` and the two single-name
 * imports beside it): the runner and `nimbusSpawn` when a `cli` read or a before-state read runs
 * it, `runCliOkThrowing` when a `cli` write does, the guard when a `cli` tool has a plain string
 * arg, and the gcloud helpers by `cli.env` / `cli.projectArgs`. Biome orders the kit's names, so
 * they are sorted here the way it sorts them.
 */
function cliKitImports(
  spec: RawSpec,
  writes: readonly RawSpec["tools"][number][],
): [string, readonly Name[]][] {
  const tools = spec.tools.filter((t) => t.impl === "cli");
  const cliWrites = tools.filter((t) => writes.includes(t));
  const runner = tools.some(
    (t) =>
      !cliWrites.includes(t) ||
      (typeof t.preState === "object" && t.preState !== null && "command" in t.preState),
  );
  const write = cliWrites.length > 0;
  const guard = tools.some((t) =>
    Object.values(t.args ?? {}).some((a) => a.type === "string" && a.values === undefined),
  );
  const argGuard = spec.cli?.argGuard;
  const guardName = guardNameFor(argGuard);
  const kit = [
    ...(runner ? ["createCliJsonRunner"] : []),
    ...(guard ? [guardName] : []),
    ...(spec.cli?.env === "gcloud" && (runner || write) ? ["gcloudEnv"] : []),
    ...(spec.cli?.projectArgs === "gcloud" ? ["gcloudProjectArgs"] : []),
  ].sort((a, b) => {
    // Biome's named-import order: first letter case-insensitively, then ordinal.
    const la = a.charAt(0).toLowerCase();
    const lb = b.charAt(0).toLowerCase();
    if (la !== lb) return la < lb ? -1 : 1;
    return a < b ? -1 : 1;
  });
  return [
    [CLI_JSON_KIT, kit.map(plain)],
    [NIMBUS_SPAWN, runner ? [plain("nimbusSpawn")] : []],
    [RUN_CLI_JSON, write ? [plain("runCliOkThrowing")] : []],
  ];
}

function isWrite(effect: unknown): boolean {
  return effect !== undefined && effect !== "read";
}

/**
 * The first kit whose import does not name exactly the expected list, in order: one value import
 * when the list is non-empty, none when it is empty. The frame claims these imports by source,
 * before any tool is read, so this is the one place their names are held to the spec.
 */
export function kitImportMismatch(
  statements: readonly AstNode[],
  spec: RawSpec,
): string | undefined {
  for (const [source, expected] of expectedKitImports(spec)) {
    const imports = statements.filter((s) => importSource(s) === source);
    if (expected.length === 0) {
      if (imports.length !== 0) return source;
      continue;
    }
    const only = imports[0];
    if (imports.length !== 1 || isTypeOnlyImport(only)) return source;
    const names = importNames(only);
    const same =
      names?.length === expected.length &&
      names.every(
        (n, i) =>
          !n.isType && n.imported === expected[i]?.imported && n.local === expected[i].local,
      );
    if (!same) return source;
  }
  return undefined;
}
