/** Function declarations, arrow functions, exports and leading comments. */

import type { AstNode } from "../ast.ts";
import { identName } from "./literals.ts";
import { child, childList, raw } from "./raw.ts";
import { blockBody } from "./statements.ts";

export function functionName(node: AstNode | undefined): string | undefined {
  if (node?.type !== "FunctionDeclaration") return undefined;
  return identName(child(node, "id"));
}

/** A FunctionDeclaration's parameter list. */
export function functionParams(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "FunctionDeclaration") return undefined;
  return childList(node, "params");
}

/** A FunctionDeclaration's body statements — never an expression body, unlike an arrow. */
export function functionBody(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "FunctionDeclaration") return undefined;
  return blockBody(child(node, "body"));
}

/** Whether a FunctionDeclaration is `async`. */
export function isAsyncFunction(node: AstNode | undefined): boolean {
  if (node?.type !== "FunctionDeclaration") return false;
  return raw(node)["async"] === true;
}

/**
 * A FunctionDeclaration's own `): <Type> {` return-type annotation, unwrapped. Babel carries a
 * function's return type under `returnType`, a sibling of `params`/`body` — a different key
 * from a VALUE's own type annotation (`identTypeAnnotation` below), which is what search-filter.ts's
 * `fieldsOf(item: unknown): readonly string[] | null` needs both of.
 */
export function functionReturnType(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "FunctionDeclaration") return undefined;
  const wrapper = child(node, "returnType");
  return wrapper === undefined ? undefined : child(wrapper, "typeAnnotation");
}

/**
 * An Identifier's own `: <Type>` annotation — a function parameter's (`item: unknown`), or
 * (search-filter.ts's throwing-stub form) irrelevant here since that types the `const`'s
 * binding, not an Identifier read through this accessor; see `constDeclTypeName`.
 */
export function identTypeAnnotation(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "Identifier") return undefined;
  const wrapper = child(node, "typeAnnotation");
  return wrapper === undefined ? undefined : child(wrapper, "typeAnnotation");
}

/**
 * Whether a node carries a leading comment — Babel attaches one to `leadingComments` when a
 * `/** … *\/` or `// …` immediately precedes it in source. Needed only to refuse a hand-written
 * extractor's doc comment (search-filter.ts's `fieldsOf`), which `emitSearchFilter` never
 * writes — see docs/ROADMAP-LIMITATIONS.md's "Known limitations" on why that content gap, not a formatting
 * one, is one of the four reasons an expressible extractor still fails to byte-match.
 */
export function hasLeadingComment(node: AstNode | undefined): boolean {
  if (node === undefined) return false;
  const comments = raw(node)["leadingComments"];
  return Array.isArray(comments) && comments.length > 0;
}

/**
 * Every leading comment's own TEXT, in source order — `// x` reads as `" x"`, the slashes and the
 * newline being the parser's rather than the comment's. `[]` when the node carries none, so ONE
 * comparison against an expected list settles both presence and content.
 *
 * `hasLeadingComment` above answers only "is there one", which is all `search-filter.ts` needs:
 * `emitSearchFilter` never writes a comment, so ANY comment there is unproducible and the text is
 * irrelevant. `server/env.ts`'s token exchange is the mirror image and needs this instead —
 * `renderTokenFunction` is the ONE place in all of `src/emit/` that writes a comment into
 * `src/server.ts`, so presence alone would accept an ALTERED comment and silently re-emit the
 * original wording. The text is the fact there, not the presence.
 *
 * A comment node carrying no string `value` refuses the whole list rather than being skipped —
 * the all-or-nothing rule `childList` follows, and for the same reason: dropping one silently
 * would shorten the list and could make it equal an expected one it does not match. Babel gives
 * every CommentLine/CommentBlock a string `value`, so that branch guards a shape this parser does
 * not produce, exactly as `templateLiteral`'s own cooked-string guard does.
 */
export function leadingCommentTexts(node: AstNode | undefined): string[] | undefined {
  if (node === undefined) return [];
  const comments = raw(node)["leadingComments"];
  if (!Array.isArray(comments)) return [];

  const out: string[] = [];
  for (const comment of comments) {
    const value = (comment as { value?: unknown }).value;
    if (typeof value !== "string") return undefined;
    out.push(value);
  }
  return out;
}

/**
 * `export <declaration>;`'s inner declaration node — a VariableDeclaration, TSTypeAliasDeclaration,
 * etc. Undefined for `export { name };` (no inline declaration) or `export default …`, neither of
 * which `src/emit/search-filter.ts` ever writes.
 *
 * Added for `search-filter.ts`, the first file this deriver reads whose every top-level binding is
 * exported. It is no longer the only one: the corpus's named read-only registrar writes an
 * exported `register<X>Tools` and an exported `async startConnector()` at the top level of
 * `src/server.ts`, and `namedReadOnlyStarter` and `namedRegistrarBody` (server/index.ts) unwrap
 * exactly that. What stays true is the narrower statement this docstring used to make too broadly:
 * no EMITTED `src/server.ts` declares a top-level `export` — which is why both of those readers
 * are case-2 recognizers, reading a shape `src/emit/server/index.ts` never writes.
 */
export function exportedDeclaration(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "ExportNamedDeclaration") return undefined;
  return child(node, "declaration");
}

export type Arrow = {
  readonly params: readonly AstNode[];
  readonly body: AstNode;
  readonly isBlock: boolean;
  readonly isAsync: boolean;
};

/**
 * `isAsync` mirrors `isAsyncFunction`'s `raw(node)["async"]` read, on the arrow's own node —
 * the two node types (`ArrowFunctionExpression`, `FunctionDeclaration`) carry the flag under the
 * same key but are distinct types, so this is not reachable through `isAsyncFunction` itself. A
 * caller pinning an arrow shape the emitter always writes non-async (the read-only-kit wrapper's
 * callback, src/emit/server/index.ts's `renderTools`) reads this rather than accepting `async` on
 * the strength of params/body alone.
 */
export function arrowFn(node: AstNode | undefined): Arrow | undefined {
  if (node?.type !== "ArrowFunctionExpression") return undefined;
  const params = childList(node, "params");
  const body = child(node, "body");
  if (params === undefined || body === undefined) return undefined;
  return {
    params,
    body,
    isBlock: body.type === "BlockStatement",
    isAsync: raw(node)["async"] === true,
  };
}
