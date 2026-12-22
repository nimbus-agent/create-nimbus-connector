/** The request a client-credentials exchange sends: its body, headers and fetch call. */

import type { AstNode } from "../../ast.ts";
import {
  awaited,
  bareKeyedProps,
  blockBody,
  callArgs,
  calleeOf,
  callTo,
  constDecl,
  expressionOf,
  ifStatement,
  isIdent,
  memberOn,
  methodCallTo,
  newOf,
  numberLit,
  quoteMinimalProps,
  stringLit,
  templateLiteral,
  throwArgument,
} from "../../read.ts";
import { isThrowGuard } from "../fetch-helper.ts";

/**
 * `const body = new URLSearchParams({ grant_type: "client_credentials" });` — the key bare, which
 * is the only way `renderTokenFunction` writes it and which `IDENTIFIER_KEY_RE` accepts anyway.
 */
export function isTokenBodyInit(stmt: AstNode | undefined): boolean {
  const decl = constDecl(stmt);
  if (decl?.name !== "body") return false;
  const args = newOf(decl.init, "URLSearchParams", 1);
  const props = bareKeyedProps(args?.[0]);
  if (props?.length !== 1) return false;
  const only = props[0]!;
  return only.key === "grant_type" && stringLit(only.value) === "client_credentials";
}

/** `body.set("<key>", <value>);` -> that value node, for one named key. */
export function bodySetValue(stmt: AstNode | undefined, key: string): AstNode | undefined {
  const args = methodCallTo(expressionOf(stmt), "body", "set", 2);
  return args === undefined || stringLit(args[0]) !== key ? undefined : args[1];
}

/**
 * The `headers:` object of the token-exchange fetch — `renderTokenFunction`'s two `headerLines`
 * forms — reporting which one it is: `true` for the `credentialsIn: "basic"` form, which appends
 * the `encodeBasicAuthHeader(<id>, <secret>)` Authorization entry, `false` for the two-entry
 * `"body"` form. The caller holds that against the `body.set` lines, which is the OTHER half of
 * the same if/else.
 *
 * The one hardcoded literal in the deriver whose fixed spelling is MIXED: `renderTokenFunction`
 * writes `"Content-Type"` quoted and `Accept`/`Authorization` bare. `bareKeyedProps` would refuse
 * the emitter's own output here, so the pin is `quoteMinimalProps` — which for these three fixed
 * names dictates exactly that spelling, and still refuses a quoted `"Accept"`.
 */
function matchTokenHeaders(node: AstNode, id: string, secret: string): boolean | undefined {
  const props = quoteMinimalProps(node);
  if (props === undefined || props.length < 2) return undefined;
  const contentType = props[0];
  const accept = props[1];
  if (contentType === undefined || accept === undefined) return undefined;
  if (contentType.key !== "Content-Type") return undefined;
  if (stringLit(contentType.value) !== "application/x-www-form-urlencoded") return undefined;
  if (accept.key !== "Accept" || stringLit(accept.value) !== "application/json") return undefined;

  if (props.length === 2) return false;
  if (props.length !== 3) return undefined;

  const authorization = props[2]!;
  if (authorization.key !== "Authorization") return undefined;
  const args = callArgs(authorization.value);
  if (args?.length !== 2) return undefined;
  if (!isIdent(calleeOf(authorization.value), "encodeBasicAuthHeader")) return undefined;
  return isIdent(args[0], id) && isIdent(args[1], secret) ? true : undefined;
}

/**
 * `const res = await fetch("<tokenUrl>", { method: "POST", headers: {…}, body: body.toString() });`
 * — exactly these three options, in this order. `tokenUrl` is required to be a STRING LITERAL
 * because that is how `renderTokenFunction` writes it (`JSON.stringify(e.tokenUrl)`); an endpoint
 * built at runtime is one no `tokenUrl` value can regenerate.
 */
export function matchTokenFetch(
  stmt: AstNode | undefined,
  id: string,
  secret: string,
): { readonly tokenUrl: string; readonly basicHeader: boolean } | undefined {
  const decl = constDecl(stmt);
  if (decl?.name !== "res") return undefined;
  const args = callTo(awaited(decl.init), "fetch", 2);
  if (args === undefined) return undefined;
  const tokenUrl = stringLit(args[0]);
  if (tokenUrl === undefined) return undefined;

  // All three option keys hardcoded and bare in `renderTokenFunction`; `tokenUrl` is the only
  // spec field in this statement, and it is the fetch's first ARGUMENT, not one of these keys.
  const options = bareKeyedProps(args[1]);
  if (options?.length !== 3) return undefined;
  const [method, headers, body] = options;
  if (method === undefined || headers === undefined || body === undefined) return undefined;
  if (method.key !== "method" || stringLit(method.value) !== "POST") return undefined;
  if (headers.key !== "headers" || body.key !== "body") return undefined;
  if (methodCallTo(body.value, "body", "toString", 0) === undefined) return undefined;

  const basicHeader = matchTokenHeaders(headers.value, id, secret);
  return basicHeader === undefined ? undefined : { tokenUrl, basicHeader };
}

/**
 * `if (!res.ok) { throw new Error(\`<serviceLabel> token exchange \${String(res.status)}:
 * \${text.slice(0, 400)}\`); }` -> the serviceLabel.
 *
 * The `if (!res.ok)` shell is `isThrowGuard`, shared with the fetch helpers rather than copied
 * (see its own docstring); everything inside the template is pinned here, including the 400-
 * character slice, which carries no spec field.
 */
export function tokenExchangeLabel(stmt: AstNode | undefined): string | undefined {
  if (!isThrowGuard(stmt)) return undefined;
  const thrown = blockBody(ifStatement(stmt)?.consequent)?.[0];
  const args = newOf(throwArgument(thrown), "Error", 1);
  const t = templateLiteral(args?.[0]);
  if (t?.expressions.length !== 2) return undefined;

  const SUFFIX = " token exchange ";
  const head = t.quasis[0];
  if (!head?.endsWith(SUFFIX)) return undefined;
  if (t.quasis[1] !== ": " || t.quasis[2] !== "") return undefined;

  const status = callTo(t.expressions[0], "String", 1);
  if (status === undefined || memberOn(status[0], "res") !== "status") return undefined;
  const slice = methodCallTo(t.expressions[1], "text", "slice", 2);
  if (slice === undefined || numberLit(slice[0]) !== 0 || numberLit(slice[1]) !== 400) {
    return undefined;
  }
  return head.slice(0, -SUFFIX.length);
}
