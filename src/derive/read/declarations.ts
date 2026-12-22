/** `const`, `let` and destructured declarations. */

import type { AstNode } from "../ast.ts";
import { identTypeAnnotation } from "./functions.ts";
import { identName } from "./literals.ts";
import { isComputedProperty, isShorthandProperty } from "./objects.ts";
import { child, childList, raw } from "./raw.ts";

// ---------------------------------------------------------------------------
// Declarations
// ---------------------------------------------------------------------------

export type ConstDecl = { readonly name: string; readonly init: AstNode | undefined };

/**
 * The one VariableDeclarator of a `<kind>` declaration — `const a = 1;` for "const", `let a;` for
 * "let" — or undefined for any other kind, for a list of two or more (`const a = 1, b = 2;`), or
 * for a node that is not a VariableDeclaration at all.
 *
 * The frame all four declaration accessors below start from, and `kind` is a REQUIRED parameter
 * for the reason in this module's header: a matcher that forgets to check it is one of the two
 * forms of the defect this module exists to prevent, so the one place the frame is read cannot be
 * called without naming one. The four used to spell this prelude out by hand, each with its own
 * `kind` comparison to keep — and to get right.
 */
function soleDeclarator(node: AstNode | undefined, kind: "const" | "let"): AstNode | undefined {
  if (node?.type !== "VariableDeclaration") return undefined;
  if (raw(node)["kind"] !== kind) return undefined;
  const declarations = childList(node, "declarations");
  if (declarations?.length !== 1) return undefined;
  return declarations[0];
}

/**
 * `const <name> = <init>;` — one declarator, an Identifier binding, `kind === "const"`.
 *
 * `let` and `var` produce the identical VariableDeclaration node; `kind` is the only thing that
 * distinguishes them, and forgetting it is one of the two forms of the defect this module exists
 * to prevent.
 */
export function constDecl(node: AstNode | undefined): ConstDecl | undefined {
  const declarator = soleDeclarator(node, "const");
  const name = identName(child(declarator, "id"));
  if (name === undefined) return undefined;
  return { name, init: child(declarator, "init") };
}

/** One property of a destructuring: the key it reads and the local it binds. */
export type DestructuredBinding = { readonly key: string; readonly local: string };

/**
 * `const { a, b: c } = <init>;` — one declarator, `kind === "const"`, an ObjectPattern binding
 * whose every property is non-computed with an identifier key and an identifier value: a
 * shorthand `{ a }` or a rename `{ b: c }`, never a default (`{ start = noop }`, whose value is an
 * AssignmentPattern) or a rest element -> each key with the local it binds, in source order, and
 * the initializer.
 *
 * The servers-target bootstrap's `const { server, start } = createConnectorServer(...)` is the one
 * emitted destructuring; the caller decides which renames it accepts.
 */
export function destructuredConstDecl(
  node: AstNode | undefined,
):
  | { readonly bindings: readonly DestructuredBinding[]; readonly init: AstNode | undefined }
  | undefined {
  const declarator = soleDeclarator(node, "const");
  const pattern = child(declarator, "id");
  if (pattern?.type !== "ObjectPattern") return undefined;
  const properties = childList(pattern, "properties");
  if (properties === undefined) return undefined;
  const bindings: DestructuredBinding[] = [];
  for (const property of properties) {
    if (property.type !== "ObjectProperty" || isComputedProperty(property)) return undefined;
    const key = identName(child(property, "key"));
    const local = identName(child(property, "value"));
    if (key === undefined || local === undefined) return undefined;
    if (isShorthandProperty(property) && key !== local) return undefined;
    bindings.push({ key, local });
  }
  return { bindings, init: child(declarator, "init") };
}

/**
 * `const <name>: <TypeName> = <init>;` — the type name on a `const`'s own binding, when it is a
 * bare type reference. Needed only for search-filter.ts's throwing-stub form (`export const
 * <export>: SearchFilter = () => {...}`) — no other emitted shape types a `const`'s own binding,
 * so no earlier recognizer needed this. A separate accessor from `constDecl` rather than a wider
 * `ConstDecl` return, since every other `constDecl` call site reads an untyped `const`.
 */
export function constDeclTypeName(node: AstNode | undefined): string | undefined {
  const id = child(soleDeclarator(node, "const"), "id");
  const typeRef = identTypeAnnotation(id);
  if (typeRef?.type !== "TSTypeReference") return undefined;
  return identName(child(typeRef, "typeName"));
}

/**
 * Whether a `const` declarator is annotated exactly `string[]` — a `cli` handler's argv, which the
 * emitter annotates so a flag's `push` typechecks beside a command of enum args. Any other
 * annotation, or none, is a different declaration.
 */
export function constDeclIsStringArray(node: AstNode | undefined): boolean {
  const id = child(soleDeclarator(node, "const"), "id");
  const annotation = identTypeAnnotation(id);
  if (annotation?.type !== "TSArrayType") return false;
  return child(annotation, "elementType")?.type === "TSStringKeyword";
}

/**
 * `let <name>: <anything>;` — an uninitialized `let` declarator's own name, distinct from
 * `constDecl`: renderRestKitFetchHelper declares `let json: unknown;` ahead of the try/catch
 * that assigns it (see `assignment`), the one place this deriver's emitter output declares a
 * bare `let` at all. Requires no initializer — `let x = 1;` is a different statement shape and
 * is refused, not partially read as though the initializer were absent.
 */
export function uninitializedLet(node: AstNode | undefined): string | undefined {
  const declarator = soleDeclarator(node, "let");
  if (child(declarator, "init") !== undefined) return undefined;
  return identName(child(declarator, "id"));
}

export type LetDecl = {
  readonly name: string;
  readonly init: AstNode;
  /** The binding's own `: <type>` annotation, or undefined when it carries none. */
  readonly typeAnnotation: AstNode | undefined;
};

/**
 * `let <name>: <type> = <init>;` / `let <name> = <init>;` — the two module-scope bindings
 * `renderTokenFunction` (src/emit/server/env.ts) writes above the token exchange. Neither
 * existing declaration accessor fits: `constDecl` refuses these by design (its
 * `kind === "const"` guard, added because a `let` was being claimed as the documented const
 * frame), and `uninitializedLet` covers only the no-initializer case.
 *
 * The annotation is handed back rather than dropped, unlike `constDecl`'s untyped `ConstDecl`.
 * It is the only thing separating `let cachedToken: string | null = null;` — the one form
 * `renderTokenFunction` writes — from `let cachedToken: null | string = null;` and
 * `let tokenExpiresAt: number = 0;`, both of which typecheck, neither of which the emitter can
 * produce; a caller reading only the name and the initializer would claim them and re-emit
 * something else. Its ABSENCE is equally load-bearing, which is why this returns
 * `AstNode | undefined` rather than resolving a name: `tokenExpiresAt` is written bare.
 */
export function letDecl(node: AstNode | undefined): LetDecl | undefined {
  const declarator = soleDeclarator(node, "let");
  const id = child(declarator, "id");
  const name = identName(id);
  const init = child(declarator, "init");
  if (name === undefined || init === undefined) return undefined;
  return { name, init, typeAnnotation: identTypeAnnotation(id) };
}
