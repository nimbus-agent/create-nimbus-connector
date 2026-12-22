/** The declaration, comment and type-annotation readers. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser, parseModule } from "../../../src/derive/ast.ts";
import {
  constDecl,
  constDeclTypeName,
  functionReturnType,
  identName,
  isNullLiteral,
  isShorthandProperty,
  leadingCommentTexts,
  letDecl,
  numberLit,
  objectExpressionProperties,
  objectProperty,
  typeAnnotationName,
  typeArguments,
  uninitializedLet,
  unionTypes,
} from "../../../src/derive/read.ts";
import { initOf, only } from "./parse-one.ts";

beforeAll(async () => {
  await initParser();
});

/**
 * Task 8's accessor — `renderTokenFunction` (src/emit/server/env.ts) writes the only two
 * initialized `let`s this deriver's emitter output declares, one annotated and one not, and
 * neither `constDecl` (kind-guarded to "const") nor `uninitializedLet` (no-initializer only)
 * can read either.
 */
describe("letDecl", () => {
  it("reads the annotated form, carrying the annotation node the emitter's own text pins", () => {
    const decl = letDecl(only("let cachedToken: string | null = null;"));
    expect(decl?.name).toBe("cachedToken");
    expect(isNullLiteral(decl?.init)).toBe(true);
    // Handed back rather than dropped: `let cachedToken: null | string = null;` typechecks
    // identically, and is bytes renderTokenFunction never writes.
    expect(unionTypes(decl?.typeAnnotation)?.map((t) => typeAnnotationName(t))).toEqual([
      "string",
      "null",
    ]);
  });

  it("reads the bare form, reporting the ABSENT annotation as undefined rather than guessing one", () => {
    const decl = letDecl(only("let tokenExpiresAt = 0;"));
    expect(decl?.name).toBe("tokenExpiresAt");
    expect(numberLit(decl?.init)).toBe(0);
    // `let tokenExpiresAt: number = 0;` is the shape a caller has to be able to refuse.
    expect(decl?.typeAnnotation).toBeUndefined();
    expect(letDecl(only("let tokenExpiresAt: number = 0;"))?.typeAnnotation).toBeDefined();
  });

  it("rejects const, var, an uninitialized let, and a multi-declarator or destructuring statement", () => {
    expect(letDecl(only("const cachedToken = null;"))).toBeUndefined();
    expect(letDecl(only("var cachedToken = null;"))).toBeUndefined();
    expect(letDecl(only("let cachedToken: string | null;"))).toBeUndefined();
    expect(letDecl(only("let a = 1, b = 2;"))).toBeUndefined();
    expect(letDecl(only("let { a } = o;"))).toBeUndefined();
    expect(letDecl(undefined)).toBeUndefined();
  });
});

describe("constDeclTypeName", () => {
  it("reads the bare type reference on a const's own binding — the throwing-stub filter's form", () => {
    expect(constDeclTypeName(only("const f: SearchFilter = () => {};"))).toBe("SearchFilter");
  });

  it("is undefined for an untyped const and for an annotation that is not a bare type reference", () => {
    expect(constDeclTypeName(only("const f = () => {};"))).toBeUndefined();
    expect(constDeclTypeName(only("const f: string[] = [];"))).toBeUndefined();
  });
});

/**
 * The four declaration accessors share one frame — exactly one declarator, of exactly one kind —
 * read in one place, read.ts's private `soleDeclarator`. Pinned across all four at once, so an
 * accessor that stopped going through it, and with it the `kind` check this module's header names
 * as half of the defect it exists to prevent, fails here by name.
 */
describe("the shared declarator frame", () => {
  const constReaders = {
    constDecl: (s: string) => constDecl(only(s)),
    constDeclTypeName: (s: string) => constDeclTypeName(only(s)),
  };
  const letReaders = {
    letDecl: (s: string) => letDecl(only(s)),
    uninitializedLet: (s: string) => uninitializedLet(only(s)),
  };

  it("accepts each reader's own shape, so every refusal below is a refusal and not a no-op", () => {
    expect(constReaders.constDecl("const a: T = 1;")?.name).toBe("a");
    expect(constReaders.constDeclTypeName("const a: T = 1;")).toBe("T");
    expect(letReaders.letDecl("let a = 1;")?.name).toBe("a");
    expect(letReaders.uninitializedLet("let a: T;")).toBe("a");
  });

  it.each(Object.entries(constReaders))("%s refuses let, var and a declarator list", (_, read) => {
    expect(read("let a: T = 1;")).toBeUndefined();
    expect(read("var a: T = 1;")).toBeUndefined();
    expect(read("const a: T = 1, b: T = 2;")).toBeUndefined();
  });

  it.each(Object.entries(letReaders))("%s refuses const, var and a declarator list", (_, read) => {
    // Initialized and uninitialized forms both, so each reader is shown the shape it would
    // otherwise accept and is refused on kind or count alone.
    for (const source of ["const a = 1;", "var a = 1;", "var a: T;", "let a = 1, b = 2;"]) {
      expect(read(source)).toBeUndefined();
    }
    expect(read("let a: T, b: T;")).toBeUndefined();
  });

  it("refuses a statement that is not a declaration, and an absent node, in every reader", () => {
    for (const read of [constDecl, constDeclTypeName, letDecl, uninitializedLet]) {
      expect(read(only("f();"))).toBeUndefined();
      expect(read(undefined)).toBeUndefined();
    }
  });
});

/**
 * `renderTokenFunction` (src/emit/server/env.ts) is the only emitter in this repository that
 * writes a comment into `src/server.ts`, so `server/env.ts` has to compare its TEXT — presence,
 * which is all `hasLeadingComment` reports and all `search-filter.ts` needs, would accept a
 * reworded comment and silently re-emit the original.
 */
describe("leadingCommentTexts", () => {
  it("reads every leading comment's text in source order, for both comment syntaxes", () => {
    const [stmt] = parseModule(["// one", "// two", "const a = 1;"].join("\n"));
    expect(leadingCommentTexts(stmt)).toEqual([" one", " two"]);
    const [block] = parseModule(["/* doc */", "const b = 2;"].join("\n"));
    expect(leadingCommentTexts(block)).toEqual([" doc "]);
  });

  it("is empty — not undefined — for a node with no comment, and for no node at all", () => {
    // The distinction matters at the call site: `commentsAre(stmt, [])` asserts the ABSENCE of a
    // comment, which only works if absence is an empty list rather than a refusal.
    expect(leadingCommentTexts(only("const a = 1;"))).toEqual([]);
    expect(leadingCommentTexts(undefined)).toEqual([]);
  });

  it("attaches to the FOLLOWING statement, which is the one a positional walk checks", () => {
    // Babel records the same comment on the previous statement's `trailingComments` too; this
    // accessor reads only `leadingComments`, so the statement BEFORE a comment stays clean.
    const statements = parseModule(["const a = 1;", "// mid", "const b = 2;"].join("\n"));
    expect(leadingCommentTexts(statements[0])).toEqual([]);
    expect(leadingCommentTexts(statements[1])).toEqual([" mid"]);
  });
});

/**
 * Added for the-honest-histogram's task 5: `renderBodyExpr` writes `{ scope }` and never
 * `{ scope: scope }`, and `renderWriteHelper` writes `method,` and `{ body }` shorthand
 * unconditionally — Babel gives the two forms identical key and value children, so no other
 * accessor here can tell them apart. See task-5-report.md.
 */
describe("typeArguments", () => {
  it("reads a type reference's arguments, which typeAnnotationName deliberately does not", () => {
    const unknownArg = functionReturnType(only("function a(): Promise<unknown> { return x; }"));
    const voidArg = functionReturnType(only("function b(): Promise<void> { return x; }"));
    // Indistinguishable through typeAnnotationName, which reports the head name only.
    expect(typeAnnotationName(unknownArg)).toBe("Promise");
    expect(typeAnnotationName(voidArg)).toBe("Promise");

    expect(typeArguments(unknownArg)).toHaveLength(1);
    expect(typeAnnotationName(typeArguments(unknownArg)?.[0])).toBe("unknown");
    expect(typeAnnotationName(typeArguments(voidArg)?.[0])).toBe("void");
    expect(
      typeArguments(functionReturnType(only("function c(): Record<string, string> { return x; }"))),
    ).toHaveLength(2);
  });

  it("is undefined for a reference with no arguments, and for a keyword annotation", () => {
    expect(
      typeArguments(functionReturnType(only("function d(): Thing { return x; }"))),
    ).toBeUndefined();
    expect(
      typeArguments(functionReturnType(only("function e(): string { return x; }"))),
    ).toBeUndefined();
    expect(typeArguments(undefined)).toBeUndefined();
  });
});

describe("isShorthandProperty", () => {
  it("distinguishes shorthand from a longhand property with the identical key and value", () => {
    const shorthand = objectExpressionProperties(initOf("({ scope })"));
    const longhand = objectExpressionProperties(initOf("({ scope: scope })"));
    // The two are indistinguishable through every other accessor: same key name, same value node.
    expect(identName(objectProperty(shorthand?.[0])?.key)).toBe("scope");
    expect(identName(objectProperty(longhand?.[0])?.key)).toBe("scope");
    expect(identName(objectProperty(shorthand?.[0])?.value)).toBe("scope");
    expect(identName(objectProperty(longhand?.[0])?.value)).toBe("scope");

    expect(isShorthandProperty(shorthand?.[0])).toBe(true);
    expect(isShorthandProperty(longhand?.[0])).toBe(false);
  });

  it("is false for a plain property, a spread and a non-node", () => {
    expect(isShorthandProperty(objectExpressionProperties(initOf("({ a: 1 })"))?.[0])).toBe(false);
    expect(isShorthandProperty(objectExpressionProperties(initOf("({ ...rest })"))?.[0])).toBe(
      false,
    );
    expect(isShorthandProperty(undefined)).toBe(false);
  });
});

/**
 * Added for the-honest-histogram's task 1: server/env.ts's four accessor matchers previously read
 * a function's body and name but ignored its return-type annotation entirely, so `(): unknown`
 * read exactly like `(): string`. See task-1-report.md.
 */
describe("typeAnnotationName", () => {
  it("reads a keyword annotation's own name off the node's type — no name child exists to read", () => {
    const fn = only('function a(): string { return "x"; }');
    expect(typeAnnotationName(functionReturnType(fn))).toBe("string");
  });

  it("reads a type reference's head name, ignoring its type arguments", () => {
    const fn = only("function b(): Record<string, string> { return {}; }");
    expect(typeAnnotationName(functionReturnType(fn))).toBe("Record");
  });

  it("returns undefined for a type shape that is neither a keyword nor a type reference", () => {
    const fn = only("function c(): string[] { return []; }");
    const returnType = functionReturnType(fn);
    // Anchored: confirm the annotation really did parse as a TSArrayType before relying on
    // typeAnnotationName's refusal of it — otherwise this assertion would pass just as well if
    // functionReturnType itself had returned undefined.
    expect(returnType?.type).toBe("TSArrayType");
    expect(typeAnnotationName(returnType)).toBeUndefined();
  });

  it("returns undefined for an absent annotation", () => {
    expect(typeAnnotationName(undefined)).toBeUndefined();
  });
});
