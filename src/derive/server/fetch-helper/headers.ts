/** The header object a fetch helper sends, and the accessor call that supplies it. */

import type { AstNode } from "../../ast.ts";
import {
  awaited,
  callArgs,
  calleeOf,
  identName,
  isComputedProperty,
  isIdent,
  objectExpressionProperties,
  objectProperty,
  quoteMinimalProps,
  stringLit,
  templateLiteral,
} from "../../read.ts";
import { find } from "./tree-search.ts";

function headerValue(value: AstNode): string | undefined {
  const lit = stringLit(value);
  if (lit !== undefined) return lit;
  const args = callArgs(value);
  if (args?.length === 0) {
    const name = identName(calleeOf(value));
    if (name !== undefined) return `\${env.${name}}`;
  }
  return undefined;
}

/**
 * Find a plain `key: value` property by its key name. A `SpreadElement` (`{ ...opts, headers:
 * {...} }`) has no `key` — indexing into it unguarded is what crashed this recognizer on
 * discord, google-meet and four zz* fixtures. `objectProperty` returns undefined for a
 * SpreadElement rather than a key, so a spread anywhere in the options object simply does not
 * match, rather than crashing.
 *
 * A computed key (`{ [headers]: {...} }`) is rejected too: `objectProperty`'s `key` for it is an
 * Identifier naming the KEY VARIABLE, not the literal "headers" — `isIdent(parts.key, name)`
 * would otherwise read `{ [headers]: v }` as though it declared a property literally named
 * "headers" whenever that variable happened to share the name being searched for.
 */
function findObjectProperty(properties: readonly AstNode[], name: string): AstNode | undefined {
  return properties.find((p) => {
    if (isComputedProperty(p)) return false;
    const parts = objectProperty(p);
    return parts !== undefined && isIdent(parts.key, name);
  });
}

/**
 * An object literal read wholesale as `inlineHeaders` — the shape `headerOption`
 * (src/emit/server/fetch-helper.ts) writes when the spec sets that field.
 *
 * Parsed via `quoteMinimalProps`, so any entry it cannot resolve — a spread, a computed key, e.g.
 * `{ ...common, "X-Api-Key": k }` — rejects the WHOLE object rather than being skipped: unlike
 * `findObjectProperty`'s search over the outer fetch-options list, every entry here is meant to
 * become a header. An empty object is refused too, since `FetchHelperSchema` never carries an
 * empty `inlineHeaders` and the accessor form is what its absence actually looks like.
 *
 * The spelling pin is `quoteMinimalProps`, not `bareKeyedProps`: `headerOption` and
 * `renderRestKitFetchHelper` (src/emit/server/fetch-helper.ts) both write a header name bare
 * exactly when `IDENTIFIER_RE` accepts it, so `"X-Api-Key"` — newrelic's, and one of the four
 * byte-locked fixtures' — MUST arrive quoted, while `"Accept"` quoted is a spelling neither
 * emitter can produce. Reading `key` alone accepted both and re-emitted whichever the rule says.
 *
 * Shared by both helpers, which differ only in where the object arrives from: the read helper's
 * `headers:` option value (`inlineHeadersObject` below) and the write helper's
 * `{ ...<headerExpr>, "Content-Type": … }` spread argument (`matchWriteHelperHeaders`). The same
 * share-the-shell rule `isJsonTryCatch` and `passthroughUrlTemplate` follow in this file — a copy
 * is a place for one side to be tightened while the other keeps accepting what its twin just
 * learned to reject.
 */
export function headerFields(node: AstNode | undefined): Record<string, string> | undefined {
  const entries = quoteMinimalProps(node);
  if (entries === undefined || entries.length === 0) return undefined;

  const out: Record<string, string> = {};
  for (const entry of entries) {
    const value = headerValue(entry.value);
    if (value === undefined) return undefined;
    out[entry.key] = value;
  }
  return out;
}

/** The read helper's `headers: { … }` option value, as header fields — see `headerFields`. */
export function inlineHeadersObject(fetchCall: AstNode): Record<string, string> | undefined {
  const options = callArgs(fetchCall)?.[1];
  const properties = objectExpressionProperties(options) ?? [];
  const headers = findObjectProperty(properties, "headers");
  return headerFields(objectProperty(headers)?.value);
}

/** An env accessor called for its header record, and whether the call site awaits it. */
type AccessorCall = { readonly name: string; readonly awaited: boolean };

/**
 * `<accessor>()` or `await <accessor>()` — the two forms `headerOption` (src/emit/server/
 * fetch-helper.ts) writes for `fetchHelper.headers`, depending on the named env entry's `auth`.
 *
 * WHICH form appears is not a `fetchHelper` field: `headerOption` awaits exactly when that entry
 * carries `auth: "client-credentials"`, whose accessor `renderClientCredentials` emits `async`.
 * So `awaited` is EVIDENCE about the env, handed up to `deriveSharedStyleSpec` and cross-checked
 * there — a module awaiting a synchronous accessor (or failing to await an async one) regenerates
 * the other form, which is a claim this recognizer must not make on its own.
 *
 * Zero arguments is required, not the accessor's identity — `matchFetchHelperFunction` and
 * `matchWriteHelperFunction` both pin `countFetchCalls(s) === 1`, which is what stops
 * `{ ...fetch(), … }` (and now `{ ...(await fetch()), … }`, since `walk` finds the CallExpression
 * inside the AwaitExpression just the same) from recovering `fetchHelper.headers: "fetch"`.
 */
export function accessorCall(node: AstNode | undefined): AccessorCall | undefined {
  const inner = awaited(node);
  const call = inner ?? node;
  if (callArgs(call)?.length !== 0) return undefined;
  const name = identName(calleeOf(call));
  return name === undefined ? undefined : { name, awaited: inner !== undefined };
}

/**
 * Extract the headers accessor from the CallExpression form.
 * For `{ headers: headers() }` or `{ headers: await authHeaders() }` — see `accessorCall`.
 */
export function headersAccessor(fetchCall: AstNode): AccessorCall | undefined {
  const options = callArgs(fetchCall)?.[1];
  const properties = objectExpressionProperties(options) ?? [];
  const headers = findObjectProperty(properties, "headers");
  return accessorCall(objectProperty(headers)?.value);
}

/** The `<serviceLabel>` in `` throw new Error(`<serviceLabel> ${String(res.status)}: …`) ``. */
export function serviceLabelFrom(fn: AstNode): string | undefined {
  const thrown = find(fn, (n) => n.type === "ThrowStatement");
  if (thrown === undefined) return undefined;
  const template = find(thrown, (n) => n.type === "TemplateLiteral");
  const head = template === undefined ? undefined : templateLiteral(template)?.quasis[0];
  return head === undefined ? undefined : head.replace(/ $/, "");
}
