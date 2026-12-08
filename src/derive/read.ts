/**
 * The only module in the deriver that reads a Babel node's fields.
 *
 * Every other module reaches node data through the accessors below, and `ast.ts` deliberately
 * does not export an index signature, so `bunx tsc --noEmit` is what enforces that. This is not
 * style: the reach implementation shipped the same defect eight times across five files —
 * unguarded `computed` member reads, and `VariableDeclaration` matchers not checking
 * `kind === "const"` — and every one was an instance of ONE shape, a matcher that validates part
 * of a construct and claims the whole of it.
 *
 * The totality rule cannot catch that class. It detects statements nobody claimed; it is blind to
 * statements claimed WRONGLY. So the guard has to sit where the value is obtained, which is what
 * these accessors do: `computed`, `kind` and argument count are checked at the only place the
 * field can be read, and every accessor returns `undefined` rather than throwing, so rejecting
 * stays the cheap default.
 *
 * There is deliberately no generic `getChildren(node)` exported from here. An untyped child list
 * hands back nodes stripped of WHICH SLOT they came from, and the slot is exactly what the guards
 * above depend on — it is how a computed member's key identifier gets read as a property name.
 * Reaching a node field with no accessor means adding an accessor here, never casting at the call
 * site.
 *
 * One exception exists, and it is confined on purpose rather than pretended away: `server/
 * fetch-helper.ts`'s internal `walk`/`find` recurse via `Object.entries()` with no slot identity,
 * to locate a `fetch()` call or a `ThrowStatement` anywhere in a function body rather than at a
 * fixed slot. Neither function is exported; neither is reachable from a recognizer outside that
 * one file; and this module still exposes no generic accessor, so a recognizer that wanted one
 * has nowhere to get it. `tsc` does not enforce this confinement — `Object.entries()` on an
 * `AstNode` typechecks and yields `unknown` — so it holds by review, the same as the rule that
 * every new emitter path gets added to `RESERVED_IDENTIFIERS`.
 */
import type { AstNode } from "./ast.ts";

/** The indexable view. Private to this module — see the header. */
type RawNode = { readonly [key: string]: unknown };

function raw(node: AstNode): RawNode {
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
function child(node: AstNode | undefined, key: string): AstNode | undefined {
  if (node === undefined) return undefined;
  const value = raw(node)[key];
  return isNode(value) ? value : undefined;
}

/** A child node array at `key`, or undefined when absent, not an array, or holding a non-node. */
function childList(node: AstNode | undefined, key: string): AstNode[] | undefined {
  if (node === undefined) return undefined;
  const value = raw(node)[key];
  if (!Array.isArray(value)) return undefined;
  return value.every(isNode) ? (value as AstNode[]) : undefined;
}

function stringField(node: AstNode | undefined, key: string): string | undefined {
  if (node === undefined) return undefined;
  const value = raw(node)[key];
  return typeof value === "string" ? value : undefined;
}

// ---------------------------------------------------------------------------
// Position
// ---------------------------------------------------------------------------

/**
 * The 1-based source line a node starts on, or undefined when the parser omitted `loc`.
 *
 * `AstNode.loc` is a typed field (ast.ts), not reached through the index-signature workaround
 * the rest of this module exists for — but the accessor still lives here rather than at a call
 * site, so `args.ts`'s inline-vs-expanded check (comparing a `z.object(...)` argument's start
 * line against its first property's) reads position the same disciplined way every other field
 * is read: through read.ts, never node.loc directly.
 */
export function startLine(node: AstNode | undefined): number | undefined {
  return node?.loc?.start.line;
}

// ---------------------------------------------------------------------------
// Identifiers and literals
// ---------------------------------------------------------------------------

export function identName(node: AstNode | undefined): string | undefined {
  if (node?.type !== "Identifier") return undefined;
  return stringField(node, "name");
}

export function isIdent(node: AstNode | undefined, name: string): boolean {
  return identName(node) === name;
}

export function stringLit(node: AstNode | undefined): string | undefined {
  if (node?.type !== "StringLiteral") return undefined;
  const value = raw(node)["value"];
  return typeof value === "string" ? value : undefined;
}

export function numberLit(node: AstNode | undefined): number | undefined {
  if (node?.type !== "NumericLiteral") return undefined;
  const value = raw(node)["value"];
  return typeof value === "number" ? value : undefined;
}

export function boolLit(node: AstNode | undefined): boolean | undefined {
  if (node?.type !== "BooleanLiteral") return undefined;
  const value = raw(node)["value"];
  return typeof value === "boolean" ? value : undefined;
}

/**
 * Whether a node is the literal `null` — renderRestKitFetchHelper's catch-arm fallback
 * (`json = null;`). Returns a bare boolean rather than a value, unlike `boolLit`: a
 * NullLiteral node carries no `value` field to read, its TYPE alone is the fact.
 */
export function isNullLiteral(node: AstNode | undefined): boolean {
  return node?.type === "NullLiteral";
}

export type RegExpParts = { readonly pattern: string; readonly flags: string };

/** A regex literal's pattern and flags, e.g. `/\/$/` -> `{ pattern: "\\/$", flags: "" }`. */
export function regExpLit(node: AstNode | undefined): RegExpParts | undefined {
  if (node?.type !== "RegExpLiteral") return undefined;
  const pattern = stringField(node, "pattern");
  const flags = stringField(node, "flags");
  if (pattern === undefined || flags === undefined) return undefined;
  return { pattern, flags };
}

/**
 * A numeric value that may carry a negative sign.
 *
 * Separate from `numberLit` because Babel parses `-1` as a UnaryExpression wrapping a
 * NumericLiteral, and `ArgSchema` constrains sign on NONE of `min`, `max` or `default` — so the
 * emitter can write `-1` and a strict reader would manufacture a blocker on a connector this
 * generator can actually reproduce. Use this for those three; use `numberLit` where the emitter
 * can only write a bare literal (`maxLimit`, pinned `.int().positive()` by ToolSchema).
 *
 * Only `-` is accepted, not `+`: the emitter has no reason to ever write a unary plus — a
 * non-negative bound is always a bare literal (`.min(5)`, never `.min(+5)`) — so `+1` is a shape
 * this generator cannot produce, and accepting it anyway would claim a UnaryExpression the
 * emitter never emits, the exact class of over-claim this module's header warns against.
 */
export function numericValue(node: AstNode | undefined): number | undefined {
  const bare = numberLit(node);
  if (bare !== undefined) return bare;
  if (node?.type !== "UnaryExpression") return undefined;
  if (raw(node)["prefix"] !== true) return undefined;
  if (stringField(node, "operator") !== "-") return undefined;
  const inner = numberLit(child(node, "argument"));
  return inner === undefined ? undefined : -inner;
}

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
 * writes — see docs/ROADMAP.md's "Known limitations" on why that content gap, not a formatting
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

// ---------------------------------------------------------------------------
// Objects
// ---------------------------------------------------------------------------

export type Prop = {
  readonly key: string;
  readonly value: AstNode;
  /**
   * Whether the key was written as a bare identifier (`{ method: … }`) rather than as a quoted
   * string (`{ "method": … }`) — the one thing `key` itself cannot say, since `objectProps`
   * resolves both spellings to the same name.
   *
   * Not read at a call site: the two rules an emitted literal can follow are `bareKeyedProps` and
   * `quoteMinimalProps` below, and picking between them is the whole decision. This field is what
   * those two are built from, kept on `Prop` so the distinction is visible where `key` is.
   *
   * Formatting settles nothing: Biome preserves a needlessly quoted key verbatim — verified
   * 2026-08-07 by running `{ "method": "DELETE" }` through `formatAll` — so the spelling reaches
   * the byte comparison unchanged, and a recognizer that accepts the wrong one derives a spec
   * that re-emits different bytes while every recovered field stays identical.
   */
  readonly bareKey: boolean;
};

/**
 * Every property of an ObjectExpression, unfiltered — a SpreadElement, a computed key or any
 * other shape included as-is rather than disqualifying the whole list.
 *
 * `objectProps` is a PARSE: any property it cannot resolve rejects the entire object, which is
 * right for a fixed-shape literal read wholesale. Some callers instead SEARCH a properties list
 * for one named entry, tolerating and skipping whatever they are not looking for (a `signal:`
 * option alongside `headers:`, a spread that carries no readable key at all) — `objectProps`
 * would refuse the whole options object over an unrelated property it does not understand. This
 * pairs with `objectProperty` for that search.
 */
export function objectExpressionProperties(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "ObjectExpression") return undefined;
  return childList(node, "properties");
}

/**
 * One ObjectProperty's key and value nodes, exactly as written.
 *
 * Unlike `objectProps`, this does not require the key to resolve to a name and does not reject a
 * computed key — a caller using this (rather than `objectProps`) is discriminating the key node's
 * own shape itself, e.g. requiring specifically an Identifier and refusing a same-named
 * StringLiteral, a distinction `objectProps`'s `identName ?? stringLit` merging cannot preserve.
 */
export function objectProperty(
  node: AstNode | undefined,
): { key: AstNode; value: AstNode } | undefined {
  if (node?.type !== "ObjectProperty") return undefined;
  const key = child(node, "key");
  const value = child(node, "value");
  if (key === undefined || value === undefined) return undefined;
  return { key, value };
}

/**
 * Whether an ObjectProperty's key is computed (`{ [x]: v }`), rather than a literal name.
 *
 * `objectProperty` deliberately hands back a computed key's `key` node — an Identifier — same as
 * a literal one, so a caller resolving it with `identName` alone cannot tell "the property is
 * literally named x" from "the property is named whatever the variable x holds", the same KEY
 * VARIABLE hazard `memberName`/`memberObject` guard on the member-expression side. A caller that
 * treats `objectProperty`'s key as a literal property name (rather than discriminating the key
 * node's own Identifier/StringLiteral shape, which is what `objectProperty`'s own docstring is
 * about) needs this check first.
 */
export function isComputedProperty(node: AstNode | undefined): boolean {
  return node?.type === "ObjectProperty" && raw(node)["computed"] === true;
}

/**
 * Whether an ObjectProperty is written SHORTHAND (`{ scope }`) rather than longhand
 * (`{ scope: scope }`).
 *
 * Babel gives the two forms identical `key` and `value` children — two Identifier nodes of the
 * same name — so no other accessor here can tell them apart, and the choice between them is not
 * the formatter's: `renderBodyExpr` (src/emit/server/body.ts) writes the shorthand exactly when
 * the API field name and the value expression are the same identifier, and `renderWriteHelper`
 * (src/emit/server/fetch-helper.ts) writes `method,` and `{ body }` shorthand unconditionally. A
 * recognizer accepting `{ scope: scope }` for `{ scope }` would claim a module it re-emits
 * differently — the wrong-claim class this module's header describes, not a style preference.
 */
export function isShorthandProperty(node: AstNode | undefined): boolean {
  return node?.type === "ObjectProperty" && raw(node)["shorthand"] === true;
}

/**
 * Every property of an ObjectExpression, or undefined if ANY is not a plain non-computed
 * ObjectProperty — a spread, a method, or a `{ [K]: v }` computed key disqualifies the whole
 * object rather than being skipped. A shorthand `{ issueId }` reads as key "issueId" with the
 * Identifier as its value, which is the shape `renderBodyExpr` emits.
 *
 * `key` deliberately merges the bare and quoted spellings, and `Prop.bareKey` carries the
 * distinction alongside it. That merge is why this function is MODULE-PRIVATE: reading `key`
 * without judging its spelling is never right for an emitted literal, so the two judgements are
 * the exported entry points (`bareKeyedProps` and `quoteMinimalProps` below) and the unjudged
 * parse is not reachable from a recognizer at all. A call site cannot forget a pin it cannot skip.
 *
 * The SHORTHAND spelling is pinned here for the same reason, and unconditionally: a property whose
 * value is the identifier its key names is refused unless it is written shorthand. `{ json: json }`
 * recovers the same fields as `{ json }` and re-emits differently, which is the key-spelling
 * defect's exact shape. Unconditional because the emitter has no position that writes the
 * longhand — measured 2026-12-07 by emitting every fixture for both targets through `formatAll`
 * and walking every ObjectProperty: 61 same-named values, all shorthand, none longhand. Pinning it
 * per call site (as `body.ts` once did alone) left every other recognizer able to skip it.
 */
function objectProps(node: AstNode | undefined): Prop[] | undefined {
  if (node?.type !== "ObjectExpression") return undefined;
  const properties = childList(node, "properties");
  if (properties === undefined) return undefined;

  const out: Prop[] = [];
  for (const property of properties) {
    if (property.type !== "ObjectProperty") return undefined;
    if (raw(property)["computed"] === true) return undefined;
    const keyNode = child(property, "key");
    const bare = identName(keyNode);
    const key = bare ?? stringLit(keyNode);
    const value = child(property, "value");
    if (key === undefined || value === undefined) return undefined;
    if (identName(value) === key && !isShorthandProperty(property)) return undefined;
    out.push({ key, value, bareKey: bare !== undefined });
  }
  return out;
}

/**
 * The emitter's own rule for whether an object key needs quoting — `objectKey`
 * (src/emit/server/env.ts), the one function every spec-supplied key the emitter writes goes
 * through: header names, inline header names and request-body field names alike.
 *
 * Copied rather than imported, and this is the deriver's SINGLE copy —
 * `src/derive/server/body.ts`'s `fieldName` reads it from here rather than holding its own, so the
 * two derive-side readers of the rule cannot drift apart from each other even if they drift from
 * the emitter. Sharing one definition with the emitter would mean a deriver module importing from
 * `src/emit/`, which this layer may not do; `src/spec.ts`, the layer both sides do share, holds
 * the pattern only as a zod refinement over spec field NAMES, not as a spelling rule over emitted
 * keys, so routing through it would assert a relationship that is coincidence.
 *
 * The asymmetry is what makes a copy tolerable, and it is `fieldName`'s own long-standing
 * argument: this constant decides only how a key is SPELLED, and every consumer REFUSES on a
 * mismatch rather than recovering a different field. A copy that drifts LOOSER refuses a
 * producible module, and one that drifts TIGHTER refuses it too — a visible blocker in both
 * directions, never a wrong claim, unlike a shared parser whose under-parsing direction is silent.
 * The emitter's own copies — four of them once — are already folded into `objectKey`; this one is
 * the copy that has to stay, for the dependency-direction reason above.
 */
export const IDENTIFIER_KEY_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * `objectProps` with the FIXED-key spelling pinned: every key must be written bare, or the whole
 * object is refused.
 *
 * The reading for a literal whose keys the emitter always writes bare — either because it
 * hardcodes them (`renderTool`'s `{ method, body }`, `wiring()`'s `{ name, version }`,
 * `renderRestKitTools`' factory) or because the spec constrains them to valid identifiers and the
 * emitter interpolates them unquoted (`renderZodFieldList`, over `ToolSchema.args`' key regex).
 *
 * A quoted spelling in that position recovers the identical fields and re-emits the bare form:
 * different bytes with an unchanged spec, invisible to the byte comparison (the since-retired
 * `diff:golden`), to the round trip and to the totality rule alike, because every one of them emits
 * what it just read. Refusing it is what puts the construct in the blocker histogram instead.
 */
export function bareKeyedProps(node: AstNode | undefined): Prop[] | undefined {
  const props = objectProps(node);
  if (props === undefined) return undefined;
  return props.every((p) => p.bareKey) ? props : undefined;
}

/**
 * `objectProps` with the VARIABLE-key spelling pinned: each key must be quoted exactly when
 * `IDENTIFIER_KEY_RE` rejects it, and bare exactly when it accepts it.
 *
 * The reading for a literal whose key NAMES come from a spec field — `returnLines`' `headerNames`
 * and `headerOption`'s `inlineHeaders`, both of which the emitter writes as
 * `IDENTIFIER_RE.test(name) ? name : JSON.stringify(name)`. Both spellings are producible there,
 * so `bareKeyedProps` would refuse `"DD-API-KEY"` and `"X-Api-Key"`, headers real corpus
 * connectors carry, while pinning nothing accepts `"Accept"`, which no emitter writes. The two
 * mistakes are the same wrong claim pointed in opposite directions, which is why this rule is
 * stated once here rather than per call site.
 *
 * It also serves a HARDCODED literal whose fixed spelling is mixed: `renderTokenFunction`'s
 * headers object writes `"Content-Type"` quoted beside a bare `Accept` and `Authorization`, which
 * is exactly what this rule dictates for those three names — so the mixed case needs no third
 * variant, and `bareKeyedProps` would have refused the emitter's own output there.
 */
export function quoteMinimalProps(node: AstNode | undefined): Prop[] | undefined {
  const props = objectProps(node);
  if (props === undefined) return undefined;
  return props.every((p) => p.bareKey === IDENTIFIER_KEY_RE.test(p.key)) ? props : undefined;
}

/** Every element of an ArrayExpression, or undefined if any element is a hole or a spread. */
export function arrayElements(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "ArrayExpression") return undefined;
  const elements = childList(node, "elements");
  if (elements === undefined) return undefined;
  return elements.some((e) => e.type === "SpreadElement") ? undefined : elements;
}

/**
 * Every element of an ArrayExpression, spreads included, or undefined if any is a hole. A
 * separate accessor so `arrayElements`' refusal stays the default: only a caller that reads each
 * spread itself — a `cli` runner's argv, `[...words, ...args, ...words]` — asks for them.
 */
export function arrayElementsWithSpreads(node: AstNode | undefined): AstNode[] | undefined {
  if (node?.type !== "ArrayExpression") return undefined;
  return childList(node, "elements");
}

/**
 * A SpreadElement's own argument — `{ ...init, headers: {...} }`'s `init`, or an array spread's
 * equivalent. Needed for renderRestKitFetchHelper's fetch-options object
 * (`{ ...init, headers: {...} }`) and its headers object's trailing
 * `...(init?.headers as Record<string, string> | undefined)` — both spreads `objectProps`
 * deliberately refuses to parse through (see its own docstring), since a caller reading THIS
 * shape is discriminating the spread itself, not treating the object as a plain field list.
 */
export function spreadArgument(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "SpreadElement") return undefined;
  return child(node, "argument");
}

// ---------------------------------------------------------------------------
// Statements, functions and expressions
// ---------------------------------------------------------------------------

export function expressionOf(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "ExpressionStatement") return undefined;
  return child(node, "expression");
}

export function awaited(node: AstNode | undefined): AstNode | undefined {
  if (node?.type !== "AwaitExpression") return undefined;
  return child(node, "argument");
}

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

export type UnaryParts = { readonly operator: string; readonly argument: AstNode };

/** `!x`, `-x`, `+x`, … — operator and operand. See `numericValue` for the signed-literal case. */
export function unary(node: AstNode | undefined): UnaryParts | undefined {
  if (node?.type !== "UnaryExpression") return undefined;
  const operator = stringField(node, "operator");
  const argument = child(node, "argument");
  if (operator === undefined || argument === undefined) return undefined;
  return { operator, argument };
}

/**
 * `<expression> as <type>` -> the expression, the type annotation node's own `type` (a cheap
 * shape check most callers need nothing more than), and the type annotation node itself for a
 * caller that needs to look inside it.
 *
 * Four callers, and the split between them is the reason both are returned. Two need only the
 * cheap `type` check: fetch-helper.ts's `isJsonParseTextAsUnknown` (`TSUnknownKeyword`) and its
 * `isInitHeadersSpread` (`TSUnionType`). Two look inside the node — server/search.ts's
 * rows-narrowing matcher, via `unionTypes` below, and server/env.ts's `isParsedDecl`, via
 * `typeLiteralMembers`. The second of those arrived with the client-credentials token function;
 * this docstring named search.ts as "the one caller that does" and stopped being true then.
 */
export function asExpression(
  node: AstNode | undefined,
): { expression: AstNode; typeAnnotationType: string; typeAnnotation: AstNode } | undefined {
  if (node?.type !== "TSAsExpression") return undefined;
  const expression = child(node, "expression");
  const typeAnnotation = child(node, "typeAnnotation");
  if (expression === undefined || typeAnnotation === undefined) return undefined;
  return { expression, typeAnnotationType: typeAnnotation.type, typeAnnotation };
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

export type Conditional = {
  readonly test: AstNode;
  readonly consequent: AstNode;
  readonly alternate: AstNode;
};

export function conditional(node: AstNode | undefined): Conditional | undefined {
  if (node?.type !== "ConditionalExpression") return undefined;
  const test = child(node, "test");
  const consequent = child(node, "consequent");
  const alternate = child(node, "alternate");
  if (test === undefined || consequent === undefined || alternate === undefined) return undefined;
  return { test, consequent, alternate };
}

/**
 * The `operator`/`left`/`right` triple Babel gives three node types alike — BinaryExpression,
 * LogicalExpression and AssignmentExpression — and so what `binary`, `logical` and `assignment`
 * below all return. One type, not three names for it: which node a value came from is the
 * caller's to know, by which of those it called.
 */
export type BinaryParts = {
  readonly operator: string;
  readonly left: AstNode;
  readonly right: AstNode;
};

function twoSided(node: AstNode | undefined, type: string): BinaryParts | undefined {
  if (node?.type !== type) return undefined;
  const operator = stringField(node, "operator");
  const left = child(node, "left");
  const right = child(node, "right");
  if (operator === undefined || left === undefined || right === undefined) return undefined;
  return { operator, left, right };
}

/** `a === b`, `a !== b`, … — never a LogicalExpression. */
export function binary(node: AstNode | undefined): BinaryParts | undefined {
  return twoSided(node, "BinaryExpression");
}

/** `a ?? b`, `a && b`, `a || b` — never a BinaryExpression. */
export function logical(node: AstNode | undefined): BinaryParts | undefined {
  return twoSided(node, "LogicalExpression");
}

/**
 * `a = b`, `a += b`, … — an AssignmentExpression, distinct from both `binary` and `logical`
 * above (Babel gives it its own node type, `AssignmentExpression`, not a `BinaryExpression`
 * with `operator: "="`). Needed for renderRestKitFetchHelper's `json = JSON.parse(text) as
 * unknown;` / `json = null;` — the one place this deriver's emitter output assigns to a
 * pre-declared `let` inside a try/catch rather than returning from one.
 *
 * Reads through the same `twoSided` unpack as `binary` and `logical`: the three differed only
 * in the node type they accept, and the third copy of the unpack was where a fix to the other
 * two would have stopped.
 */
export function assignment(node: AstNode | undefined): BinaryParts | undefined {
  return twoSided(node, "AssignmentExpression");
}

export type Template = {
  /** Cooked strings, one more than `expressions`. */
  readonly quasis: readonly string[];
  readonly expressions: readonly AstNode[];
};

export function templateLiteral(node: AstNode | undefined): Template | undefined {
  if (node?.type !== "TemplateLiteral") return undefined;
  const quasiNodes = childList(node, "quasis");
  const expressions = childList(node, "expressions");
  if (quasiNodes === undefined || expressions === undefined) return undefined;
  const quasis: string[] = [];
  for (const q of quasiNodes) {
    const value = raw(q)["value"];
    if (typeof value !== "object" || value === null) return undefined;
    const cooked = (value as { cooked?: unknown }).cooked;
    if (typeof cooked !== "string") return undefined;
    quasis.push(cooked);
  }
  if (quasis.length !== expressions.length + 1) return undefined;
  return { quasis, expressions };
}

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
