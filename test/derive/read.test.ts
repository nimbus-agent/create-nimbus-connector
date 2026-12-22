import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../src/derive/ast.ts";
import {
  bareKeyedProps,
  boolLit,
  calleeOf,
  callTo,
  constDecl,
  identName,
  memberName,
  memberObject,
  methodCallTo,
  newOf,
  numberLit,
  numericValue,
  quoteMinimalProps,
  stringLit,
} from "../../src/derive/read.ts";
import { initOf, only } from "./read/parse-one.ts";

beforeAll(async () => {
  await initParser();
});

describe("constDecl", () => {
  it("reads a single const declarator", () => {
    expect(constDecl(only("const a = 1;"))?.name).toBe("a");
  });

  it("rejects let and var — the emitter only ever writes const", () => {
    expect(constDecl(only("let a = 1;"))).toBeUndefined();
    expect(constDecl(only("var a = 1;"))).toBeUndefined();
  });

  it("rejects a multi-declarator statement", () => {
    expect(constDecl(only("const a = 1, b = 2;"))).toBeUndefined();
  });

  it("rejects a destructuring pattern", () => {
    expect(constDecl(only("const { a } = o;"))).toBeUndefined();
  });
});

describe("memberName", () => {
  it("reads a plain property", () => {
    expect(memberName(initOf("p.limit"))).toBe("limit");
  });

  it("rejects a computed member — p[key] is not p.key", () => {
    expect(memberName(initOf("p[key]"))).toBeUndefined();
  });

  it("rejects an optional member — ?. is a different node type", () => {
    expect(memberName(initOf("p?.limit"))).toBeUndefined();
  });

  it("memberObject rejects a computed member too", () => {
    expect(memberObject(initOf("p[key]"))).toBeUndefined();
    expect(identName(memberObject(initOf("p.limit")))).toBe("p");
  });
});

describe("callTo", () => {
  it("returns the arguments on an exact name and arity match", () => {
    expect(callTo(initOf("f(1, 2)"), "f", 2)).toHaveLength(2);
  });

  it("rejects a wrong arity", () => {
    expect(callTo(initOf("f(1)"), "f", 2)).toBeUndefined();
  });

  it("rejects a wrong callee", () => {
    expect(callTo(initOf("g(1, 2)"), "f", 2)).toBeUndefined();
  });

  it("rejects an optional call — f?.() is a different node type", () => {
    expect(callTo(initOf("f?.(1)"), "f", 1)).toBeUndefined();
  });
});

describe("methodCallTo", () => {
  it("matches receiver, property and arity together", () => {
    expect(methodCallTo(initOf("mcp.connect(transport)"), "mcp", "connect", 1)).toHaveLength(1);
  });

  it("rejects a computed property — u[set](a, b) is not u.set(a, b)", () => {
    expect(methodCallTo(initOf("u[set](a, b)"), "u", "set", 2)).toBeUndefined();
  });

  it("rejects a different receiver", () => {
    expect(methodCallTo(initOf("v.connect(t)"), "mcp", "connect", 1)).toBeUndefined();
  });

  it("rejects a wrong arity", () => {
    expect(methodCallTo(initOf("mcp.connect(a, b)"), "mcp", "connect", 1)).toBeUndefined();
  });

  /**
   * `u.searchParams.set(k, v)` is a TWO-level chain: the callee's object is itself a
   * MemberExpression, not an Identifier. methodCallTo models a ONE-level receiver and must
   * refuse it — widening the receiver check to also accept the inner member's property name
   * would make `methodCallTo(x, "searchParams", "set", 2)` match `anything.searchParams.set(...)`,
   * dropping the identity of `u` entirely. That is a matcher validating part of a shape and
   * claiming the whole of it: the exact defect class this module exists to make impossible,
   * reintroduced into the module built to prevent it.
   *
   * The query recognizer that needs this shape composes it from the strict primitives instead —
   * asserted below so the composition is a tested route rather than a hopeful one.
   */
  it("refuses a two-level chain, which composes from the primitives instead", () => {
    const call = initOf("u.searchParams.set(k, v)");
    expect(methodCallTo(call, "searchParams", "set", 2)).toBeUndefined();
    expect(methodCallTo(call, "u", "set", 2)).toBeUndefined();

    const callee = calleeOf(call);
    expect(memberName(callee)).toBe("set");
    const inner = memberObject(callee);
    expect(memberName(inner)).toBe("searchParams");
    expect(identName(memberObject(inner))).toBe("u");
  });
});

describe("newOf", () => {
  it("matches constructor and arity", () => {
    expect(newOf(initOf("new StdioServerTransport()"), "StdioServerTransport", 0)).toEqual([]);
  });

  it("rejects a wrong arity", () => {
    expect(newOf(initOf("new McpServer()"), "McpServer", 1)).toBeUndefined();
  });
});

describe("bareKeyedProps / quoteMinimalProps — the two readings of an object literal", () => {
  it("reads identifier and string keys", () => {
    const props = quoteMinimalProps(initOf('({ a: 1, "b-c": 2 })'));
    expect(props?.map((p) => p.key)).toEqual(["a", "b-c"]);
  });

  it("reads a shorthand property as key and value alike", () => {
    const props = bareKeyedProps(initOf("({ issueId })"));
    expect(props?.[0]?.key).toBe("issueId");
    expect(identName(props?.[0]?.value)).toBe("issueId");
  });

  it("rejects a computed key — { [K]: v } has no literal name", () => {
    expect(bareKeyedProps(initOf("({ [K]: 1 })"))).toBeUndefined();
    expect(quoteMinimalProps(initOf("({ [K]: 1 })"))).toBeUndefined();
  });

  it("rejects a spread element", () => {
    expect(bareKeyedProps(initOf("({ ...rest })"))).toBeUndefined();
    expect(quoteMinimalProps(initOf("({ ...rest })"))).toBeUndefined();
  });

  it("rejects a non-ObjectExpression through both readings", () => {
    expect(bareKeyedProps(initOf("1"))).toBeUndefined();
    expect(quoteMinimalProps(initOf("1"))).toBeUndefined();
  });

  it("splits on the key SPELLING, which the resolved `key` erases", () => {
    // `{ a: 1 }` and `{ "a": 1 }` resolve to the same `key`. No emitter under src/emit/ writes the
    // quoted spelling for an identifier-shaped name (src/emit/server/env.ts's `returnLines` quotes
    // a header name exactly when `IDENTIFIER_RE` rejects it, and quotes nothing else), so a
    // recognizer that cannot tell the two apart claims a module it re-emits differently.
    // Formatting does not rescue that: `formatAll` leaves a needlessly quoted key quoted —
    // verified 2026-08-07 by running `{ "method": "DELETE" }` through it — so the quoted spelling
    // survives all the way to the byte comparison.
    const source = '({ a: 1, "b": 2, "b-c": 3, d })';

    // bareKeyedProps: every key bare, so both quoted spellings are out — including "b-c", which
    // is why a fixed-key literal can never legitimately carry a name needing quotes.
    expect(bareKeyedProps(initOf(source))).toBeUndefined();
    expect(bareKeyedProps(initOf("({ a: 1, d })"))?.map((p) => p.key)).toEqual(["a", "d"]);
    expect(bareKeyedProps(initOf('({ "b-c": 3 })'))).toBeUndefined();

    // quoteMinimalProps: quoted iff the name cannot be bare. `"b"` is the only refusal here.
    expect(quoteMinimalProps(initOf(source))).toBeUndefined();
    expect(quoteMinimalProps(initOf('({ a: 1, "b-c": 3, d })'))?.map((p) => p.key)).toEqual([
      "a",
      "b-c",
      "d",
    ]);
    expect(quoteMinimalProps(initOf('({ "b": 2 })'))).toBeUndefined();
  });

  it("refuses the longhand { x: x } through both readings — the emitter writes { x }", () => {
    // The shorthand twin of the key-spelling pin. `{ json: json }` and `{ json }` recover the same
    // fields, so a recognizer that accepts the longhand claims a module it re-emits differently.
    // Measured 2026-12-07 against this repository's own output — every fixture, both targets,
    // formatted: 61 properties whose value is the same-named identifier, every one shorthand.
    expect(bareKeyedProps(initOf("({ json: json, text })"))).toBeUndefined();
    expect(quoteMinimalProps(initOf("({ json: json })"))).toBeUndefined();
    // A quoted key over the same-named identifier is the same longhand, spelled worse.
    expect(quoteMinimalProps(initOf('({ "json": json })'))).toBeUndefined();
    // A differently-named identifier is not shorthand-able, so it stays readable.
    expect(bareKeyedProps(initOf("({ json: body, text })"))?.map((p) => p.key)).toEqual([
      "json",
      "text",
    ]);
  });

  it("carries the spelling on each Prop, which is what the two readings are built from", () => {
    const props = quoteMinimalProps(initOf('({ a: 1, "b-c": 3, d })'));
    expect(props?.map((p) => ({ key: p.key, bareKey: p.bareKey }))).toEqual([
      { key: "a", bareKey: true },
      { key: "b-c", bareKey: false },
      { key: "d", bareKey: true },
    ]);
  });
});

describe("literals", () => {
  it("reads each literal type only at its own node type", () => {
    expect(stringLit(initOf('"hi"'))).toBe("hi");
    expect(numberLit(initOf("42"))).toBe(42);
    expect(boolLit(initOf("true"))).toBe(true);
    expect(stringLit(initOf("42"))).toBeUndefined();
    expect(numberLit(initOf('"42"'))).toBeUndefined();
  });

  it("numberLit rejects -1, which Babel parses as a UnaryExpression", () => {
    expect(numberLit(initOf("-1"))).toBeUndefined();
  });

  it("numericValue accepts a negative literal, which ArgSchema permits for min/max/default", () => {
    expect(numericValue(initOf("-1"))).toBe(-1);
    expect(numericValue(initOf("42"))).toBe(42);
  });

  it("numericValue rejects unary plus — the emitter never writes a non-negative bound signed", () => {
    expect(numericValue(initOf("+5"))).toBeUndefined();
  });

  it("numericValue rejects a unary operator that is not a sign", () => {
    expect(numericValue(initOf("!1"))).toBeUndefined();
    expect(numericValue(initOf("-x"))).toBeUndefined();
  });
});
