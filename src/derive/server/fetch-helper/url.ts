/** The URL expression and path-part statements of a fetch helper. */

import type { AstNode } from "../../ast.ts";
import {
  conditional,
  constDecl,
  isIdent,
  logical,
  methodCallTo,
  stringLit,
  templateLiteral,
} from "../../read.ts";

/** `<receiver>.startsWith("<literal>")` — the one predicate both statements below are built from. */
function startsWithLiteral(node: AstNode | undefined, receiver: string, literal: string): boolean {
  const args = methodCallTo(node, receiver, "startsWith", 1);
  return args !== undefined && stringLit(args[0]) === literal;
}

/**
 * `const url = <pathVar>.startsWith("http") ? <pathVar> : <template>;` -> that template, which is
 * the only part of the statement whose shape differs between the emitters that write it:
 * `renderRestKitFetchHelper` (unconditionally, with a base the schema's rest-kit refine keeps free
 * of `${env.X}`) and `renderFetchHelper` (iff `hasQueryTool` — see that function in
 * src/emit/server/fetch-helper.ts — with a base that may carry env accessors). The ternary shell
 * around it is byte-identical in both, so it is read here once rather than copied into each: a
 * copy is a place for one side to be tightened while the other keeps accepting what its twin just
 * learned to reject (hoists.ts's module docstring states the rule).
 *
 * `renderWriteHelper` writes the same statement under the same gate, and `matchWriteHelperBody`
 * (`write.ts`) is now its third caller — the one this docstring recorded as missing. It always passes
 * `"path"`: the write helper has no `pathPart` form to rename it to.
 *
 * `pathVar` is a parameter because the hand-style READ helper renames it: `renderFetchHelper`
 * writes the passthrough over `pathPart` when `normalizeLeadingSlash` also asked for that const,
 * and over `path` otherwise. All THREE of its occurrences are pinned to it — the test's receiver,
 * the consequent, and the base template's own trailing interpolation.
 *
 * The third is deliberate duplication, not sole protection, and the distinction is worth stating
 * because it changed under this very fix round. It was written when `reconstructBase` required
 * that last expression to be *an* identifier without saying WHICH — so a helper guarding
 * `pathPart` and then interpolating the un-normalized `path` recovered byte-identical fields and
 * re-emitted a helper fetching a different URL. `reconstructBase` now pins `pathVar` itself, and
 * `matchRestUrlConst` has always pinned the literal `"path"` for rest-kit, so all THREE of this
 * function's callers are now covered downstream: the hand-rolled read helper by `reconstructBase`,
 * rest-kit by `matchRestUrlConst`, and `matchWriteHelperBody` by construction, since it can only
 * ever pass the literal `"path"`. The check stays because a recognizer that
 * validates part of a construct and claims the whole of it is this module's recurring defect, and
 * the two sides being able to drift apart is the reason `hoists.ts` exists — but it is defence in
 * depth now, and a reader must not take it for the only thing standing between the two shapes.
 */
export function passthroughUrlTemplate(
  stmt: AstNode | undefined,
  pathVar: string,
): AstNode | undefined {
  const decl = constDecl(stmt);
  if (decl?.name !== "url") return undefined;

  const c = conditional(decl.init);
  if (c === undefined) return undefined;
  if (!startsWithLiteral(c.test, pathVar, "http")) return undefined;
  if (!isIdent(c.consequent, pathVar)) return undefined;

  const t = templateLiteral(c.alternate);
  if (t === undefined || !isIdent(t.expressions.at(-1), pathVar)) return undefined;
  return c.alternate;
}

/**
 * The normalizeLeadingSlash statement, exactly:
 * `const pathPart = <guard> ? path : \`/${path}\`;`
 *
 * `<guard>` is `path.startsWith("/")`, or `path.startsWith("http") || path.startsWith("/")` when
 * the spec ALSO declares a query tool — `renderFetchHelper` widens it there so an absolute URL is
 * not forced through `` `/${path}` `` into "/https://…". Which guard it carries is returned rather
 * than tolerated (`httpArm`), because the emitter writes the wide guard and the passthrough const
 * below together or neither: `read.ts`'s `matchFetchHelperBody` holds the two against each other, and a
 * helper carrying one alone is a shape `renderFetchHelper` cannot produce.
 *
 * Matched positionally against ONE statement (the candidate first statement of the body) rather
 * than scanned for anywhere in the function — see `matchFetchHelperBody`'s own comment on why
 * the whole body is now walked positionally instead of independently probed for each shape.
 *
 * `constDecl` carries the `kind === "const"` guard this used to check by hand — without it,
 * `let pathPart = ...` passed every check below and was claimed as the documented `const` line,
 * same gap as server/index.ts's isRegistrarConst.
 */
export function matchPathPartConst(stmt: AstNode | undefined): { httpArm: boolean } | undefined {
  const decl = constDecl(stmt);
  if (decl?.name !== "pathPart") return undefined;

  const c = conditional(decl.init);
  if (c === undefined) return undefined;

  // Consequent: path (Identifier)
  if (!isIdent(c.consequent, "path")) return undefined;

  // Alternate: `/${path}` (TemplateLiteral)
  const alt = templateLiteral(c.alternate);
  if (alt?.expressions.length !== 1 || alt.quasis[0] !== "/") return undefined;
  if (!isIdent(alt.expressions[0], "path")) return undefined;

  // Test: path.startsWith("/"), or that disjoined behind path.startsWith("http").
  if (startsWithLiteral(c.test, "path", "/")) return { httpArm: false };
  const wide = logical(c.test);
  if (wide?.operator !== "||") return undefined;
  if (!startsWithLiteral(wide.left, "path", "http")) return undefined;
  return startsWithLiteral(wide.right, "path", "/") ? { httpArm: true } : undefined;
}
