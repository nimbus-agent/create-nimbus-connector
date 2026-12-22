/** Member access: plain, optional, computed and literal lookups. */

import type { AstNode } from "../ast.ts";
import { identName, isIdent, stringLit } from "./literals.ts";
import { child, raw } from "./raw.ts";

// ---------------------------------------------------------------------------
// Members
// ---------------------------------------------------------------------------

/**
 * `<anything>.<name>` -> "<name>", rejecting computed and optional members.
 *
 * A computed member (`p[key]`) has an Identifier `property` too — it is the KEY variable's name,
 * not a property name — so an unguarded read names things after whatever local indexed the
 * member. `?.` produces OptionalMemberExpression, a distinct node type the emitter never writes.
 */
export function memberName(node: AstNode | undefined): string | undefined {
  if (node?.type !== "MemberExpression") return undefined;
  if (raw(node)["computed"] === true) return undefined;
  return identName(child(node, "property"));
}

/** The receiver of a non-computed member expression. */
export function memberObject(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "MemberExpression") return undefined;
  if (raw(node)["computed"] === true) return undefined;
  return child(node, "object");
}

/** `<receiver>.<name>` where the receiver is exactly that identifier -> "<name>". */
export function memberOn(node: AstNode | undefined, receiver: string): string | undefined {
  if (!isIdent(memberObject(node), receiver)) return undefined;
  return memberName(node);
}

/**
 * `<anything>?.<name>`, rejecting computed — the optional-chain analogue of `memberName`.
 *
 * `x?.trim()` parses its `?.trim` step as an OptionalMemberExpression, a node type distinct from
 * the plain MemberExpression `memberName` reads. Three emitted shapes need it, one per caller:
 * env.ts's `process.env[...]?.trim()` (the shape it was added for), fetch-helper.ts's
 * `...(init?.headers as …)` spread, and search.ts's `(root as …)?.<rows>` narrowing. Callers
 * compose this with `memberName` (the two node types are mutually exclusive) rather than widening
 * `memberName` itself onto every other call site.
 */
export function optionalMemberName(node: AstNode | undefined): string | undefined {
  if (node?.type !== "OptionalMemberExpression") return undefined;
  if (raw(node)["computed"] === true) return undefined;
  return identName(child(node, "property"));
}

/** The receiver of a non-computed OptionalMemberExpression — see `optionalMemberName`. */
export function optionalMemberObject(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "OptionalMemberExpression") return undefined;
  if (raw(node)["computed"] === true) return undefined;
  return child(node, "object");
}

/**
 * `import.meta`'s two halves — `{ meta: "import", property: "meta" }`.
 *
 * A MetaProperty is not a MemberExpression and carries no `object`, so `memberObject` cannot
 * reach it; `import.meta.main` is a MemberExpression whose OBJECT is one of these. Needed by
 * `server/index.ts`'s named read-only registrar, whose `if (import.meta.main) await
 * startConnector();` entrypoint guard is CLAIMED — an earlier, label-only version of that
 * matcher deliberately left the test unchecked ("a label may be more permissive than a
 * recognizer"), which stops being true the moment the statement is granted coverage: claiming
 * `if (<anything>) await startConnector();` would cover a condition this frame never verified.
 * Both halves are returned rather than a bare boolean, so the caller pins `import` and `meta`
 * separately instead of trusting one composite check.
 */
export function metaPropertyNames(
  node: AstNode | undefined,
): { meta: string; property: string } | undefined {
  if (node?.type !== "MetaProperty") return undefined;
  const meta = identName(child(node, "meta"));
  const property = identName(child(node, "property"));
  if (meta === undefined || property === undefined) return undefined;
  return { meta, property };
}

/**
 * `<receiver>["<literal>"]` -> its receiver and its literal string key, when the member IS
 * computed.
 *
 * The inverse case from `memberName`/`memberObject`: those two exist to reject a computed member
 * because an unguarded read of its `property` would name things after the KEY VARIABLE rather
 * than a property. Here the key is exactly what is wanted — `process.env["VAR"]` is written
 * computed on purpose — so the hazard does not apply to the OBJECT side. It still applies to the
 * key itself, though: `process.env[key]` has a computed `property` too, an Identifier naming the
 * KEY VARIABLE rather than an env var — resolving it through `stringLit` rather than handing the
 * node back is what keeps that guard "where the value is obtained" (this module's header) rather
 * than delegated to whichever caller remembers to call `stringLit` and not `identName`.
 * `process.env["VAR"]` is the only computed member with a LITERAL key `src/emit/server/` writes, so
 * requiring one here is lossless. The other computed member it writes, a query `map`'s lookup, is
 * `literalLookup` below.
 */
export function computedMember(
  node: AstNode | undefined,
): { object: AstNode; key: string } | undefined {
  if (node?.type !== "MemberExpression") return undefined;
  if (raw(node)["computed"] !== true) return undefined;
  const object = child(node, "object");
  const key = stringLit(child(node, "property"));
  if (object === undefined || key === undefined) return undefined;
  return { object, key };
}

/**
 * `{ … }[<index>]` -> the object literal and the index expression: a computed member whose
 * receiver is an ObjectExpression written in place. That is the one shape a query `map` emits
 * (`mappedExpr`, src/emit/server/query.ts), and pinning the receiver to a literal is the guard: a
 * lookup into a named table, or any other computed member, is not that shape. The index is handed
 * back as a node because it is an expression (`p.status`, a hoisted const) the caller resolves.
 */
export function literalLookup(
  node: AstNode | undefined,
): { table: AstNode; index: AstNode } | undefined {
  if (node?.type !== "MemberExpression") return undefined;
  if (raw(node)["computed"] !== true) return undefined;
  const table = child(node, "object");
  const index = child(node, "property");
  if (table?.type !== "ObjectExpression" || index === undefined) return undefined;
  return { table, index };
}
