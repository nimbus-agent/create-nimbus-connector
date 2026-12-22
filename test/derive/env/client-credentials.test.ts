/** Reading back the `auth: client-credentials` token exchange, and refusing a corrupted one. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import type { EnvEntry } from "../../../src/derive/server/env.ts";
import { renderEnvAccessor } from "../../../src/emit/server/env.ts";
import { EnvSchema } from "../../../src/spec.ts";
import { OPTIONAL, REQUIRED, run } from "./run-recognize-env.ts";

beforeAll(async () => {
  await initParser();
});

/**
 * `auth: "client-credentials"` — the-honest-histogram's task 8, and the largest single construct
 * in this emitter: FOUR module-scope statements (`let cachedToken`, `let tokenExpiresAt`,
 * `async function token()`, `async function <local>()`) claimed as ONE entry, the way the
 * split-bearer PAIR already is.
 *
 * The source under test is `renderEnvAccessor`'s own output rather than text copied into this
 * file, so a change to `renderClientCredentials` that this recognizer does not follow fails here
 * instead of silently testing a shape the emitter stopped writing. Every corruption below is
 * guarded with `expect(corrupted).not.toBe(pristine)` for the same reason.
 *
 * Only SIX of the ~30 lines those two functions emit carry a spec field (the two reads, the
 * guard's own var names, the token URL, the `scope` line, the credential placement, and the
 * wrapper's name). Everything else is a constant, and a module differing in one of them derives a
 * spec that regenerates different bytes while the totality rule stays silent — the statement WAS
 * claimed. Hence a refusal case per constant.
 */
const CC_SPEC = {
  vars: ["ZZWRITE_CLIENT_ID", "ZZWRITE_CLIENT_SECRET"],
  local: "authHeaders",
  bindings: ["id", "secret"],
  auth: "client-credentials",
  tokenUrl: "https://api.zzwrite.test/oauth/token",
  scope: "items:readwrite",
  credentialsIn: "basic",
};

/** `renderEnvAccessor`'s own text for `CC_SPEC`, with fields replaced. */
function emitClientCredentials(overrides: Record<string, unknown> = {}): string {
  return renderEnvAccessor(EnvSchema.parse({ ...CC_SPEC, ...overrides }), "ZZ Write");
}

const CLIENT_CREDENTIALS = emitClientCredentials();

/**
 * The three comment lines `renderTokenFunction` writes above `const ttl`, verbatim — the ONLY
 * comment any emitter in src/emit/ puts into src/server.ts, and therefore the only one a claimed
 * module can contain. A claim is a byte range, so an unpinned comment is claimed with the
 * statements around it and vanishes on re-emission: `ok: true` for a module the spec provably
 * cannot regenerate, invisible to the since-retired `diff:golden` and to the round trip alike (both
 * emit it going in and coming out).
 */
const TTL_COMMENT = [
  "  // Renew a little early so a token cannot expire mid-flight between this check and the",
  "  // request that uses it. The skew is halved for short-lived tokens, which would",
  "  // otherwise be treated as already expired and re-exchanged on every call.",
].join("\n");

/** What `CLIENT_CREDENTIALS` must derive back to — `CC_SPEC` plus the schema defaults. */
const CC_ENTRY = {
  vars: ["ZZWRITE_CLIENT_ID", "ZZWRITE_CLIENT_SECRET"],
  local: "authHeaders",
  bindings: ["id", "secret"],
  // `needsGuard` is true for any entry with `auth`, whatever `required` says, so the two values
  // regenerate identical bytes — the schema default is recorded, exactly as buildAuthEntry does.
  required: false,
  auth: "client-credentials",
  tokenUrl: "https://api.zzwrite.test/oauth/token",
  scope: "items:readwrite",
  credentialsIn: "basic",
} satisfies EnvEntry;

describe("recognizeEnv: auth: client-credentials", () => {
  it("recovers one entry from four statements, claiming all four (credentialsIn: basic)", () => {
    const { entries, unclaimed, tokenServiceLabels } = run(CLIENT_CREDENTIALS);
    expect(entries).toEqual([CC_ENTRY]);
    expect(unclaimed).toEqual([]);
    // The label is EVIDENCE, not a field of any entry: spec.serviceLabel is recovered from the
    // fetch helper, and deriveSpec holds the two against each other.
    expect(tokenServiceLabels).toEqual(["ZZ Write"]);
  });

  it("recovers credentialsIn: body from the two body.set lines and the header object that loses its Authorization entry", () => {
    const source = emitClientCredentials({ credentialsIn: "body" });
    expect(source).not.toBe(CLIENT_CREDENTIALS);
    expect(run(source).entries).toEqual([{ ...CC_ENTRY, credentialsIn: "body" as const }]);
  });

  it('omits scope when no body.set("scope", …) line exists', () => {
    const source = emitClientCredentials({ scope: undefined });
    expect(source).not.toBe(CLIENT_CREDENTIALS);
    const { scope, ...withoutScope } = CC_ENTRY;
    expect(scope).toBe("items:readwrite");
    expect(run(source).entries).toEqual([withoutScope]);
  });

  it("recovers the camel-cased default bindings when the spec declares none", () => {
    const source = emitClientCredentials({ bindings: undefined });
    expect(source).not.toBe(CLIENT_CREDENTIALS);
    expect(run(source).entries).toEqual([
      { ...CC_ENTRY, bindings: ["zzwriteClientId", "zzwriteClientSecret"] },
    ]);
  });

  it("recovers the defaulted read form, which suppresses the guard entirely", () => {
    // guardLines writes nothing once a `default` is present, whatever `required`/`auth` say —
    // so the group is one statement shorter, and the recognizer must not demand the guard.
    const source = emitClientCredentials({ default: "unset" });
    expect(source).not.toBe(CLIENT_CREDENTIALS);
    expect(run(source).entries).toEqual([{ ...CC_ENTRY, default: "unset" }]);
  });

  it('keeps the QUOTED "Content-Type" key, the one mixed-spelling literal any emitter writes', () => {
    // `renderTokenFunction`'s headerLines write `"Content-Type"` quoted beside a bare `Accept`
    // and `Authorization` — the emitter's rule (quote iff the name is not a valid identifier)
    // applied to three hardcoded names. So the pin here is `quoteMinimalProps`, and the
    // `bareKey === true` rule that is right for every other fixed-key literal in this file would
    // refuse the emitter's own output. This test is what fails if a later sweep "simplifies"
    // matchTokenHeaders onto bareKeyedProps.
    expect(CLIENT_CREDENTIALS).toContain('"Content-Type": "application/x-www-form-urlencoded"');
    expect(CLIENT_CREDENTIALS).not.toContain("Content-Type:");
    expect(run(CLIENT_CREDENTIALS).entries).toEqual([CC_ENTRY]);
  });

  it("sorts the group by its FIRST statement's position, not the wrapper's", () => {
    // recognizeEnv re-sorts into declaration order by index, and that order is what
    // renderEnvAccessors regenerates the module's byte order from. A four-statement group keyed
    // on its wrapper (the LAST statement) would sort behind an accessor declared between the
    // `let cachedToken` line and it.
    const source = [OPTIONAL, "", CLIENT_CREDENTIALS, "", REQUIRED].join("\n\n");
    const { entries, unclaimed } = run(source);
    expect(entries.map((e) => e.local)).toEqual(["region", "authHeaders", "apiKey"]);
    expect(unclaimed).toEqual([]);
  });
});

/**
 * Each corruption changes ONE of the constants `renderTokenFunction`/`renderClientCredentials`
 * write, and each must leave all four statements unclaimed. The assertions are identical in every
 * row — no entry, nothing claimed — so only the source and its rationale differ.
 */
const REFUSED_CLIENT_CREDENTIALS: [string, string][] = [
  [
    "cachedToken initialized to something other than null — the cache check compares against null",
    CLIENT_CREDENTIALS.replace(
      "let cachedToken: string | null = null;",
      'let cachedToken: string | null = "";',
    ),
  ],
  [
    "cachedToken annotated something other than `string | null`, which typechecks and is bytes the emitter never writes",
    CLIENT_CREDENTIALS.replace(
      "let cachedToken: string | null = null;",
      "let cachedToken: null | string = null;",
    ),
  ],
  [
    "tokenExpiresAt initialized to something other than 0",
    CLIENT_CREDENTIALS.replace("let tokenExpiresAt = 0;", "let tokenExpiresAt = 1;"),
  ],
  [
    "tokenExpiresAt given an annotation — renderTokenFunction writes it bare, and `: number` re-emits differently",
    CLIENT_CREDENTIALS.replace("let tokenExpiresAt = 0;", "let tokenExpiresAt: number = 0;"),
  ],
  [
    "a skew constant other than 60 — the derived spec carries no field for it, so this re-emits 60",
    CLIENT_CREDENTIALS.replace("Math.min(60,", "Math.min(30,"),
  ],
  [
    "a halving divisor other than 2, the other half of the same arithmetic",
    CLIENT_CREDENTIALS.replace("parsed.expires_in / 2", "parsed.expires_in / 3"),
  ],
  [
    "a TTL unit other than 1000 — seconds is what expires_in is measured in",
    CLIENT_CREDENTIALS.replace("Date.now() + ttl * 1000", "Date.now() + ttl * 60000"),
  ],
  [
    'a body.set("scope", …) naming a non-literal — `scope` is JSON.stringify\'d into the emitted text',
    CLIENT_CREDENTIALS.replace(
      'body.set("scope", "items:readwrite");',
      "body.set(\"scope\", process.env['SCOPE']);",
    ),
  ],
  [
    'credentialsIn: "basic" with the client_id/client_secret body lines ALSO present — renderTokenFunction\'s if/else writes one or the other, never both',
    CLIENT_CREDENTIALS.replace(
      'body.set("scope", "items:readwrite");',
      [
        'body.set("scope", "items:readwrite");',
        '  body.set("client_id", id);',
        '  body.set("client_secret", secret);',
      ].join("\n"),
    ),
  ],
  [
    "neither credential placement — no Authorization header and no body lines, a shape no credentialsIn value produces",
    CLIENT_CREDENTIALS.replace("      Authorization: encodeBasicAuthHeader(id, secret),\n", ""),
  ],
  [
    "a token endpoint that is not a string literal — `tokenUrl` is JSON.stringify'd into the fetch call",
    CLIENT_CREDENTIALS.replace(
      'await fetch("https://api.zzwrite.test/oauth/token", {',
      "await fetch(tokenEndpoint(), {",
    ),
  ],
  [
    "a response-body slice other than 400 characters",
    CLIENT_CREDENTIALS.replace("text.slice(0, 400)", "text.slice(0, 200)"),
  ],
  [
    "two error messages naming DIFFERENT services — one serviceLabel writes both",
    CLIENT_CREDENTIALS.replace(
      '"ZZ Write token response missing access_token"',
      '"Other Service token response missing access_token"',
    ),
  ],
  [
    "a JSON.parse cast that does not declare expires_in — the ttl arithmetic below reads it",
    CLIENT_CREDENTIALS.replace(
      "as { access_token?: unknown; expires_in?: unknown }",
      "as { access_token?: unknown }",
    ),
  ],
  [
    "a cache check that treats an already-expired token as fresh (`<=` for `<`)",
    CLIENT_CREDENTIALS.replace("Date.now() < tokenExpiresAt", "Date.now() <= tokenExpiresAt"),
  ],
  [
    "an unbounded-TTL fallback other than Number.POSITIVE_INFINITY",
    CLIENT_CREDENTIALS.replace("Number.POSITIVE_INFINITY", "Number.MAX_SAFE_INTEGER"),
  ],
  [
    "an empty-token check that accepts the empty string",
    CLIENT_CREDENTIALS.replace(' || parsed.access_token === ""', ""),
  ],
  [
    "an extra statement inside the token function — the claim covers its whole byte range, so anything the walk does not account for rides along",
    CLIENT_CREDENTIALS.replace(
      "  return cachedToken;\n}",
      "  logIt(cachedToken);\n  return cachedToken;\n}",
    ),
  ],
  [
    "a wrapper whose Authorization value is not exactly `Bearer ${await token()}`",
    CLIENT_CREDENTIALS.replace(
      "Authorization: `Bearer ${await token()}`",
      "Authorization: `Token ${await token()}`",
    ),
  ],
  [
    "a wrapper that calls token() WITHOUT awaiting it — token() is async, and the un-awaited form re-emits with the await",
    CLIENT_CREDENTIALS.replace("${await token()}", "${token()}"),
  ],
  [
    "a wrapper calling a function other than token()",
    CLIENT_CREDENTIALS.replace("await token()", "await otherToken()"),
  ],
  [
    // The client-credentials half of the finding the "Record's type arguments" describe above
    // covers for the other three matchers. This one is nested a level deeper —
    // `renderClientCredentials` writes `Promise<Record<string, string>>` — so the outer
    // `Promise` argument was already pinned and only the inner instantiation was not.
    "a wrapper returning Promise<Record<string, number>> — renderClientCredentials writes Promise<Record<string, string>>",
    CLIENT_CREDENTIALS.replace(
      "Promise<Record<string, string>>",
      "Promise<Record<string, number>>",
    ),
  ],
  [
    "a wrapper returning a bare Promise<Record> — the arity case, which `typeArguments` reports as absent rather than empty",
    CLIENT_CREDENTIALS.replace("Promise<Record<string, string>>", "Promise<Record>"),
  ],

  // --- The emitted comment. renderTokenFunction is the only emitter that writes one into
  // src/server.ts, so nothing in this deriver looked for one until this construct existed.
  [
    "a STRIPPED comment above `const ttl` — the module re-emits with it, so `ok: true` here would be a spec that provably cannot regenerate the input",
    CLIENT_CREDENTIALS.replace(`${TTL_COMMENT}\n`, ""),
  ],
  [
    "an ALTERED comment above `const ttl` — presence alone (hasLeadingComment) would accept this and silently restore the original wording",
    CLIENT_CREDENTIALS.replace("Renew a little early", "Refresh a little early"),
  ],
  [
    "a comment block one line SHORTER than the emitted one — the length check, not just the per-line comparison",
    CLIENT_CREDENTIALS.replace(
      "  // otherwise be treated as already expired and re-exchanged on every call.\n",
      "",
    ),
  ],
  [
    "a comment above a statement the emitter writes none above — the claim covers the whole function, so this vanishes on re-emission exactly as a stripped one does",
    CLIENT_CREDENTIALS.replace(
      "  const text = await res.text();",
      "  // fetched above\n  const text = await res.text();",
    ),
  ],
  [
    "a comment inside the wrapper, which renderClientCredentials writes bare",
    CLIENT_CREDENTIALS.replace(
      "  return { Authorization:",
      "  // build the header\n  return { Authorization:",
    ),
  ],
  [
    "a comment above one of the two module-scope `let` bindings",
    CLIENT_CREDENTIALS.replace(
      "let tokenExpiresAt = 0;",
      "// epoch millis\nlet tokenExpiresAt = 0;",
    ),
  ],

  // --- Key SPELLING. Every key below is one `renderTokenFunction`/`renderClientCredentials`
  // hardcodes, so the quoted form recovers the identical fields and re-emits the bare one:
  // different bytes, an unchanged `EnvEntry`, and no gate that can see it. The `"Content-Type"`
  // key is deliberately absent — it is the one key here the emitter DOES quote, and the positive
  // test above pins it staying that way.
  [
    "a quoted `grant_type` in the URLSearchParams literal",
    CLIENT_CREDENTIALS.replace("{ grant_type:", '{ "grant_type":'),
  ],
  [
    "a quoted `method` in the token fetch's options object",
    CLIENT_CREDENTIALS.replace('    method: "POST",', '    "method": "POST",'),
  ],
  [
    "a quoted `headers` in the token fetch's options object",
    CLIENT_CREDENTIALS.replace("    headers: {", '    "headers": {'),
  ],
  [
    "a quoted `body` in the token fetch's options object",
    CLIENT_CREDENTIALS.replace("    body: body.toString(),", '    "body": body.toString(),'),
  ],
  [
    "a quoted `Accept` inside the token fetch's headers object, beside the correctly-quoted Content-Type",
    CLIENT_CREDENTIALS.replace(
      '      Accept: "application/json",',
      '      "Accept": "application/json",',
    ),
  ],
  [
    "a quoted `Authorization` inside the token fetch's headers object (the credentialsIn: basic entry)",
    CLIENT_CREDENTIALS.replace(
      "      Authorization: encodeBasicAuthHeader(",
      '      "Authorization": encodeBasicAuthHeader(',
    ),
  ],
  [
    "a quoted `Authorization` in the async wrapper's returned header object",
    CLIENT_CREDENTIALS.replace("  return { Authorization:", '  return { "Authorization":'),
  ],
  [
    "a quoted `Accept` in the async wrapper's returned header object",
    CLIENT_CREDENTIALS.replace(
      '`, Accept: "application/json" };',
      '`, "Accept": "application/json" };',
    ),
  ],
];

describe("recognizeEnv: auth: client-credentials refusals", () => {
  for (const [reason, corrupted] of REFUSED_CLIENT_CREDENTIALS) {
    it(`refuses ${reason}`, () => {
      expect(corrupted).not.toBe(CLIENT_CREDENTIALS);
      const { entries, unclaimed, tokenServiceLabels } = run(corrupted);
      expect(entries).toEqual([]);
      expect(tokenServiceLabels).toEqual([]);
      // All four statements stay unclaimed — including the WRAPPER, which is what stops the
      // plain-accessor pass from picking it up as an env entry the module never declared. That
      // guard is recognizeOne's async/return-type pin (task 1); this is what stops a later
      // change from removing it silently.
      expect(unclaimed).toHaveLength(4);
    });
  }
});
