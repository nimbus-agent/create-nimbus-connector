/** The servers target's shared JSON API client. */

import type { AstNode } from "../../ast.ts";
import type { ClaimSet } from "../../claims.ts";
import {
  arrowFn,
  callArgs,
  calleeOf,
  callTo,
  constDecl,
  constDeclTypeName,
  identName,
  importNames,
  importSource,
  isComputedProperty,
  isIdent,
  isShorthandProperty,
  isTypeOnlyImport,
  objectExpressionProperties,
  objectProperty,
  quoteMinimalProps,
  stringLit,
  templateLiteral,
} from "../../read.ts";
import { resolveConstString } from "./base.ts";
import { headerFields } from "./headers.ts";
import type { FetchHelperFields } from "./read.ts";

// ---------------------------------------------------------------------------
// The shared JSON client — src/emit/server/fetch-helper.ts's `renderJsonApiHelpers`, which the
// servers target writes in place of both hand-written helpers whenever `usesJsonApiKit` holds:
//
//   const <local> = createJsonGetter({ base, label, headers });          (reads only)
//   const <local>Send = createJsonSender({ base, label, headers });      (writes only)
//   const apiConfig: JsonApiConfig = { base, label, headers };            (both)
//   const <local> = createJsonGetter(apiConfig);
//   const <local>Send = createJsonSender(apiConfig);
//
// It recovers the same `FetchHelperFields` the hand-written helpers do, minus the two that only a
// hand-written read helper can carry (`normalizeLeadingSlash`, `jsonFallbackRaw`) — which
// `usesJsonApiKit` refuses for this form, so they are not lost from it. Whether the spec it derives
// selects this form at all is the assembly's question (src/derive/index.ts), asked of the whole
// spec, since a client-credentials accessor anywhere in the module rules it out.
// ---------------------------------------------------------------------------

const ENV_JSON_API = "../../../shared/env-json-api.ts";
const JSON_API_CONFIG = "apiConfig";

/** What `recognizeJsonApiHelpers` recovers: the fields, and which of the two clients exist. */
export type RecognizedJsonApiHelpers = {
  readonly fields: FetchHelperFields;
  readonly read: boolean;
  readonly write: boolean;
  /**
   * The env readers the same import names (`optionalEnv`, `requiredEnv`), in its order. Evidence
   * about the ACCESSORS, which this recognizer never reads: the assembly holds it to the env
   * entries it derived, as it holds the passthrough line to the tools.
   */
  readonly envReaders: readonly string[];
  /**
   * The env entry the config's `envAuthHeaders({ … })` call stands for, when it makes one in place
   * of an accessor; `fields.headers` then names it by `AUTH_HEADERS_LOCAL`, since the module never
   * says what the accessor was called. The assembly adds it to the derived env.
   */
  readonly authHeaders?: AuthHeadersEntry;
};

/**
 * What an `envAuthHeaders` call carries back as an env entry — src/emit/server/env.ts's
 * `renderAuthHeadersCall`, read in reverse: no `scheme` is bearer, a non-empty one its
 * `authScheme`, `scheme: ""` the bare token of `auth: "headers"` in `header` (or `Authorization`).
 */
export type AuthHeadersEntry = {
  readonly vars: readonly [string];
  readonly local: string;
  readonly auth: "bearer" | "headers";
  readonly authScheme?: string;
  readonly headerNames?: readonly [string];
  readonly extraHeaders?: Readonly<Record<string, string>>;
};

/**
 * The name a derived spec gives the accessor an `envAuthHeaders` call replaced, which the module no
 * longer spells anywhere: any name regenerates the same bytes, because the emitter writes none.
 */
export const AUTH_HEADERS_LOCAL = "authHeaders";

/** One `key: "literal"` of the call's object, by its expected key, never shorthand or computed. */
function literalProp(property: AstNode | undefined, key: string): string | undefined {
  if (property === undefined || isComputedProperty(property) || isShorthandProperty(property)) {
    return undefined;
  }
  const parts = objectProperty(property);
  if (parts === undefined || !isIdent(parts.key, key)) return undefined;
  return stringLit(parts.value);
}

/**
 * `envAuthHeaders({ env, scheme?, header?, extra? })`, in that order, each optional key written only
 * when it moves off the helper's default — so `scheme: "Bearer"`, `header: "Authorization"` and an
 * empty `extra` are all refused, as is any `header` beside a non-empty scheme (bearer is always
 * `Authorization`) or without a `scheme: ""` (a custom header always carries the bare token).
 */
function authHeadersCall(node: AstNode): AuthHeadersEntry | undefined {
  const args = callTo(node, "envAuthHeaders", 1);
  const properties = objectExpressionProperties(args?.[0]);
  if (properties === undefined || properties.length === 0) return undefined;
  const env = literalProp(properties[0], "env");
  if (env === undefined || env === "") return undefined;
  let i = 1;
  const optionalProp = (key: string): string | undefined => {
    const value = literalProp(properties[i], key);
    if (value !== undefined) i++;
    return value;
  };
  const scheme = optionalProp("scheme");
  const header = optionalProp("header");
  let extraHeaders: Record<string, string> | undefined;
  const extraNode = properties[i];
  if (extraNode !== undefined) {
    extraHeaders = extraHeadersProp(extraNode);
    if (extraHeaders === undefined) return undefined;
    i++;
  }
  if (i !== properties.length) return undefined;
  return authHeadersEntryOf(env, scheme, header, extraHeaders);
}

/** The `extra: { "Name": "value", … }` property of an `envAuthHeaders` call, or undefined to refuse. */
function extraHeadersProp(extraNode: AstNode): Record<string, string> | undefined {
  if (isComputedProperty(extraNode) || isShorthandProperty(extraNode)) return undefined;
  const parts = objectProperty(extraNode);
  if (parts === undefined || !isIdent(parts.key, "extra")) return undefined;
  const entries = quoteMinimalProps(parts.value);
  if (entries === undefined || entries.length === 0) return undefined;
  const extraHeaders: Record<string, string> = {};
  for (const entry of entries) {
    const value = stringLit(entry.value);
    if (value === undefined) return undefined;
    extraHeaders[entry.key] = value;
  }
  return extraHeaders;
}

/** The entry an `envAuthHeaders` call's optional keys stand for: bearer, or a bare-token header. */
function authHeadersEntryOf(
  env: string,
  scheme: string | undefined,
  header: string | undefined,
  extraHeaders: Record<string, string> | undefined,
): AuthHeadersEntry | undefined {
  const extra = extraHeaders === undefined ? {} : { extraHeaders };
  const vars = [env] as const;
  if (scheme === "") {
    if (header === "Authorization") return undefined;
    const name = header ?? "Authorization";
    return { vars, local: AUTH_HEADERS_LOCAL, auth: "headers", headerNames: [name], ...extra };
  }
  if (header !== undefined || scheme === "Bearer") return undefined;
  return {
    vars,
    local: AUTH_HEADERS_LOCAL,
    auth: "bearer",
    ...(scheme === undefined ? {} : { authScheme: scheme }),
    ...extra,
  };
}

/** `key: <value>` where the shorthand is written exactly when the value is the key's own name. */
function configValue(property: AstNode | undefined, key: string): AstNode | undefined {
  if (property === undefined || isComputedProperty(property)) return undefined;
  const parts = objectProperty(property);
  if (parts === undefined || !isIdent(parts.key, key)) return undefined;
  if (isShorthandProperty(property) !== isIdent(parts.value, key)) return undefined;
  return parts.value;
}

/**
 * A config's `base`, as `jsonApiBase` writes it: a string with no `${env.` in it; an identifier
 * that is either the hoisted base const or — exactly when it names no such const — the one env
 * accessor the base is; or a non-async, parameterless arrow returning a template whose every
 * interpolation is a zero-argument accessor call (at least one, or the emitter writes a string).
 */
function jsonApiBase(
  node: AstNode,
  statements: readonly AstNode[],
): { base: string; baseConst?: string; constStatement?: AstNode } | undefined {
  const literal = stringLit(node);
  if (literal !== undefined) return literal.includes("${env.") ? undefined : { base: literal };

  const name = identName(node);
  if (name !== undefined) {
    const resolved = resolveConstString(name, statements);
    return resolved === undefined
      ? { base: `\${env.${name}}` }
      : { base: resolved.text, baseConst: name, constStatement: resolved.statement };
  }

  return arrowBase(node);
}

/** A base written as an arrow returning a template: every interpolation a zero-argument accessor call. */
function arrowBase(node: AstNode): { base: string } | undefined {
  const arrow = arrowFn(node);
  if (arrow === undefined || arrow.isAsync || arrow.isBlock || arrow.params.length !== 0) {
    return undefined;
  }
  const t = templateLiteral(arrow.body);
  if (t === undefined || t.expressions.length === 0) return undefined;
  const parts: string[] = [];
  for (const [i, quasi] of t.quasis.entries()) {
    // An escaped `\${env.X}` in the text is literal characters the URL carries, which the spec's
    // `${env.X}` syntax cannot say: written into `base` it would regenerate as an accessor call.
    if (quasi.includes("${env.")) return undefined;
    parts.push(quasi);
    if (i === t.expressions.length) break;
    const expr = t.expressions[i];
    if (callArgs(expr)?.length !== 0) return undefined;
    const accessor = identName(calleeOf(expr));
    if (accessor === undefined) return undefined;
    parts.push(`\${env.${accessor}}`);
  }
  const base = parts.join("");
  // A template the emitter would have written as the bare accessor is not its output.
  return /^\$\{env\.\w+\}$/.test(base) ? undefined : { base };
}

/**
 * A config's `headers`: an env accessor by reference (`headers: authHeader`, or the shorthand when
 * it is named `headers`), or `() => ({ … })` holding the inline header object.
 */
function jsonApiHeaders(
  node: AstNode,
):
  | { headers: string; authHeaders?: AuthHeadersEntry }
  | { inlineHeaders: Record<string, string> }
  | undefined {
  const name = identName(node);
  if (name !== undefined) return { headers: name };
  const authHeaders = authHeadersCall(node);
  if (authHeaders !== undefined) return { headers: AUTH_HEADERS_LOCAL, authHeaders };
  const arrow = arrowFn(node);
  if (arrow === undefined || arrow.isAsync || arrow.isBlock || arrow.params.length !== 0) {
    return undefined;
  }
  const inlineHeaders = headerFields(arrow.body);
  return inlineHeaders === undefined ? undefined : { inlineHeaders };
}

/** `{ base, label, headers }`, in that order and nothing else -> the fields it carries. */
function jsonApiConfigFields(
  node: AstNode | undefined,
  statements: readonly AstNode[],
):
  | {
      fields: Omit<FetchHelperFields, "local">;
      constStatement?: AstNode;
      authHeaders?: AuthHeadersEntry;
    }
  | undefined {
  const properties = objectExpressionProperties(node);
  if (properties?.length !== 3) return undefined;
  const baseNode = configValue(properties[0], "base");
  const labelNode = configValue(properties[1], "label");
  const headersNode = configValue(properties[2], "headers");
  if (baseNode === undefined || labelNode === undefined || headersNode === undefined) {
    return undefined;
  }
  const base = jsonApiBase(baseNode, statements);
  const serviceLabel = stringLit(labelNode);
  const recognized = jsonApiHeaders(headersNode);
  if (base === undefined || serviceLabel === undefined || recognized === undefined) {
    return undefined;
  }
  const { authHeaders, ...headers } =
    "authHeaders" in recognized ? recognized : { ...recognized, authHeaders: undefined };
  return {
    fields: {
      base: base.base,
      ...(base.baseConst === undefined ? {} : { baseConst: base.baseConst }),
      serviceLabel,
      ...headers,
    },
    ...(base.constStatement === undefined ? {} : { constStatement: base.constStatement }),
    ...(authHeaders === undefined ? {} : { authHeaders }),
  };
}

/** `const <name> = <factory>(<arg>);` -> the name and the argument, untyped binding only. */
function factoryConst(
  statement: AstNode,
  factory: string,
): { name: string; arg: AstNode } | undefined {
  const decl = constDecl(statement);
  if (decl === undefined || constDeclTypeName(statement) !== undefined) return undefined;
  const args = callTo(decl.init, factory, 1);
  return args?.[0] === undefined ? undefined : { name: decl.name, arg: args[0] };
}

const ENV_READERS = ["optionalEnv", "requiredEnv"] as const;

/**
 * The env-json-api import, naming exactly what the module's clients need, in the emitter's order:
 * the getter, the sender, and the config's type when both share one — then any of the env readers
 * (`ENV_READERS`, in that order), returned for the assembly to check against the accessors.
 */
function jsonApiImport(
  statements: readonly AstNode[],
  read: boolean,
  write: boolean,
  authHeaders: boolean,
): { statement: AstNode; envReaders: string[] } | undefined {
  const imports = statements.filter((s) => importSource(s) === ENV_JSON_API);
  const only = imports[0];
  if (imports.length !== 1 || only === undefined || isTypeOnlyImport(only)) return undefined;
  const expected = [
    ...(read ? [{ name: "createJsonGetter", isType: false }] : []),
    ...(write ? [{ name: "createJsonSender", isType: false }] : []),
    ...(authHeaders ? [{ name: "envAuthHeaders", isType: false }] : []),
    ...(read && write ? [{ name: "JsonApiConfig", isType: true }] : []),
  ];
  const names = importNames(only);
  if (names === undefined || names.length < expected.length) return undefined;
  const same = expected.every(
    (e, i) =>
      names[i]!.imported === e.name && names[i]!.local === e.name && names[i]!.isType === e.isType,
  );
  if (!same) return undefined;
  const readers = names.slice(expected.length);
  const order = ENV_READERS.filter((r) => readers.some((n) => n.imported === r));
  const readersOk =
    readers.length === order.length &&
    readers.every((n, i) => n.imported === order[i] && n.local === n.imported && !n.isType);
  return readersOk ? { statement: only, envReaders: order } : undefined;
}

/** Every `const <name> = <factory>(<arg>)` of one shared-client factory, with its statement. */
function factoryConsts(statements: readonly AstNode[], factory: string) {
  return statements.flatMap((s) => {
    const f = factoryConst(s, factory);
    return f === undefined ? [] : [{ statement: s, ...f }];
  });
}

/**
 * The config literal a client is built from, and the statements read to find it. A lone client
 * carries it inline; a getter and a sender both pass the one config const by name.
 */
function configSource(
  getter: { arg: AstNode | undefined } | undefined,
  sender: { arg: AstNode | undefined } | undefined,
  statements: readonly AstNode[],
): { node: AstNode | undefined; claimed: AstNode[] } | undefined {
  if (getter === undefined || sender === undefined) {
    return { node: (getter ?? sender)?.arg, claimed: [] };
  }
  if (!isIdent(getter.arg, JSON_API_CONFIG) || !isIdent(sender.arg, JSON_API_CONFIG)) {
    return undefined;
  }
  const config = statements.find((s) => constDecl(s)?.name === JSON_API_CONFIG);
  if (config === undefined || constDeclTypeName(config) !== "JsonApiConfig") return undefined;
  return { node: constDecl(config)?.init, claimed: [config] };
}

/**
 * The shared JSON client, in whichever of the three forms above the module writes, with its import.
 * Claims every statement it reads; claims nothing when any part refuses, so the totality rule
 * names what it could not read.
 */
export function recognizeJsonApiHelpers(
  statements: readonly AstNode[],
  claims: ClaimSet,
): RecognizedJsonApiHelpers | undefined {
  const getters = factoryConsts(statements, "createJsonGetter");
  const senders = factoryConsts(statements, "createJsonSender");
  if (getters.length > 1 || senders.length > 1) return undefined;
  const getter = getters[0];
  const sender = senders[0];
  if (getter === undefined && sender === undefined) return undefined;

  const local = getter?.name ?? sender?.name.replace(/Send$/, "");
  if (local === undefined || local === "") return undefined;
  if (sender !== undefined && sender.name !== `${local}Send`) return undefined;

  const read = getter !== undefined;
  const write = sender !== undefined;
  const source = configSource(getter, sender, statements);
  if (source === undefined) return undefined;
  const claimed: AstNode[] = [...source.claimed];
  const configNode = source.node;

  const config = jsonApiConfigFields(configNode, statements);
  if (config === undefined) return undefined;
  const imported = jsonApiImport(statements, read, write, config.authHeaders !== undefined);
  if (imported === undefined) return undefined;

  claimed.push(
    imported.statement,
    ...[getter, sender].flatMap((c) => (c === undefined ? [] : [c.statement])),
  );
  if (config.constStatement !== undefined) claimed.push(config.constStatement);
  claims.claim(claimed, "json-api-helpers");
  return {
    fields: { local, ...config.fields },
    read,
    write,
    envReaders: imported.envReaders,
    ...(config.authHeaders === undefined ? {} : { authHeaders: config.authHeaders }),
  };
}
