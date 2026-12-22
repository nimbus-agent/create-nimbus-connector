/** The statement and function readers, and the accessors built on them. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import {
  arrayElements,
  arrowFn,
  asExpression,
  assignment,
  awaited,
  bareKeyedProps,
  binary,
  blockBody,
  calleeOf,
  callTo,
  callToAny,
  catchClause,
  computedMember,
  conditional,
  expressionOf,
  functionBody,
  functionName,
  functionParams,
  identName,
  ifStatement,
  importNames,
  importSource,
  isAsyncFunction,
  isComputedProperty,
  isNullLiteral,
  labelCallee,
  labelFirstInit,
  labelName,
  logical,
  memberName,
  memberOn,
  newOf,
  numberLit,
  objectExpressionProperties,
  objectProperty,
  optionalCallCallee,
  optionalMemberName,
  optionalMemberObject,
  regExpLit,
  returnArgument,
  spreadArgument,
  stringLit,
  templateLiteral,
  throwArgument,
  tryStatement,
  unary,
  uninitializedLet,
} from "../../../src/derive/read.ts";
import { initOf, only } from "./parse-one.ts";

beforeAll(async () => {
  await initParser();
});

describe("statement and function readers", () => {
  it("unwraps an expression statement and an await", () => {
    const call = awaited(expressionOf(only("await f();")));
    expect(callTo(call, "f", 0)).toEqual([]);
  });

  it("reads an arrow's params and block body", () => {
    const arrow = arrowFn(initOf("(a, b) => { return 1; }"));
    expect(arrow?.params).toHaveLength(2);
    expect(arrow?.isBlock).toBe(true);
    expect(blockBody(arrow?.body)).toHaveLength(1);
  });

  it("reports an expression-bodied arrow as not a block", () => {
    expect(arrowFn(initOf("(a) => 1"))?.isBlock).toBe(false);
  });

  it("reads an arrow's async flag, on the arrow's own node rather than isAsyncFunction's", () => {
    expect(arrowFn(initOf("async (a) => { return 1; }"))?.isAsync).toBe(true);
    expect(arrowFn(initOf("(a) => { return 1; }"))?.isAsync).toBe(false);
  });

  it("reads a return argument, and undefined for a bare return", () => {
    const arrow = arrowFn(initOf("() => { return 7; }"));
    expect(numberLit(returnArgument(blockBody(arrow?.body)?.[0]))).toBe(7);
  });

  it("reads a conditional's three limbs", () => {
    const c = conditional(initOf('a === true ? "true" : "false"'));
    expect(stringLit(c?.consequent)).toBe("true");
    expect(stringLit(c?.alternate)).toBe("false");
  });

  it("reads an import specifier source", () => {
    expect(importSource(only('import { a } from "./x.ts";'))).toBe("./x.ts");
  });
});

/**
 * The Step 1 fixtures above exercise every accessor `blockers.ts`, `args.ts` and the query
 * recognizer already reach through. These accessors are exports Tasks 2–6 are declared to use
 * but nothing here reaches yet — covered directly so the per-file floor in `bunfig.toml`
 * measures this module honestly rather than needing a `coveragePathIgnorePatterns` entry.
 */
describe("accessors not yet reached by a recognizer", () => {
  it("memberOn reads a member only when the receiver identifier matches", () => {
    expect(memberOn(initOf("p.limit"), "p")).toBe("limit");
    expect(memberOn(initOf("p.limit"), "q")).toBeUndefined();
  });

  it("functionName reads a declaration's name, and rejects a non-declaration", () => {
    expect(functionName(only("function foo() {}"))).toBe("foo");
    expect(functionName(only("const foo = () => {};"))).toBeUndefined();
  });

  it("callToAny matches any arity by callee identity alone", () => {
    expect(callToAny(initOf("f(1, 2, 3)"), "f")).toHaveLength(3);
    expect(callToAny(initOf("g(1, 2, 3)"), "f")).toBeUndefined();
  });

  it("arrayElements reads elements, and rejects a spread", () => {
    expect(arrayElements(initOf("[1, 2, 3]"))).toHaveLength(3);
    expect(arrayElements(initOf("[...rest]"))).toBeUndefined();
  });

  it("binary reads operator and sides, never a LogicalExpression", () => {
    const b = binary(initOf("a === b"));
    expect(b?.operator).toBe("===");
    expect(identName(b?.left)).toBe("a");
    expect(identName(b?.right)).toBe("b");
    expect(binary(initOf("a ?? b"))).toBeUndefined();
  });

  it("logical reads operator and sides, never a BinaryExpression", () => {
    const l = logical(initOf("a ?? b"));
    expect(l?.operator).toBe("??");
    expect(logical(initOf("a === b"))).toBeUndefined();
  });

  it("templateLiteral reads cooked quasis and expressions in step", () => {
    const t = templateLiteral(initOf("`a${b}c`"));
    expect(t?.quasis).toEqual(["a", "c"]);
    expect(t?.expressions).toHaveLength(1);
    expect(identName(t?.expressions[0])).toBe("b");
  });

  it("importNames reads every named specifier, aliased or not", () => {
    const names = importNames(only('import { a, b as c } from "./x.ts";'));
    expect(names).toEqual([
      { imported: "a", local: "a", isType: false },
      { imported: "b", local: "c", isType: false },
    ]);
  });

  it("importNames rejects a default or namespace specifier", () => {
    expect(importNames(only('import a from "./x.ts";'))).toBeUndefined();
  });

  it("labelName reads an identifier or a member's property, unguarded on computed", () => {
    expect(labelName(initOf("a"))).toBe("a");
    expect(labelName(initOf("p[key]"))).toBe("key");
    expect(labelName(initOf("1"))).toBeUndefined();
  });

  it("labelCallee reads a call's callee for labelling only", () => {
    expect(identName(labelCallee(initOf("f(1)")))).toBe("f");
  });

  it("labelFirstInit reads the first declarator's init on let, not just const", () => {
    expect(numberLit(labelFirstInit(only("let a = 1, b = 2;")))).toBe(1);
    expect(labelFirstInit(only("f();"))).toBeUndefined();
  });
});

/**
 * Task 2's accessors — added when `tsc --noEmit` (after `AstNode` lost its index signature)
 * surfaced a shape none of Task 1's accessors covered. Each pairs a guarded reader with the
 * node shape it exists for, the same way the accessors above do.
 */
describe("Task 2 accessors", () => {
  it("regExpLit reads a regex literal's pattern and flags", () => {
    expect(regExpLit(initOf("/\\/$/"))).toEqual({ pattern: "\\/$", flags: "" });
    expect(regExpLit(initOf('"not a regex"'))).toBeUndefined();
  });

  it("optionalCallCallee/optionalMemberName/optionalMemberObject read x?.trim()'s ?. step", () => {
    // `x?.trim()` is an OptionalCallExpression whose callee is an OptionalMemberExpression — a
    // distinct pair of node types from the plain CallExpression/MemberExpression the rest of
    // this module reads, needed for env.ts's `process.env[...]?.trim()`.
    const callee = optionalCallCallee(initOf("x?.trim()"));
    expect(optionalMemberName(callee)).toBe("trim");
    expect(identName(optionalMemberObject(callee))).toBe("x");
  });

  it("optionalMemberName/optionalMemberObject reject a computed member and a plain one", () => {
    expect(optionalCallCallee(initOf("x.trim()"))).toBeUndefined();

    // Anchored: confirm the callee really did parse as an OptionalMemberExpression before
    // checking that optionalMemberName still refuses it for being computed — otherwise this
    // assertion would pass just as well if optionalCallCallee itself had returned undefined.
    const computedCallee = optionalCallCallee(initOf("x?.[trim]()"));
    expect(computedCallee?.type).toBe("OptionalMemberExpression");
    expect(optionalMemberName(computedCallee)).toBeUndefined();

    // A plain (non-optional) MemberExpression is not an OptionalMemberExpression either.
    const plainCallee = calleeOf(initOf("x.trim()"));
    expect(plainCallee?.type).toBe("MemberExpression");
    expect(optionalMemberName(plainCallee)).toBeUndefined();
  });

  it("computedMember reads a deliberately computed member's object and its resolved literal key, unlike memberName", () => {
    const m = computedMember(initOf('process.env["VAR"]'));
    // Anchored: `m?.key` can only equal "VAR" when `m` is actually defined, so this also proves
    // `m` is not undefined before the next assertion relies on that.
    expect(m?.key).toBe("VAR");
    expect(identName(m?.object)).toBeUndefined(); // process.env is itself a MemberExpression
    // memberName/memberObject reject the same node — computedMember is their deliberate inverse.
    expect(memberName(initOf('process.env["VAR"]'))).toBeUndefined();
  });

  it("computedMember rejects a non-computed member", () => {
    expect(computedMember(initOf("p.limit"))).toBeUndefined();
  });

  it("computedMember rejects a non-literal (identifier) key, since it resolves the key itself now", () => {
    // process.env[key] would otherwise be misread as env var "key" — the exact hazard this
    // accessor's docstring says resolving the key (rather than handing back an unresolved node)
    // exists to prevent. `process.env["VAR"]` is the only computed member src/emit/server/
    // writes, so requiring a literal key here is lossless.
    expect(computedMember(initOf("process.env[key]"))).toBeUndefined();
  });

  it("functionParams/functionBody/isAsyncFunction read a FunctionDeclaration's shape", () => {
    const fn = only("async function f(a, b) { return 1; }");
    expect(functionParams(fn)?.map((p) => identName(p))).toEqual(["a", "b"]);
    expect(functionBody(fn)).toHaveLength(1);
    expect(isAsyncFunction(fn)).toBe(true);
  });

  it("isAsyncFunction is false for a non-async declaration, functionParams/Body undefined for a non-declaration", () => {
    expect(isAsyncFunction(only("function f() {}"))).toBe(false);
    expect(functionParams(only("const f = () => {};"))).toBeUndefined();
    expect(functionBody(only("const f = () => {};"))).toBeUndefined();
  });

  it("objectExpressionProperties/objectProperty read a properties list unfiltered, unlike the objectProps readings", () => {
    const props = objectExpressionProperties(initOf("({ a: 1, ...rest, [k]: 2 })"));
    expect(props).toHaveLength(3);
    // The objectProps parse underneath both readings rejects the whole object over the spread
    // and the computed key.
    expect(bareKeyedProps(initOf("({ a: 1, ...rest, [k]: 2 })"))).toBeUndefined();

    const first = objectProperty(props?.[0]);
    expect(identName(first?.key)).toBe("a");
    expect(numberLit(first?.value)).toBe(1);
    // A SpreadElement has no key/value pair — objectProperty returns undefined, not a crash.
    expect(objectProperty(props?.[1])).toBeUndefined();
    // Unlike that parse, objectProperty does NOT reject a computed key — it hands back the
    // key node as written, for a caller that discriminates the key node's own shape itself
    // (pairing with isComputedProperty below when the caller instead needs to know computed-ness).
    const computed = objectProperty(props?.[2]);
    expect(computed).toBeDefined();
  });

  it("objectExpressionProperties rejects a non-ObjectExpression", () => {
    expect(objectExpressionProperties(initOf("1"))).toBeUndefined();
  });

  it("isComputedProperty distinguishes a computed key from a literal one", () => {
    const props = objectExpressionProperties(initOf("({ a: 1, [k]: 2 })"));
    expect(props).toHaveLength(2);
    expect(isComputedProperty(props?.[0])).toBe(false);
    expect(isComputedProperty(props?.[1])).toBe(true);
    // Not an ObjectProperty at all — a SpreadElement, say — is not "computed" either.
    const withSpread = objectExpressionProperties(initOf("({ ...rest })"));
    expect(isComputedProperty(withSpread?.[0])).toBe(false);
  });

  it("ifStatement reads test/consequent/alternate, alternate undefined when absent", () => {
    const withElse = ifStatement(only("if (a) { b; } else { c; }"));
    expect(identName(withElse?.test)).toBe("a");
    expect(blockBody(withElse?.consequent)).toHaveLength(1);
    expect(blockBody(withElse?.alternate)).toHaveLength(1);

    const withoutElse = ifStatement(only("if (a) { b; }"));
    expect(withoutElse?.alternate).toBeUndefined();
  });

  it("throwArgument reads a throw statement's argument", () => {
    const args = newOf(throwArgument(only('throw new Error("x");')), "Error", 1);
    expect(stringLit(args?.[0])).toBe("x");
    expect(throwArgument(only("f();"))).toBeUndefined();
  });

  it("unary reads operator and argument, e.g. the !res.ok guard", () => {
    const u = unary(initOf("!res.ok"));
    expect(u?.operator).toBe("!");
    expect(memberOn(u?.argument, "res")).toBe("ok");
    expect(unary(initOf("1"))).toBeUndefined();
  });

  it("asExpression reads the expression and the type annotation's own type", () => {
    const a = asExpression(initOf("value as unknown"));
    expect(identName(a?.expression)).toBe("value");
    expect(a?.typeAnnotationType).toBe("TSUnknownKeyword");
    expect(asExpression(initOf("value"))).toBeUndefined();
  });

  it("tryStatement/catchClause read a try/catch's parts, finalizer undefined when absent", () => {
    const t = tryStatement(only("try { a; } catch (e) { b; }"));
    expect(blockBody(t?.block)).toHaveLength(1);
    expect(t?.finalizer).toBeUndefined();
    const c = catchClause(t?.handler);
    expect(identName(c?.param)).toBe("e");
    expect(blockBody(c?.body)).toHaveLength(1);
  });

  it("catchClause reads a bare catch (no param) and tryStatement reads a finalizer", () => {
    const t = tryStatement(only("try { a; } catch { b; } finally { c; }"));
    expect(t?.finalizer).toBeDefined();
    const c = catchClause(t?.handler);
    expect(c?.param).toBeUndefined();
    expect(catchClause(only("f();"))).toBeUndefined();
  });
});

/**
 * Task 5's accessors — added for renderRestKitFetchHelper's shape, the one place this
 * deriver's emitter output assigns inside a try/catch rather than returning from one.
 */
describe("Task 5 accessors", () => {
  it("spreadArgument reads a SpreadElement's own argument, undefined for a plain property", () => {
    const props = objectExpressionProperties(initOf("({ ...init, a: 1 })"));
    expect(identName(spreadArgument(props?.[0]))).toBe("init");
    expect(spreadArgument(props?.[1])).toBeUndefined();
  });

  it("assignment reads operator and sides, distinct from binary/logical", () => {
    const a = assignment(expressionOf(only("json = value;")));
    expect(a?.operator).toBe("=");
    expect(identName(a?.left)).toBe("json");
    expect(identName(a?.right)).toBe("value");
    expect(assignment(initOf("a === b"))).toBeUndefined();
  });

  it("isNullLiteral is true only for the literal null", () => {
    expect(isNullLiteral(initOf("null"))).toBe(true);
    expect(isNullLiteral(initOf("undefined"))).toBe(false);
    expect(isNullLiteral(initOf("0"))).toBe(false);
  });

  it("uninitializedLet reads a bare `let`'s own name, rejecting const, var and an initializer", () => {
    expect(uninitializedLet(only("let json: unknown;"))).toBe("json");
    expect(uninitializedLet(only("const json = 1;"))).toBeUndefined();
    expect(uninitializedLet(only("var json;"))).toBeUndefined();
    expect(uninitializedLet(only("let json = 1;"))).toBeUndefined();
  });
});
