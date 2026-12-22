/** Calls and constructions. */

import type { AstNode } from "../ast.ts";
import { isIdent } from "./literals.ts";
import { memberName, memberObject } from "./members.ts";
import { child, childList } from "./raw.ts";

// ---------------------------------------------------------------------------
// Calls
// ---------------------------------------------------------------------------

/** The arguments of a plain CallExpression — never an OptionalCallExpression. */
export function callArgs(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "CallExpression") return undefined;
  return childList(node, "arguments");
}

/**
 * The callee of a plain CallExpression, for chains `methodCallTo` deliberately does not model.
 *
 * `methodCallTo` handles a ONE-level receiver (`mcp.connect(t)`). A two-level chain
 * (`u.searchParams.set(k, v)`) has a MemberExpression where that receiver would be, and widening
 * `methodCallTo` to accept it would drop the identity of `u` — a matcher claiming a shape it only
 * partly checked. A caller that needs the two-level form composes it instead:
 * `memberName(calleeOf(c))` -> "set", `memberName(memberObject(calleeOf(c)))` -> "searchParams",
 * `identName(memberObject(memberObject(calleeOf(c))))` -> "u". Every step keeps its own guard.
 */
export function calleeOf(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "CallExpression") return undefined;
  return child(node, "callee");
}

/**
 * The callee of an OptionalCallExpression — the `?.()` step of a chain like `x?.trim()`.
 *
 * `?.` on a call produces this distinct node type rather than a plain CallExpression, the same
 * split `optionalMemberName` documents for member access.
 */
export function optionalCallCallee(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "OptionalCallExpression") return undefined;
  return child(node, "callee");
}

/** `<callee>(...)` with exactly `argc` arguments -> those arguments. */
export function callTo(
  node: AstNode | undefined,
  callee: string,
  argc: number,
): AstNode[] | undefined {
  const args = callArgs(node);
  if (args?.length !== argc) return undefined;
  return isIdent(child(node, "callee"), callee) ? args : undefined;
}

/** `<callee>(...)` with any arity -> its arguments, when the callee is that identifier. */
export function callToAny(node: AstNode | undefined, callee: string): AstNode[] | undefined {
  const args = callArgs(node);
  if (args === undefined) return undefined;
  return isIdent(child(node, "callee"), callee) ? args : undefined;
}

/** `<receiver>.<property>(...)` with exactly `argc` arguments -> those arguments. */
export function methodCallTo(
  node: AstNode | undefined,
  receiver: string,
  property: string,
  argc: number,
): AstNode[] | undefined {
  const args = callArgs(node);
  if (args?.length !== argc) return undefined;
  const callee = child(node, "callee");
  if (memberName(callee) !== property) return undefined;
  return isIdent(memberObject(callee), receiver) ? args : undefined;
}

/** `new <ctor>(...)` with exactly `argc` arguments -> those arguments. */
export function newOf(
  node: AstNode | undefined,
  ctor: string,
  argc: number,
): AstNode[] | undefined {
  if (node?.type !== "NewExpression") return undefined;
  const args = childList(node, "arguments");
  if (args?.length !== argc) return undefined;
  return isIdent(child(node, "callee"), ctor) ? args : undefined;
}
