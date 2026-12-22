/**
 * The only part of the deriver that reads a Babel node's fields: this file and the modules in
 * `read/` that it re-exports.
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
 * One exception exists, and it is confined on purpose rather than pretended away:
 * `server/fetch-helper/tree-search.ts`'s `walk`/`find` recurse via `Object.entries()` with no slot
 * identity, to locate a `fetch()` call or a `ThrowStatement` anywhere in a function body rather
 * than at a fixed slot. This module still exposes no generic accessor, so a recognizer that wanted
 * one has nowhere to get it. `test/derive-reader-confinement.test.ts` keeps `tree-search.ts` inside
 * the fetch-helper folder, and `read/raw.ts` inside `read/`. `tsc` does not enforce the rest:
 * `Object.entries()` on an `AstNode` typechecks and yields `unknown`, so it holds by review, the
 * same as the rule that every new emitter path gets added to `RESERVED_IDENTIFIERS`.
 */

export {
  callArgs,
  calleeOf,
  callTo,
  callToAny,
  methodCallTo,
  newOf,
  optionalCallCallee,
} from "./read/calls.ts";
export {
  type ConstDecl,
  constDecl,
  constDeclIsStringArray,
  constDeclTypeName,
  type DestructuredBinding,
  destructuredConstDecl,
  type LetDecl,
  letDecl,
  uninitializedLet,
} from "./read/declarations.ts";
export {
  asExpression,
  assignment,
  awaited,
  type BinaryParts,
  binary,
  type Conditional,
  conditional,
  expressionOf,
  logical,
  spreadArgument,
  type Template,
  templateLiteral,
  type UnaryParts,
  unary,
} from "./read/expressions.ts";
export {
  type Arrow,
  arrowFn,
  exportedDeclaration,
  functionBody,
  functionName,
  functionParams,
  functionReturnType,
  hasLeadingComment,
  identTypeAnnotation,
  isAsyncFunction,
  leadingCommentTexts,
} from "./read/functions.ts";
export { type ImportName, importNames, importSource, isTypeOnlyImport } from "./read/imports.ts";
export {
  boolLit,
  identName,
  isIdent,
  isNullLiteral,
  numberLit,
  numericValue,
  type RegExpParts,
  regExpLit,
  startLine,
  stringLit,
} from "./read/literals.ts";
export {
  computedMember,
  literalLookup,
  memberName,
  memberObject,
  memberOn,
  metaPropertyNames,
  optionalMemberName,
  optionalMemberObject,
} from "./read/members.ts";
export {
  arrayElements,
  arrayElementsWithSpreads,
  bareKeyedProps,
  IDENTIFIER_KEY_RE,
  isComputedProperty,
  isShorthandProperty,
  objectExpressionProperties,
  objectProperty,
  type Prop,
  quoteMinimalProps,
} from "./read/objects.ts";
export {
  blockBody,
  type CatchParts,
  catchClause,
  type IfParts,
  ifStatement,
  labelCallee,
  labelFirstInit,
  labelName,
  returnArgument,
  type TryParts,
  throwArgument,
  tryStatement,
} from "./read/statements.ts";
export {
  arrayElementType,
  isBareType,
  type PropertySignature,
  propertySignature,
  type TypeOperator,
  typeAliasName,
  typeAliasRhsName,
  typeAnnotationName,
  typeArguments,
  typeLiteralMembers,
  typeOperator,
  unionTypes,
} from "./read/types.ts";
