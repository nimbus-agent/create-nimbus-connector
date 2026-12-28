/** One entry of `env`: a credential or setting, its accessor and its auth mode. */

import { z } from "zod";
import { identifierField } from "./identifiers.ts";
import { rawSplicedString } from "./raw-splice.ts";

export const EnvSchema = z
  .strictObject({
    vars: z.array(z.string().min(1)).min(1),
    /** Accessor function name. */
    local: identifierField(),
    /**
     * Internal variable name per var. Cosmetic; defaults to camelCase(var).
     *
     * An identifier for the same reason `local` is, and it was not one: `readLines`
     * (src/emit/server/env.ts) emits `const <binding> = process.env[…]?.trim();`, so a binding
     * of `t = ((): string => { … })(); const junk` emits a second declaration whose initializer
     * runs on every call to the accessor.
     */
    bindings: z.array(identifierField()).optional(),
    required: z.boolean().default(false),
    default: z.string().optional(),
    /**
     * How a trailing slash is stripped from a user-supplied base URL. The corpus splits 13
     * to 3 in favour of the helper — `"trimTrailingSlashFn"` emits the shared
     * `function trimTrailingSlash(s: string): string` once and calls it (airflow, argocd,
     * databricks, dbt, zendesk and 8 more), `"stripTrailingSlash"` inlines
     * `.replace(/\/$/, "")` (fastmail, grafana, sentry). Both are kept because the minority
     * form is byte-locked by the grafana and sentry fixtures, not because the split is
     * close. Byte-identical helper text in all 13, so it is a constant here rather than a
     * template.
     */
    transform: z.enum(["stripTrailingSlash", "trimTrailingSlashFn"]).optional(),
    /**
     * Text placed either side of the accessor's value, spliced RAW into `wrapped()`'s template
     * literal (src/emit/server/env.ts) — and, for `auth: "basic"`, into the username ARGUMENT
     * of `encodeBasicAuthHeader`, which is an expression position with no `return` in front of
     * it. Reproduced before this guard existed: a `prefix` of
     * `${(() => { globalThis.__PWNED__ = "yes"; return ""; })()}` on zendesk's basic entry
     * emitted that IIFE into the Authorization header built for every request. Both fields take
     * no interpolation of their own — no emitter rewrites a reference in either.
     */
    prefix: rawSplicedString(
      "env[].prefix",
      "the env accessor's value template, and the username argument to encodeBasicAuthHeader",
      undefined,
      true,
    ).optional(),
    suffix: rawSplicedString(
      "env[].suffix",
      "the env accessor's value template, and the username argument to encodeBasicAuthHeader",
      undefined,
      true,
    ).optional(),
    auth: z.enum(["bearer", "basic", "headers", "client-credentials"]).optional(),
    /** Header name per var, required when auth === "headers". */
    headerNames: z.array(z.string().min(1)).optional(),
    /**
     * Split a single-var auth accessor in two: a `(): string` accessor named by this field,
     * which reads and guards the variable, and `local`, reduced to a wrapper built from
     * whichever `auth` mode the entry declares — `function apiToken(): string` plus, for
     * `auth: "bearer"`, `function authHeader(): Record<string, string>` returning
     * `` `Bearer ${apiToken()}` ``. Omitted keeps the single fused accessor, which is what
     * newrelic/datadog/grafana/sentry emit. Requires exactly one "vars" entry and an "auth"
     * mode — see the refine below.
     *
     * **12** corpus connectors are byte-reproducible by this field's `auth: "bearer"` form.
     * The membership rule is narrower than "splits the accessor in two", and the difference
     * matters — see renderSplitAccessor in src/emit/server/env.ts, which states the criterion
     * and lists them. That count predates this field reaching `auth: "basic"` (one var, a
     * literal `""` password — lever, greenhouse) and `auth: "headers"`; it does not cover
     * those two, and recounting against them is a separate exercise from this change.
     */
    tokenLocal: identifierField().optional(),
    /**
     * The Authorization scheme word, replacing the literal `Bearer`. Omitted means `Bearer`.
     *
     * The separating space is the EMITTER's, not part of this value: every corpus alternate is
     * one word plus one space — `Token ` (dbt, flagsmith, readwise), `token ` (snyk), `Bot `
     * (discord) — so a field carrying the space could express a spacing nothing writes, and the
     * deriver would have an open string to invert instead of one quasi shape.
     *
     * The character class is the security guard, and it is deliberately an ALLOWLIST rather
     * than `rawSplicedString`'s denylist. This value is spliced into a template literal, which
     * is exactly where `env[].prefix` admitted an executable IIFE into the Authorization header
     * of every request. A denylist enumerates the sequences that are known to be dangerous; this
     * makes every one of them unrepresentable. `test/raw-splice.test.ts` probes through
     * `parseSpec`, so a field guarded this way is correctly absent from its census — see that
     * file's own docstring on identifier-guarded fields.
     */
    authScheme: z
      .string()
      .regex(
        /^[A-Za-z][A-Za-z0-9-]*$/,
        'must be a single scheme word — letters, digits and hyphens, starting with a letter. The separating space is the emitter\'s, so write "Token", not "Token "',
      )
      .optional(),
    /**
     * Token endpoint, required when auth === "client-credentials".
     *
     * `z.url()` rather than the deprecated `z.string().url()`: in zod 4 the string-method
     * form is a deprecated alias for exactly this, same acceptance set and same
     * `invalid_format`/`format: "url"` issue, so the swap is a rename only.
     */
    tokenUrl: z.url().optional(),
    scope: z.string().min(1).optional(),
    /** ramp sends Basic; powerbi, looker and teams put client_secret in the body. */
    credentialsIn: z.enum(["basic", "body"]).optional(),
    /**
     * Static, literal-valued headers emitted between the auth entry and the trailing `Accept`,
     * which is where all three corpus instances put them: intercom's `"Intercom-Version"`,
     * snowflake's `"Content-Type"`, zotero's `"Zotero-API-Version"`.
     *
     * The key rule buys two things, both silent if skipped. A key colliding case-insensitively
     * with another header is not a duplicate object key — `{ accept, Accept }` compiles, lints
     * and passes every byte gate; the damage is that `fetch` builds a `Headers` from it, which
     * normalizes field names, and the two combine into one header carrying both values. And a
     * leading letter is required because JS hoists INTEGER-LIKE keys to the front of an object
     * in numeric order, so a key of "1" would emit ahead of Authorization wherever the spec put
     * it. Values reach the emitter through JSON.stringify and are not a raw splice.
     */
    extraHeaders: z
      .record(
        z
          .string()
          .regex(
            /^[A-Za-z][A-Za-z0-9-]*$/,
            "a header name must start with a letter and contain only letters, digits and hyphens",
          ),
        z.string(),
      )
      .optional(),
  })
  .refine((e) => !(e.required && e.default !== undefined), {
    message:
      'env entry cannot declare both "default" and "required" — a defaulted value is never empty',
  })
  /*
   * The one entry shape with no way to emit correct code: no `auth`, no `default`, and
   * `required` left at its schema default of `false`. `guardLines` (src/emit/server/env.ts)
   * emits nothing for it, so the accessor returns `process.env[…]?.trim()` — `string |
   * undefined` — out of a function `renderEnvAccessor` declares as `(): string`. It is the
   * shape an author gets by omitting fields, and no fixture has it, so no gate saw it.
   *
   * REFUSED rather than emitted differently, and that is the measured choice. All six shapes
   * that reach this branch were compiled under Nimbus's own compilerOptions, and each of the two
   * emitter fixes closes some of them and leaves the rest:
   *
   *   bare                   TS2322   return type `string`, expression `string | undefined`
   *   transform: strip…      TS18048  `zzUrl.replace(…)` on a possibly-undefined binding
   *   transform: trim…Fn     TS2345   `trimTrailingSlash(zzUrl)`
   *   prefix / suffix / both CLEAN, and wrong at runtime — the value lands in a template
   *                          literal, so the accessor returns the LITERAL TEXT "undefined" and
   *                          the fetch helper requests `https://undefined/…`
   *
   * Widening the return type to `string | undefined` fixes only the first row: the two
   * `transform` rows fail INSIDE the body, where the return type is not what is being checked,
   * and it turns the three clean rows into `string | undefined` at every `${env.X}` call site,
   * which is the same silent interpolation one level out. Coalescing the body (`?? ""`) does
   * typecheck all six, at the price of converting three loud failures into an empty URL
   * authority. Refusing costs no emitted byte at all — this rule touches no emitter — and it is
   * the only option that leaves nothing behind that compiles and is wrong.
   *
   * An optional variable is still expressible, and the message names the two spellings: give it
   * a `default`, which suppresses the guard and makes the binding `string`.
   */
  .refine((e) => e.auth !== undefined || e.default !== undefined || e.required, {
    message:
      'an env entry with no "auth" and no "default" must set "required": true — with no guard ' +
      "to narrow it, its accessor returns process.env[…]?.trim() unchanged, which is " +
      "`string | undefined`, from a function the emitter declares as `(): string`. The " +
      "generated package then fails its own typecheck (TS2322, or TS18048/TS2345 when " +
      '"transform" is set) — or, with "prefix"/"suffix", where the value is spliced into a ' +
      'template literal, it typechecks and returns the text "undefined" at runtime. Set ' +
      '"required": true, or give the variable a "default".',
  })
  .refine((e) => e.bindings === undefined || e.bindings.length === e.vars.length, {
    message: '"bindings" must have exactly one entry per "vars" entry',
  })
  // Within ONE entry, not across entries: `readLines` emits `const <binding> = …` once per var
  // into a single accessor body, so two vars sharing a binding emit two `const`s of that name in
  // one block — the generator failing against its own output instead of with a named spec error.
  // Two DIFFERENT entries may share a binding freely; each is a separate function scope, and
  // several fixtures do (bindings: ["t"] appears in twelve of them).
  .refine((e) => e.bindings === undefined || new Set(e.bindings).size === e.bindings.length, {
    message:
      '"bindings" repeats a name — each var in one entry is read into its own const in the ' +
      "same accessor body, so two vars cannot share one",
  })
  .refine((e) => e.auth !== "headers" || e.headerNames?.length === e.vars.length, {
    message: '"headerNames" must have one entry per "vars" entry when auth is "headers"',
  })
  // "basic" is the exception, and only for prefix/suffix: those decorate the USERNAME
  // passed to encodeBasicAuthHeader (zendesk's `${email}/token`), a position the wrapper
  // does not replace. `transform` has no such position and stays rejected for every mode.
  .refine(
    (e) =>
      e.auth === undefined ||
      (e.transform === undefined &&
        (e.auth === "basic" || (e.prefix === undefined && e.suffix === undefined))),
    {
      message:
        'an entry with "auth" cannot also declare "transform", "prefix" or "suffix" — the auth wrapper replaces the returned value (auth: "basic" may declare "prefix"/"suffix", which decorate the username)',
    },
  )
  .refine(
    (e) =>
      e.vars.length === 1 ||
      e.auth === "basic" ||
      e.auth === "headers" ||
      e.auth === "client-credentials",
    {
      message:
        'only an entry with auth: "basic", auth: "headers" or auth: "client-credentials" may declare multiple "vars"',
    },
  )
  .refine((e) => e.auth !== "basic" || e.vars.length === 1 || e.vars.length === 2, {
    message:
      'auth: "basic" takes one or two "vars" — two are a username and a password; one is a ' +
      'credential passed as the username with a literal "" password, which is what lever and ' +
      "greenhouse write",
  })
  .refine((e) => e.auth !== "client-credentials" || e.vars.length === 2, {
    message: 'auth: "client-credentials" requires exactly two "vars" — a client id and a secret',
  })
  .refine((e) => e.auth !== "client-credentials" || e.tokenUrl !== undefined, {
    message: '"tokenUrl" is required when auth is "client-credentials"',
  })
  .refine((e) => e.auth !== "client-credentials" || e.credentialsIn !== undefined, {
    message: '"credentialsIn" is required when auth is "client-credentials"',
  })
  .refine((e) => e.tokenUrl === undefined || e.auth === "client-credentials", {
    message: '"tokenUrl" is only valid when auth is "client-credentials"',
  })
  .refine((e) => e.scope === undefined || e.auth === "client-credentials", {
    message: '"scope" is only valid when auth is "client-credentials"',
  })
  .refine((e) => e.credentialsIn === undefined || e.auth === "client-credentials", {
    message: '"credentialsIn" is only valid when auth is "client-credentials"',
  })
  // One sentence with no exceptions: tokenLocal splits the READ into its own accessor, and the
  // wrapper is then built from whatever auth mode the entry declares. Two-var basic and
  // client-credentials are excluded by the var count rather than by a named list, so a future
  // mode needs no edit here. `required` alone is not enough — without an auth mode there is no
  // wrapper for the reader to feed, and `local` would be emitted as a plain `(): string`.
  .refine((e) => e.tokenLocal === undefined || (e.vars.length === 1 && e.auth !== undefined), {
    message:
      '"tokenLocal" requires a single "vars" entry and an "auth" mode — it names the reader the ' +
      "header wrapper calls, and an entry with no auth emits no wrapper",
  })
  .refine((e) => e.tokenLocal === undefined || e.tokenLocal !== e.local, {
    message:
      '"tokenLocal" must differ from "local" — the two name two functions declared in the ' +
      "same module",
  })
  // `auth: "basic"` is the one mode whose prefix/suffix refine above stays enabled with
  // `tokenLocal` set (that refine's exception is unconditional on `auth === "basic"`, with no
  // check against `tokenLocal`) — so without this rule, a spec could ask the split wrapper to
  // pass `encodeBasicAuthHeader` a DECORATED call: `` encodeBasicAuthHeader(`${prefix}${apiKey()}`, "") ``.
  // No recognizer reads a decorated call — `matchSplitWrapperShape`'s basic arm only ever
  // matches a BARE call to the reader, the one shape `authProps`/`wrapped()` produce when no
  // affix is set — so accepting this would emit a package the deriver silently misreads: the
  // reader recovers as a plain accessor, the wrapper stays unclaimed, and `tokenLocal`/`auth`/
  // `prefix` all vanish rather than round-tripping. Refused instead, at zero cost: no corpus
  // connector needs the decorated split form (lever/greenhouse write the bare call; zendesk's
  // decorated username is fused two-var, never split), so there is no shape here to preserve.
  .refine((e) => e.tokenLocal === undefined || (e.prefix === undefined && e.suffix === undefined), {
    message:
      '"tokenLocal" cannot be combined with "prefix" or "suffix" — decorate the credential in ' +
      'a fused accessor (drop "tokenLocal") instead, since no recognizer reads a decorated ' +
      "split reader call back out of the emitted wrapper",
  })
  .refine((e) => e.authScheme === undefined || e.auth === "bearer", {
    message:
      '"authScheme" is only valid when auth is "bearer" — it names the scheme word in the ' +
      "Authorization value, and no other auth mode emits one",
  })
  // A second spelling of the omitted form is the defect ROADMAP-DECLINED's `tags: true` note
  // records: two inputs, one output, and the shorter one gets trusted without being checked.
  // It also keeps the deriver total — recovering "Bearer " omits the field, and no other legal
  // input produces those bytes.
  .refine((e) => e.authScheme !== "Bearer", {
    message:
      '"authScheme": "Bearer" is the default — omit it. Two spellings of one emitted value is ' +
      "what this rule exists to prevent",
  })
  .refine((e) => e.extraHeaders === undefined || e.auth !== "client-credentials", {
    message:
      '"extraHeaders" is not valid with auth: "client-credentials" — its wrapper is a separate ' +
      "async function with no corpus variance in its header object",
  })
  // A POSITIVE allowlist, not merely "not client-credentials": the client-credentials refine
  // above catches that one auth mode by name (a message worth keeping distinct — it explains
  // WHY, via the token wrapper being a separate function), but it says nothing about `auth`
  // being ABSENT. With no `auth`, `renderEnvAccessor` (src/emit/server/env.ts) dispatches to the
  // plain `(): string` branch, whose `returnLines` never calls `extraProps` — so an entry with
  // `extraHeaders` set and no `auth` validated here and then had the field silently vanish at
  // emission, the exact "accepted at parse time, discarded at emit time" class this repo keeps
  // removing (see `isEnvRefHeaderValue`'s own docstring for a prior instance of it). The
  // allowlist form is what cannot go stale as a new `auth` value is added later: a denylist would
  // need a new clause for each one, an allowlist needs none.
  .refine(
    (e) =>
      e.extraHeaders === undefined ||
      e.auth === "bearer" ||
      e.auth === "basic" ||
      e.auth === "headers",
    {
      message:
        '"extraHeaders" requires "auth" to be "bearer", "basic" or "headers" — with no auth ' +
        "wrapper there is no returned header object for a static entry to join, so it would be " +
        "silently dropped at emission",
    },
  )
  .superRefine((e, ctx) => {
    // Two collision sources, worded differently on purpose: a clash with the always-emitted
    // Accept/Authorization names the header itself, while a clash with a "headerNames" entry
    // says so explicitly — an author fixing the latter has to go edit a DIFFERENT field, and a
    // message that only repeated the header name back would leave them guessing where it came
    // from.
    const reserved = new Map<string, string>([
      ["accept", "Accept"],
      ["authorization", "Authorization"],
    ]);
    const fromHeaderNames = new Set<string>();
    for (const name of e.headerNames ?? []) {
      reserved.set(name.toLowerCase(), name);
      fromHeaderNames.add(name.toLowerCase());
    }
    for (const key of Object.keys(e.extraHeaders ?? {})) {
      const lower = key.toLowerCase();
      const clash = reserved.get(lower);
      if (clash === undefined) {
        // Each accepted key joins `reserved`, so the NEXT one is checked against it too. Without
        // this line the rule only caught collisions with headers emitted from somewhere else, and
        // `{ "X-Api": "1", "x-api": "2" }` — two keys of this same record — validated. The emitted
        // defect is identical either way: `extraProps` writes both properties and fetch's Headers
        // merges them into one header carrying both values.
        reserved.set(lower, key);
        continue;
      }
      const named = fromHeaderNames.has(lower)
        ? `the "headerNames" entry ${JSON.stringify(clash)}`
        : JSON.stringify(clash);
      ctx.addIssue({
        code: "custom",
        path: ["extraHeaders", key],
        message:
          `collides with ${named}, which this accessor already emits. HTTP field names are ` +
          "case-insensitive, so fetch's Headers would merge the two into one header carrying " +
          "both values",
      });
    }
  });

export type EnvSpec = z.infer<typeof EnvSchema>;
