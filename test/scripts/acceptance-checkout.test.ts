import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  byCodeUnit,
  existingConnectors,
  readFixtures,
  readOrUndefined,
  snapshot,
} from "../../scripts/_lib/acceptance-checkout.ts";

const BINARY = Buffer.from([0xff, 0xfe, 0x00, 0x80]);
let dir: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), "cnc-checkout-"));
  for (const sub of ["connectors/alpha", "connectors/beta", "node_modules/x", ".git", "fixtures"]) {
    mkdirSync(join(dir, sub), { recursive: true });
  }
  writeFileSync(join(dir, "connectors", "README.md"), "not a connector\n");
  writeFileSync(join(dir, "connectors", "alpha", "text.txt"), "héllo\n");
  writeFileSync(join(dir, "connectors", "beta", "blob.bin"), BINARY);
  writeFileSync(join(dir, "node_modules", "x", "index.js"), "skipped\n");
  writeFileSync(join(dir, ".git", "HEAD"), "skipped\n");
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("snapshot", () => {
  it("records every file by /-separated path, skipping node_modules and .git", () => {
    expect([...snapshot(dir).keys()].sort(byCodeUnit)).toEqual([
      "connectors/README.md",
      "connectors/alpha/text.txt",
      "connectors/beta/blob.bin",
    ]);
  });

  it("keeps UTF-8 text as text and any other bytes as base64", () => {
    const files = snapshot(dir);
    expect(files.get("connectors/alpha/text.txt")).toBe("héllo\n");
    expect(files.get("connectors/beta/blob.bin")).toBe(`base64:${BINARY.toString("base64")}`);
  });
});

describe("existingConnectors", () => {
  it("names the connector directories and not the files beside them", () => {
    expect([...existingConnectors(dir)].sort(byCodeUnit)).toEqual(["alpha", "beta"]);
  });
});

describe("readOrUndefined", () => {
  it("returns the text, or undefined for a file that is not there", () => {
    expect(readOrUndefined(join(dir, "connectors", "README.md"))).toBe("not a connector\n");
    expect(readOrUndefined(join(dir, "missing"))).toBeUndefined();
  });
});

describe("byCodeUnit", () => {
  it("orders by UTF-16 code unit, not by locale", () => {
    expect(["zz_a", "a", "Z", "zz-a", "a"].sort(byCodeUnit)).toEqual([
      "Z",
      "a",
      "a",
      "zz-a",
      "zz_a",
    ]);
  });
});

describe("readFixtures", () => {
  it("reads only *.spec.json, in code-unit order, with the raw JSON beside the parsed spec", () => {
    const fixtures = join(dir, "fixtures");
    const real = JSON.parse(
      readOrUndefined(join(import.meta.dir, "..", "..", "fixtures", "zzscratch.spec.json")) ?? "",
    ) as Record<string, unknown>;
    writeFileSync(join(fixtures, "b.spec.json"), JSON.stringify({ ...real, name: "bee" }));
    writeFileSync(join(fixtures, "a.spec.json"), JSON.stringify({ ...real, name: "ay" }));
    writeFileSync(join(fixtures, "notes.json"), "not a spec");

    const read = readFixtures(fixtures);
    expect(read.map((f) => f.spec.name)).toEqual(["ay", "bee"]);
    expect(read[0]?.raw["name"]).toBe("ay");
    expect(read[0]?.spec.title).toBe("Zzscratch");
  });
});
