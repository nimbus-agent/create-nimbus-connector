import { describe, expect, it } from "bun:test";
import { listOperations, loadDocument } from "../../src/openapi/document.ts";
import { YAML_DOC } from "./document/yaml-documents.ts";

/** The same document as JSON, written out by hand so the two are independently readable. */
const JSON_DOC = JSON.stringify(
  {
    openapi: "3.0.3",
    info: { title: "ZZ Widgets", version: "1.0.0" },
    servers: [{ url: "https://api.zzwidgets.test/v1" }],
    paths: {
      "/widgets": {
        get: { operationId: "listWidgets", summary: "List widgets." },
        post: { operationId: "createWidget", summary: "Create a widget." },
      },
      "/widgets/{widgetId}": {
        get: { operationId: "getWidget", summary: "Fetch one widget." },
      },
    },
  },
  null,
  2,
);

describe("loadDocument", () => {
  it("reports source: yaml for a YAML document", () => {
    expect(loadDocument(YAML_DOC).source).toBe("yaml");
  });

  it("reports source: json for the same document as JSON", () => {
    expect(loadDocument(JSON_DOC).source).toBe("json");
  });

  it("reads the same document either way", () => {
    // JSON is also valid YAML, so `source` is the only thing that may differ. If the two
    // disagreed on anything else, one of the two readers would be silently lossy.
    expect(loadDocument(JSON_DOC).doc).toEqual(loadDocument(YAML_DOC).doc);
  });

  it("models info.title, servers[].url and the openapi version", () => {
    const { doc } = loadDocument(YAML_DOC);
    expect(doc.openapi).toBe("3.0.3");
    expect(doc.info.title).toBe("ZZ Widgets");
    expect(doc.servers?.[0]?.url).toBe("https://api.zzwidgets.test/v1");
  });

  // Bun.YAML.parse returns an ARRAY for a multi-document stream — verified against the pinned
  // 1.3.14. Taking the first document silently would read half of a two-API file and report
  // success.
  it("refuses a multi-document YAML stream by name rather than taking the first document", () => {
    const stream = `${YAML_DOC}---\nopenapi: 3.0.3\ninfo:\n  title: Other\n  version: 1.0.0\n`;
    expect(stream).not.toBe(YAML_DOC);
    expect(() => loadDocument(stream)).toThrow(/multi-document/);
  });

  it("refuses text that is neither JSON nor YAML by name", () => {
    const bad = "a: [1, 2\n  b: :";
    expect(bad).not.toBe(YAML_DOC);
    expect(() => loadDocument(bad)).toThrow(/unparseable/);
  });

  it("refuses a document whose root is not an object by name", () => {
    expect(() => loadDocument('"just a string"')).toThrow(/not-an-object/);
  });

  // An array means two different things by route, and the message must not describe the reader's
  // guess instead of the input: "[1, 2]" is neither YAML nor "---"-separated, so reporting it as a
  // multi-document stream would be a confident sentence about a file that does not exist.
  it("refuses a JSON array as not-an-object, not as a multi-document stream", () => {
    expect(() => loadDocument("[1, 2]")).toThrow(/not-an-object/);
    expect(() => loadDocument("[1, 2]")).not.toThrow(/multi-document/);
  });

  describe("the openapi version", () => {
    it("refuses Swagger 2.0 by name, naming the version it found", () => {
      const swagger = YAML_DOC.replace("openapi: 3.0.3", 'swagger: "2.0"');
      expect(swagger).not.toBe(YAML_DOC);
      expect(() => loadDocument(swagger)).toThrow(/swagger/i);
      expect(() => loadDocument(swagger)).toThrow(/2\.0/);
    });

    it("refuses an unsupported major version by name", () => {
      const v2 = YAML_DOC.replace("openapi: 3.0.3", 'openapi: "2.0"');
      expect(v2).not.toBe(YAML_DOC);
      expect(() => loadDocument(v2)).toThrow(/unsupported-openapi-version/);
      expect(() => loadDocument(v2)).toThrow(/2\.0/);
    });

    // The YAML number trap: an UNQUOTED `openapi: 2.0` parses to the number 2, not the string
    // "2.0". Treating a non-string version as a shape error would report "expected string" for
    // a document whose real problem is that it is Swagger.
    it("refuses an unquoted numeric version as a version, not as a shape error", () => {
      const v2 = YAML_DOC.replace("openapi: 3.0.3", "openapi: 2.0");
      expect(v2).not.toBe(YAML_DOC);
      expect(() => loadDocument(v2)).toThrow(/unsupported-openapi-version/);
    });

    it("accepts an unquoted 3.0, which YAML reads as the number 3", () => {
      const v3 = YAML_DOC.replace("openapi: 3.0.3", "openapi: 3.0");
      expect(v3).not.toBe(YAML_DOC);
      expect(loadDocument(v3).doc.openapi).toBe("3");
    });

    it("refuses a document declaring no version at all by name", () => {
      const none = YAML_DOC.replace("openapi: 3.0.3\n", "");
      expect(none).not.toBe(YAML_DOC);
      expect(() => loadDocument(none)).toThrow(/missing-openapi-version/);
    });

    it("refuses a version that is neither text nor a number by name", () => {
      const boolean = YAML_DOC.replace("openapi: 3.0.3", "openapi: true");
      expect(boolean).not.toBe(YAML_DOC);
      expect(() => loadDocument(boolean)).toThrow(/openapi-version-not-scalar/);
    });
  });

  it("refuses a document whose modelled shape is wrong by name", () => {
    const noTitle = YAML_DOC.replace("  title: ZZ Widgets\n", "");
    expect(noTitle).not.toBe(YAML_DOC);
    expect(() => loadDocument(noTitle)).toThrow(/document-shape/);
    expect(() => loadDocument(noTitle)).toThrow(/title/);
  });

  it("resolves a YAML alias, so an anchored document reads the same as an expanded one", () => {
    const aliased = YAML_DOC.replace(
      "      summary: List widgets.",
      "      summary: &listed List widgets.",
    ).replace("      summary: Fetch one widget.", "      summary: *listed");
    expect(aliased).not.toBe(YAML_DOC);
    const ops = listOperations(loadDocument(aliased).doc);
    expect(ops.map((o) => o.summary)).toEqual([
      "List widgets.",
      "Create a widget.",
      "List widgets.",
    ]);
  });

  it("keeps unmodelled fields, which Task 2 reads off the raw operation", () => {
    // The schema models a SUBSET; anything it does not name must survive the round trip, or
    // parameters and requestBody would be stripped before the mapper ever sees them.
    const extended = YAML_DOC.replace(
      "      summary: List widgets.",
      [
        "      summary: List widgets.",
        "      parameters:",
        "        - name: limit",
        "          in: query",
        "          schema:",
        "            type: integer",
      ].join("\n"),
    );
    expect(extended).not.toBe(YAML_DOC);
    const [first] = listOperations(loadDocument(extended).doc);
    expect(first?.raw).toMatchObject({
      parameters: [{ name: "limit", in: "query", schema: { type: "integer" } }],
    });
  });
});

describe("listOperations", () => {
  it("returns every operation in document order, method upper-cased and path verbatim", () => {
    const ops = listOperations(loadDocument(YAML_DOC).doc);
    expect(ops.map((o) => [o.operationId, o.method, o.path])).toEqual([
      ["listWidgets", "GET", "/widgets"],
      ["createWidget", "POST", "/widgets"],
      ["getWidget", "GET", "/widgets/{widgetId}"],
    ]);
  });

  it("carries the summary and the raw operation object through", () => {
    const [first] = listOperations(loadDocument(YAML_DOC).doc);
    expect(first?.summary).toBe("List widgets.");
    expect(first?.raw).toEqual({ operationId: "listWidgets", summary: "List widgets." });
  });

  // Document order is the order the METHOD KEYS appear under each path, not a fixed
  // get/post/put/patch/delete sweep — a fixed sweep would silently reorder the listing a user
  // reads their --op arguments off.
  it("follows the order the method keys appear in, not a fixed method order", () => {
    const swapped = YAML_DOC.replace(
      [
        "    get:",
        "      operationId: listWidgets",
        "      summary: List widgets.",
        "    post:",
        "      operationId: createWidget",
        "      summary: Create a widget.",
      ].join("\n"),
      [
        "    post:",
        "      operationId: createWidget",
        "      summary: Create a widget.",
        "    get:",
        "      operationId: listWidgets",
        "      summary: List widgets.",
      ].join("\n"),
    );
    expect(swapped).not.toBe(YAML_DOC);
    const ops = listOperations(loadDocument(swapped).doc);
    expect(ops.map((o) => o.operationId)).toEqual(["createWidget", "listWidgets", "getWidget"]);
  });

  it("refuses a document with no paths by name rather than returning an empty list", () => {
    const noPaths = YAML_DOC.slice(0, YAML_DOC.indexOf("paths:"));
    expect(noPaths).not.toBe(YAML_DOC);
    const { doc } = loadDocument(noPaths);
    expect(() => listOperations(doc)).toThrow(/no-paths/);
  });

  // --op selects on operationId. A generated fallback would be a name the document does not
  // contain, so the user would be told to pass an identifier they cannot find by searching
  // their own file.
  it("refuses an operation with no operationId by name, naming its method and path", () => {
    const missing = YAML_DOC.replace("      operationId: createWidget\n", "");
    expect(missing).not.toBe(YAML_DOC);
    const { doc } = loadDocument(missing);
    expect(() => listOperations(doc)).toThrow(/missing-operation-id/);
    expect(() => listOperations(doc)).toThrow(/POST \/widgets/);
  });

  it("refuses a blank operationId by name too", () => {
    const blank = YAML_DOC.replace("operationId: createWidget", 'operationId: "  "');
    expect(blank).not.toBe(YAML_DOC);
    expect(() => listOperations(loadDocument(blank).doc)).toThrow(/missing-operation-id/);
  });

  // Beyond the brief, same rule: --op selects on operationId, so two operations sharing one is
  // an ambiguous selection. First-wins would silently generate a tool for the wrong endpoint.
  it("refuses a duplicated operationId by name, naming both operations", () => {
    const dup = YAML_DOC.replace("operationId: getWidget", "operationId: listWidgets");
    expect(dup).not.toBe(YAML_DOC);
    const { doc } = loadDocument(dup);
    expect(() => listOperations(doc)).toThrow(/duplicate-operation-id/);
    expect(() => listOperations(doc)).toThrow(/GET \/widgets\/\{widgetId\}/);
  });

  // The path item is modelled as "an object" and nothing more, so document order survives the
  // parse. That guarantee is taken here instead, at the moment the operation is selected.
  it("refuses a method key holding something that is not an operation object by name", () => {
    const scalar = YAML_DOC.replace(
      ["    post:", "      operationId: createWidget", "      summary: Create a widget."].join(
        "\n",
      ),
      "    post: not-an-operation",
    );
    expect(scalar).not.toBe(YAML_DOC);
    const { doc } = loadDocument(scalar);
    expect(() => listOperations(doc)).toThrow(/operation-shape/);
    expect(() => listOperations(doc)).toThrow(/POST \/widgets/);
  });

  it("refuses an operationId that is not a string by name", () => {
    const numeric = YAML_DOC.replace("operationId: createWidget", "operationId: 42");
    expect(numeric).not.toBe(YAML_DOC);
    expect(() => listOperations(loadDocument(numeric).doc)).toThrow(/operation-shape/);
  });

  it("refuses a path item whose parameters is not an array by name", () => {
    const bad = YAML_DOC.replace("  /widgets:", "  /widgets:\n    parameters: not-a-list");
    expect(bad).not.toBe(YAML_DOC);
    const { doc } = loadDocument(bad);
    expect(() => listOperations(doc)).toThrow(/path-parameters-shape/);
    expect(() => listOperations(doc)).toThrow(/\/widgets/);
  });
});

/**
 * The path item's own `parameters` — the canonical place a document declares `{widgetId}` for
 * every operation under `/widgets/{widgetId}`.
 *
 * Dropping it is the expensive silent omission in this file's blast radius: the mapper would see
 * a `{widgetId}` in the path template with nothing declaring it, and would have to either refuse
 * a common valid document or invent a type.
 */
describe("listOperations > pathParameters", () => {
  const WITH_PATH_PARAM = YAML_DOC.replace(
    "  /widgets/{widgetId}:",
    [
      "  /widgets/{widgetId}:",
      "    parameters:",
      "      - name: widgetId",
      "        in: path",
      "        required: true",
      "        schema:",
      "          type: string",
    ].join("\n"),
  );

  it("carries the path item's parameters through on every operation under it", () => {
    expect(WITH_PATH_PARAM).not.toBe(YAML_DOC);
    const ops = listOperations(loadDocument(WITH_PATH_PARAM).doc);
    const getWidget = ops.find((o) => o.operationId === "getWidget");
    expect(getWidget?.pathParameters).toEqual([
      { name: "widgetId", in: "path", required: true, schema: { type: "string" } },
    ]);
  });

  it("is empty, not undefined, for a path item declaring none", () => {
    for (const op of listOperations(loadDocument(YAML_DOC).doc)) {
      expect(op.pathParameters).toEqual([]);
    }
  });

  // NOT merged into `raw`: OpenAPI's rule is that an operation-level parameter overrides a
  // path-level one sharing its (name, in) pair, and only the parameter mapper can tell the two
  // apart. Merging here would hand it one flat list in which an override reads as a duplicate.
  it("does not merge them into raw, so the mapper can apply the override rule itself", () => {
    const ops = listOperations(loadDocument(WITH_PATH_PARAM).doc);
    const getWidget = ops.find((o) => o.operationId === "getWidget");
    expect(getWidget?.raw).toEqual({ operationId: "getWidget", summary: "Fetch one widget." });
  });
});
