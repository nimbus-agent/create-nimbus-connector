/** The indexable view of a node, which every accessor beside this file is built on. */

import type { AstNode } from "../ast.ts";

/** The indexable view. Private to the reader: see the header of `../read.ts`. */
type RawNode = { readonly [key: string]: unknown };

export function raw(node: AstNode): RawNode {
  return node as unknown as RawNode;
}

function isNode(value: unknown): value is AstNode {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { type?: unknown }).type === "string"
  );
}

/** One child node at `key`, or undefined when absent or not a node. */
export function child(node: AstNode | undefined, key: string): AstNode | undefined {
  if (node === undefined) return undefined;
  const value = raw(node)[key];
  return isNode(value) ? value : undefined;
}

/** A child node array at `key`, or undefined when absent, not an array, or holding a non-node. */
export function childList(node: AstNode | undefined, key: string): AstNode[] | undefined {
  if (node === undefined) return undefined;
  const value = raw(node)[key];
  if (!Array.isArray(value)) return undefined;
  return value.every(isNode) ? (value as AstNode[]) : undefined;
}

export function stringField(node: AstNode | undefined, key: string): string | undefined {
  if (node === undefined) return undefined;
  const value = raw(node)[key];
  return typeof value === "string" ? value : undefined;
}
