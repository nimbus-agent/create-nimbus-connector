/** Identifiers and literal values. */

import type { AstNode } from "../ast.ts";
import { child, raw, stringField } from "./raw.ts";

// ---------------------------------------------------------------------------
// Position
// ---------------------------------------------------------------------------

/**
 * The 1-based source line a node starts on, or undefined when the parser omitted `loc`.
 *
 * `AstNode.loc` is a typed field (ast.ts), not reached through the index-signature workaround
 * the rest of this module exists for — but the accessor still lives here rather than at a call
 * site, so `args.ts`'s inline-vs-expanded check (comparing a `z.object(...)` argument's start
 * line against its first property's) reads position the same disciplined way every other field
 * is read: through read.ts, never node.loc directly.
 */
export function startLine(node: AstNode | undefined): number | undefined {
  return node?.loc?.start.line;
}

// ---------------------------------------------------------------------------
// Identifiers and literals
// ---------------------------------------------------------------------------

export function identName(node: AstNode | undefined): string | undefined {
  if (node?.type !== "Identifier") return undefined;
  return stringField(node, "name");
}

export function isIdent(node: AstNode | undefined, name: string): boolean {
  return identName(node) === name;
}

export function stringLit(node: AstNode | undefined): string | undefined {
  if (node?.type !== "StringLiteral") return undefined;
  const value = raw(node)["value"];
  return typeof value === "string" ? value : undefined;
}

export function numberLit(node: AstNode | undefined): number | undefined {
  if (node?.type !== "NumericLiteral") return undefined;
  const value = raw(node)["value"];
  return typeof value === "number" ? value : undefined;
}

export function boolLit(node: AstNode | undefined): boolean | undefined {
  if (node?.type !== "BooleanLiteral") return undefined;
  const value = raw(node)["value"];
  return typeof value === "boolean" ? value : undefined;
}

/**
 * Whether a node is the literal `null` — renderRestKitFetchHelper's catch-arm fallback
 * (`json = null;`). Returns a bare boolean rather than a value, unlike `boolLit`: a
 * NullLiteral node carries no `value` field to read, its TYPE alone is the fact.
 */
export function isNullLiteral(node: AstNode | undefined): boolean {
  return node?.type === "NullLiteral";
}

export type RegExpParts = { readonly pattern: string; readonly flags: string };

/** A regex literal's pattern and flags, e.g. `/\/$/` -> `{ pattern: "\\/$", flags: "" }`. */
export function regExpLit(node: AstNode | undefined): RegExpParts | undefined {
  if (node?.type !== "RegExpLiteral") return undefined;
  const pattern = stringField(node, "pattern");
  const flags = stringField(node, "flags");
  if (pattern === undefined || flags === undefined) return undefined;
  return { pattern, flags };
}

/**
 * A numeric value that may carry a negative sign.
 *
 * Separate from `numberLit` because Babel parses `-1` as a UnaryExpression wrapping a
 * NumericLiteral, and `ArgSchema` constrains sign on NONE of `min`, `max` or `default` — so the
 * emitter can write `-1` and a strict reader would manufacture a blocker on a connector this
 * generator can actually reproduce. Use this for those three; use `numberLit` where the emitter
 * can only write a bare literal (`maxLimit`, pinned `.int().positive()` by ToolSchema).
 *
 * Only `-` is accepted, not `+`: the emitter has no reason to ever write a unary plus — a
 * non-negative bound is always a bare literal (`.min(5)`, never `.min(+5)`) — so `+1` is a shape
 * this generator cannot produce, and accepting it anyway would claim a UnaryExpression the
 * emitter never emits, the exact class of over-claim this module's header warns against.
 */
export function numericValue(node: AstNode | undefined): number | undefined {
  const bare = numberLit(node);
  if (bare !== undefined) return bare;
  if (node?.type !== "UnaryExpression") return undefined;
  if (raw(node)["prefix"] !== true) return undefined;
  if (stringField(node, "operator") !== "-") return undefined;
  const inner = numberLit(child(node, "argument"));
  return inner === undefined ? undefined : -inner;
}
