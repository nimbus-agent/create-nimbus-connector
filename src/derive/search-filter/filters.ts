/** Each emitted filter form: keyed, bespoke extractor and throwing stub. */

import { type FieldEntry, resolveKeyedShape } from "../../spec.ts";
import type { AstNode } from "../ast.ts";
import {
  arrayElements,
  arrayElementType,
  arrowFn,
  bareKeyedProps,
  binary,
  blockBody,
  boolLit,
  callTo,
  callToAny,
  constDecl,
  constDeclTypeName,
  exportedDeclaration,
  functionBody,
  functionName,
  functionParams,
  functionReturnType,
  hasLeadingComment,
  identName,
  identTypeAnnotation,
  ifStatement,
  isAsyncFunction,
  isIdent,
  isNullLiteral,
  newOf,
  returnArgument,
  stringLit,
  throwArgument,
  typeAliasName,
  typeAliasRhsName,
  typeOperator,
  unionTypes,
} from "../read.ts";
import type { FilterEntry } from "./result.ts";

const TITLE_SUFFIX = "SearchMatchOptions";

/**
 * `export type <Title>SearchMatchOptions = SearchMatchOptions;` — the only place `spec.title` is
 * recoverable for a hand-rolled/read-only-kit connector (rest-kit recovers it from the registrar
 * name instead — see index.ts's `recognizeRestTitle`). Both the alias's own name and its
 * right-hand side are pinned: the RHS is always the bare `SearchMatchOptions` reference.
 */
export function matchTitleAlias(stmt: AstNode): string | undefined {
  const decl = exportedDeclaration(stmt);
  const aliasName = typeAliasName(decl);
  if (aliasName === undefined || typeAliasRhsName(decl) !== "SearchMatchOptions") {
    return undefined;
  }
  if (!aliasName.endsWith(TITLE_SUFFIX) || aliasName.length === TITLE_SUFFIX.length) {
    return undefined;
  }
  return aliasName.slice(0, -TITLE_SUFFIX.length);
}

/**
 * A literal array whose every element is a string literal, or `undefined` if either half fails.
 *
 * The two callers — `matchEntryCall`'s `nestedString` path segments and `matchKeyedFilter`'s
 * `fieldsFromKeys` keys — carried a byte-identical copy of this loop. They are the only two arrays
 * the emitter writes into a filter file, so one reader covers the construct rather than a subset.
 */
function stringArrayElements(node: AstNode | undefined): string[] | undefined {
  const elements = arrayElements(node);
  if (elements === undefined) return undefined;
  const out: string[] = [];
  for (const el of elements) {
    const s = stringLit(el);
    if (s === undefined) return undefined;
    out.push(s);
  }
  return out;
}

/**
 * The `nestedString(row, [...])` arm of `matchEntryCall`, split out because its second argument is
 * a COMPOSITE: every element has to be a string literal, and then the array as a whole has to be
 * long enough. `stringField` also validates its second argument, but against one predicate that
 * fits beside the `row` check; the two tag forms take only `row`. Three guards in sequence were
 * the whole reason that table of four forms did not read as a table.
 */
function matchNestedStringEntry(args: readonly AstNode[]): FieldEntry | undefined {
  if (!isIdent(args[0], "row")) return undefined;
  const path = stringArrayElements(args[1]);
  if (path === undefined) return undefined;
  // SearchFilterSchema's own superRefine (src/spec.ts) rejects a "path" entry with fewer
  // than two segments — a one-segment path is indistinguishable from the plain-key form, so
  // the emitter never writes one and this recognizer must not accept it either.
  return path.length >= 2 ? { path } : undefined;
}

/**
 * `stringField(row, "<key>")` / `nestedString(row, [...])` / `tagText(row)` /
 * `tagNamesFromObjects(row)` — one element of the extractor's returned array, the inverse of
 * `renderEntry`.
 *
 * Four forms in `renderEntry`'s own order, one return expression each. The arms are mutually
 * exclusive by callee name, so the sequence is a table rather than a chain of decisions — reaching
 * the end means the call is none of the four, which is the `undefined` a caller reads as "not an
 * entry".
 */
function matchEntryCall(node: AstNode): FieldEntry | undefined {
  const stringArgs = callTo(node, "stringField", 2);
  if (stringArgs !== undefined) {
    return isIdent(stringArgs[0], "row") ? stringLit(stringArgs[1]) : undefined;
  }

  const nestedArgs = callTo(node, "nestedString", 2);
  if (nestedArgs !== undefined) return matchNestedStringEntry(nestedArgs);

  const objectsArgs = callTo(node, "tagNamesFromObjects", 1);
  if (objectsArgs !== undefined) {
    return isIdent(objectsArgs[0], "row") ? { tags: "objects" } : undefined;
  }

  const textArgs = callTo(node, "tagText", 1);
  if (textArgs !== undefined) {
    return isIdent(textArgs[0], "row") ? { tags: "text" } : undefined;
  }

  return undefined;
}

/** `readonly string[] | null` — `fieldsOf`'s fixed return-type annotation, exactly. */
function matchFieldsOfReturnType(node: AstNode | undefined): boolean {
  const members = unionTypes(node);
  if (members?.length !== 2) return false;
  const [arrayOperand, nullType] = members as [AstNode, AstNode];
  if (nullType.type !== "TSNullKeyword") return false;

  const op = typeOperator(arrayOperand);
  if (op?.operator !== "readonly") return false;
  return arrayElementType(op.typeAnnotation)?.type === "TSStringKeyword";
}

/**
 * `function fieldsOf(item: unknown): readonly string[] | null { const row = asObjectish(item);
 * if (row === undefined) { return null; } return [ <entries> ]; }` — the bespoke-extractor form,
 * pinned to every gap docs/ROADMAP-LIMITATIONS.md's "Known limitations" records as the reason almost none of
 * the 26 expressible corpus files byte-match: the guard is always `asObjectish` (never
 * `asRecord`), the declaration is always a named `function` (never an arrow with a type
 * annotation), the function is always named exactly `fieldsOf`, and it carries no doc comment.
 */
/**
 * `function fieldsOf(item: unknown): readonly string[] | null` — the declaration HEAD, every part of
 * it pinned, and nothing about the body.
 *
 * Each clause is one of the gaps docs/ROADMAP-LIMITATIONS.md's "Known limitations" records as the reason almost
 * none of the 26 expressible corpus files byte-match: the declaration is always a named `function`
 * (never an arrow with a type annotation), never `async`, always named exactly `fieldsOf`, and
 * carries no doc comment. Split from the body match below because these read only the node's
 * header — widening any of them is a decision about which declarations to accept, taken here, and
 * it should not be interleaved with the question of what the body says.
 */
function matchesFieldsOfSignature(stmt: AstNode): boolean {
  if (stmt.type !== "FunctionDeclaration" || isAsyncFunction(stmt)) return false;
  if (functionName(stmt) !== "fieldsOf" || hasLeadingComment(stmt)) return false;

  const params = functionParams(stmt);
  if (params?.length !== 1) return false;
  const param = params[0];
  if (identName(param) !== "item" || identTypeAnnotation(param)?.type !== "TSUnknownKeyword") {
    return false;
  }
  return matchFieldsOfReturnType(functionReturnType(stmt));
}

/**
 * `if (row === undefined) { return null; }` — the extractor's middle statement, matched exactly:
 * no `else`, no other operator, no second statement in the block.
 *
 * `asRecord` is deliberately NOT accepted here or in the declaration above; `emitSearchFilter`
 * writes `asObjectish`, and accepting the sibling guard would claim a file this generator
 * re-emits differently.
 */
function matchesRowUndefinedGuard(stmt: AstNode): boolean {
  const guard = ifStatement(stmt);
  if (guard === undefined || guard.alternate !== undefined) return false;
  const test = binary(guard.test);
  if (test?.operator !== "===" || !isIdent(test.left, "row") || !isIdent(test.right, "undefined")) {
    return false;
  }
  const guardBody = blockBody(guard.consequent);
  return guardBody?.length === 1 && isNullLiteral(returnArgument(guardBody[0]));
}

function matchExtractorFunction(stmt: AstNode): FieldEntry[] | undefined {
  if (!matchesFieldsOfSignature(stmt)) return undefined;

  const body = functionBody(stmt);
  if (body?.length !== 3) return undefined;
  const [rowStmt, guardStmt, returnStmt] = body as [AstNode, AstNode, AstNode];

  const rowDecl = constDecl(rowStmt);
  if (rowDecl?.name !== "row") return undefined;
  const guardArgs = callTo(rowDecl.init, "asObjectish", 1);
  if (guardArgs === undefined || !isIdent(guardArgs[0], "item")) return undefined;
  if (!matchesRowUndefinedGuard(guardStmt)) return undefined;

  // `return [ <entries> ];`
  const elements = arrayElements(returnArgument(returnStmt));
  if (elements === undefined || elements.length === 0) return undefined;
  const entries: FieldEntry[] = [];
  for (const el of elements) {
    const entry = matchEntryCall(el);
    if (entry === undefined) return undefined;
    entries.push(entry);
  }
  // emitSearchFilter writes the extractor form ONLY when resolveKeyedShape refuses the field list
  // (see its `keyedShape`); for a keys-expressible list it writes `fieldsFromKeys([...])` instead.
  // Recovering these entries would derive a spec that regenerates a DIFFERENT file — the
  // wrong-claim class, which the totality rule cannot see because the statement was claimed, just
  // claimed wrongly. Same source of truth as the schema's superRefine and validateSpec, so the
  // three cannot drift.
  if (resolveKeyedShape(entries) !== undefined) return undefined;
  return entries;
}

/**
 * `export const <export> = makeQueryFilter(<fieldsOf-identifier>);` — the second of the
 * extractor form's two statements, following `matchExtractorFunction` above.
 */
function matchExtractorExport(stmt: AstNode): string | undefined {
  const decl = constDecl(exportedDeclaration(stmt));
  if (decl === undefined) return undefined;
  const args = callTo(decl.init, "makeQueryFilter", 1);
  if (args === undefined || !isIdent(args[0], "fieldsOf")) return undefined;
  return decl.name;
}

/**
 * `export const <export> = makeQueryFilter(fieldsFromKeys([...] [, { tags: true }]));` — the
 * keyed form, one statement. `fieldsFromKeys` takes one or two arguments (the options object
 * only when `tags` is set), so its arity is checked here rather than through `callTo`'s fixed
 * arity. A trailing `{ tags: "text" }` FieldEntry is the reconstruction chosen when the option
 * is present — see `emitSearchFilter`'s `keyedShape`: it converges legacy `tags: true` and a
 * trailing tag entry onto identical bytes, so either recovery regenerates the same file; the
 * entry form is chosen because it stays valid even when `keys` is empty (SearchFilterSchema
 * requires `fields.min(1)`, which a bare `tags: true` with `fields: []` would violate).
 */
function matchKeyedFilter(stmt: AstNode): FilterEntry | undefined {
  const decl = constDecl(exportedDeclaration(stmt));
  if (decl === undefined) return undefined;
  const outerArgs = callTo(decl.init, "makeQueryFilter", 1);
  if (outerArgs === undefined) return undefined;

  const innerArgs = callToAny(outerArgs[0], "fieldsFromKeys");
  if (innerArgs === undefined || innerArgs.length < 1 || innerArgs.length > 2) return undefined;

  const keys = stringArrayElements(innerArgs[0]);
  if (keys === undefined) return undefined;

  let tags = false;
  if (innerArgs.length === 2) {
    // `emitSearchFilter` hardcodes `{ tags: true }`, key bare — a quoted `"tags"` recovers the
    // identical `tags` flag and re-emits the bare form.
    const props = bareKeyedProps(innerArgs[1]);
    const only = props?.length === 1 ? props[0] : undefined;
    if (only?.key !== "tags" || boolLit(only.value) !== true) {
      return undefined;
    }
    tags = true;
  }

  const fields: FieldEntry[] = tags ? [...keys, { tags: "text" }] : keys;
  // Unreachable from a valid spec (SearchFilterSchema requires fields.min(1)), but guarded
  // rather than assumed: `fieldsFromKeys([])` with no tags option is not a shape any spec can
  // produce, so accepting it would derive `fields: []`, itself unparseable by that same schema.
  if (fields.length === 0) return undefined;
  return { export: decl.name, fields };
}

/**
 * `export const <export>: SearchFilter = () => { throw new Error("..."); };` — the throwing
 * stub. The message text is NOT verified: it embeds the search tool's own `name`, which this
 * function (reading only the filter file) cannot cross-check — an unreadable message still
 * derives `fields: undefined` correctly, since that is the only spec shape producing a stub at
 * all, and a mismatched message surfaces as an ordinary byte mismatch downstream rather than a
 * wrong derivation.
 */
function matchStubFilter(stmt: AstNode): FilterEntry | undefined {
  const exported = exportedDeclaration(stmt);
  const decl = constDecl(exported);
  if (decl === undefined || constDeclTypeName(exported) !== "SearchFilter") return undefined;

  const arrow = arrowFn(decl.init);
  if (arrow === undefined || arrow.isAsync || !arrow.isBlock || arrow.params.length !== 0) {
    return undefined;
  }
  const body = blockBody(arrow.body);
  if (body?.length !== 1) return undefined;
  const args = newOf(throwArgument(body[0]), "Error", 1);
  if (args === undefined || stringLit(args[0]) === undefined) return undefined;

  return { export: decl.name };
}

/** One filter statement (or two, for the extractor form), plus which BUCKET it counts toward for `expectedFilterNames`. */
type FilterMatch = {
  readonly entry: FilterEntry;
  readonly consumed: AstNode[];
  readonly kind: "keyed" | "extractor" | "stub";
};

export function matchOneFilter(statements: readonly AstNode[], i: number): FilterMatch | undefined {
  const stmt = statements[i];
  if (stmt === undefined) return undefined;

  const keyed = matchKeyedFilter(stmt);
  if (keyed !== undefined) return { entry: keyed, consumed: [stmt], kind: "keyed" };

  const stub = matchStubFilter(stmt);
  if (stub !== undefined) return { entry: stub, consumed: [stmt], kind: "stub" };

  const next = statements[i + 1];
  if (next === undefined) return undefined;
  const fields = matchExtractorFunction(stmt);
  if (fields === undefined) return undefined;
  const exportName = matchExtractorExport(next);
  if (exportName === undefined) return undefined;
  return { entry: { export: exportName, fields }, consumed: [stmt, next], kind: "extractor" };
}
