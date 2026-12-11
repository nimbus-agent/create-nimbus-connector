import type { z } from "zod";
import { authHeadersEntry, type ConnectorSpec, type EnvSchema } from "../../spec.ts";

type EnvEntry = z.infer<typeof EnvSchema>;

const STRIP = String.raw`replace(/\/$/, "")`;

/** Matches a bare JS identifier — see `objectKey`, its only caller. */
const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * The shared trailing-slash helper, byte-identical in all 13 corpus connectors that use it
 * (airflow, argocd, dagster, databricks, dbt, dependencytrack, looker, metabase, mlflow,
 * prefect, superset, tableau, zendesk), hence a constant rather than a template. Emitted
 * once per connector however many accessors call it — see renderEnvAccessors.
 */
export const TRIM_TRAILING_SLASH_FN = [
  "function trimTrailingSlash(s: string): string {",
  '  return s.endsWith("/") ? s.slice(0, -1) : s;',
  "}",
].join("\n");

function camel(varName: string): string {
  const parts = varName.toLowerCase().split("_");
  return (
    parts[0]! +
    parts
      .slice(1)
      .map((p) => p[0]!.toUpperCase() + p.slice(1))
      .join("")
  );
}

function bindingOf(e: EnvEntry, i: number): string {
  return e.bindings?.[i] ?? camel(e.vars[i]!);
}

/** The transform applied to a binding, or the bare binding when none is set. */
function transformed(e: EnvEntry, binding: string): string {
  if (e.transform === "stripTrailingSlash") return `${binding}.${STRIP}`;
  if (e.transform === "trimTrailingSlashFn") return `trimTrailingSlash(${binding})`;
  return binding;
}

/** Wrap in a template literal only when a prefix or suffix exists. */
function wrapped(e: EnvEntry, expr: string): string {
  const hasAffix = e.prefix !== undefined || e.suffix !== undefined;
  if (!hasAffix) return expr;
  return `\`${e.prefix ?? ""}\${${expr}}${e.suffix ?? ""}\``;
}

/**
 * Whether an entry's reads go through the shared module's own readers (`kit`, on a module that
 * fetches through `shared/env-json-api.ts`): a defaulted read as `optionalEnv(name, fallback)`, and
 * a read guarded on its own as `requiredEnv(name)`, which trims, and throws `"<name> is not set"`,
 * exactly as the read and its guard below do. A guard over several vars at once keeps the inline
 * form: its one message names them all, which `requiredEnv` cannot say.
 */
function kitReads(e: EnvEntry, kit: boolean): "optional" | "required" | undefined {
  if (!kit) return undefined;
  if (e.default !== undefined) return "optional";
  return needsGuard(e) && e.vars.length === 1 ? "required" : undefined;
}

function needsGuard(e: EnvEntry): boolean {
  return e.default === undefined && (e.required || e.auth !== undefined);
}

function readLines(e: EnvEntry, kit = false): string[] {
  const form = kitReads(e, kit);
  return e.vars.map((v, i) => {
    const b = bindingOf(e, i);
    const name = tsString(v);
    if (form === "optional") return `  const ${b} = optionalEnv(${name}, ${tsString(e.default)});`;
    if (form === "required") return `  const ${b} = requiredEnv(${name});`;
    const read = `process.env[${name}]?.trim()`;
    return e.default !== undefined
      ? `  const ${b} = ${read} || ${tsString(e.default)};`
      : `  const ${b} = ${read};`;
  });
}

function guardLines(e: EnvEntry, kit = false): string[] {
  if (!needsGuard(e) || kitReads(e, kit) === "required") return [];
  const conds = e.vars
    .map((_, i) => {
      const b = bindingOf(e, i);
      return `${b} === undefined || ${b} === ""`;
    })
    .join(" || ");
  const message =
    e.vars.length === 1 ? `${e.vars[0]} is not set` : `${e.vars.join(" and ")} must be set`;
  return [`  if (${conds}) {`, `    throw new Error(${tsString(message)});`, `  }`];
}

/**
 * A spec-supplied name as an object-literal key: bare when it is a valid identifier, quoted
 * otherwise — so `Accept` stays bare and datadog's `"DD-API-KEY"` cannot be written any other way.
 *
 * The emitter's ONE spelling of that rule, for every object whose keys come from a spec field:
 * this module's header names (`headerNames`, `extraHeaders`), fetch-helper.ts's `inlineHeaders`
 * in both the hand-rolled and the rest-kit helper, and body.ts's request-body field names. Those
 * were four hand-written copies of the pattern; the deriver reads them all back through one rule,
 * src/derive/read.ts's `IDENTIFIER_KEY_RE`, which is a copy of this one for the
 * dependency-direction reason its own docstring gives.
 */
export function objectKey(name: string): string {
  return IDENTIFIER_RE.test(name) ? name : tsString(name);
}

const UNSAFE_IN_SOURCE = /[<>\u2028\u2029]/g;

/**
 * A spec value as a TypeScript string literal in emitted source: `JSON.stringify`, plus `<`, `>`,
 * U+2028 and U+2029 as `\u` escapes. The escaped literal denotes the same string, and for every
 * value without those characters the bytes are identical to `JSON.stringify`, so no golden fixture
 * moves; the escapes keep a spec value from closing a surrounding context in the emitted file.
 */
export function tsString(value: string | undefined): string {
  // `JSON.stringify(undefined)` is `undefined`, which a template prints as `undefined`; kept as is.
  return (JSON.stringify(value) ?? "undefined").replaceAll(
    UNSAFE_IN_SOURCE,
    (c) => String.raw`\u${(c.codePointAt(0) ?? 0).toString(16).padStart(4, "0")}`,
  );
}

/**
 * The auth property lines of the returned header object, WITHOUT the trailing `Accept`.
 *
 * `values` is what makes this shared between the fused accessor and the split one: the fused
 * form passes one expression per var (the bindings), the split form passes exactly one
 * (`<tokenLocal>()`). Everything else about the object — which keys, in which order, with which
 * quoting — is identical between the two, and it was three near-copies before this.
 *
 * An ARRAY rather than an `(i: number) => string` callback, deliberately. The split form has one
 * value and no index to vary, so a callback there has to ignore its argument — and a callback
 * that ignores its index returns the SAME expression for `valueOf(1)` as for `valueOf(0)`, which
 * would emit `encodeBasicAuthHeader(apiKey(), apiKey())` if anything ever reached the two-value
 * branch through the split path. `EnvSchema` forbids that today (`tokenLocal` requires one var),
 * so the callback form is safe only because a rule in another file says so. A one-element array
 * cannot yield a second element, which makes it safe structurally.
 */
function authProps(e: EnvEntry, values: readonly string[]): string[] {
  if (e.auth === "headers") {
    return e.vars.map((_, i) => `${objectKey(e.headerNames![i]!)}: ${values[i]!}`);
  }
  if (e.auth === "basic") {
    // prefix/suffix decorate the USERNAME only — see EnvSchema's refine.
    //
    // One var means the credential goes in the USERNAME position with a literal "" password —
    // censused 2026-08-14 over every encodeBasicAuthHeader call site in the corpus, the empty
    // half is always the password (lever, greenhouse) and nothing writes ("", key).
    //
    // `values[1] ?? '""'` rather than a `vars.length` test: the absent second value IS the fact,
    // and the split path supplies a one-element array, so both roads to an empty password meet
    // here instead of at two separate conditions that could disagree.
    const pass = values[1] ?? '""';
    return [`Authorization: encodeBasicAuthHeader(${wrapped(e, values[0]!)}, ${pass})`];
  }
  return [`Authorization: \`${e.authScheme ?? "Bearer"} \${${values[0]!}}\``];
}

/** One value expression per var, for the fused accessors. */
function bindingValues(e: EnvEntry): string[] {
  return e.vars.map((_, i) => bindingOf(e, i));
}

/** The static header lines, in spec order, between the auth entries and the trailing Accept. */
function extraProps(e: EnvEntry): string[] {
  return Object.entries(e.extraHeaders ?? {}).map(
    ([name, value]) => `${objectKey(name)}: ${tsString(value)}`,
  );
}

/**
 * The `return { … }` lines, with `Accept` appended last.
 *
 * `expand` is decided by the CALLER rather than by counting keys here, and that is deliberate:
 * the corpus's two-key fused basic object is expanded (airflow, zendesk) while its two-key
 * bearer object is one line (mercury, sentry). That is Biome breaking the longer line for
 * width, not a rule about key counts, so it cannot be re-derived from the props list.
 */
function headerObjectLines(props: readonly string[], expand: boolean): string[] {
  const all = [...props, 'Accept: "application/json"'];
  if (!expand) return [`  return { ${all.join(", ")} };`];
  return ["  return {", ...all.map((p) => `    ${p},`), "  };"];
}

function returnLines(e: EnvEntry): string[] {
  if (e.auth === "bearer" || e.auth === "headers") {
    const props = [...authProps(e, bindingValues(e)), ...extraProps(e)];
    // One custom header plus Accept fits on one line, and that is what every corpus connector
    // with a single header writes; two or more expand — datadog, intercom, snowflake.
    return headerObjectLines(props, props.length > 1);
  }
  return [`  return ${wrapped(e, transformed(e, bindingOf(e, 0)))};`];
}

/**
 * The token exchange, hoisted to module scope so `cachedToken` and `tokenExpiresAt` survive
 * across calls. Self-contained: it reads and guards its own two vars rather than sharing the
 * accessor's locals, because `token()` is called as `await token()` — no arguments —
 * everywhere it is used (the accessor below, and nowhere else).
 *
 * The cache is EXPIRY-AWARE, and that is the one place this deliberately departs from the
 * corpus. ramp and wiz cache for the process lifetime and never refresh, which is correct
 * only while a connector is spawned per invocation and is short-lived; a long-lived one
 * would keep using a stale token. So the emitted `token()` reads `expires_in` and renews a
 * little early — the skew halved for short-lived tokens, which would otherwise read as
 * already expired and be re-exchanged on every call.
 *
 * The corpus behaviour survives as the FALLBACK, not as the rule: a response carrying no
 * usable `expires_in` sets `tokenExpiresAt` to `Number.POSITIVE_INFINITY`, because treating
 * its absence as "expired" would re-exchange on every call instead.
 */
function renderTokenFunction(e: EnvEntry, serviceLabel: string): string {
  const idBinding = bindingOf(e, 0);
  const secretBinding = bindingOf(e, 1);
  const credentialsIn = e.credentialsIn!;

  // Built incrementally, not as an object literal: URLSearchParams stringifies its
  // values, so `{ scope: undefined }` would send the literal `scope=undefined` to the
  // token endpoint. The `set` lines are emitted only when the spec actually declares them.
  const bodyLines = [
    `  const body = new URLSearchParams({ grant_type: "client_credentials" });`,
    ...(e.scope === undefined ? [] : [`  body.set("scope", ${tsString(e.scope)});`]),
    ...(credentialsIn === "body"
      ? [`  body.set("client_id", ${idBinding});`, `  body.set("client_secret", ${secretBinding});`]
      : []),
  ];

  const headerLines =
    credentialsIn === "basic"
      ? [
          "    headers: {",
          '      "Content-Type": "application/x-www-form-urlencoded",',
          '      Accept: "application/json",',
          `      Authorization: encodeBasicAuthHeader(${idBinding}, ${secretBinding}),`,
          "    },",
        ]
      : [
          '    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },',
        ];

  // Built here rather than inline at its use site: nesting a template literal inside a
  // tsString() inside the emitted line's own template is unreadable three ways.
  const missingTokenMessage = tsString(`${serviceLabel} token response missing access_token`);

  return [
    "let cachedToken: string | null = null;",
    "let tokenExpiresAt = 0;",
    "",
    "async function token(): Promise<string> {",
    "  if (cachedToken !== null && Date.now() < tokenExpiresAt) return cachedToken;",
    ...readLines(e),
    ...guardLines(e),
    ...bodyLines,
    `  const res = await fetch(${tsString(e.tokenUrl)}, {`,
    '    method: "POST",',
    ...headerLines,
    "    body: body.toString(),",
    "  });",
    "  const text = await res.text();",
    "  if (!res.ok) {",
    `    throw new Error(\`${serviceLabel} token exchange \${String(res.status)}: \${text.slice(0, 400)}\`);`,
    "  }",
    "  const parsed = JSON.parse(text) as { access_token?: unknown; expires_in?: unknown };",
    '  if (typeof parsed.access_token !== "string" || parsed.access_token === "") {',
    `    throw new Error(${missingTokenMessage});`,
    "  }",
    "  cachedToken = parsed.access_token;",
    "  // Renew a little early so a token cannot expire mid-flight between this check and the",
    "  // request that uses it. The skew is halved for short-lived tokens, which would",
    "  // otherwise be treated as already expired and re-exchanged on every call.",
    '  const ttl = typeof parsed.expires_in === "number" && parsed.expires_in > 0',
    "    ? parsed.expires_in - Math.min(60, Math.floor(parsed.expires_in / 2))",
    "    : undefined;",
    "  tokenExpiresAt = ttl === undefined ? Number.POSITIVE_INFINITY : Date.now() + ttl * 1000;",
    "  return cachedToken;",
    "}",
  ].join("\n");
}

function renderClientCredentials(e: EnvEntry, serviceLabel: string): string {
  return [
    renderTokenFunction(e, serviceLabel),
    "",
    `async function ${e.local}(): Promise<Record<string, string>> {`,
    '  return { Authorization: `Bearer ${await token()}`, Accept: "application/json" };',
    "}",
  ].join("\n");
}

/**
 * HTTP Basic, the airflow/zendesk shape: each variable read and guarded on its own, with
 * its own message naming just that variable, then one multi-line header object.
 *
 * Deliberately NOT the combined `a === "" || b === ""` guard `guardLines` builds for
 * auth: "headers". A basic credential is two independently-supplied secrets — telling the
 * user "ZENDESK_EMAIL and ZENDESK_API_TOKEN must be set" when only one is missing is worse
 * diagnostics, and it is not what any of the four corpus connectors wrote.
 */
function renderBasic(e: EnvEntry, kit = false): string {
  const readAndGuard = e.vars.flatMap((v, i) => {
    const b = bindingOf(e, i);
    // Each credential is guarded on its own, so each is one `requiredEnv` on the kit.
    if (kit) return [`  const ${b} = requiredEnv(${tsString(v)});`];
    // Built here rather than inline, for the reason renderTokenFunction's missingTokenMessage
    // is: a template literal nested inside a tsString() inside the emitted line's own
    // template is unreadable.
    const missingMessage = tsString(`${v} is not set`);
    return [
      `  const ${b} = process.env[${tsString(v)}]?.trim();`,
      `  if (${b} === undefined || ${b} === "") {`,
      `    throw new Error(${missingMessage});`,
      "  }",
    ];
  });
  return [
    `function ${e.local}(): Record<string, string> {`,
    ...readAndGuard,
    // The fused basic object is ALWAYS expanded: airflow and zendesk both write it that way,
    // because `encodeBasicAuthHeader(user, password)` beside Accept overruns Biome's width.
    ...headerObjectLines([...authProps(e, bindingValues(e)), ...extraProps(e)], true),
    "}",
  ].join("\n");
}

/**
 * The two-function form of an accessor: a `(): string` reader named by `tokenLocal` that
 * carries the read and the guard, and `local` reduced to the header wrapper that calls it.
 * Nothing else changes — the reader's body is `readLines`/`guardLines` verbatim, so a spec
 * that adds `tokenLocal` to an existing entry only splits the code it already emitted.
 *
 * **12 corpus connectors** are byte-reproducible by `tokenLocal`'s `auth: "bearer"` form:
 * canva, figma, hubspot, mercury, miro, netlify, raindrop, salesforce, stackoverflow, stripe,
 * vercel, zoom.
 *
 * The criterion is stated here rather than left to the eye, because "splits the accessor in
 * two" is fuzzy and counting against it produced three wrong numbers in a row (once naming
 * testflight and dbt, which have no split at all; once naming 15 with three wrong members
 * and stripe missing). It is the text this function emitted for every `tokenLocal` entry
 * while `auth: "bearer"` was the only mode the field reached, and every clause of it was
 * hardcoded below, so anything a connector did differently was a byte the field could not
 * produce. `tokenLocal` now also reaches `auth: "basic"` (one var, a literal `""` password —
 * lever, greenhouse) and `auth: "headers"`, through the same `authProps` call every other
 * mode already went through — this function's OWN shape never changed, only the schema-level
 * gate that used to send it nothing but bearer entries. Criteria 2–4 below describe the
 * bearer form specifically; the 12-connector count does not cover the other two, and
 * recounting against them is a separate exercise from this change:
 *
 *   1. a wrapper FUNCTION returning `Record<string, string>` — not an inline use of the
 *      reader at a call site (mendeley reads `Bearer ${accessToken()}` straight into the
 *      fetch helper's headers option, with no wrapper: OUT);
 *   2. whose entire body is one `return` of a ONE-LINE object literal;
 *   3. with exactly two keys, `Authorization` then `Accept: "application/json"` — a third
 *      header cannot be emitted (intercom adds `"Intercom-Version": "2.11"`: OUT);
 *   4. whose Authorization value is exactly `` `Bearer ${reader()}` `` — the literal
 *      `Bearer ` prefix (readwise writes `` `Token ${apiToken()}` ``: OUT) and a CALL to
 *      the reader, in a header (dagster passes `apiToken()` to a custom
 *      `"Dagster-Cloud-Api-Token"` header and pipedrive splices it into a query string:
 *      both OUT);
 *   5. plus a reader of that name matching `readLines` + `guardLines` for one required var.
 *
 * Counted mechanically over all 95 connector directories, not by eye; the script and its
 * output are in the task-10 report's fix-round-2 section.
 */
function renderSplitAccessor(e: EnvEntry, kit = false): string {
  const call = `${e.tokenLocal}()`;
  const props = [...authProps(e, [call]), ...extraProps(e)];
  return [
    `function ${e.tokenLocal}(): string {`,
    ...readLines(e, kit),
    ...guardLines(e, kit),
    `  return ${bindingOf(e, 0)};`,
    "}",
    "",
    `function ${e.local}(): Record<string, string> {`,
    ...headerObjectLines(props, props.length > 1),
    "}",
  ].join("\n");
}

/**
 * `serviceLabel` is only read for the `auth: "client-credentials"` branch, where it names
 * the token-exchange error messages the same way `renderFetchHelper`'s error messages are
 * named. It defaults so every other call site — including every existing test — is
 * unaffected.
 */
export function renderEnvAccessor(e: EnvEntry, serviceLabel = "Connector", kit = false): string {
  if (e.auth === "client-credentials") return renderClientCredentials(e, serviceLabel);
  if (e.tokenLocal !== undefined) return renderSplitAccessor(e, kit);
  if (e.auth === "basic") return renderBasic(e, kit);
  const returnType = e.auth === undefined ? "string" : "Record<string, string>";
  return [
    `function ${e.local}(): ${returnType} {`,
    ...readLines(e, kit),
    ...guardLines(e, kit),
    ...returnLines(e),
    "}",
  ].join("\n");
}

/**
 * The entries that become accessor functions: every one, less the one a shared-client config hands
 * to `envAuthHeaders` instead (`authHeadersEntry`), which therefore reads no env of its own here.
 */
function accessorEntries(spec: ConnectorSpec, kit: boolean): EnvEntry[] {
  const inline = authHeadersEntry(spec, kit);
  return spec.env.filter((e) => e !== inline);
}

/**
 * The `envAuthHeaders({ env, scheme?, header?, extra? })` call that replaces that accessor. Each key
 * only when it moves off the helper's default: `scheme` for an `authScheme` (`Bearer` is the
 * default) or `""` for `auth: "headers"`, whose token is sent bare; `header` for a header that is
 * not `Authorization`; `extra` for `extraHeaders`.
 */
export function renderAuthHeadersCall(e: EnvEntry): string {
  const headerName = e.auth === "headers" ? e.headerNames![0]! : "Authorization";
  const scheme = e.auth === "headers" ? "" : e.authScheme;
  const extra = extraProps(e);
  const props = [
    `env: ${tsString(e.vars[0])}`,
    ...(scheme === undefined ? [] : [`scheme: ${tsString(scheme)}`]),
    ...(headerName === "Authorization" ? [] : [`header: ${tsString(headerName)}`]),
    ...(extra.length === 0 ? [] : [`extra: { ${extra.join(", ")} }`]),
  ];
  return `envAuthHeaders({ ${props.join(", ")} })`;
}

/**
 * Renders every env accessor for a spec, in declaration order, preceded by the shared
 * trailing-slash helper when any of them calls it. Emitted once however many accessors do
 * — two declarations of `trimTrailingSlash` in one module is a redeclaration error, and no
 * corpus connector emits it twice.
 */
export function renderEnvAccessors(spec: ConnectorSpec, kit = false): string {
  const entries = accessorEntries(spec, kit);
  const accessors = entries.map((e) => renderEnvAccessor(e, spec.serviceLabel, kit));
  const needsTrim = entries.some((e) => e.transform === "trimTrailingSlashFn");
  return (needsTrim ? [TRIM_TRAILING_SLASH_FN, ...accessors] : accessors).join("\n\n");
}

/**
 * The `shared/env-json-api.ts` readers the accessors call when `kit` holds — `optionalEnv`,
 * `requiredEnv`, each only when some read uses it — for the module's one import from that file.
 * A `client-credentials` entry never reaches here: `usesJsonApiKit` keeps such a spec off the kit.
 */
export function envKitImportNames(spec: ConnectorSpec, kit: boolean): string[] {
  const forms = new Set(
    accessorEntries(spec, kit).map((e) =>
      e.auth === "basic" && kit ? "required" : kitReads(e, kit),
    ),
  );
  return [
    ...(forms.has("optional") ? ["optionalEnv"] : []),
    ...(forms.has("required") ? ["requiredEnv"] : []),
  ];
}
