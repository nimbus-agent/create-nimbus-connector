import { afterAll, describe, expect, it } from "bun:test";
import { join } from "node:path";
import {
  DRAFT_SPEC_NOTE,
  describeSkipped,
  operationListing,
  readDocumentFile,
  renderOpenapiRefusals,
  selectOperations,
  WRITE_PLACEHOLDER_NOTE,
} from "../src/cli-openapi.ts";
import { loadDocument } from "../src/openapi/document.ts";
import { ZZ_WIDGETS_YAML } from "./support/openapi-doc.ts";
import { tempDirs } from "./support/tmp.ts";

const tmp = tempDirs();
afterAll(tmp.cleanup);

const load = (yaml: string) => loadDocument(yaml);
/** The shared document with `post:` rewritten, so each case differs by exactly one construct. */
const withPost = (key: string) => load(ZZ_WIDGETS_YAML.replace("    post:", key));

describe("readDocumentFile", () => {
  it("names the flag and the file when it cannot be read", async () => {
    await expect(readDocumentFile("no-such-doc.yaml")).rejects.toThrow(
      "--from-openapi: cannot read no-such-doc.yaml. Check the path exists and is readable.",
    );
  });

  it("loads a document and reports which syntax it was", async () => {
    const f = join(tmp.make("cnc-oa-"), "doc.yaml");
    await Bun.write(f, ZZ_WIDGETS_YAML);
    const loaded = await readDocumentFile(f);
    expect(loaded.source).toBe("yaml");
    expect(Object.keys(loaded.doc.paths ?? {})).toEqual(["/widgets", "/widgets/{widgetId}"]);
  });
});

describe("describeSkipped", () => {
  it("leads with method and path and adds the operationId only when there is one", () => {
    expect(
      describeSkipped({
        reason: "unsupported-method",
        method: "head",
        path: "/h",
        detail: "d",
      }),
    ).toBe("head /h (unsupported-method)");
    expect(
      describeSkipped({
        reason: "mis-cased-method",
        method: "POST",
        path: "/w",
        operationId: "createWidget",
        detail: "d",
      }),
    ).toBe("POST /w (mis-cased-method, operationId: createWidget)");
  });
});

describe("operationListing", () => {
  it("aligns one stdout line per operation in document order, and counts on stderr", () => {
    const loaded = load(ZZ_WIDGETS_YAML);
    const { stdout, stderr } = operationListing(loaded, "w.yaml");
    expect(stdout).toEqual([
      "listWidgets   GET    /widgets",
      "createWidget  POST   /widgets",
      "getWidget     GET    /widgets/{widgetId}",
    ]);
    expect(stderr).toEqual(["note: read 3 operation(s) from yaml w.yaml"]);
  });

  it("names a skipped operation on stderr, never on stdout", () => {
    const { stdout, stderr } = operationListing(withPost("    head:"), "w.yaml");
    expect(stdout).toHaveLength(2);
    expect(stderr[0]).toBe("note: read 2 operation(s) from yaml w.yaml");
    expect(stderr[1]).toStartWith(
      "note: skipped head /widgets (unsupported-method, operationId: createWidget) — ",
    );
  });
});

describe("selectOperations", () => {
  it("returns the named operations in the order they were named", () => {
    const sel = selectOperations(load(ZZ_WIDGETS_YAML).doc, ["getWidget", "listWidgets"]);
    expect(sel.ok).toBe(true);
    if (sel.ok) expect(sel.ops.map((o) => o.operationId)).toEqual(["getWidget", "listWidgets"]);
  });

  it("names the document, once, when it declares no operation at all", () => {
    const empty = load("openapi: 3.0.3\ninfo:\n  title: T\n  version: 1.0.0\npaths:\n  /x: {}\n");
    const sel = selectOperations(empty.doc, ["a", "b"]);
    expect(sel.ok).toBe(false);
    if (!sel.ok) {
      expect(sel.refusals).toHaveLength(1);
      expect(sel.refusals[0]?.kind).toBe("no-operations");
      expect(sel.refusals[0]?.detail).toContain("declares no operation at all");
    }
  });

  it("lists every skipped operation when all of them were skipped", () => {
    const allSkipped = load(
      [
        "openapi: 3.0.3",
        "info:",
        "  title: T",
        "  version: 1.0.0",
        "paths:",
        "  /h:",
        "    head:",
        "      operationId: probe",
        "",
      ].join("\n"),
    );
    const sel = selectOperations(allSkipped.doc, ["probe"]);
    expect(sel.ok).toBe(false);
    if (!sel.ok) {
      expect(sel.refusals[0]?.kind).toBe("no-selectable-operation");
      expect(sel.refusals[0]?.detail).toContain(
        "    head /h (unsupported-method, operationId: probe)",
      );
    }
  });

  it("says a skipped operation is skipped, not that it does not exist", () => {
    const sel = selectOperations(withPost("    head:").doc, ["createWidget"]);
    expect(sel.ok).toBe(false);
    if (!sel.ok) {
      expect(sel.refusals[0]?.kind).toBe("unsupported-method");
      expect(sel.refusals[0]?.detail).toStartWith(
        "--op createWidget names head /widgets, which --list-operations reports as skipped",
      );
    }
  });

  it("offers the real ids for a typo, and reports every bad --op in one run", () => {
    const sel = selectOperations(load(ZZ_WIDGETS_YAML).doc, ["nope", "listWidgets", "nada"]);
    expect(sel.ok).toBe(false);
    if (!sel.ok) {
      expect(sel.refusals.map((r) => r.kind)).toEqual(["no-such-operation", "no-such-operation"]);
      expect(sel.refusals[0]?.detail).toBe(
        "--op nope names no operation in this document. It declares: " +
          "listWidgets, createWidget, getWidget.",
      );
    }
  });
});

describe("renderOpenapiRefusals", () => {
  it("heads the report with the file and separates each reason by a blank line", () => {
    expect(
      renderOpenapiRefusals("w.yaml", [
        { kind: "a-kind", detail: "first" },
        { kind: "b-kind", detail: "second" },
      ]),
    ).toBe(
      "cannot read w.yaml into a spec. What stopped it:\n\n  a-kind: first\n\n  b-kind: second\n",
    );
  });
});

describe("the draft notes", () => {
  it("say what the printed spec cannot say for itself", () => {
    expect(DRAFT_SPEC_NOTE).toContain('"style" and "syncInterval" carry a provisional value');
    expect(WRITE_PLACEHOLDER_NOTE).toContain(
      'every non-GET operation carries "mutates", "recoverable", "scopeTarget" and "preState"',
    );
  });
});
