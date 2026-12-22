/** Blocks, `if`, `try`, `return`, `throw` and labels. */

import type { AstNode } from "../ast.ts";
import { identName } from "./literals.ts";
import { child, childList, stringField } from "./raw.ts";

/** The returned expression, or undefined for a bare `return;` as well as a non-return node. */
export function returnArgument(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "ReturnStatement") return undefined;
  return child(node, "argument");
}

export function blockBody(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "BlockStatement") return undefined;
  return childList(node, "body");
}

export type IfParts = {
  readonly test: AstNode;
  readonly consequent: AstNode;
  readonly alternate: AstNode | undefined;
};

/** An `if` statement's test, consequent and (possibly absent) alternate. */
export function ifStatement(node: AstNode | undefined): IfParts | undefined {
  if (node?.type !== "IfStatement") return undefined;
  const test = child(node, "test");
  const consequent = child(node, "consequent");
  if (test === undefined || consequent === undefined) return undefined;
  return { test, consequent, alternate: child(node, "alternate") };
}

/** A `throw <argument>;` statement's argument. */
export function throwArgument(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "ThrowStatement") return undefined;
  return child(node, "argument");
}

export type TryParts = {
  readonly block: AstNode;
  readonly handler: AstNode | undefined;
  readonly finalizer: AstNode | undefined;
};

/** `try { <block> } catch (<handler.param>) { <handler.body> } finally { <finalizer> }`. */
export function tryStatement(node: AstNode | undefined): TryParts | undefined {
  if (node?.type !== "TryStatement") return undefined;
  const block = child(node, "block");
  if (block === undefined) return undefined;
  return { block, handler: child(node, "handler"), finalizer: child(node, "finalizer") };
}

export type CatchParts = { readonly param: AstNode | undefined; readonly body: AstNode };

/** A `catch` clause's optional binding and its body. */
export function catchClause(node: AstNode | undefined): CatchParts | undefined {
  if (node?.type !== "CatchClause") return undefined;
  const body = child(node, "body");
  if (body === undefined) return undefined;
  return { param: child(node, "param"), body };
}

// ---------------------------------------------------------------------------
// Label-only readers — NEVER valid for a claim
// ---------------------------------------------------------------------------

/**
 * `blockers.ts` builds a histogram bucket label for a statement NOBODY claimed. It labels; it
 * never claims, so leniency is correct there and only there.
 *
 * Routing it through the guarded accessors above would collapse `obj[key]()` from
 * `method-call:.key` into a bare `statement:ExpressionStatement`, merging distinct buckets and
 * destroying the "near-misses stay visible" property the histogram is built on. These readers
 * exist so `blockers.ts` needs no cast of its own — an escape hatch there is one a recognizer
 * could copy.
 */
export function labelName(node: AstNode | undefined): string | undefined {
  if (node === undefined) return undefined;
  if (node.type === "Identifier") return stringField(node, "name");
  if (node.type === "MemberExpression" || node.type === "OptionalMemberExpression") {
    // Deliberately unguarded on `computed`: see this section's header.
    return identName(child(node, "property"));
  }
  return undefined;
}

/** The callee of a CallExpression, for labelling only. */
export function labelCallee(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "CallExpression") return undefined;
  return child(node, "callee");
}

/** The init of the FIRST declarator of any VariableDeclaration, `const` or not. */
export function labelFirstInit(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "VariableDeclaration") return undefined;
  const declarations = childList(node, "declarations");
  return declarations === undefined ? undefined : child(declarations[0], "init");
}
