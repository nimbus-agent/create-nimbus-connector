import { afterAll, describe, expect, it } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  addExportEntry,
  findServersRoot,
  NIMBUS_GATEWAY_MARKER,
  readDependencyRanges,
  samePath,
} from "../src/servers-root.ts";
import { tempDirs } from "./support/tmp.ts";

const tmp = tempDirs();
afterAll(tmp.cleanup);

/** A hand-built root: shared/connector-server.ts and connectors/, nothing else. */
function fakeRoot(): string {
  const root = tmp.make("servers-root-");
  mkdirSync(join(root, "shared"), { recursive: true });
  writeFileSync(join(root, "shared", "connector-server.ts"), "");
  mkdirSync(join(root, "connectors"), { recursive: true });
  return root;
}

const EXPORTS = [
  '    ".": "./standalone/src/bin.ts"',
  '    "./package.json": "./package.json"',
  '    "./shared/x.ts": "./shared/x.ts"',
  '    "./airflow": "./connectors/airflow/src/server.ts"',
  '    "./zotero": "./connectors/zotero/src/server.ts"',
];

function pkgText(eol = "\n", lines: readonly string[] = EXPORTS, indent = "  "): string {
  const inner = lines.map((l) => l.replace(/^ {4}/, indent + indent)).join(`,${eol}`);
  return (
    [
      "{",
      `${indent}"name": "x",`,
      `${indent}"exports": {`,
      inner,
      `${indent}},`,
      `${indent}"license": "AGPL-3.0-only"`,
      "}",
    ].join(eol) + eol
  );
}

describe("findServersRoot", () => {
  it("finds a root two levels up", () => {
    const root = fakeRoot();
    const deep = join(root, "connectors", "acme");
    mkdirSync(deep, { recursive: true });
    expect(findServersRoot(deep)).toBe(root);
  });

  it("does not take connectors/ alone for a root", () => {
    const dir = tmp.make("not-root-");
    mkdirSync(join(dir, "connectors"), { recursive: true });
    expect(findServersRoot(dir)).toBeUndefined();
  });

  it("does not take shared/connector-server.ts without connectors/ for a root", () => {
    const dir = tmp.make("no-connectors-");
    mkdirSync(join(dir, "shared"), { recursive: true });
    writeFileSync(join(dir, "shared", "connector-server.ts"), "");
    expect(findServersRoot(dir)).toBeUndefined();
  });

  it("starts from a directory that does not exist yet", () => {
    const root = fakeRoot();
    expect(findServersRoot(join(root, "connectors", "acme"))).toBe(root);
  });
});

describe("addExportEntry", () => {
  it("inserts in sorted position among connector keys", () => {
    const { text, replaced } = addExportEntry(pkgText(), "acme", false);
    expect(replaced).toBe(false);
    const keys = Object.keys(JSON.parse(text).exports);
    expect(keys).toEqual([
      ".",
      "./package.json",
      "./shared/x.ts",
      "./acme",
      "./airflow",
      "./zotero",
    ]);
    expect(JSON.parse(text).exports["./acme"]).toBe("./connectors/acme/src/server.ts");
    expect(text).toContain('    "./acme": "./connectors/acme/src/server.ts",\n');
  });

  it("inserts between neighbours", () => {
    const keys = Object.keys(JSON.parse(addExportEntry(pkgText(), "bravo", false).text).exports);
    expect(keys.slice(-3)).toEqual(["./airflow", "./bravo", "./zotero"]);
  });

  it("appends after the last connector key with correct commas", () => {
    const { text } = addExportEntry(pkgText(), "zzz", false);
    expect(Object.keys(JSON.parse(text).exports).at(-1)).toBe("./zzz");
    expect(text).toContain('"./zotero": "./connectors/zotero/src/server.ts",\n');
    expect(text).toContain('"./zzz": "./connectors/zzz/src/server.ts"\n  },');
  });

  it("goes after the last connector key when the keys are unsorted", () => {
    const lines = [
      '    ".": "./standalone/src/bin.ts"',
      '    "./zotero": "./connectors/zotero/src/server.ts"',
      '    "./airflow": "./connectors/airflow/src/server.ts"',
    ];
    const keys = Object.keys(
      JSON.parse(addExportEntry(pkgText("\n", lines), "bravo", false).text).exports,
    );
    expect(keys).toEqual([".", "./zotero", "./airflow", "./bravo"]);
  });

  it("inserts after the last entry when there is no connector key yet", () => {
    const lines = ['    ".": "./standalone/src/bin.ts"', '    "./package.json": "./package.json"'];
    const keys = Object.keys(
      JSON.parse(addExportEntry(pkgText("\n", lines), "acme", false).text).exports,
    );
    expect(keys).toEqual([".", "./package.json", "./acme"]);
  });

  it("refuses a duplicate without force, naming the key", () => {
    expect(() => addExportEntry(pkgText(), "airflow", false)).toThrow('"./airflow" already exists');
  });

  it("replaces a duplicate with force, leaving the key count unchanged", () => {
    const text = pkgText().replace("./connectors/airflow/src/server.ts", "./old.ts");
    const out = addExportEntry(text, "airflow", true);
    expect(out.replaced).toBe(true);
    const exports = JSON.parse(out.text).exports;
    expect(Object.keys(exports)).toHaveLength(5);
    expect(exports["./airflow"]).toBe("./connectors/airflow/src/server.ts");
  });

  it("keeps CRLF line endings", () => {
    const { text } = addExportEntry(pkgText("\r\n"), "acme", false);
    expect(text.replaceAll("\r\n", "")).not.toContain("\n");
    expect(text.endsWith("}\r\n")).toBe(true);
  });

  it("keeps a four-space indentation and a missing trailing newline", () => {
    const four = pkgText("\n", EXPORTS, "    ").trimEnd();
    const { text } = addExportEntry(four, "acme", false);
    expect(text).toContain('        "./acme": "./connectors/acme/src/server.ts",');
    expect(text.endsWith("\n")).toBe(false);
  });

  it("changes nothing outside the exports block", () => {
    const before = pkgText();
    const after = addExportEntry(before, "acme", false).text;
    expect(after.replace(/ {4}"\.\/acme".*\n/, "")).toBe(before);
  });

  it("refuses a package.json with no exports object", () => {
    expect(() => addExportEntry('{\n  "name": "x"\n}\n', "acme", false)).toThrow(/exports/);
  });

  it("refuses an exports entry it cannot edit line by line", () => {
    const text = pkgText("\n", ['    ".": {', '      "default": "./a.ts"', "    }"]);
    expect(() => addExportEntry(text, "acme", false)).toThrow(/exports/);
  });

  it("refuses an empty exports object", () => {
    expect(() => addExportEntry('{\n  "exports": {}\n}\n', "acme", false)).toThrow(/exports/);
  });
});

describe("readDependencyRanges", () => {
  it("reads the three ranges", () => {
    const root = fakeRoot();
    writeFileSync(
      join(root, "package.json"),
      JSON.stringify({
        dependencies: {
          "@modelcontextprotocol/sdk": "9.9.9",
          "@nimbus-dev/sdk": "^9.0.0",
          zod: "^9.1.0",
          other: "1",
        },
      }),
    );
    expect(readDependencyRanges(root)).toEqual({
      mcpSdk: "9.9.9",
      nimbusSdk: "^9.0.0",
      zod: "^9.1.0",
    });
  });

  it("is undefined when a range is missing, the file is missing, or it is not JSON", () => {
    const root = fakeRoot();
    expect(readDependencyRanges(root)).toBeUndefined();
    writeFileSync(join(root, "package.json"), JSON.stringify({ dependencies: { zod: "^4" } }));
    expect(readDependencyRanges(root)).toBeUndefined();
    writeFileSync(join(root, "package.json"), "{ nope");
    expect(readDependencyRanges(root)).toBeUndefined();
    writeFileSync(join(root, "package.json"), "[]");
    expect(readDependencyRanges(root)).toBeUndefined();
  });
});

describe("NIMBUS_GATEWAY_MARKER", () => {
  it("is the gateway connectors directory", () => {
    expect(NIMBUS_GATEWAY_MARKER).toBe(join("packages", "gateway", "src", "connectors"));
  });
});

describe("samePath", () => {
  it("ignores case only where the file system does", () => {
    expect(samePath("/Root/Connectors/acme", "/root/connectors/acme", "win32")).toBe(true);
    expect(samePath("/Root/Connectors/acme", "/root/connectors/acme", "darwin")).toBe(true);
    expect(samePath("/Root/Connectors/acme", "/root/connectors/acme", "linux")).toBe(false);
    expect(samePath("/root/a", "/root/a", "linux")).toBe(true);
    expect(samePath("/root/a", "/root/b")).toBe(false);
  });
});
