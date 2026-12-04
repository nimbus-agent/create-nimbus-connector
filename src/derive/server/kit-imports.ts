import type { AstNode } from "../ast.ts";
import { importNames, importSource, isTypeOnlyImport } from "../read.ts";

const MCP_TOOL_KIT = "../../../shared/mcp-tool-kit.ts";
const REST_TOOL_KIT = "../../../shared/rest-tool-kit.ts";

/** The slice of a raw derived spec the kit-import rule reads. */
type RawSpec = {
  readonly style?: unknown;
  readonly writeScope?: unknown;
  readonly env?: readonly { readonly auth?: unknown; readonly credentialsIn?: unknown }[];
  readonly tools: readonly {
    readonly impl?: unknown;
    readonly effect?: unknown;
    readonly preState?: unknown;
  }[];
};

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
  return new Map([
    [
      MCP_TOOL_KIT,
      [
        ...(spec.style !== "read-only-kit" && needsRead
          ? [plain("createRegisterSimpleTool"), plain("createZodToolRegistrar")]
          : []),
        ...(basic ? [plain("encodeBasicAuthHeader")] : []),
        ...(rest ? [{ imported: "mcpJsonResult", local: "jsonResult" }] : []),
      ],
    ],
    [REST_TOOL_KIT, []],
  ]);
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
