/** The placeholders and notes assembleSpec leaves for what no document states. */

import { describe, expect, it } from "bun:test";
import { listOperations } from "../../../src/openapi/document.ts";
import { mapOperation } from "../../../src/openapi/operation.ts";
import { parseSpec } from "../../../src/spec.ts";
import { validateSpec } from "../../../src/validate.ts";
import { documentFor, onePath } from "../../support/openapi-doc.ts";
import {
  fillWriteSafety,
  firstTool,
  HTTP_BEARER,
  LIST_WIDGETS,
  LOOSENED,
  mustAssemble,
  type Raw,
  renamedNote,
} from "./assemble.ts";

/* ------------------------------------------------------------------------------------------ *
 * Placeholders
 * ------------------------------------------------------------------------------------------ */

const LIST_RENAMED = renamedNote("zz_widgets_list_widgets", "listWidgets");

/** An operation whose id is already the tool name, so not even the name needs a note. */
const NOTHING_TO_SAY = onePath("/widgets", "get", {
  operationId: "zz_widgets_list",
  summary: "List.",
});

describe("the placeholders, each of which stands for something no document states", () => {
  it('fills style with "hand-rolled", the only style whose env accessors this wiring emits', () => {
    const { spec } = mustAssemble(LIST_WIDGETS);
    expect(spec.style).toBe("hand-rolled");
  });

  it("states syncInterval and minNimbusVersion rather than leaving them to the schema default", () => {
    const { spec } = mustAssemble(LIST_WIDGETS);
    expect(spec.syncInterval).toBe(300);
    expect(spec.minNimbusVersion).toBe("0.2.0");
  });

  it("marks displayName, serviceLabel and the connector description TODO, since no document states them", () => {
    const { spec } = mustAssemble(LIST_WIDGETS);
    for (const field of ["displayName", "serviceLabel", "description"]) {
      expect(spec[field]).toMatch(/^TODO: /);
    }
  });

  it("keeps the document's title inside the displayName placeholder rather than discarding it", () => {
    const { spec } = mustAssemble(LIST_WIDGETS);
    expect(spec.displayName).toContain("ZZ Widgets");
  });

  /*
   * `serviceLabel` is the one placeholder that must not carry the title, and until the review
   * that was a claim in a docstring with nothing behind it.
   *
   * `src/emit/server/fetch-helper.ts` splices it RAW into a template literal and
   * `src/emit/wiring.ts` into a block comment, and — as the server-url Critical showed — there is
   * no backstop anywhere downstream: `parseSpec` takes any non-empty string, Biome reformats
   * whatever the emitter produced, and `tsc` typechecks it. It is safe today only because the
   * placeholder is a constant, so the test is that it IS one: byte-identical across two documents
   * whose titles differ, one of them hostile.
   */
  it("never lets the document's title reach serviceLabel, which is spliced into emitted source", () => {
    const hostile = mustAssemble(LIST_WIDGETS, {
      info: { title: `ZZ \`Widgets\` \${x} *${"/"} Co`, version: "1.0.0" },
    }).spec;
    expect(hostile.serviceLabel).toBe(mustAssemble(LIST_WIDGETS).spec.serviceLabel);
    expect(hostile.serviceLabel).not.toContain("`");
    expect(hostile.serviceLabel).not.toContain("${");
    // The title is not discarded, though — displayName and description reach the manifest through
    // JSON.stringify, where any text is data.
    expect(hostile.displayName).toContain("Widgets");
  });

  it("gives a tool with no summary the TODO: describe form src/prompt-spec.ts already uses", () => {
    const { spec } = mustAssemble(onePath("/widgets", "get", { operationId: "listWidgets" }));
    expect(firstTool(spec).description).toBe(
      ["TODO: describe zz_widgets_list_widgets.", LIST_RENAMED].join("\n"),
    );
  });

  it("leaves a tool with a summary alone", () => {
    const { spec } = mustAssemble(NOTHING_TO_SAY);
    expect(firstTool(spec).description).toBe("List.");
  });

  // The assembled spec is printed for a human to edit, so its key order is part of the product.
  // A description merely appended when the document supplied none would land after `args`, and
  // the same connector would read differently depending on whether its operations had summaries.
  it("puts name and description first whether or not the document supplied a summary", () => {
    const withSummary = mustAssemble(LIST_WIDGETS).spec;
    const without = mustAssemble(onePath("/widgets", "get", { operationId: "listWidgets" })).spec;
    expect(Object.keys(firstTool(withSummary))).toEqual(["name", "description", "path", "args"]);
    expect(Object.keys(firstTool(without))).toEqual(Object.keys(firstTool(withSummary)));
  });
});

/* ------------------------------------------------------------------------------------------ *
 * The notes
 * ------------------------------------------------------------------------------------------ */

/**
 * Transcribed from `applyBounds` in `src/openapi/operation.ts`, deliberately, rather than read off
 * `mapOperation` at run time.
 *
 * This is the note that makes a KNOWING divergence honest: the document says `> 5` and the emitted
 * schema says `>= 5`, because the spec language has only inclusive bounds. Task 2 chose to map and
 * note rather than refuse, on the grounds that refusing over an off-by-one costs more reach than
 * the looseness costs correctness — and the note is the entire honesty of that trade. Reading it
 * back out of `mapOperation` would make this assertion true of whatever text that function happens
 * to produce, including none; a literal pins the sentence a human has to see.
 */
const EXCLUSIVE_BOUND_NOTE =
  'TODO: parameter "limit" declares exclusiveMinimum, and the spec language\'s "min"/"max" are ' +
  "INCLUSIVE — the generated schema accepts the boundary value the document excludes. Move the " +
  "bound by one, or drop it.";

describe("the notes, which are the only record of what the generated tool does not enforce", () => {
  it("carries the exclusive-bound note into the tool description, verbatim", () => {
    const { spec } = mustAssemble(LOOSENED);
    expect(firstTool(spec).description).toContain(EXCLUSIVE_BOUND_NOTE);
  });

  it("keeps every note as its own line rather than summarising them into one TODO", () => {
    const doc = documentFor(LOOSENED, {
      components: { securitySchemes: { bearerAuth: HTTP_BEARER } },
    });
    const op = listOperations(doc)[0];
    if (op === undefined) throw new Error("the test document declares no operation");
    const mapped = mapOperation(op, doc);
    if (!mapped.ok) throw new Error("the test operation was refused");

    // Four notes, not one: the exclusive bound, the format, and the slug rename (the enum is now carried as "values"). If any
    // of them were folded together, dropped or truncated, this equality is what fails.
    expect(mapped.mapped.notes.length).toBeGreaterThan(1);
    expect(mapped.mapped.notes).toContain(EXCLUSIVE_BOUND_NOTE);

    const { spec } = mustAssemble(LOOSENED);
    const description = firstTool(spec).description as string;
    expect(description.split("\n")).toEqual([
      "List widgets.",
      LIST_RENAMED,
      ...mapped.mapped.notes,
    ]);
  });

  it("appends the notes after the TODO: describe placeholder when the document supplies no summary", () => {
    const { spec } = mustAssemble(onePath("/widgets", "post", { operationId: "createWidget" }, {}));
    const description = firstTool(spec).description as string;
    expect(description.split("\n")[0]).toBe("TODO: describe zz_widgets_create_widget.");
    expect(description).toContain('TODO: this POST is mapped with no "effect"');
  });

  it("reports every note to the caller as well, each naming the tool it came from", () => {
    const { notes } = mustAssemble(LOOSENED);
    expect(notes).toContain(`zz_widgets_list_widgets: ${EXCLUSIVE_BOUND_NOTE}`);
  });

  it("reports no notes for an operation with nothing to say", () => {
    expect(mustAssemble(NOTHING_TO_SAY).notes).toEqual([]);
  });
});

/* ------------------------------------------------------------------------------------------ *
 * The write-safety placeholders
 * ------------------------------------------------------------------------------------------ */

const CREATE_WIDGET = onePath("/widgets", "post", {
  operationId: "createWidget",
  summary: "Create.",
  requestBody: {
    content: {
      "application/json": {
        schema: {
          type: "object",
          required: ["display-name"],
          properties: { "display-name": { type: "string" }, archived: { type: "boolean" } },
        },
      },
    },
  },
});

describe("write-safety placeholders", () => {
  const printed = () => mustAssemble(CREATE_WIDGET).spec as Raw;
  const messageOf = (spec: Raw): string => {
    try {
      parseSpec(spec);
    } catch (err) {
      return err instanceof Error ? err.message : String(err);
    }
    return "";
  };

  it("puts all four tool fields and a writeScope on a non-GET operation", () => {
    const spec = printed();
    const tool = (spec.tools as Raw[])[0]!;
    for (const field of ["mutates", "recoverable", "scopeTarget", "preState"]) {
      expect(String(JSON.stringify(tool[field]))).toContain("TODO:");
    }
    expect(JSON.stringify(spec.writeScope)).toContain("TODO:");
  });

  it("leaves a GET-only spec with no write-safety field at all", () => {
    const spec = mustAssemble(LIST_WIDGETS).spec as Raw;
    expect(spec).not.toHaveProperty("writeScope");
    const tool = (spec.tools as Raw[])[0]!;
    for (const field of ["mutates", "recoverable", "scopeTarget", "preState"]) {
      expect(tool).not.toHaveProperty(field);
    }
  });

  it("cannot be generated as printed — a user cannot ship a placeholder", () => {
    expect(() => parseSpec(printed())).toThrow(/Invalid connector spec/);
  });

  it("still cannot be generated once the author has set an effect", () => {
    const withEffect = {
      ...printed(),
      tools: (printed().tools as Raw[]).map((t) => ({ ...t, effect: "write" })),
    };
    const message = messageOf(withEffect);
    for (const field of ["mutates", "recoverable", "scopeTarget.kind", "writeScope.kinds[0]"]) {
      expect(message).toContain(field);
    }
  });

  // One placeholder left in at a time, everything else valid: each must be refused on its own,
  // so a schema loosened for one field cannot hide behind the others still failing.
  const REPLACED_EXCEPT: [string, (spec: Raw) => Raw, RegExp][] = [
    ["mutates", (s) => fillWriteSafety(s, { mutates: (s.tools as Raw[])[0]!.mutates }), /mutates/],
    [
      "recoverable",
      (s) => fillWriteSafety(s, { recoverable: (s.tools as Raw[])[0]!.recoverable }),
      /recoverable/,
    ],
    [
      "scopeTarget.kind",
      (s) =>
        fillWriteSafety(s, {
          scopeTarget: { ...((s.tools as Raw[])[0]!.scopeTarget as Raw), arg: "displayName" },
        }),
      /scopeTarget\.kind/,
    ],
    [
      "scopeTarget.arg",
      (s) =>
        fillWriteSafety(s, {
          scopeTarget: { ...((s.tools as Raw[])[0]!.scopeTarget as Raw), kind: "widget" },
        }),
      /scopeTarget\.arg/,
    ],
    [
      "preState.path",
      (s) => fillWriteSafety(s, { recoverable: false, preState: (s.tools as Raw[])[0]!.preState }),
      /preState\.path/,
    ],
  ];
  it.each(REPLACED_EXCEPT)("refuses a spec whose only placeholder is %s", (_field, build, re) => {
    expect(messageOf(build(printed()))).toMatch(re);
  });

  it("refuses a spec whose only placeholder is the writeScope kind", () => {
    const spec = { ...fillWriteSafety(printed()), writeScope: printed().writeScope };
    expect(messageOf(spec)).toMatch(/writeScope\.kinds/);
  });

  it("parses and validates once every placeholder is replaced", () => {
    expect(() => validateSpec(parseSpec(fillWriteSafety(printed())))).not.toThrow();
  });

  it("notes the placeholders on stderr and in the tool's description", () => {
    const assembled = mustAssemble(CREATE_WIDGET);
    expect(assembled.notes.join(" ")).toContain(
      '"mutates", "recoverable", "scopeTarget", "preState"',
    );
    const tool = (assembled.spec.tools as Raw[])[0]!;
    expect(String(tool.description)).toContain('"writeScope"');
  });
});
