/** TypeScript type aliases and annotations. */

import type { AstNode } from "../ast.ts";
import { identName } from "./literals.ts";
import { child, childList, raw, stringField } from "./raw.ts";

/**
 * A `type <name> = ...;` alias declaration's own name. Needed for the standalone read-only-kit
 * target's inlined `type ZodToolRegistrar = ...;` (src/emit/server/index.ts's
 * `renderRunReadOnlyGlue`) — the servers target imports that shape instead, so no recognizer
 * needed this accessor before standalone output existed.
 */
export function typeAliasName(node: AstNode | undefined): string | undefined {
  if (node?.type !== "TSTypeAliasDeclaration") return undefined;
  return identName(child(node, "id"));
}

/**
 * A `type <name> = <RHS>;` alias's own right-hand side, when it is a bare type reference — the
 * shape `emitSearchFilter` always writes (`export type <Title>SearchMatchOptions =
 * SearchMatchOptions;`). Anything else on the right (a union, a literal) is not this shape.
 */
export function typeAliasRhsName(node: AstNode | undefined): string | undefined {
  if (node?.type !== "TSTypeAliasDeclaration") return undefined;
  const rhs = child(node, "typeAnnotation");
  if (rhs?.type !== "TSTypeReference") return undefined;
  return identName(child(rhs, "typeName"));
}

// ---------------------------------------------------------------------------
// TS type shapes — this section models exactly the annotations the deriver has to read, not the
// general shape of a TS type. Five modules consume it, and the list is worth keeping current
// because it is what bounds the section:
//
//   - server/search.ts     the rows narrowing, `(root as { <rows>?: unknown[] } | null)?.<rows>`
//   - search-filter.ts     the extractor signature, `(item: unknown): readonly string[] | null`
//   - server/env.ts        the four accessor matchers' return types (`(): string` vs
//                          `(): Record<string, string>`), the `string | null` env union, and the
//                          token function's `JSON.parse(text) as { access_token?: unknown; … }`
//   - server/fetch-helper.ts  the helper's own parameter and return annotations
//                          (`string`, `string | undefined`, `Promise<unknown>`)
//   - server/index.ts      the read-only registrar's `(reg: ZodToolRegistrar)` parameter
// ---------------------------------------------------------------------------

/** A TSUnionType's member type nodes, in source order — `{ … } | null`'s two members. */
export function unionTypes(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "TSUnionType") return undefined;
  return childList(node, "types");
}

/** A TSTypeLiteral's member nodes (TSPropertySignature, etc.), unfiltered — `{ rows?: … }`'s single member. */
export function typeLiteralMembers(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "TSTypeLiteral") return undefined;
  return childList(node, "members");
}

export type PropertySignature = {
  readonly key: string;
  readonly optional: boolean;
  readonly valueType: AstNode | undefined;
};

/**
 * One TSPropertySignature: `<key>?: <type>` — rejects a computed key, the same KEY VARIABLE
 * hazard `objectProperty`/`memberName` guard elsewhere: `{ [k]: v }`'s `key` is an Identifier
 * naming the key VARIABLE, not a property literally named after it.
 */
export function propertySignature(node: AstNode | undefined): PropertySignature | undefined {
  if (node?.type !== "TSPropertySignature") return undefined;
  if (raw(node)["computed"] === true) return undefined;
  const key = identName(child(node, "key"));
  if (key === undefined) return undefined;
  const wrapper = child(node, "typeAnnotation");
  const valueType = wrapper === undefined ? undefined : child(wrapper, "typeAnnotation");
  return { key, optional: raw(node)["optional"] === true, valueType };
}

/** A TSArrayType's element type — `<elementType>[]`, e.g. `unknown[]`'s `unknown`. */
export function arrayElementType(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "TSArrayType") return undefined;
  return child(node, "elementType");
}

export type TypeOperator = { readonly operator: string; readonly typeAnnotation: AstNode };

/**
 * A TSTypeOperator's own keyword and the type it modifies — `readonly string[]`'s `"readonly"` +
 * `string[]`. Unlike `identTypeAnnotation`/`functionReturnType`, the modified type sits directly
 * on `typeAnnotation` with no TSTypeAnnotation wrapper around it — TSTypeOperator is itself
 * already inside one (search-filter.ts's `fieldsOf` return type).
 */
export function typeOperator(node: AstNode | undefined): TypeOperator | undefined {
  if (node?.type !== "TSTypeOperator") return undefined;
  const operator = stringField(node, "operator");
  const typeAnnotation = child(node, "typeAnnotation");
  if (operator === undefined || typeAnnotation === undefined) return undefined;
  return { operator, typeAnnotation };
}

/**
 * A return-type annotation that is exactly the keyword or type reference `name` — `string`,
 * `unknown`, `Record`, and so on. Returns the HEAD NAME only; a generic's type arguments are not
 * inspected here. Needed by server/env.ts's four accessor matchers, which previously read the body
 * and the name and ignored the annotation entirely — so `(): unknown` read exactly like
 * `(): string`.
 *
 * **The head name alone is never sufficient for a generic, and this docstring used to argue that it
 * was.** It reasoned that because `renderBasic`/`renderSplitAccessor`/`renderEnvAccessor` write
 * exactly `Record<string, string>` and no other instantiation, the head name distinguishes them —
 * which confuses what the EMITTER writes with what the READER accepts. `Record<string, number>`
 * shares the head name, recovers identical `EnvEntry` fields, and re-emits `Record<string, string>`.
 * A caller matching a generic composes this with `typeArguments` below (server/env.ts's
 * `isStringRecord`, server/fetch-helper.ts's `hasWriteHelperSignature`); a caller matching a
 * keyword or a bare reference needs nothing more.
 *
 * A keyword type (`TSStringKeyword`, `TSUnknownKeyword`, …) carries no name field of its own —
 * Babel spells the keyword INTO the node's `type`, so the name is recovered from it rather than
 * read off a child. `TSTypeReference` (`Record<...>`) is the one shape that does carry a name
 * child, `typeName`, and its type arguments are deliberately not walked — see above.
 */
export function typeAnnotationName(node: AstNode | undefined): string | undefined {
  if (node === undefined) return undefined;
  if (node.type === "TSTypeReference") return identName(child(node, "typeName"));
  const KEYWORD_SUFFIX = "Keyword";
  if (node.type.startsWith("TS") && node.type.endsWith(KEYWORD_SUFFIX)) {
    return node.type.slice("TS".length, -KEYWORD_SUFFIX.length).toLowerCase();
  }
  return undefined;
}

/**
 * A type reference's own type arguments — `Promise<unknown>`'s single `unknown` — or undefined
 * when the node is not a reference or carries none (`Promise`, `RequestInit`).
 *
 * `typeAnnotationName` above reports a reference's HEAD NAME only, so every caller matching a
 * GENERIC has to compose the two. `renderWriteHelper`'s `): Promise<unknown>` was the first place
 * the argument was recognized as load-bearing — `Promise<void>` shares the head name and is a
 * return type the emitter never writes, so accepting it would claim a whole FunctionDeclaration
 * this generator re-emits differently.
 *
 * It was not the only place, and treating it as one was a defect: server/env.ts's four accessor
 * matchers pinned `Record` by head name for two rounds after this accessor existed, accepting
 * `Record<string, number>` for the `Record<string, string>` every one of them re-emits.
 * `isStringRecord` (server/env.ts) is that composition, shared across all four rather than
 * repeated — the asymmetry with `hasWriteHelperSignature` is what surfaced it.
 *
 * Babel spells the list `typeArguments` on a type REFERENCE, wrapped in a
 * `TSTypeParameterInstantiation` whose `params` hold the types. That is a different key and a
 * different wrapper from `typeParameters`/`TSTypeParameterDeclaration`, which is a generic
 * DECLARATION's own `<T>` — nothing here reads that, and the two must not be confused.
 */
export function typeArguments(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "TSTypeReference") return undefined;
  const wrapper = child(node, "typeArguments");
  return wrapper === undefined ? undefined : childList(wrapper, "params");
}

/**
 * Whether `node` is the type `name` and nothing more: `typeAnnotationName` reads only the head of
 * a reference, so `ConsentServer<never>` would pass it; this also refuses any type arguments.
 */
export function isBareType(node: AstNode | undefined, name: string): boolean {
  return typeAnnotationName(node) === name && child(node!, "typeArguments") === undefined;
}
