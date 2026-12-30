# The spec language, rule by rule

How the spec's fields work together, and the rules that reject a spec.

This is the prose half of the reference. [`SPEC.md`](./SPEC.md) is the generated index of *what
fields exist* — each one's type, default and schema constraints — and it cannot carry what is on
this page, because a cross-field rule belongs to no single row. Read that one to look a field up;
read this one to find out why the generator refused your spec, or which of three shapes a feature
takes. [`USAGE.md`](./USAGE.md) walks through writing a spec from scratch, and the
[README](../README.md#cli-reference) documents the flags that feed one to the generator.

**Corpus measurements sit next to the field they justify.** Where a default, a rejection or an
emitted shape was chosen because of what the Nimbus connector corpus actually does, the count is on
the same line as the choice. That is the reasoning behind the rule, not decoration — the rule is
only as good as the measurement under it. These are measurements of the corpus's *shape*, which is
what [GOVERNANCE.md](./GOVERNANCE.md) asks to be recorded beside the choice; they are not the live
regeneration counts, which belong only to
[ROADMAP § The measured ceiling](./ROADMAP-MEASUREMENTS.md#the-measured-ceiling), a historical measurement.

## Scope

Every tool is a single HTTP request against a path built from a small template DSL (`${env.X}`, `${arg.X}`, `${arg.X|enc}`, `${arg.X|num}`, `${arg.X|bool}`). No pagination, no multi-step or multi-fetch tools. The one exception is a [`cli` tool](#cli-tools-impl-cli), which runs a single command line instead.

A tool that can't be expressed under that constraint sets `"impl": "stub"` and gets a typed handler that throws `"<tool> not implemented"` rather than being silently dropped or guessed at.

**Fields the emitters cannot render are a hard validation error, never an automatic downgrade.** A spec that would silently generate something other than what it describes is rejected instead. `hitl` on a tool is the one field rejected outright; declare write-intent through `effect`.

**Spec surface is a cost, and it is deliberately controlled.** Byte-exactness pushes some purely cosmetic choices into the spec — real connectors hoist defaulted args to hand-picked short names (`const lim = p.limit ?? 10`, `const q = p.query ?? ""`), and there is no derivable rule for that. So the spec carries `local` — on an argument, on an env entry and on `fetchHelper` — and `bindings`, on an env entry. Three things about them the phrase "optional strings" would get wrong. They are **validated JS identifiers** (`identifierField` in `src/spec/identifiers.ts`), checked against `RESERVED_IDENTIFIERS`, not free strings. `bindings` is an **array**, with exactly one entry per `vars` entry. And they are optional only where the emitter can work the name out on its own: an argument's `local` defaults to the argument's own key and `bindings` to the camelCase of each var, while an env entry's `local` and `fetchHelper.local` are **required**, because each names a function the emitter must declare and nothing else in the spec implies it. Beyond those, a new field that changes only appearance is refused, and the resulting difference is recorded as a documented irreducible diff instead. A generator whose input is harder to write than its output is a failed generator.

## Conditional query parameters: `query`

`path`'s template DSL renders one fixed string per tool, so it cannot express a parameter that
is only sent when an optional argument is present. A tool that needs that adds a `query` array
alongside `path` instead:

```jsonc
{
  "name": "acme_channel_messages",
  "description": "List messages in a channel.",
  "impl": "rest",
  "path": "/channels/${arg.channelId|enc}/messages",
  "args": {
    "channelId": { "type": "string", "min": 1 },
    "limit": {
      "type": "number", "int": true, "min": 1, "max": 100,
      "optional": true, "default": 50
    },
    "after": { "type": "string", "optional": true }
  },
  "query": [
    { "name": "limit", "arg": "limit" },
    { "name": "after", "arg": "after", "omitWhen": "empty" }
  ]
}
```

Which run it emits depends on the fetch helper. Through the servers target's shared JSON client
(the default there; see *The servers target's fetch helpers* below) it is
`const search = new URLSearchParams()`, a `search.set(...)` line per entry — guarded where
`omitWhen` says to guard — and a relative `path` with the query string on the end:
`` `/v1/items?${search.toString()}` `` when some entry is always sent, and, when every entry is
guarded, `const qs = search.toString()` and `` `/v1/items${qs === "" ? "" : `?${qs}`}` ``, so an
empty query sends no bare `?`. That is the form the live connectors write. Through the hand-written
helpers (`rest-kit`, `handWritten`, the standalone target) it is `const u = new URL(...)`, a
`u.searchParams.set(...)` line per entry, and the absolute URL, which those helpers pass through
untouched. `discord` and `google-meet` are the two fixtures that exercise it.

Each entry has three fields:

- **`name`** — the query key as the API spells it. Deliberately not an identifier check —
  `page[size]` is a real corpus key.
- **`arg`** — the tool's declared argument supplying the value. Must name a key in that tool's
  `args`.
- **`omitWhen`** (optional) — guards the `set` call with one of two predicates: `"absent"`
  tests `!== undefined`; `"empty"` adds `&& !== ""` and is valid only on a `string` arg.
  Omitted means the parameter is always sent, unconditionally.
- **`map`** (optional) — for an argument declaring [`values`](#enum-arguments-values): what
  the API is sent for each of them. `{ "successful": 1, "failed": 2 }` emits
  `String({ successful: 1, failed: 2 }[p.status])`; the `String(...)` is written iff some value
  is a number. Its keys must be exactly the argument's `values` — a missing key would send
  `"undefined"`, an extra one could never be looked up — and `bitrise_list` is the fixture
  that needs it (the Bitrise API takes a build status as an integer the tool should not make
  the model know).

**The value's wrap is type-driven, not guard-driven.** A `number` or `boolean` arg is wrapped
in `String(...)` before it reaches `searchParams.set`; a `string` arg is passed bare. This holds
whether or not the entry is guarded — it mirrors the corpus, where `github` and `github-actions`
wrap their numeric `page` even though it's guarded, and every guarded *string* arg is written
bare. It is not a style choice with an exception; the type decides it every time.

**`searchParams` percent-encodes on its own, so a `query` entry takes no encoding mode.**
There is no `|enc` (or any other) option here — applying one would double-encode the value.
(`path`'s own `${arg.X|enc}` is unrelated and still applies inside `path`.)

**Defaults live on the argument, not the query entry.** `{ "type": "number", "optional": true,
"default": 50 }` is what makes an unconditional `limit` entry safe to emit with no guard at
all — the hoist resolves it to a concrete value before the query line ever runs.

**Rejected at parse time:**

- `query` on a `"stub"` tool — it issues no request, so there is nothing to attach it to.
- `query` on a `"search"` tool — it builds its query string from `filter`, not `query`.
- `query` together with a `path` that already contains `"?"` — both write the query string;
  a tool that needs `query` moves its whole query string there instead.
- `query` on a tool whose `path` does not begin with `"/"` — the `new URL` run builds an
  absolute URL by joining the base to `path` directly, with no separator, so `path` must carry
  its own leading slash.
- an entry whose `arg` does not name a key the tool's `args` declares.
- two entries sharing the same `name` — the second would silently win at runtime.
- `omitWhen: "empty"` on a non-`string` arg — comparing a `number` or `boolean` to `""` does
  not typecheck in the generated package. Nor on an enum argument: none of its `values` is
  `""`, so the second conjunct could never fire.
- `map` on an argument with no `values`, or whose keys are not exactly those `values`.
- `omitWhen` on an argument whose value can never be `undefined` at the point the guard would
  read it: not declared `"optional": true`, or declaring a `"default"`, or type `"boolean"`
  (every boolean argument is hoisted to a `"true"`/`"false"` const, never `undefined`). The
  guard would be dead code — it could never omit the parameter.
- **the mirror of that last rule:** an argument that genuinely *can* be `undefined`
  (`"optional": true`, no `"default"`, not `"boolean"`) but whose entry declares no
  `omitWhen`. Without a guard, `searchParams.set` receives a value that can be `undefined` —
  a compile error for a `string` arg, or a literal `"?name=undefined"` sent on the wire for a
  wrapped one, since `String(undefined) === "undefined"`.

## Conditional endpoints: `pathWhen`

`path` renders one fixed template per tool, so it cannot express a tool that calls a *different
endpoint* depending on whether an optional argument was supplied — as opposed to `query`, above,
which only ever adds or omits a parameter on the same URL. A tool that needs that adds a
`pathWhen` array alongside `path`:

```jsonc
{
  "name": "zzcond_get",
  "description": "Fetch a build, or the app when no build is named.",
  "impl": "rest",
  "path": "/builds/${arg.buildId|enc}",
  "pathWhen": [{ "absent": "buildId", "path": "/apps/${arg.appId|enc}" }],
  "args": {
    "appId": { "type": "string", "min": 1 },
    "buildId": { "type": "string", "min": 1, "optional": true }
  }
}
```

**`path` is the fallthrough.** Each `pathWhen` entry is a *guard*: `absent` names an argument,
and when that argument is `undefined` the tool returns the request built from that entry's own
`path` instead of the tool's `path`. Guards are tried **in the order they are written**, each one
an `if (p.<absent> === undefined) { return …; }` ahead of the tool's own `return`, so the first
guard whose argument is absent wins — `path` itself is reached only once every guard's argument
turned out to be present. A spec with no `pathWhen` is unchanged in meaning and in emitted bytes.

**Guard order matters for a second reason: it decides which arguments a guard may reference.**
A guard's own path may interpolate any of the tool's arguments *except the one it tests* — reaching
guard *N* already proves every earlier guard's argument is non-`undefined`, so guard *N* may
safely reference any of THEM, even though they are themselves optional. This is what lets a
two-guard ladder read:

```jsonc
"pathWhen": [
  { "absent": "catalog", "path": "/catalogs" },
  { "absent": "database", "path": "/c/${arg.catalog|enc}/databases" }
]
```

the shape `athena_list` uses in the real corpus: the second guard interpolates `catalog`, which
is optional and untested by that guard, but by the time that guard runs the first guard has
already proven `catalog` present. **The rule is positional, not global** — it is evaluated guard
by guard against what is provably true at that point in the ladder, not against the set of every
argument any guard in the tool happens to test.

**A guard narrows only the argument it names.** Any *other* optional argument interpolated into
any path in the tool — the fallthrough `path`, or another guard's own path — must itself be
guarded by an earlier entry, or the spec is refused.

**Every path is held to this, with or without `pathWhen`.** An argument that is `"optional": true`
with no `"default"` may stand in a `path`, a guard's `path` or a `preState.path` only where an
earlier guard has handled its absence: `|enc` on it would not compile, and `|raw` or `|num` would
request `/x/undefined`. Make it required, give it a `"default"`, or guard it. (`preState.path` has
no guards, so there it is one of the first two.) An optional boolean is allowed: it is rendered as
`false`.

**Rejected at parse time:**

- `pathWhen` on a `"stub"` tool — a stub issues no request to select a path for.
- `pathWhen` on a `"search"` tool — its path is the endpoint its rows come from.
- `pathWhen` on a `"rest-kit"` connector — `makeRestToolRegistrar` takes one path expression per
  tool and has no seam for a guard ladder (zero of the twelve corpus connectors that branch on an
  optional argument use it). Use `"read-only-kit"` or `"hand-rolled"`.
- a guard whose `absent` names an argument the tool does not declare.
- a guard whose `absent` argument can never be `undefined` at the point the guard would read it
  — the same predicate `query`'s `omitWhen` rule uses: not declared `"optional": true`, or
  declaring a `"default"`, or type `"boolean"`. The guard would be dead code.
- two guards naming the same `absent` argument — the second is unreachable, since the first
  already returns whenever that argument is absent.
- a guard whose own `path` interpolates the argument it tests (`{ "absent": "buildId", "path":
  "/builds/${arg.buildId}" }`) — it would render `"undefined"` into the URL. This check is
  **positional, not global**: it rejects only a guard referencing *its own* tested argument, and
  a *later* guard referencing an *earlier* guard's argument is explicitly allowed (see above) —
  the naive global version of this rule rejects `athena_list`, the shape this feature exists to
  reach.
- an empty `pathWhen` array — omit the field entirely instead.

### A guard's own `query`

Each guard may carry a `query` array of its own, in exactly the shape of the tool's, and the
tool's `query` then belongs to the **fallthrough `path` alone** — a guard sends only the
parameters it lists. That is what lets one tool page two different endpoints:

```jsonc
"path": "/v0.1/apps/${arg.appSlug|enc}/builds",
"query": [{ "name": "status", "arg": "status", "omitWhen": "absent", "map": { … } }],
"pathWhen": [
  {
    "absent": "appSlug",
    "path": "/v0.1/me/apps",
    "query": [{ "name": "limit", "arg": "limit" }]
  }
]
```

Per-guard rather than shared, because the two endpoints rarely take the same parameters — the
app list has no build status to filter by — and a shared list would send one where the API
does not define it. A guard's query is emitted as the same run the tool's own would be (the
`URLSearchParams` one or the `new URL` one), inside the guard's `if` block. Its entries are held to every rule the tool's are, and additionally refused:

- on a tool whose `method` is not `GET` — a guard reads through the read helper.
- when its own `arg` is the guard's `absent` argument — that argument is `undefined` whenever
  the guard is taken.
- when the guard's `path` contains `"?"` or does not begin with `"/"`, as for the tool's.

## Enum arguments: `values`

A `string` argument may declare `values`, the only strings it accepts. It is emitted as
`z.enum([...])` in place of `z.string()`, so the model is told the choices in the tool's input
schema rather than discovering them from an API error.

```jsonc
"status": {
  "type": "string", "optional": true,
  "values": ["not-finished", "successful", "failed", "aborted"]
}
```

Paired with a query entry's [`map`](#conditional-query-parameters-query), it lets the tool accept
words and send the API whatever it wants instead.

**Rejected at parse time:** `values` on a non-`string` argument; an empty list, an empty
member or a duplicate member; `values` beside `min` or `max` (`z.enum` has no length bounds,
and every member's length is already fixed); and a `default` that is not one of the `values`.

`--from-openapi` maps a parameter's `enum` to `values` when it passes those rules, and records a
`TODO:` note naming the members when it does not.

## Writes: `method`, `effect` and `body`

```jsonc
{
  "name": "acme_item_create",
  "description": "Create an item.",
  "impl": "rest",
  "method": "POST",
  "effect": "write",
  "path": "/v1/items",
  "args": { "title": { "type": "string", "min": 1 } }
}
```

- **`method`** (`"GET" | "POST" | "PUT" | "PATCH" | "DELETE"`, default `"GET"`) is the HTTP verb, nothing more.
- **`effect`** (`"read" | "write" | "delete"`, default `"read"`) is the author's declaration of intent, and drives the manifest's `hitlRequired` array (the deduplicated set of non-`read` effects, emitted in the corpus's fixed capability order — `write` before `delete`, the order used by all 23 Nimbus manifests declaring both and by none in reverse). It is deliberately **not** derived from `method` — in the Nimbus corpus a POST is not necessarily a write: `dagster` POSTs GraphQL *queries* and `ramp` POSTs to *exchange an OAuth token*. A REST GET may not carry a write or delete effect (a hard validation error); a write or delete effect may pair with any non-GET method, including `DELETE` with `effect: "write"` — deleting a webhook subscription is not destructive to user data, and `effect` is the author's judgement rather than something read off the verb.
- **`body`** (`Record<string, string>`, arg name → API field name) is optional even on a write tool. **By default the body is every arg the URL does not already carry** — that is, every arg not referenced in the tool's `path` *and* not named by a `query` entry, since either one puts the value on the wire already and mirroring it into the body would send it twice. `PATCH /items/${arg.id}` with args `{id, title}` sends `{title}`; a `DELETE` whose only arg is its path id, or is its one `query` entry, sends no body at all. An explicit `body` mapping overrides the default entirely, and is respected verbatim even where it names a path or `query` arg — doing that is a deliberate author choice, so neither exclusion applies to it.
- **Whether a request with no body carries `Content-Type: application/json` depends on the helper.** The hand-written write helper (`renderWriteHelper` in `src/emit/server/fetch-helper.ts`, emitted as `<fetchHelper.local>Send`, and the only one on the standalone target) sets that header on every call and omits only the `body` itself — so the bodyless `DELETE` above is sent with the header and nothing to describe. The servers target's shared JSON sender (see *The servers target's fetch helpers* below) sends neither. rest-kit writes do not go through that helper at all: the registrar callback emits only `{ method }` or `{ method, body }`, and the rest-kit fetch helper sets `Authorization` plus the spec's `inlineHeaders` and no `Content-Type`.
- **`impl: "get"` is a deprecated alias for `"rest"`**, so specs written before `method` existed still parse; it is normalised at parse time.

**An unset optional boolean renders `false` in the URL but is omitted from a JSON body.** This looks like an inconsistency and is deliberate, so it is pinned by tests rather than left to be "fixed" later. It is reachable only when a spec gives an explicit `body` mapping re-including an arg the path already references. A query string carries text and the corpus decided what that text is — `newrelic` emits `p.only_open === true ? "true" : "false"`. A JSON body carries types, and every API distinguishes a `false` the caller asserted from a key the caller never sent; emitting `false` for an unset optional would fabricate an assertion the author never made, and would be wrong exactly where the server's own default is `true`.

**rest-kit gets writes almost free.** Its registrar (`makeRestToolRegistrar`) already accepts an optional `buildInit` returning `{ method, body }` — on the standalone target; on the servers target a write registers through the consent registrar instead (see *Write safety* below). Hand-rolled has no such seam — a second helper (`<fetchHelper.local>Send`) is emitted alongside the read helper, and only when the spec contains a non-GET tool, so a read-only spec never reaches that code path. Prefer **rest-kit** for a new write connector; hand-rolled write support exists for connectors whose auth shape rest-kit does not fit.

## Write safety: `writeScope`, `mutates`, `recoverable`, `scopeTarget` and `preState`

Every write a Nimbus connector registers goes through a consent registrar, which needs to know what is being mutated, whether it can be undone, and which scope it touches. A tool with `effect` `"write"` or `"delete"` therefore declares all of that, and a read tool declares none of it.

```jsonc
{
  "writeScope": { "kinds": ["item"] },
  "tools": [
    {
      "name": "acme_item_delete",
      "description": "Delete an item by id.",
      "method": "DELETE",
      "effect": "delete",
      "mutates": "item.delete",
      "recoverable": false,
      "scopeTarget": { "kind": "item", "arg": "itemId" },
      "preState": { "path": "/v1/items/${arg.itemId|enc}" },
      "args": { "itemId": { "type": "string", "min": 1 } },
      "path": "/v1/items/${arg.itemId|enc}"
    }
  ]
}
```

- **`writeScope.kinds`** is declared once, on the connector: a non-empty list of lowercase words (`item`, `calendar_event`), no repeats.
- **`mutates`** is a dotted lowercase id of at least two segments (`item.create`, `calendar_event.reschedule`): `^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$`.
- **`recoverable`** says whether the mutation can be undone. `false` requires `preState`, because an unrecoverable write must say how its prior state is read; `true` refuses `preState`, because a field nothing reads is accepted and then discarded.
- **`scopeTarget`** names a `kind` from `writeScope.kinds` and an `arg` that the tool declares with `type: "string"`.
- **`preState.path`** is a GET path in the `path` template language and must begin with `/`; its `${arg.X}` references are checked against the tool's declared args, as `path`'s are.

What rejects a spec: a write or delete tool missing `mutates`, `recoverable` or `scopeTarget`; any write tool on a connector with no `writeScope`; a `writeScope` on a connector with no write tool; any of the four tool fields on a read tool; `recoverable` and `preState` disagreeing; a `scopeTarget` whose kind or arg does not resolve. Each message names the field.

**Which tools count is `effect`, not `method`.** A `POST` with `effect: "read"` (a GraphQL query) is a read tool and declares none of this.

**How the fields are emitted (servers target).** Every write tool registers through the consent registrar, whatever `style` registers the read tools: `registerWriteTool`, built inside `register<Title>Tools` by `createWriteToolRegistrar(server, { connector, scopeEnv, scopeKinds })` from `shared/consent-kit.ts`. On `hand-rolled` and `rest-kit` a connector with a write tool types its parameter `server: ConsentServer & { tool: (...args: never) => unknown }` and passes it uncast, as the target's own connectors do; a read-only connector keeps the structural `{ tool }` type. On `read-only-kit` the server arrives as `runReadOnlyMcpConnector`'s second callback argument, typed `unknown`, and is passed `server as ConsentServer`. `scopeEnv` is derived: `NIMBUS_MCP_<ID>_WRITE_SCOPE`, the id upper-cased with `-` turned to `_`. The tool's config is the call's second argument — `{ mutates, recoverable, scopeTargetOf: (args) => ({ kind, value: args.<arg> }) }`, with the arg's default filled in when it has one — and `preState` becomes `capturePreState`, a GET of `preState.path` returning `{ before: <response> }`: through the read helper on `hand-rolled` and `read-only-kit` (which forces the read helper even on a connector with no GET tool), and through the rest fetch on `rest-kit`, throwing `<label> <status>: <body>` on a non-2xx, with the body cut at 300 characters as `mcpJsonResultIfOk` cuts it, so a failed read stops the write. A `rest-kit` write tool registers through `register<Title>WriteTool`, which `makeRestWriteToolRegistrar` from `shared/rest-tool-kit.ts` builds over `registerWriteTool`: the same path and init callbacks as the read factory, with the config second, handed through to the consent registrar unchanged. A connector whose every tool is a write builds no plain registrar, and a `rest-kit` one no read factory.

**Standalone output does not use the consent registrar.** `@nimbus-dev/sdk/connector-kit` exports no equivalent, so a standalone write tool registers through the plain registrar as before, and the write-safety fields are validated but not emitted there.

**`--from-connector` reads them back from `src/tools.ts`, in exactly the forms above.** `writeScope.kinds` comes from the registrar's `scopeKinds`; `connector` and `scopeEnv` are derived from the id, so they are checked, not recovered. Each tool's config yields `mutates`, `recoverable`, `scopeTarget` (from `scopeTargetOf`) and `preState.path` (from the path `capturePreState` reads). The tools registered through `registerWriteTool` are the write tools, so the manifest's `hitlRequired` is attributed to them alone. An arg's default can be recovered from the config, the one place a stub's scope arg is ever read. Any element in another form is a blocker, not a guess: a cast where the style passes the server uncast or none where it casts (`frame:write-registrar`), a reordered, extra or quoted config member or a `scopeTargetOf`/`capturePreState` body the emitter does not write (the registration stays unclaimed), a missing or reordered consent import (`frame:consent-import`), and a registrar that the tools contradict (`consent:read-registrar-mismatch`, `consent:write-registrar-mismatch`, and on rest-kit `rest-write-factory-mismatch`), and a shared-kit import whose names are not the ones the derived tools call for (`kit-import-mismatch`: the registrar primitives, `requireProcessEnv` and the two rest factories each follow from the tools). One rest-kit refusal is older than these fields and still applies: a defaulted arg that only the request body reads is inlined into the init callback, where its default is not recovered, so a tool with one blocks — a write tool included.

**`--from-openapi` leaves these fields as `TODO:` placeholders, and that is deliberate.** A document cannot say what a request mutates, so the printed spec carries a placeholder for each field on every non-GET operation, and `writeScope.kinds` carries one. No placeholder is valid: `mutates` fails its pattern, `recoverable` is not a boolean, `scopeTarget.kind` is not in `writeScope.kinds`, `scopeTarget.arg` is not a declared arg, and the `writeScope` kind fails the kind pattern. A draft spec therefore cannot be generated until the author has replaced every one of them, which is the property that stops a placeholder shipping.

## Styles: `rest-kit`, `hand-rolled`, `read-only-kit`

`style` decides how a connector registers its tools, and it has the widest blast radius of any field.

- **`rest-kit`** — `makeRestToolRegistrar` performs the request and wraps the result. **Cannot declare an OAuth `client-credentials` env entry, and cannot declare a search tool** — it does both halves itself, leaving no seam for a token exchange or a filter to run in. Both are hard validation errors.
- **`hand-rolled`** — the connector builds its own `McpServer`, registrar and fetch helper. The general case.
- **`read-only-kit`** — the shape **60 of the 94** Nimbus connectors use. Identical to `hand-rolled` except in the server file's first and last lines: instead of constructing an `McpServer`, building a registrar and connecting a transport, the registrations are wrapped in `runReadOnlyMcpConnector`. Every other rule is inherited unchanged.

Two things worth knowing about `read-only-kit`:

- **The name is a bootstrap convention, not a restriction.** It does not prevent a connector from declaring write tools, and nine corpus connectors use it while declaring `hitlRequired: ["write"]`. Generated READMEs say so explicitly, because the name invites the opposite assumption. What a connector may actually do is what its `nimbus.extension.json` declares.
- **Standalone packages inline the helper.** `runReadOnlyMcpConnector` imports `@modelcontextprotocol/sdk` directly and so cannot move into `@nimbus-dev/sdk`, whose zero runtime dependencies are load-bearing. The servers target imports it from `../../../shared/`; the standalone target emits an equivalent local definition, and the call site is byte-identical either way.

## The servers target's fetch helpers: the shared JSON client and `handWritten`

On the servers target a `hand-rolled` or `read-only-kit` connector fetches through
nimbus-mcp-servers' `shared/env-json-api.ts`, the way the live connectors there do: the read helper
is `const <local> = createJsonGetter({ base, label, headers })`, the write helper
`const <local>Send = createJsonSender({ … })`, and a connector with both declares one
`const apiConfig: JsonApiConfig` the two share. A write call passes the method first and the body as
an object, `<local>Send("POST", path, { title: p.title })`, because the sender stringifies it. The
config's `label` is `serviceLabel`; its `base` is `baseConst` when there is one, the env accessor
itself when `base` is exactly `${env.X}`, the string when it is static, and otherwise an arrow over
the accessors, `` () => `https://${siteHost()}` ``, so the env is read per request as it was before.
`headers` is the env accessor by reference, or an arrow returning `inlineHeaders`.

**The env accessors read through the same module.** On the shared client, a read guarded on its
own is `const <binding> = requiredEnv("<VAR>")`, and a defaulted one
`const <binding> = optionalEnv("<VAR>", "<default>")`. Both trim, and `requiredEnv` throws the
same `"<VAR> is not set"` the inline read and guard did, so nothing changes at runtime. A guard
over several vars at once (an `auth: "headers"` entry with two `headerNames`) stays inline: its one
message names every var, which no single `requiredEnv` call says. The accessor itself, its name and
its bindings are unchanged; the module imports each reader only when an accessor calls it.

**The header accessor can be the module's own `envAuthHeaders`.** When the entry
`fetchHelper.headers` names is one required token (one var, no `default`, no `tokenLocal`) sent as
`auth: "bearer"` or `auth: "headers"`, the config calls `envAuthHeaders({ env, scheme?, header?,
extra? })` in its place and no accessor is emitted for it, the form 30 of nimbus-mcp-servers' 36
live calls take (measured 2026-12-08 at `24ae1f0`). `authScheme` becomes `scheme`; `auth:
"headers"` becomes `scheme: ""` plus `header` when the name is not `Authorization`; `extraHeaders`
becomes `extra`. Each key is written only off the helper's default. The headers sent are the same;
only the object's key order moves (`extra` after `Accept`, which `extraHeaders` may not name). The
entry's `local` and `bindings` appear nowhere in that output, so a spec derived from it names the
accessor `authHeaders` (or `authHeaders2`, clear of the others) and binds `t`.

**These keep the hand-written `fetch` helpers** (`usesJsonApiKit` in `src/spec.ts`), because
the shared client cannot carry them:

- `normalizeLeadingSlash` or `jsonFallbackRaw`, which change the helper's own body;
- a `client-credentials` headers accessor, which is async, and a `HeaderFactory` is not;
- an absolute tool or guard `path` (`https://…`), which the hand-written helpers pass through
  and the shared client would prefix with its base;
- a query on a path holding a `#`, an unencoded `${arg.X}` or an `${env.X}`: the shared client's
  query string is a plain suffix, which would land in the fragment or run into a value that carries
  its own `?`, where `new URL` parses those apart first;
- `fetchHelper.handWritten: true`, which asks for them outright.

A `query` entry is not among them: under the shared client a query tool hands it a relative path
with the query string on the end, because the client prefixes its base to every path (until 0.18.0
a query kept the hand-written helpers, whose `new URL` run builds an absolute one).

**`handWritten` is how a connector generated by 0.16.0 or earlier keeps its bytes.** Every
servers-target connector was written with the hand-written helpers until then, and the deriver
records `handWritten: true` when it reads them from a spec that would otherwise select the shared
client, so `--from-connector` regenerates an old connector as it was. `rest-kit` refuses it (its
registrar has no hand-written helper), and the standalone target ignores it: the SDK has no shared
JSON client, so standalone always writes the hand-written helpers.

**The two forms behave differently**, which is why moving between them is a breaking change for a
connector, not a reformat. Read from the shared module's own source, for the write helper: a
non-2xx error reads `<label> <METHOD> <path> <status>: <snippet>` rather than
`<label> <status>: <snippet>`; a response that is empty or not JSON returns `{}` rather than `null`;
a redirect is refused rather than followed; and a request with no body carries no `Content-Type`. The
read helper keeps its error message, and follows a redirect only to the same origin (or the same
host's `https`), at most three hops.

## Search tools: `impl: "search"`, `rows`, `maxLimit` and `filter`

`impl: "search"` registers a substring-search tool over one endpoint's rows — the form **45 Nimbus connectors** already use.

```jsonc
{
  "name": "mercury_search",
  "description": "Substring search across the user's Mercury accounts.",
  "impl": "search",
  "path": "/api/v1/accounts",
  "rows": "accounts",
  "maxLimit": 100,
  "filter": {
    "export": "filterMercuryAccounts",
    "fields": ["id", "name", "status", "type", "kind", "legalBusinessName"]
  }
}
```

- **`rows`** (optional) names the property to pluck from the response envelope. Omitted means the response **is** the array. `matchesResult` guards with `Array.isArray` itself, so neither form needs a coercion.
- **`maxLimit`** (default `100`) is the per-connector result cap. Corpus values: 100 (×24), 200 (×12), 2000 (×2), 50 (×1).
- **`filter.export`** names the `export const` emitted into `src/search-filter.ts`. Two tools may not share one export name.
- **`filter.fields`** is a list of entries, each one of three kinds:
  - a **plain key string**, e.g. `"name"` → `stringField(row, "name")`
  - a **nested path**, `{ "path": ["a", "b"] }`, two or more non-empty segments → `nestedString(row, ["a", "b"])`
  - a **tag entry**, `{ "tags": "text" }` or `{ "tags": "objects" }` → `tagText(row)` (a `tags: string[]`) or `tagNamesFromObjects(row)` (a `tags: {name}[]`)
- **`filter.tags`** (default `false`) additionally matches tag names: `true` appends `tagText(row)` after the keyed fields, emitting `makeQueryFilter(fieldsFromKeys([...], { tags: true }))`. It is not superseded by the tag-entry form above — the two converge on identical bytes — and it is what `zendesk` and `raindrop` are written in.

  Rendering is derived from which kinds are present, never selected by a spec field: all-plain-string `fields` still emits `makeQueryFilter(fieldsFromKeys([...]))`, unchanged since Stage D. A **trailing** `{ "tags": "text" }` entry converges onto the same form as `filter.tags: true` — `makeQueryFilter(fieldsFromKeys([...], { tags: true }))` — whether or not any plain-string entries precede it: `fields: [{ "tags": "text" }]` alone is legal and emits `fieldsFromKeys([], { tags: true })`, "match on tags only". Convergence holds because `fieldsFromKeys` can only *append* `tagText(row)` after the keyed fields, so a tag entry anywhere else changes field order and cannot converge. Any `path` entry, a non-trailing tag entry, or `{ "tags": "objects" }` takes the bespoke-extractor branch instead: the emitter writes a `function fieldsOf(item: unknown): readonly string[] | null` guarded with `asObjectish`, and `export const <filter.export> = makeQueryFilter(fieldsOf);`.

  **Rejected at parse time**, each with a message naming the offending entry: a `path` with fewer than two segments (a one-segment path emits the same call as the plain-string spelling — write that instead); an empty path segment; `filter.tags: true` together with a `{ "tags": ... }` entry in `fields` (say one); **`filter.tags: true` on a filter whose `fields` force the extractor branch** — the extractor never reads `tags`, so it would be silently dropped and the tool would compile, pass every gate, and just never match on tags. Add `{ "tags": "text" }` as the *last* entry in `fields` instead. And **a connector may declare at most one search tool that takes the extractor branch** — the emitted extractor is always named `fieldsOf`, so a second one in the same `src/search-filter.ts` would be a duplicate declaration.
- **A search tool is always a read.** `method`, `body` and a non-`read` `effect` are all validation errors on it — unlike a stub, it does not stand in for something that will later write.
- **Argument-carrying search tools inline their schema.** With no args of its own a tool calls the shared `searchToolInputSchema(maxLimit)`; declaring args means the shared two-key helper cannot express the shape, so the merged `z.object({ …args, query, limit })` is emitted inline instead.

**`filter.fields` is optional, and omitting it is the honest escape hatch.** Path and tag entries reach nested, projected and tag-bearing shapes, but not every hand-written corpus extractor — one that joins across arrays, flattens a computed field, or coerces a non-string value still has no spec expression. Omit `fields` and the emitter writes a **throwing stub** typed as `SearchFilter` for you to replace. The stub replaces the *filter*, not the extractor, and that placement is load-bearing rather than stylistic: `makeQueryFilter` calls the extractor once per row, so a throwing *extractor* never fires on an empty result set and the tool would report `{ matches: [] }` as success. Throwing from the filter position fires on every invocation.

**Standalone search needs `@nimbus-dev/sdk` ≥ 1.15.0**, the release the search kit landed in. Every standalone package declares `^4.0.0`, the SDK's current major, which carries it, so a search tool no longer raises the floor on its own. One search symbol is deliberately *not* in the SDK: `searchToolInputSchema` builds a zod schema, and the SDK ships with no runtime dependencies, so standalone packages define it locally in the same way they inline the `runReadOnly` glue.

## CLI tools: `impl: "cli"`

A `cli` tool runs one command line as a child process and returns what it prints, parsed as JSON — the shape nimbus-mcp-servers' cloud connectors (`aws`, `azure`, `gcp`) take. The connector declares the command once, in `cli`, and each tool adds its own words.

```jsonc
{
  "style": "hand-rolled",
  "cli": {
    "local": "ec2",
    "command": ["aws", "ec2"],
    "suffix": ["--output", "json"],
    "argGuard": "aws",
    "env": "aws"
  },
  "tools": [
    {
      "name": "aws_ec2_instance_describe",
      "description": "Describe one EC2 instance.",
      "impl": "cli",
      "command": ["describe-instances", "--instance-ids", "${arg.instanceId}"],
      "flags": [{ "name": "--region", "arg": "region", "omitWhen": "absent" }],
      "args": {
        "instanceId": { "type": "string" },
        "region": { "type": "string", "optional": true }
      }
    }
  ]
}
```

- **The argv is `[...cli.command, ...tools[].command, ...flags, ...cli.suffix]`**, with `gcloudProjectArgs()` before the suffix when `cli.projectArgs` is `"gcloud"`. A read runs it through the JSON runner `cli.local` names (`createCliJsonRunner` from `shared/cli-json-kit.ts`, spawning through `shared/nimbus-spawn.ts`), whose `label` is `serviceLabel`; a command that prints nothing returns `cli.empty`.
- **A word of `tools[].command` is a literal or exactly `${arg.X}`** — never a word with a reference inside it, because each element is one argv entry and there is no shell to split or join them. The argument must be declared, required (not `optional`, or carrying a `default`), and not `boolean`; a `number` is passed through `String(...)`.
- **`flags` is `query` for a command line.** Each entry is `{ name, arg, omitWhen?, map? }` with `query`'s rules — the `omitWhen`/undefinedness pairing, `map` keyed by the argument's `values` — and is pushed as two argv entries, the flag and its value. A flag's `name` must start with `-`.
- **Nothing a caller supplies can become a flag.** Every plain `string` argument of a `cli` tool is emitted through `cli.argGuard`'s shared schema (`cliArg`, `awsCliArg` or `azCliArg`) in place of `z.string()`, each of which refuses a value starting with `-`. The values the spec itself fixes are checked at parse time instead: an argument's `values` and a `map`'s values (a number by its string form) may not start with `-`; a `number` argument needs `min` ≥ 0; and a `default`, which is substituted after the schema has run and so never meets the guard, is checked here instead: a number must satisfy `min`, `max` and `int`, and a string must be a plain word every CLI's guard accepts (letters, digits, `.`, `_`, and a `-` that does not lead) within its length bounds.
- **`cli.env`** chooses the environment: the process's own (`process`), the four AWS credential variables trimmed and passed only when set (`aws`, emitted as a local `awsCliEnv()`), or the shared `gcloudEnv()` (`gcloud`).

**Writes run through the consent registrar, like any other write.** A `cli` write tool declares `mutates`, `recoverable` and `scopeTarget` as [Write safety](#write-safety-writescope-mutates-recoverable-scopetarget-and-prestate) describes; its handler spawns the full argv through `runCliOkThrowing` (`shared/run-cli-json.ts`), which throws on a non-zero exit, and returns `{ ok: true }`. An unrecoverable one declares **`preState.command`** instead of `preState.path`: words in the language of `tools[].command`, read through `cli.local` before the write runs. A `cli` connector whose every tool is a recoverable write declares no runner, so `cli.local` is named but never emitted.

**A `cli` write's scope target must reach the command it runs.** The consent registrar approves `scopeTarget.arg`; a command that never receives that value acts on whatever the CLI is configured for, so the scope approved and the resource changed could differ. So `scopeTarget.arg` must appear as a whole `${arg.X}` word of `command` or as a flag with no `omitWhen` and no `map` (`{ "name": "--project", "arg": "project" }`), so the value sent is the value approved, and, when the write reads a before-state, as a word of `preState.command` too. For the same reason **`cli.projectArgs` is refused beside any `cli` write**: `gcloudProjectArgs()` appends the *configured* project to every argv, a write's included. A gcloud connector with writes passes the project it is scoped to through each tool's own words, as nimbus-mcp-servers' `gcp` does.

**Rejected at parse time:** a `cli` tool with `path`, `query`, `pathWhen`, `body`, `rows`, `filter` or a non-GET `method` (`effect` says whether it writes); a `cli` tool without `command`; `command`, `flags` or `preState.command` on a tool that is not `cli`, and `preState.path` on one that is; a `cli` block with no `cli` tool, or a `cli` tool with no `cli` block; `cli` on a `rest-kit` connector, whose registrar performs an HTTP request itself; and any `${` in `cli.command` or `cli.suffix`, which every tool shares and which are passed literally. `fetchHelper` becomes optional: required only when a tool fetches over HTTP — a REST or search tool, or any tool's `preState.path`.

**The standalone target refuses a `cli` spec**, by name. The runner, the argument guards and the spawn chokepoint are nimbus-mcp-servers modules, `@nimbus-dev/sdk` has no equivalent, and copying them from that AGPL repository is not an option. Generate into a nimbus-mcp-servers checkout instead.

**`--from-connector` reads `cli` tools back** in exactly the forms above: the runner, the `awsCliEnv` builder (matched on its whole text), each tool's argv, flag lines and tail, and a write's before-state read. Two facts cannot be recovered and are filled in, as `effect` is: a connector with no runner prints no `cli.local` or `cli.empty`, so the deriver writes `cliRunner` and the default; and a `cli` write carries no HTTP method to say `write` from `delete`, so when the manifest wants both the last `cli` write takes `delete` and the attribution is reported ambiguous.

`zzcli` (read-only-kit, AWS), `zzcliwrite` (hand-rolled, gcloud, both write kinds, the scoped project passed explicitly) and `zzcliproject` (read-only-kit, gcloud with `projectArgs`, and a command of one enum word followed by a flag) are the fixtures that exercise it.

## Env auth: `authScheme`, `extraHeaders`, `tokenLocal` and one-var `basic`

An env entry's `auth` decides what the function named by `local` returns. Without it, that function
is a plain `(): string` handing back the variable's trimmed value. With it, the function returns a
`Record<string, string>`: an `Authorization` entry (or, under `auth: "headers"`, one entry per
`headerNames` name), then anything `extraHeaders` adds, then a trailing
`Accept: "application/json"`. The four fields below shape that object; `client-credentials`, the
fifth mode, is a different construct and has [its own section](#oauth-client-credentials).

**All of this is `hand-rolled` and `read-only-kit` only.** A `rest-kit` connector emits no env
accessor — `makeRestToolRegistrar` resolves the credential itself and writes its own
`Authorization` — so `authScheme`, `extraHeaders` and `tokenLocal` are **rejected at parse time**
on `style: "rest-kit"` rather than accepted and dropped at emission. rest-kit's static-header seam
is `fetchHelper.inlineHeaders`; it has no equivalent for a scheme word, which is a
[recorded gap](./ROADMAP-LIMITATIONS.md). The style's other env rules make that list
exhaustive: a rest-kit connector already must declare exactly one `auth: "bearer"` single-var
entry, and under that shape no other optional env field survives to be dropped.

**Every accessor must have a caller.** On `hand-rolled` and `read-only-kit`, an env entry whose
`local` is named by nothing — not `fetchHelper.headers`, not a `${env.<local>}` in the fetch
helper's `base` or `inlineHeaders`, not a `${env.<local>}` in a tool's `path`, `pathWhen` path or
`preState.path` — is refused by `validateSpec`, naming the accessor. The emitter would declare a
function nothing calls, and nimbus-mcp-servers' `bun run check` refuses that twice (Biome's
`noUnusedVariables`, `tsc`'s TS6133).
The fetch helper's references count only when a fetch helper is emitted: a spec whose tools
are all stubs (or that has none) emits none, so its `headers` accessor calls nothing.

### `authScheme` — the scheme word in the `Authorization` value

`auth: "bearer"` emits `` Authorization: `Bearer ${t}` ``. `authScheme` replaces the word:

```jsonc
{ "vars": ["ACME_TOKEN"], "local": "authHeader", "auth": "bearer", "authScheme": "Token" }
```

emits `` Authorization: `Token ${t}` ``.

**The separating space is the emitter's, not part of the value** — write `"Token"`, never
`"Token "`. Measured 2026-08-14 over the pre-move `packages/mcp-connectors` at tree `23c90b92`, re-run with

```bash
grep -rhoE 'Authorization: *`[A-Za-z][A-Za-z0-9-]* \$\{' --include=*.ts .
```

from that directory: 53 sites write `Bearer `, and every one of the six alternate sites is a single
word followed by exactly one space — `Token ` ×3 (`dbt`, `flagsmith`, `readwise`), `token `
(`snyk`), `Bot ` (`discord`), `ApiKey ` (`elasticsearch`) and `Basic ` (`ramp`'s
client-credentials exchange, which is not an `env[]` accessor at all). A field carrying its own
space could express a spacing nothing writes, and would leave the deriver an open string to invert
instead of one quasi shape.

**The character class is an allowlist on purpose**, `^[A-Za-z][A-Za-z0-9-]*$`, and that is a
security decision rather than a tidiness one. The value is spliced into a template literal — the
same position in which `env[].prefix` once admitted an executable IIFE into the `Authorization`
header of every request — so an allowlist makes every dangerous sequence unrepresentable, where a
denylist would only enumerate the ones somebody thought of.

**Rejected at parse time:** `authScheme` on any `auth` mode other than `"bearer"` (no other mode
emits a scheme word), and `"authScheme": "Bearer"` — that is the default, and two spellings of one
emitted value is exactly what this rule prevents. It also keeps the deriver total: recovering
`Bearer ` omits the field, and no other legal input produces those bytes.

### `extraHeaders` — static, literal-valued headers beside the auth one

```jsonc
{
  "vars": ["INTERCOM_TOKEN"], "local": "authHeader", "auth": "bearer",
  "extraHeaders": { "Intercom-Version": "2.11" }
}
```

Entries are emitted **between the `Authorization` entry and the trailing `Accept`**, in the order
the spec writes them — the position all three corpus instances use. Measured 2026-08-14 over
the pre-move `packages/mcp-connectors` at tree `23c90b92`: `intercom`'s `"Intercom-Version": "2.11"`,
`snowflake`'s `"Content-Type": "application/json"` and `zotero`'s `"Zotero-API-Version": "3"`, each
sitting in exactly that slot. Values reach the emitter through `JSON.stringify` and are not a raw
splice, so no guard beyond the key rule is needed on them.

**The key rule is `^[A-Za-z][A-Za-z0-9-]*$`, and the leading *letter* is the load-bearing half.**
JS hoists integer-like keys to the front of an object in numeric order, so a key of `"1"` would
emit ahead of `Authorization` wherever the spec put it — position is the whole point of this field,
and a rule that let one key jump the queue would break it silently. The rest of the class is
ordinary header-name hygiene, no more.

**Rejected at parse time:**

- `extraHeaders` with `auth` absent, or `auth: "client-credentials"`. The allowlist is positive —
  `"bearer"`, `"basic"`, `"headers"` — rather than "not client-credentials", because with no `auth`
  the accessor takes the plain `(): string` branch and returns no header object at all: the field
  would validate and then silently vanish at emission.
- a key colliding **case-insensitively** with `Accept`, with `Authorization`, with one of this
  entry's own `headerNames`, or with **another `extraHeaders` key of the same entry**. This is not a
  duplicate object key — `{ accept, Accept }` compiles, lints and passes every byte gate — but
  `fetch` builds a `Headers` from the object, which normalizes field names, and the two would
  combine into one header carrying both values. All four sources are checked against one set, so
  `{ "X-Api": "1", "x-api": "2" }` is refused for the same reason and by the same rule as a clash
  with `Accept`. A clash with a `headerNames` entry says so in the message, because fixing it means
  editing a different field.

### `tokenLocal` — splitting the read out of the wrapper

`tokenLocal` splits a single-var auth accessor into two functions: a `(): string` reader named by
this field, which reads and guards the variable, and `local`, reduced to a wrapper built from
whichever `auth` mode the entry declares. `lever` is the shape:

```jsonc
{ "vars": ["LEVER_API_KEY"], "local": "authHeader", "tokenLocal": "apiKey", "auth": "basic" }
```

emits `function apiKey(): string` doing the read, and
`function authHeader(): Record<string, string>` returning
`{ Authorization: encodeBasicAuthHeader(apiKey(), ""), Accept: "application/json" }`.

**The rule is one sentence with no mode list: a single `vars` entry and any `auth` mode.** It was
bearer-only; two-var `basic` and `client-credentials` are excluded by the var count rather than by
name, so a future mode needs no edit to this rule. Omitting `tokenLocal` keeps the single fused
accessor, which is what `newrelic`, `datadog`, `grafana` and `sentry` emit.

**Rejected at parse time:** more than one `vars` entry; no `auth` mode at all (there would be no
wrapper for the reader to feed, and `local` would be emitted as a plain `(): string`); a
`tokenLocal` equal to `local`, since the two name two functions in the same module; and
`tokenLocal` combined with `prefix` or `suffix`. That last one matters only under `auth: "basic"`,
the one mode that permits affixes at all, and it is a refusal rather than a gap: the split wrapper
would emit `` encodeBasicAuthHeader(`${prefix}${apiKey()}`, "") ``, and no recognizer reads a
decorated call — the deriver would recover the reader as a plain accessor, leave the wrapper
unclaimed, and drop `tokenLocal`, `auth` and `prefix` rather than round-tripping. Decorate the
credential in a fused accessor instead.

### One-var `basic`

`auth: "basic"` takes **one or two** `vars`. Two are a username and a password. One is a credential
passed as the **username**, with a literal `""` password:
`encodeBasicAuthHeader(apiKey(), "")`.

**There is no field choosing which half is empty, because the corpus never chooses.** Measured
2026-08-14 over the pre-move `packages/mcp-connectors` at tree `23c90b92`, re-run with
`grep -rn "encodeBasicAuthHeader(" --include=*.ts .` from that directory and excluding `shared/`:
five call sites, of which two supply an empty half — `greenhouse` and `lever`, both
`encodeBasicAuthHeader(apiKey(), "")` — and **nothing writes `("", key)`**. The other three
(`airflow`, `jenkins`, `zendesk`) pass two real values. A direction field would be a spec surface
with one legal setting.

`prefix`/`suffix` stay legal on a `basic` entry — the one exception to the rule that an entry
declaring `auth` may not declare them — because on this mode they have a position to occupy: they
decorate the **username** argument to `encodeBasicAuthHeader`, which is `zendesk`'s
`` `${email}/token` ``. They may not be combined with `tokenLocal`; see above.

## OAuth: `client-credentials`

An env entry may declare `"auth": "client-credentials"` instead of `"bearer"`, `"basic"` or `"headers"`:

```jsonc
{
  "vars": ["ACME_CLIENT_ID", "ACME_CLIENT_SECRET"],
  "local": "authHeaders",
  "auth": "client-credentials",
  "tokenUrl": "https://api.acme.com/oauth/token",
  "scope": "items:readwrite",
  "credentialsIn": "basic"
}
```

This exchanges the two `vars` (client id, then secret) for a bearer token by POSTing form-encoded `grant_type=client_credentials` (plus `scope`, when given) to `tokenUrl`, then caches it: `expires_in` is read and the token renewed a little early, with the skew halved for short-lived tokens that would otherwise be treated as already expired and re-exchanged on every call. A response with no `expires_in` is cached for the process lifetime, since treating its absence as "expired" would re-exchange on every call.

There is **no refresh-token flow and no authorization-code flow** — no connector in the corpus has either, so adding them would be speculative.

`credentialsIn` controls how the id and secret reach the token endpoint: `"basic"` sends them as an `Authorization: Basic` header (as Nimbus's `ramp` does); `"body"` puts `client_id`/`client_secret` in the form body (as `looker`, `powerbi`, `teams` and `wiz` do). `scope` is optional; exactly two `vars`, `tokenUrl` and `credentialsIn` are required. The one style it cannot pair with is **`rest-kit`**, because that registrar resolves a single bearer credential itself and has no seam for a token exchange; `hand-rolled` and `read-only-kit` both accept it, and the latter emits the same module-scope exchange above a `runReadOnlyMcpConnector` call. A connector may declare **at most one** `client-credentials` entry — the exchange declares `token` and `cachedToken` at module scope, so a second would redeclare both.

## Contract versions: `contractVersions`

`contractVersions` declares the contract versions the connector speaks, as an array of strings such as `["1"]`. It is emitted into `nimbus.extension.json` immediately before `minNimbusVersion`, matching the manifest's field order, and the key is left out entirely when the spec does not declare it, so every spec written before the field existed emits the same manifest.

A contract version is a positive integer without leading zeros (nimbus-sdk section 3), written as a string and matched ASCII-only by `^[1-9][0-9]*$`. `"0"`, `"01"`, `""` and non-ASCII digits such as `"١"` are rejected, as is an empty array and a list that repeats a version. At the standalone target a declaring spec also changes the package: it gains `src/handshake.ts`, and `src/server.ts` awaits `openMcpInput()` before it connects MCP, so the connector answers the gateway's hello first. A spec that omits the field emits no prologue and writes no hello, which is what Nimbus expects of an extension that declares nothing. The servers target refuses a spec that declares it, naming `--standalone`.

## Reserved identifiers

The emitter declares module-scope names of its own, so a spec may not reuse them. `local` names, `registrar` names and similar spec-supplied identifiers are validated against `RESERVED_IDENTIFIERS` in `src/validate.ts`, which is the authoritative list. Reusing one is a validation error rather than a package that emits two declarations of the same name and fails its own `typecheck`.

The contract-version handshake adds `input` and `openMcpInput` (the bootstrap's import and the constant it awaits it into, at module scope for `hand-rolled` and `rest-kit`), the names `src/handshake.ts` declares or imports (`Readable`, `CONTRACT_HANDSHAKE_EXIT`, `NdjsonLineReader`, `performHandshake`, `DECLARED_CONTRACT_VERSIONS`), and the globals it reads (`AsyncIterator`, `AsyncGenerator`, `Uint8Array`, `Symbol`, `TextEncoder`). They are reserved whether or not the spec declares `contractVersions`, for the same reason every other entry is.

The list covers the OAuth path (`token`, `cachedToken`, `encodeBasicAuthHeader`), the write path (`URLSearchParams`, `<local>Send`), the `read-only-kit` and search paths (`runReadOnlyMcpConnector`, `ZodToolRegistrar`, `searchToolInputSchema`, `matchesResult`, `McpListResult`, `ZodObjectSchema`, `SearchMatchOptions`, `root`), and the globals emitted code calls (`fetch`, `process`, `JSON`, …).

They are reserved **unconditionally**, not only for specs that use the feature — the list is checked before any style or tool kind is considered, and conditional entries would mean a spec validating or failing depending on a field elsewhere in the file. Two names are worth calling out:

- **`token`** — a spec that named an env `local` `"token"` and validated under 0.2.2 is now rejected. Rename the local; nothing else changes.
- **`root`** — an ordinary word, and a search tool with `rows` emits `const root = await <fetchHelper.local>(…)`. A fetch helper named `root` would emit `const root = await root(…)`, a use-before-declaration error rather than a shadow.

## Editor support: the published JSON Schema, and what it cannot check

The spec language is published as a JSON Schema at [`schema/connector-spec.schema.json`](../schema/connector-spec.schema.json), generated from `ConnectorSpecSchema` itself — `bun run schema` rewrites it, and `test/schema.test.ts` byte-compares the checked-in file against a fresh build, so the document cannot drift from the language it describes. It ships in the npm package too, at `node_modules/create-nimbus-connector/schema/connector-spec.schema.json`.

**Reference it with an editor-side mapping, not with a `$schema` key inside the spec file.** `ConnectorSpecSchema` is a `z.strictObject`, so a spec carrying `"$schema": …` is refused with `Unrecognized key: "$schema"` — that route would make the file validate in the editor and fail at the CLI, which is the opposite of the point. In VS Code, map the glob instead:

```json
// .vscode/settings.json
{
  "json.schemas": [
    {
      "fileMatch": ["*.spec.json"],
      "url": "https://raw.githubusercontent.com/nimbus-agent/create-nimbus-connector/main/schema/connector-spec.schema.json"
    }
  ]
}
```

**And read what it is worth before trusting it.** Refinements enforced by `parseSpec` and `validateSpec` (cross-field rules, reserved identifiers, style-specific requirements) cannot be expressed in JSON Schema and are **not** represented here. A spec that validates against this schema may still be rejected by the generator. An argument declaring `default` without `optional: true`, a `fetchHelper.base` of `https://api.acme.test/${(() => Date.now())()}` — an interpolation spliced raw into the generated source and evaluated on every request — and an env `local` named `token` are each green in an editor and refused by the CLI. Completion and structural checking are what the schema buys you; `bun src/cli.ts --spec <path> --dry-run` is what tells you the spec is actually accepted.
