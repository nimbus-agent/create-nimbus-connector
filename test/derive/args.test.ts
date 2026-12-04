import { beforeAll, describe, expect, it } from "bun:test";
import { initParser, parseModule } from "../../src/derive/ast.ts";
import { constDecl } from "../../src/derive/read.ts";
import { recognizeArgs, schemaShapeOf } from "../../src/derive/server/args.ts";

beforeAll(async () => {
  await initParser();
});

function resultOf(expression: string) {
  const statement = parseModule(`const x = ${expression};`)[0]!;
  const init = constDecl(statement)!.init!;
  return recognizeArgs(init);
}

/** Just the args record — most of this file's assertions predate `schemaStyle` and stay
 * concerned with modifier recognition, not the inline/expanded evidence tested separately
 * below. */
function argsOf(expression: string) {
  return resultOf(expression)?.args;
}

describe("recognizeArgs", () => {
  it("reads an empty schema", () => {
    expect(argsOf("z.object({})")).toEqual({});
  });

  it("reads a plain string arg", () => {
    expect(argsOf("z.object({ q: z.string() })")).toEqual({ q: { type: "string" } });
  });

  it("reads optional", () => {
    expect(argsOf("z.object({ only_open: z.boolean().optional() })")).toEqual({
      only_open: { type: "boolean", optional: true },
    });
  });

  it("reads the int/min/max chain the emitter writes for a bounded number", () => {
    expect(argsOf("z.object({ limit: z.number().int().min(1).max(100).optional() })")).toEqual({
      limit: { type: "number", int: true, min: 1, max: 100, optional: true },
    });
  });

  it("recognizes a negative min/max bound, via numericValue rather than a bare NumericLiteral read", () => {
    // Babel parses `-5` as a UnaryExpression wrapping a NumericLiteral, not a NumericLiteral
    // itself. ArgSchema constrains sign on neither `min` nor `max`, so `.min(-5)` is a shape
    // renderZodSchema can legitimately write — this is one of this retrofit's two sanctioned
    // widenings (tools-hand.ts's `?? -1` default is the other), and no corpus connector reaches
    // this recognizer with a negative literal today, so it does not move the reach histogram.
    expect(argsOf("z.object({ delta: z.number().min(-5).max(-1) })")).toEqual({
      delta: { type: "number", min: -5, max: -1 },
    });
  });

  it("returns undefined for a modifier it does not model, rather than dropping it", () => {
    expect(argsOf("z.object({ q: z.string().email() })")).toBeUndefined();
  });

  it("returns undefined for anything that is not a z.object call", () => {
    expect(argsOf("searchToolInputSchema")).toBeUndefined();
  });

  it('returns undefined for a computed key, rather than deriving an arg literally named "KEY"', () => {
    // `{ [KEY]: z.string() }` has no literal key — reading property["name"] unguarded would
    // read the identifier's own name ("KEY") as the arg's name, deriving a spec that
    // regenerates a schema the real connector never had.
    expect(argsOf("z.object({ [KEY]: z.string() })")).toBeUndefined();
  });

  it("returns undefined for a computed z[object](...) call instead of establishing z.object(...)", () => {
    // `z[object](...)` has an Identifier `property` too (the KEY variable's name "object"),
    // which unguarded would be read the same as the literal `.object` access.
    expect(argsOf("z[object]({ q: z.string() })")).toBeUndefined();
  });

  it("returns undefined for a computed modifier (z.number()[int]()) instead of establishing .int()", () => {
    expect(argsOf("z.object({ limit: z.number()[int]() })")).toBeUndefined();
  });

  it("returns undefined for a QUOTED arg key, which renderZodFieldList never writes", () => {
    // `renderZodFieldList` (src/emit/server/args.ts) interpolates `${name}:` unquoted, so
    // `{ "q": z.string() }` is a spelling no spec can produce — and one that recovered the
    // identical `{ q: { type: "string" } }`, re-emitting the bare form: different bytes with an
    // unchanged spec, invisible to the since-retired diff:golden, the round trip and the totality
    // rule alike.
    expect(argsOf('z.object({ "q": z.string() })')).toBeUndefined();
  });

  it("returns undefined for a quoted arg key that NEEDS quoting, rather than deriving an unparseable name", () => {
    // The one place `bareKeyedProps` and `quoteMinimalProps` disagree, and the reason this call
    // site takes the former even though its keys are variable: `ToolSchema.args`' key regex
    // (src/spec.ts) confines an arg name to a valid identifier, so `{ "my-arg": … }` is
    // unproducible in BOTH spellings. Under the quote-minimal rule it would be accepted here and
    // rejected by parseSpec one tier down, with no bucket naming the construct that caused it.
    expect(argsOf('z.object({ "my-arg": z.string() })')).toBeUndefined();
  });
});

describe("recognizeArgs: schemaStyle", () => {
  // The inline/expanded evidence index.ts's voteArgsSchemaStyle consumes — see that function's
  // own docstring for why the two labels are NOT symmetric evidence.
  it('reports "inline" when the object literal and its first property share a source line', () => {
    expect(resultOf("z.object({ q: z.string() })")?.schemaStyle).toBe("inline");
  });

  it('reports "expanded" when the object literal and its first property are on different lines', () => {
    expect(resultOf("z.object({\n  q: z.string(),\n})")?.schemaStyle).toBe("expanded");
  });

  it("reports no schemaStyle for an empty object — identical under both conventions", () => {
    expect(resultOf("z.object({})")?.schemaStyle).toBeUndefined();
  });

  it("still recognizes args from an expanded, multi-field schema", () => {
    const result = resultOf("z.object({\n  q: z.string(),\n  limit: z.number().optional(),\n})");
    expect(result?.args).toEqual({
      q: { type: "string" },
      limit: { type: "number", optional: true },
    });
    expect(result?.schemaStyle).toBe("expanded");
  });
});

/**
 * `schemaShapeOf` is the one construction of the argsSchemaStyle vote's per-tool evidence —
 * tools-hand.ts, tools-rest.ts and search.ts all build theirs through it.
 */
describe("schemaShapeOf", () => {
  function shapeOf(expression: string) {
    const result = resultOf(expression);
    if (result === undefined) throw new Error(`not a recognized schema: ${expression}`);
    return schemaShapeOf(result);
  }

  it("counts the properties the object was written with, and reports a one-liner as one", () => {
    expect(shapeOf("z.object({ a: z.string(), b: z.number() })")).toEqual({
      propertyCount: 2,
      oneLine: true,
    });
  });

  it("reports an expanded object as not one line", () => {
    expect(shapeOf("z.object({\n  a: z.string(),\n})")).toEqual({
      propertyCount: 1,
      oneLine: false,
    });
  });

  it("reports an empty object as zero properties and not one line — the vote's abstention", () => {
    // `schemaStyle` is ABSENT for `z.object({})` (identical under both conventions), and
    // absence must read as not-one-line: a one-liner is decisive in voteArgsSchemaStyle.
    expect(shapeOf("z.object({})")).toEqual({ propertyCount: 0, oneLine: false });
  });
});
