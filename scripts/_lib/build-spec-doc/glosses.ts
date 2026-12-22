/** The one-line description of every field, held to the schema in both directions. */

/**
 * The one-line gloss per field: what it IS.
 *
 * **Not what makes it legal.** Every cross-field rule — which fields a `style` forbids, what an
 * `auth` mode requires, when a `default` may be written — lives in `ConnectorSpecSchema`'s
 * refinements and is deliberately absent here; `DOC_LIMITATION` says so on the page, and
 * hand-copying those rules into this table is the specific thing build-schema.ts's header argues
 * against. Two of them changed while the JSON Schema was being written.
 *
 * Every entry names a field the schema still has, and every field the schema has has an entry —
 * `glossGaps` fails the build otherwise, in both directions.
 */
export const GLOSSES: Readonly<Record<string, string>> = {
  // ConnectorSpec
  name: "The connector's name, lower-kebab-case. It names the default output directory, the generated package (`nimbus-mcp-<name>`), and is what `title` and `id` default from.",
  title:
    "The service's name as it appears in emitted identifiers — `register<Title>Tool`, `create<Title>Syncable`, `<Title>SearchMatchOptions` — with non-alphanumerics stripped, and in the generated README's prose. `parseSpec` fills it with `name` capitalised, after the schema has run, which is why no default shows here.",
  displayName: "The manifest's `displayName`.",
  id: "The manifest's `id`. `parseSpec` fills it with `com.nimbus.<name>`, after the schema has run, which is why no default shows here.",
  description: "The manifest's `description`.",
  serviceLabel:
    "The service's name as two emitted positions read it: the error message for a non-2xx response, ``throw new Error(`<serviceLabel> ${status}: …`)``, and a block comment in the Gateway wiring.",
  style:
    "How the connector registers its tools, and the field with the widest blast radius in the language. [SPEC-RULES § Styles](./SPEC-RULES.md#styles-rest-kit-hand-rolled-read-only-kit).",
  handlerStyle:
    "How a REST tool's handler is written: `concise` is an expression-bodied arrow, `block` a statement body with an explicit `return`. A stub or search handler always has a block body.",
  argsSchemaStyle:
    "How a tool's `z.object({…})` argument schema is printed: on one line, or one field per line. `z.object({})` is always one line.",
  network: "The manifest's `permissions.network` — the hosts the connector may reach.",
  filesystem:
    "The manifest's `permissions.filesystem`. Omitted leaves the key out of the manifest entirely, which is a different statement from declaring it empty.",
  syncInterval:
    "The manifest's `syncInterval`, in seconds. The Gateway wiring multiplies it by 1000 for its `defaultIntervalMs`.",
  contractVersions:
    'The contract versions the connector speaks, emitted into the manifest before `minNimbusVersion`. Each is a positive integer string such as `"1"`; the list is non-empty and unique.',
  minNimbusVersion: "The manifest's `minNimbusVersion`.",
  env: "The environment variables the connector reads, grouped into the accessors the emitter declares.",
  fetchHelper:
    "The fetch helper the tools issue their requests through: its name, its base URL and its headers. Required whenever a tool fetches over HTTP: a REST or search tool, or a `preState.path`.",
  cli: 'The command line a connector\'s `cli` tools run, and how it is run. Required exactly when a tool has `impl: "cli"`, refused on `rest-kit`, and refused by the standalone target. [SPEC-RULES § CLI tools](./SPEC-RULES.md#cli-tools-impl-cli)',
  tools: "The tools the connector registers. `parseSpec` fills it with `[]` when it is absent.",
  writeScope:
    "The scope kinds the connector's writes may target. Required exactly when a tool has a non-`read` `effect`. [SPEC-RULES § Write safety](./SPEC-RULES.md#write-safety-writescope-mutates-recoverable-scopetarget-and-prestate).",
  "writeScope.kinds":
    "The closed set of kind names, each a lowercase word (`item`, `calendar_event`), with no repeats. A tool's `scopeTarget.kind` must be one of them.",

  // filesystem
  "filesystem.read": "The manifest's `permissions.filesystem.read`.",
  "filesystem.write": "The manifest's `permissions.filesystem.write`.",

  // env[]
  "env[].vars": "The environment variables this entry reads, in order.",
  "env[].local": "The accessor function the emitter declares for this entry.",
  "env[].bindings":
    "The const each var is read into inside the accessor body, one per `vars` entry. Defaults to the camelCase of the variable's name.",
  "env[].required":
    "Whether the accessor throws when a variable it reads is unset or empty. An `auth` mode emits the same guard.",
  "env[].default":
    "Substituted when the variable is unset or empty — the accessor reads `process.env[…]?.trim() || <default>` and needs no guard.",
  "env[].transform":
    'How a trailing slash is stripped from a user-supplied base URL: `stripTrailingSlash` inlines `.replace(/\\/$/, "")`, `trimTrailingSlashFn` emits the shared `trimTrailingSlash` helper once and calls it.',
  "env[].prefix":
    'Text placed before the accessor\'s value, spliced raw into the template literal — and, for `auth: "basic"`, before the username passed to `encodeBasicAuthHeader`.',
  "env[].suffix": "Text placed after the accessor's value, in the same two positions as `prefix`.",
  "env[].auth":
    "Which auth wrapper the accessor's value is built into. Omitted means the accessor returns the value itself.",
  "env[].headerNames": "The header name each variable's value is sent under.",
  "env[].tokenLocal":
    "Splits the accessor in two: a `(): string` of this name that reads and guards the raw token, leaving `local` a wrapper that builds the header from a call to it.",
  "env[].authScheme":
    'The Authorization scheme word, replacing the literal `Bearer` — e.g. `"Token"` (dbt, flagsmith, readwise) or `"token"` (snyk). Omitted means `Bearer`; only valid when `auth` is `"bearer"`.',
  "env[].tokenUrl": "The token endpoint the client-credentials exchange POSTs to.",
  "env[].scope": "The `scope` sent with the client-credentials exchange.",
  "env[].credentialsIn":
    "Where the client id and secret go: an `Authorization: Basic` header, or the form body as `client_id`/`client_secret`.",
  "env[].extraHeaders":
    'Static, literal-valued headers emitted between the auth entry and the trailing `Accept` — e.g. `"Intercom-Version"` (intercom), `"Content-Type"` (snowflake). Not valid with `auth: "client-credentials"`, and a key may not collide, case-insensitively, with `Accept`, `Authorization` or a `headerNames` entry.',

  // fetchHelper
  "fetchHelper.local":
    "The name of the fetch helper the emitter declares, and that a REST or search tool's handler calls.",
  "fetchHelper.base":
    "The base URL. A template over `${env.X}`, which `resolveEnvRefs` rewrites to a call to that accessor before emission.",
  "fetchHelper.baseConst":
    "Hoist `base` to a module-scope `const` of this name and reference it from the helper, instead of inlining the literal.",
  "fetchHelper.headers":
    "Names an env accessor returning the header record. Emitted as a call — `headers: <name>()`.",
  "fetchHelper.inlineHeaders":
    "A literal header object. A value that is exactly `${env.NAME}` is resolved to that accessor's call; every other value is JSON-quoted as written.",
  "fetchHelper.normalizeLeadingSlash":
    "Give the helper a `pathPart` local that prepends `/` to a path that does not start with one.",
  "fetchHelper.jsonFallbackRaw":
    "Return `{ raw: text }` for a response body that does not parse as JSON, instead of letting `JSON.parse` throw.",
  "fetchHelper.handWritten":
    "Servers target: keep the hand-written `fetch` helpers instead of nimbus-mcp-servers' shared JSON client (`createJsonGetter` / `createJsonSender`) — the bytes this generator wrote before 0.17.0. The standalone target always writes them.",
  "fetchHelper.staticPathStyle":
    "How a fully-static path renders at a call site: quoted, or a backtick template literal.",

  // cli
  "cli.local":
    "The JSON runner the emitter declares, through which a `cli` read (and a before-state read) runs.",
  "cli.command":
    'The program and the words before every tool\'s own (`["aws", "ec2"]`). Literal words only; no `${arg.X}`.',
  "cli.suffix":
    'Words after every tool\'s own, typically the output-format flag (`["--output", "json"]`). Literal words only.',
  "cli.empty": "What a read returns when the command prints nothing: `{}` or `[]`.",
  "cli.argGuard":
    "The shared schema a `cli` tool's plain string argument is emitted through instead of `z.string()`: `cliArg`, `awsCliArg` or `azCliArg`, each refusing a value that starts with `-`.",
  "cli.env":
    "The environment the command runs with: the process's own, the AWS credential variables trimmed (`aws`), or `gcloudEnv()` (`gcloud`).",
  "cli.projectArgs":
    "Append `gcloudProjectArgs()` — the configured project flag — after every tool's words. Refused beside a `cli` write, which must act on the project its scope check approved.",

  // tools[]
  "tools[].name": "The tool's name, as MCP registers it.",
  "tools[].description": "The tool's description, as MCP registers it.",
  "tools[].args": "The tool's arguments, keyed by the name the generated schema declares.",
  "tools[].path":
    "The request path, a template over `${env.X}` and `${arg.X}` with an optional `|raw`, `|enc`, `|num` or `|bool` mode.",
  "tools[].query":
    "Query-string parameters built beside `path`, each emitted as a `URLSearchParams` `.set(...)` call — the only way to express a parameter that is sent conditionally. [SPEC-RULES § Conditional query parameters](./SPEC-RULES.md#conditional-query-parameters-query).",
  "tools[].pathWhen":
    "Guards evaluated in order before `path`, each selecting a different endpoint when its named argument is absent. `path` is the final unguarded return. [SPEC-RULES § Conditional endpoints](./SPEC-RULES.md#conditional-endpoints-pathwhen).",
  "tools[].impl":
    'What the tool does: a REST request, a CLI command run as a child process (`cli`), a handler that throws `"<tool> not implemented"`, or a substring search over one endpoint\'s rows. `get` is the Stage A spelling of `rest`, normalised at parse time.',
  "tools[].method": "The HTTP verb, and nothing more.",
  "tools[].command":
    "A `cli` tool's own words, between `cli.command` and `cli.suffix`. A word is a literal or exactly `${arg.X}`, naming a declared, required, non-boolean argument. [SPEC-RULES § CLI tools](./SPEC-RULES.md#cli-tools-impl-cli)",
  "tools[].flags":
    "A `cli` tool's conditional flags, in the shape of `tools[].query`: each a flag name and the argument after it, pushed onto the argv.",
  "tools[].effect":
    "The author's declaration of intent. The manifest's `hitlRequired` is the deduplicated set of non-`read` effects, and is deliberately not derived from `method`.",
  "tools[].mutates":
    "The mutation's id, dotted lowercase (`item.create`). Required on a write or delete tool, refused on a read tool.",
  "tools[].recoverable":
    "Whether the mutation can be undone from a captured before-state. `false` requires `preState`; `true` refuses it. Required on a write or delete tool.",
  "tools[].scopeTarget":
    "Which scope the write touches: a `writeScope` kind and the string argument that names it. Required on a write or delete tool.",
  "tools[].scopeTarget.kind": "One of `writeScope.kinds`.",
  "tools[].scopeTarget.arg":
    'A declared argument of `type` `"string"` carrying the scope\'s identifier.',
  "tools[].preState":
    "How the prior state is read before the write runs. Required when `recoverable` is `false`, refused when it is `true`.",
  "tools[].preState.path":
    "A GET path in the same template language as `path`, beginning with `/`. Its `${arg.X}` references must name declared arguments.",
  "tools[].preState.command":
    "A `cli` tool's before-state read: words in the language of `tools[].command`, run through `cli.local`. Exactly one of `path` and `command`.",
  "tools[].body":
    "Argument name → the field name the request body sends it as. Omitted sends every argument the URL does not already carry.",
  "tools[].rows":
    "The property a search tool plucks from the response envelope. Omitted means the response is itself the array.",
  "tools[].maxLimit": "A search tool's per-connector result cap.",
  "tools[].filter":
    "The search filter emitted into `src/search-filter.ts`. [SPEC-RULES § Search tools](./SPEC-RULES.md#search-tools-impl-search-rows-maxlimit-and-filter).",

  // tools[].args.<name>
  "tools[].args.<name>.type": "The argument's type.",
  "tools[].args.<name>.optional": "Whether the caller may omit the argument.",
  "tools[].args.<name>.default":
    "The value the emitted hoist substitutes when the argument is absent.",
  "tools[].args.<name>.local": "The hoisted const's name. Defaults to the argument's own key.",
  "tools[].args.<name>.min": "Emitted as `.min(…)` on the argument's zod schema.",
  "tools[].args.<name>.max": "Emitted as `.max(…)` on the argument's zod schema.",
  "tools[].args.<name>.int": "Emitted as `.int()` on a number argument's zod schema.",
  "tools[].args.<name>.values":
    "The only strings a `string` argument accepts, emitted as `z.enum([...])` in place of `z.string()`. Refused beside `min`/`max`; a `default` must be one of them. [SPEC-RULES § Enum arguments](./SPEC-RULES.md#enum-arguments-values).",

  // tools[].query[]
  "tools[].query[].name":
    "The query key as the API spells it — deliberately not an identifier check, since `page[size]` is a real corpus key.",
  "tools[].query[].arg": "The tool's argument supplying the value.",
  "tools[].query[].omitWhen":
    'Guards the emitted `.set(...)` call: `absent` tests `!== undefined`, `empty` adds `&& !== ""`. Omitted sends the parameter unconditionally.',
  "tools[].query[].map":
    "For an argument with `values`: each value → what the API is sent instead, a string or a number. Its keys must be exactly the argument's `values`.",

  // tools[].flags[]
  "tools[].flags[].name": "The flag, starting with `-` (`--zone`).",
  "tools[].flags[].arg": "The tool's argument supplying the flag's value.",
  "tools[].flags[].omitWhen": "As `tools[].query[].omitWhen`: guards the `args.push`.",
  "tools[].flags[].map": "As `tools[].query[].map`. A mapped value may not start with `-`.",

  // tools[].pathWhen[]
  "tools[].pathWhen[].absent": "The argument tested; this rung wins when it is `undefined`.",
  "tools[].pathWhen[].path":
    "The path to use when `absent` is undefined, in the same template DSL as `tools[].path`.",
  "tools[].pathWhen[].query":
    "This rung's own query parameters, in the shape of `tools[].query`. The tool's `query` applies only to the fallthrough `path`; a rung sends only what it lists. GET tools only.",
  "tools[].pathWhen[].query[].name": "As `tools[].query[].name`.",
  "tools[].pathWhen[].query[].arg":
    "As `tools[].query[].arg` — but never this rung's own `absent` argument, which is `undefined` whenever the rung is taken.",
  "tools[].pathWhen[].query[].omitWhen": "As `tools[].query[].omitWhen`.",
  "tools[].pathWhen[].query[].map": "As `tools[].query[].map`.",

  // tools[].filter
  "tools[].filter.export":
    "The `export const` this filter is emitted as in `src/search-filter.ts`.",
  "tools[].filter.fields":
    "The fields each row is matched on, in three entry kinds: a plain key, a nested `path` of two or more segments, or a `tags` entry. Omitted emits a throwing stub typed as `SearchFilter` for you to replace.",
  "tools[].filter.tags":
    "Also match tag names, by appending `tagText(row)` after the keyed fields.",
};

/** The two ways `GLOSSES` and the schema can disagree. Both fail the build. */
export function glossGaps(
  fieldPaths: readonly string[],
  glosses: Readonly<Record<string, string>> = GLOSSES,
): { missing: string[]; unknown: string[] } {
  const known = new Set(fieldPaths);
  return {
    missing: fieldPaths.filter((p) => !Object.hasOwn(glosses, p)),
    unknown: Object.keys(glosses).filter((p) => !known.has(p)),
  };
}

/**
 * Fail the build — and therefore the drift test — when the two disagree.
 *
 * `glosses` is a parameter so the failure itself can be reached from a test. A guard whose only
 * exercise is the passing case is the shape this repository keeps removing: it would go on
 * returning quietly if `glossGaps` were inverted.
 */
export function assertGlossesMatchSchema(
  fieldPaths: readonly string[],
  glosses: Readonly<Record<string, string>> = GLOSSES,
): void {
  const { missing, unknown } = glossGaps(fieldPaths, glosses);
  if (missing.length === 0 && unknown.length === 0) return;
  const unknownLine =
    unknown.length === 0
      ? ""
      : `  gloss for a field the schema has not got: ${unknown.join(", ")}\n`;
  throw new Error(
    "build-spec-doc: GLOSSES and ConnectorSpecSchema disagree.\n" +
      (missing.length === 0 ? "" : `  no gloss for: ${missing.join(", ")}\n`) +
      unknownLine +
      "  A field added to the schema must be documented in the same change; a field removed " +
      "from it must take its prose with it.",
  );
}
