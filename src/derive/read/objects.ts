/** Object and array expressions, and spreads. */

import type { AstNode } from "../ast.ts";
import { identName, stringLit } from "./literals.ts";
import { child, childList, raw } from "./raw.ts";

// ---------------------------------------------------------------------------
// Objects
// ---------------------------------------------------------------------------

export type Prop = {
  readonly key: string;
  readonly value: AstNode;
  /**
   * Whether the key was written as a bare identifier (`{ method: … }`) rather than as a quoted
   * string (`{ "method": … }`) — the one thing `key` itself cannot say, since `objectProps`
   * resolves both spellings to the same name.
   *
   * Not read at a call site: the two rules an emitted literal can follow are `bareKeyedProps` and
   * `quoteMinimalProps` below, and picking between them is the whole decision. This field is what
   * those two are built from, kept on `Prop` so the distinction is visible where `key` is.
   *
   * Formatting settles nothing: Biome preserves a needlessly quoted key verbatim — verified
   * 2026-08-07 by running `{ "method": "DELETE" }` through `formatAll` — so the spelling reaches
   * the byte comparison unchanged, and a recognizer that accepts the wrong one derives a spec
   * that re-emits different bytes while every recovered field stays identical.
   */
  readonly bareKey: boolean;
};

/**
 * Every property of an ObjectExpression, unfiltered — a SpreadElement, a computed key or any
 * other shape included as-is rather than disqualifying the whole list.
 *
 * `objectProps` is a PARSE: any property it cannot resolve rejects the entire object, which is
 * right for a fixed-shape literal read wholesale. Some callers instead SEARCH a properties list
 * for one named entry, tolerating and skipping whatever they are not looking for (a `signal:`
 * option alongside `headers:`, a spread that carries no readable key at all) — `objectProps`
 * would refuse the whole options object over an unrelated property it does not understand. This
 * pairs with `objectProperty` for that search.
 */
export function objectExpressionProperties(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "ObjectExpression") return undefined;
  return childList(node, "properties");
}

/**
 * One ObjectProperty's key and value nodes, exactly as written.
 *
 * Unlike `objectProps`, this does not require the key to resolve to a name and does not reject a
 * computed key — a caller using this (rather than `objectProps`) is discriminating the key node's
 * own shape itself, e.g. requiring specifically an Identifier and refusing a same-named
 * StringLiteral, a distinction `objectProps`'s `identName ?? stringLit` merging cannot preserve.
 */
export function objectProperty(
  node: AstNode | undefined,
): { key: AstNode; value: AstNode } | undefined {
  if (node?.type !== "ObjectProperty") return undefined;
  const key = child(node, "key");
  const value = child(node, "value");
  if (key === undefined || value === undefined) return undefined;
  return { key, value };
}

/**
 * Whether an ObjectProperty's key is computed (`{ [x]: v }`), rather than a literal name.
 *
 * `objectProperty` deliberately hands back a computed key's `key` node — an Identifier — same as
 * a literal one, so a caller resolving it with `identName` alone cannot tell "the property is
 * literally named x" from "the property is named whatever the variable x holds", the same KEY
 * VARIABLE hazard `memberName`/`memberObject` guard on the member-expression side. A caller that
 * treats `objectProperty`'s key as a literal property name (rather than discriminating the key
 * node's own Identifier/StringLiteral shape, which is what `objectProperty`'s own docstring is
 * about) needs this check first.
 */
export function isComputedProperty(node: AstNode | undefined): boolean {
  return node?.type === "ObjectProperty" && raw(node)["computed"] === true;
}

/**
 * Whether an ObjectProperty is written SHORTHAND (`{ scope }`) rather than longhand
 * (`{ scope: scope }`).
 *
 * Babel gives the two forms identical `key` and `value` children — two Identifier nodes of the
 * same name — so no other accessor here can tell them apart, and the choice between them is not
 * the formatter's: `renderBodyExpr` (src/emit/server/body.ts) writes the shorthand exactly when
 * the API field name and the value expression are the same identifier, and `renderWriteHelper`
 * (src/emit/server/fetch-helper.ts) writes `method,` and `{ body }` shorthand unconditionally. A
 * recognizer accepting `{ scope: scope }` for `{ scope }` would claim a module it re-emits
 * differently — the wrong-claim class this module's header describes, not a style preference.
 */
export function isShorthandProperty(node: AstNode | undefined): boolean {
  return node?.type === "ObjectProperty" && raw(node)["shorthand"] === true;
}

/**
 * Every property of an ObjectExpression, or undefined if ANY is not a plain non-computed
 * ObjectProperty — a spread, a method, or a `{ [K]: v }` computed key disqualifies the whole
 * object rather than being skipped. A shorthand `{ issueId }` reads as key "issueId" with the
 * Identifier as its value, which is the shape `renderBodyExpr` emits.
 *
 * `key` deliberately merges the bare and quoted spellings, and `Prop.bareKey` carries the
 * distinction alongside it. That merge is why this function is MODULE-PRIVATE: reading `key`
 * without judging its spelling is never right for an emitted literal, so the two judgements are
 * the exported entry points (`bareKeyedProps` and `quoteMinimalProps` below) and the unjudged
 * parse is not reachable from a recognizer at all. A call site cannot forget a pin it cannot skip.
 *
 * The SHORTHAND spelling is pinned here for the same reason, and unconditionally: a property whose
 * value is the identifier its key names is refused unless it is written shorthand. `{ json: json }`
 * recovers the same fields as `{ json }` and re-emits differently, which is the key-spelling
 * defect's exact shape. Unconditional because the emitter has no position that writes the
 * longhand — measured 2026-12-07 by emitting every fixture for both targets through `formatAll`
 * and walking every ObjectProperty: 61 same-named values, all shorthand, none longhand. Pinning it
 * per call site (as `body.ts` once did alone) left every other recognizer able to skip it.
 */
function objectProps(node: AstNode | undefined): Prop[] | undefined {
  if (node?.type !== "ObjectExpression") return undefined;
  const properties = childList(node, "properties");
  if (properties === undefined) return undefined;

  const out: Prop[] = [];
  for (const property of properties) {
    if (property.type !== "ObjectProperty") return undefined;
    if (raw(property)["computed"] === true) return undefined;
    const keyNode = child(property, "key");
    const bare = identName(keyNode);
    const key = bare ?? stringLit(keyNode);
    const value = child(property, "value");
    if (key === undefined || value === undefined) return undefined;
    if (identName(value) === key && !isShorthandProperty(property)) return undefined;
    out.push({ key, value, bareKey: bare !== undefined });
  }
  return out;
}

/**
 * The emitter's own rule for whether an object key needs quoting — `objectKey`
 * (src/emit/server/env.ts), the one function every spec-supplied key the emitter writes goes
 * through: header names, inline header names and request-body field names alike.
 *
 * Copied rather than imported, and this is the deriver's SINGLE copy —
 * `src/derive/server/body.ts`'s `fieldName` reads it from here rather than holding its own, so the
 * two derive-side readers of the rule cannot drift apart from each other even if they drift from
 * the emitter. Sharing one definition with the emitter would mean a deriver module importing from
 * `src/emit/`, which this layer may not do; `src/spec.ts`, the layer both sides do share, holds
 * the pattern only as a zod refinement over spec field NAMES, not as a spelling rule over emitted
 * keys, so routing through it would assert a relationship that is coincidence.
 *
 * The asymmetry is what makes a copy tolerable, and it is `fieldName`'s own long-standing
 * argument: this constant decides only how a key is SPELLED, and every consumer REFUSES on a
 * mismatch rather than recovering a different field. A copy that drifts LOOSER refuses a
 * producible module, and one that drifts TIGHTER refuses it too — a visible blocker in both
 * directions, never a wrong claim, unlike a shared parser whose under-parsing direction is silent.
 * The emitter's own copies — four of them once — are already folded into `objectKey`; this one is
 * the copy that has to stay, for the dependency-direction reason above.
 */
export const IDENTIFIER_KEY_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * `objectProps` with the FIXED-key spelling pinned: every key must be written bare, or the whole
 * object is refused.
 *
 * The reading for a literal whose keys the emitter always writes bare — either because it
 * hardcodes them (`renderTool`'s `{ method, body }`, `wiring()`'s `{ name, version }`,
 * `renderRestKitTools`' factory) or because the spec constrains them to valid identifiers and the
 * emitter interpolates them unquoted (`renderZodFieldList`, over `ToolSchema.args`' key regex).
 *
 * A quoted spelling in that position recovers the identical fields and re-emits the bare form:
 * different bytes with an unchanged spec, invisible to the byte comparison (the since-retired
 * `diff:golden`), to the round trip and to the totality rule alike, because every one of them emits
 * what it just read. Refusing it is what puts the construct in the blocker histogram instead.
 */
export function bareKeyedProps(node: AstNode | undefined): Prop[] | undefined {
  const props = objectProps(node);
  if (props === undefined) return undefined;
  return props.every((p) => p.bareKey) ? props : undefined;
}

/**
 * `objectProps` with the VARIABLE-key spelling pinned: each key must be quoted exactly when
 * `IDENTIFIER_KEY_RE` rejects it, and bare exactly when it accepts it.
 *
 * The reading for a literal whose key NAMES come from a spec field — `returnLines`' `headerNames`
 * and `headerOption`'s `inlineHeaders`, both of which the emitter writes as
 * `IDENTIFIER_RE.test(name) ? name : JSON.stringify(name)`. Both spellings are producible there,
 * so `bareKeyedProps` would refuse `"DD-API-KEY"` and `"X-Api-Key"`, headers real corpus
 * connectors carry, while pinning nothing accepts `"Accept"`, which no emitter writes. The two
 * mistakes are the same wrong claim pointed in opposite directions, which is why this rule is
 * stated once here rather than per call site.
 *
 * It also serves a HARDCODED literal whose fixed spelling is mixed: `renderTokenFunction`'s
 * headers object writes `"Content-Type"` quoted beside a bare `Accept` and `Authorization`, which
 * is exactly what this rule dictates for those three names — so the mixed case needs no third
 * variant, and `bareKeyedProps` would have refused the emitter's own output there.
 */
export function quoteMinimalProps(node: AstNode | undefined): Prop[] | undefined {
  const props = objectProps(node);
  if (props === undefined) return undefined;
  return props.every((p) => p.bareKey === IDENTIFIER_KEY_RE.test(p.key)) ? props : undefined;
}

/** Every element of an ArrayExpression, or undefined if any element is a hole or a spread. */
export function arrayElements(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "ArrayExpression") return undefined;
  const elements = childList(node, "elements");
  if (elements === undefined) return undefined;
  return elements.some((e) => e.type === "SpreadElement") ? undefined : elements;
}

/**
 * Every element of an ArrayExpression, spreads included, or undefined if any is a hole. A
 * separate accessor so `arrayElements`' refusal stays the default: only a caller that reads each
 * spread itself — a `cli` runner's argv, `[...words, ...args, ...words]` — asks for them.
 */
export function arrayElementsWithSpreads(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "ArrayExpression") return undefined;
  return childList(node, "elements");
}
