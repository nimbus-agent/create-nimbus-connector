/** Import declarations. */

import type { AstNode } from "../ast.ts";
import { identName, stringLit } from "./literals.ts";
import { child, childList, raw } from "./raw.ts";

// ---------------------------------------------------------------------------
// Imports
// ---------------------------------------------------------------------------

export function importSource(node: AstNode | undefined): string | undefined {
  if (node?.type !== "ImportDeclaration") return undefined;
  return stringLit(child(node, "source"));
}

export type ImportName = {
  /** The exported name, e.g. "mcpJsonResult" in `mcpJsonResult as jsonResult`. */
  readonly imported: string;
  /** The local binding, equal to `imported` when there is no alias. */
  readonly local: string;
  readonly isType: boolean;
};

/**
 * `import type { X } from "…"` — the CLAUSE-level type modifier, which is a different field from
 * `ImportName.isType` and not derivable from it.
 *
 * Babel puts `importKind` on both the declaration and each specifier, and sets exactly one of them:
 * `import type { X }` marks the DECLARATION and leaves every specifier's `importKind` null, while
 * `import { type X }` marks the specifier and leaves the declaration `"value"`. So `importNames`,
 * which reads the specifier, reports `isType: false` for the clause-level spelling — correct for
 * its own callers (src/emit/server/index.ts writes the inline `type ` prefix, and search.ts and
 * search-filter.ts check exactly that) and wrong for anyone asking "is this import type-only".
 *
 * A separate accessor rather than folding it into `importNames`: those three call sites compare
 * against emitted spellings, and widening `isType` under them would change what they claim.
 */
export function isTypeOnlyImport(node: AstNode | undefined): boolean {
  if (node?.type !== "ImportDeclaration") return false;
  return raw(node)["importKind"] === "type";
}

/** Every named specifier, or undefined if the clause has a default or namespace specifier. */
export function importNames(node: AstNode | undefined): ImportName[] | undefined {
  if (node?.type !== "ImportDeclaration") return undefined;
  const specifiers = childList(node, "specifiers");
  if (specifiers === undefined) return undefined;

  const out: ImportName[] = [];
  for (const specifier of specifiers) {
    if (specifier.type !== "ImportSpecifier") return undefined;
    const importedNode = child(specifier, "imported");
    const imported = identName(importedNode) ?? stringLit(importedNode);
    const local = identName(child(specifier, "local"));
    if (imported === undefined || local === undefined) return undefined;
    out.push({ imported, local, isType: raw(specifier)["importKind"] === "type" });
  }
  return out;
}
