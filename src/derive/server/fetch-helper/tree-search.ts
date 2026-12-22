/** Searching a whole subtree for the nodes a recognizer is after. */

import type { AstNode } from "../../ast.ts";
import { calleeOf, isIdent } from "../../read.ts";

function walk(node: unknown, visit: (n: AstNode) => void): void {
  if (node === null || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (const child of node) walk(child, visit);
    return;
  }
  const n = node as AstNode;
  if (typeof n.type === "string") visit(n);
  for (const [key, value] of Object.entries(n)) {
    if (key === "loc") continue;
    walk(value, visit);
  }
}

export function find(root: AstNode, predicate: (n: AstNode) => boolean): AstNode | undefined {
  let found: AstNode | undefined;
  walk(root, (n) => {
    if (found === undefined && predicate(n)) found = n;
  });
  return found;
}

/**
 * Count fetch() calls in the function body. Must be exactly 1 to unambiguously identify
 * the real fetch helper (not a decoy with its own headers object).
 */
export function countFetchCalls(fn: AstNode): number {
  let count = 0;
  walk(fn, (n) => {
    if (isIdent(calleeOf(n), "fetch")) count++;
  });
  return count;
}
