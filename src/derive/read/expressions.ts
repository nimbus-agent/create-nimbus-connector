/** Operators, conditionals, assertions and template literals. */

import type { AstNode } from "../ast.ts";
import { child, childList, raw, stringField } from "./raw.ts";

/**
 * A SpreadElement's own argument — `{ ...init, headers: {...} }`'s `init`, or an array spread's
 * equivalent. Needed for renderRestKitFetchHelper's fetch-options object
 * (`{ ...init, headers: {...} }`) and its headers object's trailing
 * `...(init?.headers as Record<string, string> | undefined)` — both spreads `objectProps`
 * deliberately refuses to parse through (see its own docstring), since a caller reading THIS
 * shape is discriminating the spread itself, not treating the object as a plain field list.
 */
export function spreadArgument(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "SpreadElement") return undefined;
  return child(node, "argument");
}

// ---------------------------------------------------------------------------
// Statements, functions and expressions
// ---------------------------------------------------------------------------

export function expressionOf(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "ExpressionStatement") return undefined;
  return child(node, "expression");
}

export function awaited(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "AwaitExpression") return undefined;
  return child(node, "argument");
}

export type UnaryParts = { readonly operator: string; readonly argument: AstNode };

/** `!x`, `-x`, `+x`, … — operator and operand. See `numericValue` for the signed-literal case. */
export function unary(node: AstNode | undefined): UnaryParts | undefined {
  if (node?.type !== "UnaryExpression") return undefined;
  const operator = stringField(node, "operator");
  const argument = child(node, "argument");
  if (operator === undefined || argument === undefined) return undefined;
  return { operator, argument };
}

/**
 * `<expression> as <type>` -> the expression, the type annotation node's own `type` (a cheap
 * shape check most callers need nothing more than), and the type annotation node itself for a
 * caller that needs to look inside it.
 *
 * Four callers, and the split between them is the reason both are returned. Two need only the
 * cheap `type` check: fetch-helper.ts's `isJsonParseTextAsUnknown` (`TSUnknownKeyword`) and its
 * `isInitHeadersSpread` (`TSUnionType`). Two look inside the node — server/search.ts's
 * rows-narrowing matcher, via `unionTypes` (`types.ts`), and server/env.ts's `isParsedDecl`, via
 * `typeLiteralMembers`. The second of those arrived with the client-credentials token function;
 * this docstring named search.ts as "the one caller that does" and stopped being true then.
 */
export function asExpression(
  node: AstNode | undefined,
): { expression: AstNode; typeAnnotationType: string; typeAnnotation: AstNode } | undefined {
  if (node?.type !== "TSAsExpression") return undefined;
  const expression = child(node, "expression");
  const typeAnnotation = child(node, "typeAnnotation");
  if (expression === undefined || typeAnnotation === undefined) return undefined;
  return { expression, typeAnnotationType: typeAnnotation.type, typeAnnotation };
}

export type Conditional = {
  readonly test: AstNode;
  readonly consequent: AstNode;
  readonly alternate: AstNode;
};

export function conditional(node: AstNode | undefined): Conditional | undefined {
  if (node?.type !== "ConditionalExpression") return undefined;
  const test = child(node, "test");
  const consequent = child(node, "consequent");
  const alternate = child(node, "alternate");
  if (test === undefined || consequent === undefined || alternate === undefined) return undefined;
  return { test, consequent, alternate };
}

/**
 * The `operator`/`left`/`right` triple Babel gives three node types alike — BinaryExpression,
 * LogicalExpression and AssignmentExpression — and so what `binary`, `logical` and `assignment`
 * below all return. One type, not three names for it: which node a value came from is the
 * caller's to know, by which of those it called.
 */
export type BinaryParts = {
  readonly operator: string;
  readonly left: AstNode;
  readonly right: AstNode;
};

function twoSided(node: AstNode | undefined, type: string): BinaryParts | undefined {
  if (node?.type !== type) return undefined;
  const operator = stringField(node, "operator");
  const left = child(node, "left");
  const right = child(node, "right");
  if (operator === undefined || left === undefined || right === undefined) return undefined;
  return { operator, left, right };
}

/** `a === b`, `a !== b`, … — never a LogicalExpression. */
export function binary(node: AstNode | undefined): BinaryParts | undefined {
  return twoSided(node, "BinaryExpression");
}

/** `a ?? b`, `a && b`, `a || b` — never a BinaryExpression. */
export function logical(node: AstNode | undefined): BinaryParts | undefined {
  return twoSided(node, "LogicalExpression");
}

/**
 * `a = b`, `a += b`, … — an AssignmentExpression, distinct from both `binary` and `logical`
 * above (Babel gives it its own node type, `AssignmentExpression`, not a `BinaryExpression`
 * with `operator: "="`). Needed for renderRestKitFetchHelper's `json = JSON.parse(text) as
 * unknown;` / `json = null;` — the one place this deriver's emitter output assigns to a
 * pre-declared `let` inside a try/catch rather than returning from one.
 *
 * Reads through the same `twoSided` unpack as `binary` and `logical`: the three differed only
 * in the node type they accept, and the third copy of the unpack was where a fix to the other
 * two would have stopped.
 */
export function assignment(node: AstNode | undefined): BinaryParts | undefined {
  return twoSided(node, "AssignmentExpression");
}

export type Template = {
  /** Cooked strings, one more than `expressions`. */
  readonly quasis: readonly string[];
  readonly expressions: readonly AstNode[];
};

export function templateLiteral(node: AstNode | undefined): Template | undefined {
  if (node?.type !== "TemplateLiteral") return undefined;
  const quasiNodes = childList(node, "quasis");
  const expressions = childList(node, "expressions");
  if (quasiNodes === undefined || expressions === undefined) return undefined;
  const quasis: string[] = [];
  for (const q of quasiNodes) {
    const value = raw(q)["value"];
    if (typeof value !== "object" || value === null) return undefined;
    const cooked = (value as { cooked?: unknown }).cooked;
    if (typeof cooked !== "string") return undefined;
    quasis.push(cooked);
  }
  if (quasis.length !== expressions.length + 1) return undefined;
  return { quasis, expressions };
}
