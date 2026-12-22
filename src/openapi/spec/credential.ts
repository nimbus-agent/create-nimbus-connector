/** The document's security scheme as one env entry. */

import { type OpenApiDocument, OpenApiSecuritySchemeSchema } from "../schema.ts";
import { type Collected, refuse } from "./collected.ts";
import { ENV_LOCAL } from "./identifiers.ts";

/**
 * The credential variable names, following `src/prompts.ts`'s `${NAME}_TOKEN` convention.
 *
 * These are placeholders in the sense that no document states them — but they deliberately do NOT
 * carry the to-do marker, because the marker's form is prose and an environment variable name
 * cannot hold a colon or a space. A name derived from the connector's own name is both valid and
 * the one a user would have chosen, so it is derived rather than mangled.
 */
const CREDENTIAL_SUFFIX = {
  bearer: "TOKEN",
  basicUser: "USERNAME",
  basicSecret: "PASSWORD",
  apiKey: "API_KEY",
} as const;

/* ------------------------------------------------------------------------------------------ *
 * The credential
 * ------------------------------------------------------------------------------------------ */

/**
 * The auth mode read off a security scheme, WITHOUT the variable names it will be spelled with.
 *
 * Split from the env entry deliberately. The variable names need the connector name, which comes
 * from `info.title`, and a title that slugifies to nothing has no name to build them from — so a
 * `readCredential` that took the prefix could not run at all for such a document, and a document
 * with BOTH a nameless title and no security scheme would report only the first of its two
 * independent faults. Nothing about reading the scheme depends on the name, so nothing here does.
 */
type Credential = {
  readonly auth: "bearer" | "basic" | "headers";
  /** One `CREDENTIAL_SUFFIX` per variable, in the order `EnvSchema` reads them. */
  readonly suffixes: readonly string[];
  readonly headerNames?: readonly string[];
};

/**
 * The one security scheme as an auth mode, or `undefined` once it has been refused.
 *
 * `basic` carries TWO suffixes because an OpenAPI `http`/`basic` security scheme says only "basic
 * auth is used" — it carries no signal for the one-var, literal-`""`-password shape `EnvSchema`
 * also accepts (lever, greenhouse), so a username and a password is the only mapping this reader
 * can infer from the document alone. Refusing a scheme the spec language models natively would
 * be a gap in this mapper rather than a limit of the generator, and that is the test applied to
 * every arm here **with one stated exception**: `auth: "client-credentials"` IS modelled natively,
 * and an oauth2 `clientCredentials` flow is still refused. The reason is not that the mode is
 * missing but that the document is: `EnvSchema` requires `credentialsIn`, and `securitySchemes`
 * carries the `tokenUrl` and nothing about where the secret goes. That arm's message says so
 * rather than naming the type and stopping.
 */
export function readCredential(doc: OpenApiDocument, c: Collected): Credential | undefined {
  const declared = Object.entries(doc.components?.securitySchemes ?? {});
  if (declared.length === 0) {
    return refuse(
      c,
      "no-security-scheme",
      'this document declares no "components.securitySchemes", so it does not say how the API is ' +
        "authenticated. A connector with no credential would send anonymous requests to an API " +
        "that may well reject them, so the credential is read rather than assumed.",
    );
  }
  if (declared.length > 1) {
    return refuse(
      c,
      "multiple-security-schemes",
      `this document declares ${declared.length} security schemes ` +
        `(${declared.map(([n]) => n).join(", ")}). A connector carries one credential, and this ` +
        "reader does not read the document's `security` requirements to choose between them.",
    );
  }

  const [schemeName, raw] = declared[0] as [string, unknown];
  const parsed = OpenApiSecuritySchemeSchema.safeParse(raw);
  if (!parsed.success) {
    return refuse(
      c,
      "security-scheme-shape",
      `security scheme "${schemeName}" is not a security scheme object ` +
        `(${parsed.error.issues.map((i) => i.message).join("; ")}).`,
    );
  }
  const scheme = parsed.data;
  const where = `security scheme "${schemeName}"`;

  if (scheme.type === "http") return readHttpCredential(scheme, where, c);
  if (scheme.type === "apiKey") return readApiKeyCredential(scheme, where, c);
  return refuse(
    c,
    "security-scheme",
    `${where} is type "${scheme.type}", which has no env auth mode in the spec language. ` +
      (scheme.type === "oauth2"
        ? 'Even a clientCredentials flow, whose tokenUrl the document does carry, needs a "credentialsIn" — ' +
          "whether the client secret is sent as a Basic header or in the body — and " +
          "securitySchemes does not state it, so the entry could not be completed."
        : 'The spec language offers "bearer", "basic" and "headers"; write the env entry by hand.'),
  );
}

type SecurityScheme = { type: string; scheme?: string; in?: string; name?: string };

/**
 * `scheme` is lower-cased before it is matched: RFC 7235 defines an authentication scheme name as
 * case-insensitive, and real documents write both `bearer` and `Bearer`. Matching the raw text
 * would refuse a document that is correct.
 */
function readHttpCredential(
  scheme: SecurityScheme,
  where: string,
  c: Collected,
): Credential | undefined {
  if (scheme.scheme === undefined) {
    return refuse(
      c,
      "security-scheme-shape",
      `${where} is type "http" but names no "scheme", so which HTTP authentication scheme it ` +
        "means is unknown.",
    );
  }
  const named = scheme.scheme.toLowerCase();
  if (named === "bearer") {
    return { auth: "bearer", suffixes: [CREDENTIAL_SUFFIX.bearer] };
  }
  if (named === "basic") {
    return {
      auth: "basic",
      suffixes: [CREDENTIAL_SUFFIX.basicUser, CREDENTIAL_SUFFIX.basicSecret],
    };
  }
  return refuse(
    c,
    "security-scheme",
    `${where} is type "http" with scheme "${scheme.scheme}". The spec language's env auth modes ` +
      'cover "bearer" and "basic"; anything else is a header this generator does not build.',
  );
}

function readApiKeyCredential(
  scheme: SecurityScheme,
  where: string,
  c: Collected,
): Credential | undefined {
  if (scheme.in !== "header") {
    return refuse(
      c,
      "security-scheme",
      `${where} is an apiKey in: ${JSON.stringify(scheme.in ?? "(unstated)")}. A generated fetch ` +
        "helper puts the credential in a header and nowhere else — a key on the query string or " +
        "in a cookie is a different request, not a different spelling of this one.",
    );
  }
  if (scheme.name === undefined) {
    return refuse(
      c,
      "security-scheme-shape",
      `${where} is an apiKey in the header but names no "name", so the header it sets is unknown.`,
    );
  }
  return { auth: "headers", suffixes: [CREDENTIAL_SUFFIX.apiKey], headerNames: [scheme.name] };
}

/**
 * The `EnvSchema` entry itself, once both halves are in hand.
 *
 * `headerNames` is omitted rather than set to `undefined` on the modes that have none, and the
 * honest statement of why is narrow: **nothing rejects the other spelling.** `EnvSchema` declares
 * the field `.optional()`, so zod accepts an explicit `undefined`, and `JSON.stringify` drops the
 * key on the way to the printed spec either way. What the omission buys is that the object's own
 * key set is the one a hand-written spec would carry — which is only checkable by a strict
 * comparison, so `test/openapi/spec.test.ts` uses `toStrictEqual` on all three env entries rather
 * than leaving this as a claim with no gate.
 */
export function envEntry(credential: Credential, prefix: string): Record<string, unknown> {
  return {
    vars: credential.suffixes.map((suffix) => `${prefix}_${suffix}`),
    local: ENV_LOCAL,
    auth: credential.auth,
    ...(credential.headerNames === undefined ? {} : { headerNames: credential.headerNames }),
  };
}
