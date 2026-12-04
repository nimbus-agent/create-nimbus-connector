import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";

/**
 * What marks a directory as a Nimbus checkout: the gateway's connectors directory, which
 * `--gateway-wiring` writes into and `wiring:conformance` compares against. One constant, so the
 * flag and the script agree on the question by construction.
 */
export const NIMBUS_GATEWAY_MARKER = join("packages", "gateway", "src", "connectors");

/** The second file a Nimbus checkout must have beside {@link NIMBUS_GATEWAY_MARKER}. */
export const NIMBUS_GATEWAY_PACKAGE = join("packages", "gateway", "package.json");

const SERVER_MARKER = join("shared", "connector-server.ts");

/**
 * The nearest directory at or above `start` that is a nimbus-mcp-servers checkout: it has
 * shared/connector-server.ts and a connectors/ directory. `start` need not exist yet (the
 * connector's own directory usually does not), the walk simply climbs past it.
 */
export function findServersRoot(start: string): string | undefined {
  let dir = resolve(start);
  for (;;) {
    if (existsSync(join(dir, SERVER_MARKER)) && existsSync(join(dir, "connectors"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return undefined;
    dir = parent;
  }
}

export type DependencyRanges = {
  readonly mcpSdk: string;
  readonly nimbusSdk: string;
  readonly zod: string;
};

/** The ranges the root package.json declares, or undefined when any of the three is absent. */
export function readDependencyRanges(root: string): DependencyRanges | undefined {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(join(root, "package.json"), "utf8"));
  } catch {
    return undefined;
  }
  if (typeof parsed !== "object" || parsed === null) return undefined;
  const deps: unknown = (parsed as { dependencies?: unknown }).dependencies;
  if (typeof deps !== "object" || deps === null) return undefined;
  const range = (name: string): string | undefined => {
    const v = (deps as Record<string, unknown>)[name];
    return typeof v === "string" ? v : undefined;
  };
  const mcpSdk = range("@modelcontextprotocol/sdk");
  const nimbusSdk = range("@nimbus-dev/sdk");
  const zod = range("zod");
  if (mcpSdk === undefined || nimbusSdk === undefined || zod === undefined) return undefined;
  return { mcpSdk, nimbusSdk, zod };
}

const CONNECTOR_KEY = /^\.\/[a-z0-9-]+$/;
const ENTRY_LINE = /^(\s*)"([^"\\]+)":\s*"((?:[^"\\]|\\.)*)"(,?)\s*$/;

/** The line-oriented edit needs one `"key": "value"` per line; anything else is refused. */
function unsupported(detail: string): Error {
  return new Error(
    `package.json "exports" ${detail}; add the entry by hand: ` +
      `"./<id>": "./connectors/<id>/src/server.ts"`,
  );
}

/**
 * Register `"./<id>": "./connectors/<id>/src/server.ts"` in the root package.json's `exports`,
 * editing the text rather than re-serialising it, so indentation, line endings and every other
 * line stay as they were. The new key goes in sorted position among the connector keys
 * (`./<lowercase-id>`), or after the last of them when those are not sorted.
 */
export function addExportEntry(
  pkgJson: string,
  id: string,
  force: boolean,
): { text: string; replaced: boolean } {
  const eol = pkgJson.includes("\r\n") ? "\r\n" : "\n";
  const lines = pkgJson.split(/\r?\n/);
  const open = lines.findIndex((l) => /^\s*"exports":\s*\{\s*$/.test(l));
  if (open === -1) throw unsupported("was not found as an object opened on its own line");
  let close = -1;
  for (let i = open + 1; i < lines.length; i++) {
    if (/^\s*\},?\s*$/.test(lines[i] as string)) {
      close = i;
      break;
    }
  }
  if (close === -1 || close === open + 1) throw unsupported("is empty or unterminated");

  const entries = lines.slice(open + 1, close).map((l) => ENTRY_LINE.exec(l));
  if (entries.some((m) => m === null)) throw unsupported("holds an entry that spans lines");
  const rows = entries as RegExpExecArray[];
  const key = `./${id}`;
  const value = `./connectors/${id}/src/server.ts`;
  const indent = rows[0]?.[1] ?? "    ";

  const existing = rows.findIndex((m) => m[2] === key);
  if (existing !== -1) {
    if (!force)
      throw new Error(`package.json exports "${key}" already exists; pass --force to replace it`);
    const row = rows[existing] as RegExpExecArray;
    lines[open + 1 + existing] = `${row[1]}"${key}": "${value}"${row[4]}`;
    return { text: lines.join(eol), replaced: true };
  }

  const connectorRows = rows
    .map((m, i) => ({ key: m[2] as string, i }))
    .filter((r) => CONNECTOR_KEY.test(r.key));
  const sorted = connectorRows.every(
    (r, n) => n === 0 || (connectorRows[n - 1] as typeof r).key < r.key,
  );
  const before = sorted ? connectorRows.find((r) => r.key > key) : undefined;
  const afterIndex = before ? before.i - 1 : (connectorRows.at(-1)?.i ?? rows.length - 1);
  // Insert after row `afterIndex` (-1 would mean first, which cannot occur: "." precedes).
  const at = open + 1 + afterIndex + 1;
  const isLast = at === close;
  if (isLast) lines[at - 1] = `${lines[at - 1]},`;
  lines.splice(at, 0, `${indent}"${key}": "${value}"${isLast ? "" : ","}`);
  return { text: lines.join(eol), replaced: false };
}

/**
 * Whether two paths name the same place. Windows and macOS file systems are case-insensitive by
 * default, so `C:\\Root\\Connectors` and `c:\\root\\connectors` are one directory there.
 */
// Known edge: a case-sensitive APFS (or NTFS per-directory) volume is treated as case-insensitive.
export function samePath(a: string, b: string, platform: string = process.platform): boolean {
  const x = resolve(a);
  const y = resolve(b);
  return platform === "win32" || platform === "darwin"
    ? x.toLowerCase() === y.toLowerCase()
    : x === y;
}
