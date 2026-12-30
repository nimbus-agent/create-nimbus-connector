# Changelog

## Unreleased

Hand-written. Recorded here because release-please derives its entries from commit subjects,
and a change to the BYTES a generated connector contains is something an existing user needs
told even when no subject line would say so.

**Move these notes down under their version when a release is cut.** release-please inserts
its generated section *below* this one rather than above it, so the move is manual — notes
left here read as unreleased long after they shipped, which is exactly what happened to the
0.4.0, 0.5.0 and 0.6.0 blocks now filed under those versions.

That is no longer only a convention. `.github/workflows/release.yml` refuses to publish
unless this section's last non-blank line is the placeholder `*Nothing pending.*` and the
section carries no `###` sub-heading and no bulleted entry. The gate runs before
`npm publish`, because npm cannot unpublish after 72 hours; the recovery path when it fires
is written next to the step.

*Nothing pending.*

## [0.20.7](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.20.6...create-nimbus-connector-v0.20.7) (2026-12-30)


### Bug Fixes

* keep an edited standalone package, and give OpenAPI tools valid names ([#213](https://github.com/nimbus-agent/create-nimbus-connector/issues/213)) ([befe47d](https://github.com/nimbus-agent/create-nimbus-connector/commit/befe47d3adab8053d0e3f4ae3906ac783a5c00b1))

### What a user of this generator has to know

- **A `--standalone` run into a folder that already holds files is refused** and writes nothing. It
  used to replace every file, and with them the handlers you had filled in. A script that
  regenerates in place now needs `--force`.
- **`--from-openapi` names its tools in snake_case, after the connector:** `listWidgets` in a
  document titled *Acme* becomes `acme_list_widgets`. It used to copy the `operationId`, which
  nimbus-mcp-servers refuses for most documents. `--op` still takes the `operationId` as written. A
  spec printed earlier keeps its names.
- **A spec whose path uses an optional argument with no default is refused**, unless an earlier
  `pathWhen` entry handles its absence. The package it generated did not compile, or requested
  `/x/undefined`.

## [0.20.6](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.20.5...create-nimbus-connector-v0.20.6) (2026-12-30)


### Bug Fixes

* support OpenAPI 3.1 nullable scalar unions ([#204](https://github.com/nimbus-agent/create-nimbus-connector/issues/204)) ([69ea6a0](https://github.com/nimbus-agent/create-nimbus-connector/commit/69ea6a0401861260a49b9769932e95e0f7a2453c))

## [0.20.5](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.20.4...create-nimbus-connector-v0.20.5) (2026-12-29)


### Bug Fixes

* an overridden path-level parameter no longer blocks its operation ([#211](https://github.com/nimbus-agent/create-nimbus-connector/issues/211)) ([b761903](https://github.com/nimbus-agent/create-nimbus-connector/commit/b7619036575abb95535359aa99ba0e646efb4c52))
* defer OpenAPI reference resolution to selected operations ([#200](https://github.com/nimbus-agent/create-nimbus-connector/issues/200)) ([db66305](https://github.com/nimbus-agent/create-nimbus-connector/commit/db66305c9788b3ace0ee4b3ee903259ac04af72e))
* **deps:** update the packages and the versions a generated connector declares ([#207](https://github.com/nimbus-agent/create-nimbus-connector/issues/207)) ([f01d586](https://github.com/nimbus-agent/create-nimbus-connector/commit/f01d58600876bf5a7453edc6180da0e80bc9e032))
* **emit:** a standalone connector gets its credentials inside Nimbus ([#210](https://github.com/nimbus-agent/create-nimbus-connector/issues/210)) ([1f0ddad](https://github.com/nimbus-agent/create-nimbus-connector/commit/1f0ddad0aba55aa7cbf3ee8b9b215e29c72da316))
* **emit:** the README of a command-line connector says how its tool signs in ([#206](https://github.com/nimbus-agent/create-nimbus-connector/issues/206)) ([0e28e63](https://github.com/nimbus-agent/create-nimbus-connector/commit/0e28e63f70ffb761af3e781bd30b64a1d1ef365c))

### The README of a connector that runs a command-line tool says how that tool signs in

For the servers target, the README of a connector with `cli` tools now names the tool it runs and the
variables that are passed on to it, or says that there are none. Until now it said nothing about
credentials, and nimbus-mcp-servers' own `bun run check` refused such a connector. **Regenerating one
changes its `README.md`** and nothing else.

### Generated connectors declare newer versions

A standalone package now declares `@modelcontextprotocol/sdk` `1.32.3` (was `1.32.0`), `zod` `^4.6.7`
(was `^4.6.5`), and for development `typescript` `^7.1.2` (was `^7.0.2`) and `@biomejs/biome`
`^2.6.12` (was `^2.5.15`), with the `$schema` of its `biome.json` to match. For the servers target
outside a checkout, `@modelcontextprotocol/sdk` moves from `1.32.2` to `1.32.3`, the version
nimbus-mcp-servers declares. **Regenerating a connector changes its `package.json`**, and for a
standalone package its `biome.json`; no generated source file changes.

### A standalone connector gets its credentials inside Nimbus

The `nimbus.extension.json` of a `--standalone` connector now has `credentials`, one for each variable
the connector reads (`ACME_TOKEN` of connector `acme` becomes `token`), and its README gives the steps:
`nimbus extension install`, `approve` and `credential set`. Until now the README said to export the
variables and register the connector. Nimbus does not pass those on, so every call answered "ACME_TOKEN
is not set". The manifest's `author` is now `TODO: your name` instead of `Nimbus`, because the connector is yours.
**Regenerating a standalone connector changes its `nimbus.extension.json` and `README.md`.** The servers
target is unchanged.

A wrong connector name on the command line is refused at once, instead of after the first questions with
an error about the base URL.

## [0.20.4](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.20.3...create-nimbus-connector-v0.20.4) (2026-12-28)


### Bug Fixes

* **emit:** the servers target asks for SDK 4.2, as nimbus-mcp-servers does ([#202](https://github.com/nimbus-agent/create-nimbus-connector/issues/202)) ([f8531da](https://github.com/nimbus-agent/create-nimbus-connector/commit/f8531da77d791b8691628432fdded97710a38b66))

## [0.20.3](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.20.2...create-nimbus-connector-v0.20.3) (2026-12-27)


### Bug Fixes

* a generated connector passes the connectors repository's checks again ([#184](https://github.com/nimbus-agent/create-nimbus-connector/issues/184)) ([e29c958](https://github.com/nimbus-agent/create-nimbus-connector/commit/e29c9582a358c9c2c4e35b8bf7abf09823a5c7d8))
* standalone packages depend on @nimbus-dev/sdk 4 ([#183](https://github.com/nimbus-agent/create-nimbus-connector/issues/183)) ([8fddef4](https://github.com/nimbus-agent/create-nimbus-connector/commit/8fddef49266b881d3d55f9a7ebd1dcecfe53278d))

### Standalone packages depend on `@nimbus-dev/sdk` `^4.0.0`

A `--standalone` package's `package.json` now declares `"@nimbus-dev/sdk": "^4.0.0"` where it
declared `^3.0.0`, so **regenerating a standalone package changes its `package.json`**. The servers
target is unchanged. SDK 4.0.0's breaking change is in its agents module, which no generated file
imports.

### The servers target passes nimbus-mcp-servers' own checks again

Two things changed there, and **a connector generated for the servers target failed that
repository's `bun run check`**. Regenerating one changes these files:

- `src/server.ts` (`hand-rolled` and `rest-kit`): `createConnectorServer` takes only the server's
  name since 0.37.2, and every connector reports the package's version. The call no longer passes
  `version: "0.1.0"`. `--from-connector` reads the new form and refuses the old one.
- `README.md` (every style): it names the variables the connector reads and, for a connector with
  write tools, the write scope they need outside the gateway.

## [0.20.2](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.20.1...create-nimbus-connector-v0.20.2) (2026-12-22)


### Bug Fixes

* print the write-scope and CLI entries where nimbus-mcp-servers keeps them now ([#179](https://github.com/nimbus-agent/create-nimbus-connector/issues/179)) ([1786ed0](https://github.com/nimbus-agent/create-nimbus-connector/commit/1786ed0c4f785edecb99cbc416ca1f07b9dfcb6b))

### Breaking: `<`, `>`, U+2028 and U+2029 in a spec value are escaped

Spec values written into generated source as string literals (header names and values, env var
names, auth schemes, token URLs, `fetchHelper.base`, `serviceLabel`) now escape `<`, `>`, U+2028 and
U+2029 as `\u` sequences. The literal denotes the same string, and a value without those characters
emits **byte-for-byte what it did before**: every byte-locked fixture is unchanged. **Regenerating a
connector whose spec holds one of them changes its bytes**, which breaks a user who pins them. The
generated connector behaves the same.

## [0.20.1](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.20.0...create-nimbus-connector-v0.20.1) (2026-12-11)


### Bug Fixes

* say why the servers target refuses contractVersions — the gateway never handshakes a bundled connector ([#169](https://github.com/nimbus-agent/create-nimbus-connector/issues/169)) ([15fa673](https://github.com/nimbus-agent/create-nimbus-connector/commit/15fa67334dc33fc09461fdf4ce2238629bd80c40))

## [0.20.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.19.0...create-nimbus-connector-v0.20.0) (2026-12-10)


### Features

* a --standalone connector that declares contractVersions handshakes before MCP ([#164](https://github.com/nimbus-agent/create-nimbus-connector/issues/164)) ([f233087](https://github.com/nimbus-agent/create-nimbus-connector/commit/f233087b9ab1a8629eca161cd3a2df258f8ba445))


### Bug Fixes

* file the 0.19.0 envAuthHeaders note under its version so releases publish again ([#165](https://github.com/nimbus-agent/create-nimbus-connector/issues/165)) ([a456bc8](https://github.com/nimbus-agent/create-nimbus-connector/commit/a456bc8e940c0ea2181aa1df1dbea520c04ca41e))

### Breaking: standalone packages depend on `@nimbus-dev/sdk` `^3.0.0`

A `--standalone` package's `package.json` now declares `"@nimbus-dev/sdk": "^3.0.0"` where it
declared `^2.0.0`, so **regenerating a standalone package changes its `package.json`**. The servers
target is unchanged. A package that declares `contractVersions` imports `performHandshake` and
`NdjsonLineReader`, which need SDK 2.3.0 or later, and RFC-0024 — the manifest validator accepting
the object-form `permissions` this generator emits — will ship in a 3.x release. A caret range never
crosses a major, so `^2.0.0` could never install it.

### Breaking: newly reserved identifiers

The handshake adds twelve names to `RESERVED_IDENTIFIERS`: `openMcpInput`, `input`, `Readable`,
`CONTRACT_HANDSHAKE_EXIT`, `NdjsonLineReader`, `performHandshake`, `DECLARED_CONTRACT_VERSIONS`,
`AsyncIterator`, `AsyncGenerator`, `Uint8Array`, `Symbol` and `TextEncoder`. They are reserved for
every spec, declaring or not, so **a spec that uses one as a local, fetch-helper, env-local or
argument-local name now fails validation**. `input` is the one a real spec is most likely to use.
The fix is a rename.

### `contractVersions`: the contract-version handshake, standalone only

A spec may declare `contractVersions`, the contract versions its connector speaks. On the standalone
target that emits `src/handshake.ts`, and the connector handshakes with the gateway before it serves
MCP; a refused handshake exits with code 20. The servers target refuses a spec that declares it, and
says to use `--standalone`. A spec that does not declare it emits byte-identical output, apart from
the SDK range above.

## [0.19.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.18.0...create-nimbus-connector-v0.19.0) (2026-12-08)


### Features

* the shared client's header accessor is envAuthHeaders(...) on the servers target ([#161](https://github.com/nimbus-agent/create-nimbus-connector/issues/161)) ([8d8bd2a](https://github.com/nimbus-agent/create-nimbus-connector/commit/8d8bd2acad9c47c9b4be2a0c7a643b83854914bb))


### Bug Fixes

* **ci:** give the published-tarball verification a 15-minute propagation window ([#160](https://github.com/nimbus-agent/create-nimbus-connector/issues/160)) ([cffad03](https://github.com/nimbus-agent/create-nimbus-connector/commit/cffad032cc599f84f0509f4e958cc1001e2d4900))

### Breaking: the shared client's header accessor is `envAuthHeaders(...)`

On the servers target, a connector on the shared JSON client whose header accessor is one required
token (`auth: "bearer"`, or `auth: "headers"` with one header; no `default`, no `tokenLocal`) no
longer emits that accessor: the client's config calls `shared/env-json-api.ts`'s
`envAuthHeaders({ env, scheme?, header?, extra? })` instead, as most live connectors do.
**Regenerating such a connector changes its `src/tools.ts`**. The headers sent are the same.
`envAuthHeaders` is newly reserved. A spec derived from such a module names the accessor
`authHeaders`, since the module no longer spells its name.

## [0.18.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.17.0...create-nimbus-connector-v0.18.0) (2026-12-08)


### Features

* env accessors on the shared client read through requiredEnv and optionalEnv ([#159](https://github.com/nimbus-agent/create-nimbus-connector/issues/159)) ([577b39e](https://github.com/nimbus-agent/create-nimbus-connector/commit/577b39ec4f78b8a72df417979a7d445acc07fcd7))
* query tools fetch through the shared JSON client on the servers target ([#157](https://github.com/nimbus-agent/create-nimbus-connector/issues/157)) ([0fb887c](https://github.com/nimbus-agent/create-nimbus-connector/commit/0fb887c324f6ffa6b5499326626dcd7183e2ffd0))

### Breaking: query tools fetch through the shared JSON client too

On the servers target, a `hand-rolled` or `read-only-kit` connector with a `query` entry (on a tool
or a `pathWhen` guard) no longer keeps the hand-written `fetch` helpers: it fetches through
`createJsonGetter` / `createJsonSender` like every other connector there, and each query tool builds
a relative path the way the live connectors do — `const search = new URLSearchParams()`, one
`search.set(...)` per entry, and `` `/v1/items?${search.toString()}` `` (or, when every entry is
guarded, `const qs = search.toString()` and a `?` only when `qs` is not empty). **Regenerating such a
connector changes its `src/tools.ts`**, and its behaviour, as the 0.17.0 note below describes for
the shared client. The query string itself is serialized as before: `new URL`'s `searchParams` is a
`URLSearchParams` too.

**To keep the old bytes**, set `"fetchHelper": { …, "handWritten": true }`; `--from-connector` sets
it for you when it reads a query connector generated by 0.17.0 or earlier. A connector with an absolute tool path, or a query
on a path holding a `#`, an unencoded `${arg.X}` or an `${env.X}`, keeps the hand-written helpers
without it. `rest-kit` and the standalone target are unchanged. `search` and `qs` are newly reserved identifiers, so a hoisted
argument (one with a `default`, or a `boolean`) of either name is now refused at parse time. See
`docs/SPEC-RULES.md`'s *Conditional query parameters*.

### Breaking: env accessors on the shared client read through `requiredEnv` / `optionalEnv`

On the servers target, a connector on the shared JSON client now reads its env through that module's
own readers: `const t = requiredEnv("X_TOKEN")` in place of the inline read and its one-var guard,
and `optionalEnv("X_URL", "<default>")` in place of `process.env["X_URL"]?.trim() || "<default>"`.
**Regenerating such a connector changes its `src/tools.ts`**; behaviour does not change (both trim,
and the error message is the same). A guard over several vars keeps its inline form. `handWritten`
connectors, `rest-kit` and the standalone target are unchanged. `requiredEnv` and `optionalEnv` are
newly reserved identifiers.

## [0.17.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.16.0...create-nimbus-connector-v0.17.0) (2026-12-08)


### Features

* **derive:** read the two bootstrap forms live connectors write ([#154](https://github.com/nimbus-agent/create-nimbus-connector/issues/154)) ([f3c2a56](https://github.com/nimbus-agent/create-nimbus-connector/commit/f3c2a56f0343f3de243bbd1c01b4d8cacdfff6d8))
* fetch through shared/env-json-api.ts on the servers target ([#156](https://github.com/nimbus-agent/create-nimbus-connector/issues/156)) ([f778518](https://github.com/nimbus-agent/create-nimbus-connector/commit/f77851810ce667f45619863a8f0ab828b59e51fa))

### Breaking: servers-target connectors fetch through `shared/env-json-api.ts`

A `hand-rolled` or `read-only-kit` connector generated for nimbus-mcp-servers now reads through
`createJsonGetter` and writes through `createJsonSender`, the shared JSON client the live connectors
there use, instead of two hand-written `fetch` helpers. **Regenerating an existing connector changes
its `src/tools.ts`**, and its behaviour on the write side: a non-2xx error reads
`<label> <METHOD> <path> <status>: …`, an empty or non-JSON response returns `{}` instead of `null`, a
redirect is refused, and a bodiless request sends no `Content-Type`. Reads follow only a same-origin
redirect.

**To keep the old bytes**, set `"fetchHelper": { …, "handWritten": true }`; `--from-connector` sets it
for you when it reads a connector generated by 0.16.0 or earlier. A spec with a `query` entry,
`normalizeLeadingSlash`, `jsonFallbackRaw` or a `client-credentials` headers accessor keeps the
hand-written helpers without it. `rest-kit` and the standalone target are unchanged. `createJsonGetter`,
`createJsonSender`, `JsonApiConfig` and `apiConfig` are newly reserved identifiers. See
`docs/SPEC-RULES.md`'s *The servers target's fetch helpers*.

## [0.16.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.15.0...create-nimbus-connector-v0.16.0) (2026-12-08)


### Features

* generate CLI-backed connectors (impl: "cli") ([#151](https://github.com/nimbus-agent/create-nimbus-connector/issues/151)) ([b552fcb](https://github.com/nimbus-agent/create-nimbus-connector/commit/b552fcb80db95e8d4da6d9896deab80c2bad21d6))

## [0.15.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.14.0...create-nimbus-connector-v0.15.0) (2026-12-07)


### Features

* **derive:** report unreadable --from-connector input as a blocker, and the recovered title ([#144](https://github.com/nimbus-agent/create-nimbus-connector/issues/144)) ([d362fa9](https://github.com/nimbus-agent/create-nimbus-connector/commit/d362fa92547eb278a9fa873f2cf422b7fbe91335))
* enum arguments, query maps, and a query per pathWhen guard ([#148](https://github.com/nimbus-agent/create-nimbus-connector/issues/148)) ([180e44c](https://github.com/nimbus-agent/create-nimbus-connector/commit/180e44c2bc89df1d7d4b251a41d1cd2c6b60667e))


### Bug Fixes

* **derive:** pin the property shorthand spelling in objectProps ([#143](https://github.com/nimbus-agent/create-nimbus-connector/issues/143)) ([0502067](https://github.com/nimbus-agent/create-nimbus-connector/commit/0502067933adc602935926ddac5ce0bcb33eff00)), closes [#82](https://github.com/nimbus-agent/create-nimbus-connector/issues/82)
* reject a second positional connector name instead of keeping the last ([#142](https://github.com/nimbus-agent/create-nimbus-connector/issues/142)) ([366f637](https://github.com/nimbus-agent/create-nimbus-connector/commit/366f6377999f3cdaca579818f33aa3564b0f680c)), closes [#40](https://github.com/nimbus-agent/create-nimbus-connector/issues/40)
* scope hoisted argument locals to their own tool in validation ([#145](https://github.com/nimbus-agent/create-nimbus-connector/issues/145)) ([ab33397](https://github.com/nimbus-agent/create-nimbus-connector/commit/ab3339729574bc436aa375c7776e4524399dc6ab)), closes [#83](https://github.com/nimbus-agent/create-nimbus-connector/issues/83)

## [0.14.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.13.4...create-nimbus-connector-v0.14.0) (2026-12-04)


### Features

* target nimbus-mcp-servers by default ([#140](https://github.com/nimbus-agent/create-nimbus-connector/issues/140)) ([22a036f](https://github.com/nimbus-agent/create-nimbus-connector/commit/22a036fe9af3ebdb1c1b704477ba80a847fe4871))

### Breaking: the default target is now nimbus-mcp-servers

The generator writes the layout the live `nimbus-mcp-servers` repository uses, not the deleted
`packages/mcp-connectors/` layout. `--standalone` output is unchanged.

**What you must change.**

- **Run it from inside a nimbus-mcp-servers checkout.** The default output is `connectors/<name>/`
  there (a `src/server.ts` bootstrap, a `src/tools.ts` with `register<Title>Tools` and
  `<ID>_TOOL_NAMES`, `../../../shared/*` imports, a tsconfig extending `../../tsconfig.base.json`,
  `private: true`). The CLI finds the checkout by walking up from `--out-dir` or the current
  directory, registers the root `package.json` `exports` key and reads the dependency ranges from the
  root. Outside a checkout it writes `connectors/<name>/` and says root edits were skipped. Anything
  that expected `packages/mcp-connectors/<name>/` must be repointed.
- **Apply the printed steps.** The CLI prints, and never makes, the edits the checkout still needs:
  the count in `scripts/connector-gates.test.ts`, the counts in `docs/standalone-launcher.md`, and for a
  write connector the `WRITES` entry and import in `scripts/connector-write-scope.test.ts`. Apply them
  before generating another connector.
- **Specs with write tools must declare their write safety.** Add `writeScope.kinds` to the connector
  and, on each write tool, `mutates`, `recoverable` (no default), `scopeTarget { kind, arg }`, and
  `preState { path }` when it is not recoverable. A `scopeTarget.arg` must be a required argument, or an
  optional one with a string default. `--from-openapi` writes `TODO:` placeholders for these that fail
  validation until replaced.
- **`--standalone` specs need the write-safety fields too, and they are not emitted there.** The same
  fields are required and validated on a `--standalone` spec with write tools, but standalone output
  does not carry them, so the package alone cannot say what its writes mutate.
- **`--from-connector` on a `--standalone` write connector now blocks.** It reports a
  `standalone-write-safety` blocker naming each write-safety field to state; with `--partial` it
  prints the derived tools with `TODO:` placeholders in those fields, which fail validation until
  replaced. Blocker reports now print each blocker's detail under its label.
- **`--force` now governs replacement.** A non-empty existing connector directory is refused without it;
  it also covers an existing `exports` key and `--gateway-wiring` files. An unreadable root
  `package.json` refuses the run. It is an error with `--standalone` and no `--gateway-wiring`. A
  replacement adds no connector, so it prints no count or `WRITES` edit, only a manual step.
- **`--nimbus-root` and `--gateway-wiring` take a current Nimbus checkout**, recognised by
  `packages/gateway/src/connectors` plus `packages/gateway/package.json`. A pre-move checkout is no
  longer valid.
- **`--from-connector` reads `server.ts`, `tools.ts` and the write-safety fields.** Its bar is this
  generator's own output: against nimbus-mcp-servers at `413f9b7`, 0 of 100 live connectors derive
  without a blocker (64 fail on the bootstrap, 10 on consent forms, 9 on a missing `tools.ts`).
- **Validation is stricter.** A spec whose env accessor nothing calls is refused. Generated imports use
  `import type` when every imported name is a type.
- **Outside a checkout, the dependency ranges are nimbus-mcp-servers' current ones.** Inside a
  checkout the CLI reads them from its root `package.json`. Outside one it now writes
  `@modelcontextprotocol/sdk` `1.32.2`, `@nimbus-dev/sdk` `^2.3.0` and `zod` `^4.6.7`, instead of
  `1.30.0`, `^1.8.1` and `^4.4.2`. The old MCP SDK pin is inside the ranges of six advisories fixed in
  1.31.0 to 1.32.0, including GHSA-6qxp-vccf-f47h and GHSA-46jr-4wx8-v453.

**Gates.** The byte gates are removed: `diff:golden`, `reach`, `reach:baseline`,
`fixtures/expectations.json` and `fixtures/reach-baseline.json`. `bun run acceptance --servers-root
<checkout>` replaces them: it generates every fixture into a copy of the checkout, applies exactly the
printed edits, runs the target's own `check` steps with `--frozen-lockfile`, checks each
`<ID>_TOOL_NAMES` itself and verifies the source checkout is untouched. `bun run preflight` takes
`--nimbus-root` and `--servers-root`; each root gate skips by name without its root (six gates).

**Known limit.** The target's `audit:tool-names` silently skips one-line names lists (18 of the 29
fixtures), so acceptance runs its own check.

## [0.13.4](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.13.3...create-nimbus-connector-v0.13.4) (2026-10-04)


### Bug Fixes

* move the 0.13.3 notes under their version so the release can publish ([#137](https://github.com/nimbus-agent/create-nimbus-connector/issues/137)) ([c84792e](https://github.com/nimbus-agent/create-nimbus-connector/commit/c84792e21120c74cbf4d005076f72438d64013da))

## [0.13.3](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.13.2...create-nimbus-connector-v0.13.3) (2026-10-04)


### Bug Fixes

* **deps:** update dependencies and the ranges generated standalone packages declare ([#135](https://github.com/nimbus-agent/create-nimbus-connector/issues/135)) ([5283e67](https://github.com/nimbus-agent/create-nimbus-connector/commit/5283e6744ff42f1daad82549066a8c023f2b8a43))

### Not on npm

**0.13.3 was tagged and GitHub-released, and never published.** The Unreleased-section gate
refused it, as it did 0.11.1: the notes below this paragraph were still filed as unreleased when
the release workflow ran. The recovery is the same forward-only path: re-running the job would
check out the same commit and fail the same way, so the notes move under their version here and
release-please cuts the next patch. **Everything described below therefore reaches npm as
0.13.4**, and the registry skips from 0.13.2 to it.

### Output changes

* **A generated standalone package now pins Biome 2.5.15, where 0.13.2 pinned 2.5.13.** The
  emitted `biome.json`'s `$schema` URL and the emitted `@biomejs/biome` devDependency range move
  together, because both come from `BIOME_VERSION`. The engine `src/format.ts` formats with moved
  to the same release, and the emitted source did not change under it: the three committed
  snapshots kept their `src/server.ts` bytes, and `diff:golden` still matches every fixture's
  recorded expectation. The monorepo target emits no `biome.json` and is untouched.
* **A generated standalone package now depends on the latest releases:** `@nimbus-dev/sdk`
  `^2.0.0` (0.13.2 emitted `^1.11.0`, or `^1.15.0` for a spec with a search tool),
  `@modelcontextprotocol/sdk` `1.32.0` (was `1.30.0`), `zod` `^4.6.5` (was `^4.4.2`) and the
  `typescript` devDependency `^7.0.2` (was `^5.6.0`). Only the emitted `package.json` changes. The
  SDK's 2.0.0 break is confined to its agents module; `connector-kit` and `testing`, the two
  modules a generated connector imports, are unchanged from 1.34.0, the release `^1.11.0` resolved
  to. A package generated before this keeps working on 1.x and TypeScript 5; regenerating it moves
  it to 2.x and TypeScript 7. The monorepo target is untouched: `diff:golden` holds its ranges to
  the ones the Nimbus corpus declares.

## [0.13.2](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.13.1...create-nimbus-connector-v0.13.2) (2026-09-04)


### Bug Fixes

* **deps:** unblock the zod bump and clear two Sonar findings ([#119](https://github.com/nimbus-agent/create-nimbus-connector/issues/119)) ([23f773a](https://github.com/nimbus-agent/create-nimbus-connector/commit/23f773a1ea5b377cfd6a551e5ce2ecd03cece298))

## [0.13.1](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.13.0...create-nimbus-connector-v0.13.1) (2026-08-15)


### Reverts

* **ci:** drop environment: release from the npm publish job ([#101](https://github.com/nimbus-agent/create-nimbus-connector/issues/101)) ([0dd67a1](https://github.com/nimbus-agent/create-nimbus-connector/commit/0dd67a16ba07f54451db9a8da5dc83ebb277959a))

## [0.13.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.12.0...create-nimbus-connector-v0.13.0) (2026-08-10)


### Features

* **derive:** read a pathWhen guard ladder back, and record a failed prediction (PR 2 of 2) ([#93](https://github.com/nimbus-agent/create-nimbus-connector/issues/93)) ([e6f4c92](https://github.com/nimbus-agent/create-nimbus-connector/commit/e6f4c926d2725e8fc3d04a2f464ffcb24c6aae3b))
* **spec,emit:** pathWhen — conditional endpoint selection (PR 1 of 2) ([#91](https://github.com/nimbus-agent/create-nimbus-connector/issues/91)) ([e616c73](https://github.com/nimbus-agent/create-nimbus-connector/commit/e616c733216cc1c75f072797944cd565f65e8f5d))


### Bug Fixes

* **scripts:** wiring:conformance failed on an optional member, and passed on a missing required one ([#96](https://github.com/nimbus-agent/create-nimbus-connector/issues/96)) ([9454826](https://github.com/nimbus-agent/create-nimbus-connector/commit/94548264799e2aeafd428cf9cb901c43fbbc09bb))

## [0.12.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.11.3...create-nimbus-connector-v0.12.0) (2026-08-09)


### Features

* **derive:** read a shim connector's src/tools.ts, to make the multi-file ceiling measurable ([#87](https://github.com/nimbus-agent/create-nimbus-connector/issues/87)) ([4da400c](https://github.com/nimbus-agent/create-nimbus-connector/commit/4da400c4806ab0625bbc0ab3101011d7d35da8c1))

## [0.11.3](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.11.2...create-nimbus-connector-v0.11.3) (2026-08-09)


### Bug Fixes

* **validate:** reject a fetch-helper env ref that names no declared local ([#78](https://github.com/nimbus-agent/create-nimbus-connector/issues/78)) ([310701b](https://github.com/nimbus-agent/create-nimbus-connector/commit/310701b9eb760e6c418a3a4e90a21da04e4e71c8))

### A spec that parsed on 0.11.2 can be refused on 0.11.3

Hand-written, and filed after the fact — the note should have been on the release PR and was
not. Recorded here rather than dropped, because the subject line above says what was fixed and
not that the fix **narrows what the CLI accepts**, which is the half an existing user needs.

`validateSpec` now rejects a `${env.X}` in `fetchHelper.base` or in `fetchHelper.inlineHeaders`
when `X` names no `env[].local` the spec declares:

```
create-nimbus-connector: The fetch helper's base references "${env.acmeHost}", but no env entry
declares local "acmeHost" — declared: "authHeaders". The emitter rewrites it to a call, so the
generated connector would not compile.
```

**Nothing that worked stops working.** `resolveEnvRefs` rewrites `${env.X}` to `${X()}` without
checking that `X` exists, so such a spec always emitted a call to an undeclared function and the
generated package always failed its own `tsc` with TS2304. The change moves that failure from
the generated code to the spec, where it can be read. If a spec of yours starts being refused,
it was already producing a connector that could not compile — the fix is to correct the name or
declare the env entry, not to pin to 0.11.2.

Scope: `hand-rolled` and `read-only-kit` only. `rest-kit` cannot reach the rule, because
`ConnectorSpecSchema` already refuses `${env.` anywhere in a rest-kit `fetchHelper`.

## [0.11.2](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.11.1...create-nimbus-connector-v0.11.2) (2026-08-08)


### Bug Fixes

* move the 0.11.1 notes under their version so the release can publish ([#73](https://github.com/nimbus-agent/create-nimbus-connector/issues/73)) ([434295c](https://github.com/nimbus-agent/create-nimbus-connector/commit/434295ccde1eed19c0b20c1e682b81761522934a))

## [0.11.1](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.11.0...create-nimbus-connector-v0.11.1) (2026-08-08)


### Bug Fixes

* correct seven shipped README claims, two quadratic regexes, and the Sonar backlog ([#71](https://github.com/nimbus-agent/create-nimbus-connector/issues/71)) ([d9bfe82](https://github.com/nimbus-agent/create-nimbus-connector/commit/d9bfe82e35d4299d45454f2924ac1dfcc073244b))

### Not on npm

**0.11.1 was tagged and GitHub-released, and never published.** The Unreleased-section gate
refused it: the notes below this paragraph were still filed as unreleased when the release
workflow ran, which is that gate doing its job on the first release that gave it anything to
catch. `npm publish` cannot be
undone after 72 hours, so the recovery path is forward-only and written into
`.github/workflows/release.yml`: re-running the job checks out the same commit and a fresh run
sees `release_created=false`, so the notes move under their version and release-please cuts the
next patch. **Everything described below therefore reaches npm as 0.11.2**, and the registry
skips from 0.11.0 to it. Publishing 0.11.1 by hand would have lost the provenance attestation.

### Output changes

* **A generated standalone package now pins Biome 2.5.7, where it pinned 2.5.6.** Both the
  emitted `biome.json`'s `$schema` URL and the emitted `@biomejs/biome` devDependency range
  move. Nothing about an already-generated package changes until it is regenerated, and the
  monorepo target is untouched — it emits no `biome.json` at all, inheriting the workspace
  root's.

  The constant had drifted a patch behind the Biome this repository itself installs, which is
  the engine `src/format.ts` runs to produce the bytes that config describes. The two guards
  that existed compared the emitted output against the constant, so they held for any value it
  took; `test/emit/static.test.ts` now compares it against the pin and against the engine.

### Documentation shipped in the package

`README.md` is one of the three paths `package.json`'s `files` array publishes, so these
reached npm readers as fact and are corrected here rather than only in the repository:

* **The default request body excluded only path arguments.** It excludes `query` entries too —
  either one already puts the value on the wire, and mirroring it into the body would send it
  twice. An explicit `body` mapping still overrides both exclusions verbatim.
* **A request with no body was described as sending no `Content-Type`.** The hand-rolled write
  helper sets that header on every call and omits only the body itself, so a bodyless `DELETE`
  is sent with the header and nothing to describe. rest-kit writes do not go through that
  helper and genuinely set no `Content-Type` — the two paths differ, and the README claimed the
  rest-kit behaviour for both.
* **Byte reproduction was stated as a property of the corpus** ("a package byte-identical to
  the 94 hand-written Nimbus connectors"). It is the bar four fixtures are held to, not a
  blanket guarantee; the README now points at *The measured ceiling*, which carries the date
  and the tree it was measured against.
* Four smaller corrections in the same pass: the emitted file list omitted `biome.json`,
  `local`/`bindings` were described as "optional strings" when they are validated identifiers
  with per-field requiredness, `client-credentials` was said to require `hand-rolled` when
  `read-only-kit` accepts it too, and the interactive session was described as asking for the
  connector name it in fact takes from the positional argument.

### Fixed

* Two regexes that backtracked quadratically on their input have been replaced with linear
  constructions: `src/openapi/spec.ts`'s connector-name slug trim, and the trailing-whitespace
  trim in the changelog gate that runs before `npm publish`. Neither had a reachable trigger,
  and neither now depends on one — measured at 4x per doubling of the run before the change.

## [0.11.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.10.0...create-nimbus-connector-v0.11.0) (2026-08-07)


### Features

* **openapi:** author a spec from an OpenAPI document, and close Stage F ([#68](https://github.com/nimbus-agent/create-nimbus-connector/issues/68)) ([da03f46](https://github.com/nimbus-agent/create-nimbus-connector/commit/da03f469f0c7088032ef9539f0107c0a532ff8a8))

### Breaking (spec validation)

Written by hand, after the release, because the generated subject line above says nothing about
any of it. Every entry moves a failure **earlier**: each shape below previously produced a
package that failed its own parse or typecheck, or — in two of them — one that compiled and then
behaved wrongly. **No package that already generated correctly changes by a byte**; the four
byte-locked fixtures are untouched, and every rule here is a refusal at parse or validate time
rather than an emitter change.

* **spec:** six fields spliced verbatim into generated source — `serviceLabel`,
  `fetchHelper.base`, `tools[].name`, `tools[].path`, `env[].prefix` and `env[].suffix` — now
  reject a backtick and a block-comment terminator, and reject interpolation their splice site
  does not resolve. `fetchHelper.base` still takes `${env.NAME}`, `tools[].path` still takes the
  path-template DSL, and the other four take no interpolation at all.

  **This closes a code-injection hole.** A backtick, or a `${…}` whose expression referenced
  nothing outside itself, stopped being text and became executable code in the generated
  connector — running on every request in `fetchHelper.base` and `env[].prefix`, and on every
  non-2xx response in `serviceLabel`. It compiled, it linted, `tsc --noEmit --strict` passed it,
  and Biome reformatted it into place. Nothing downstream reported it.

  A trailing backslash in `fetchHelper.base` is refused for a quieter reason: it escaped the
  interpolation that followed it, so the connector requested a literal `${path}`.

* **validate:** JavaScript reserved words are rejected in every identifier-valued field —
  `fetchHelper.local`, `fetchHelper.baseConst`, `fetchHelper.headers`, `env[].local`,
  `env[].bindings[]`, `env[].tokenLocal`, `filter.export`, `tools[].rows`, an argument's `local`,
  and tool argument keys. `bindings: ["class"]` previously emitted `const class = …`, a parse
  error against the generator's own output.

  The refused set is **derived, not transcribed**: each candidate was run through the real
  generator in all ten identifier positions and the output handed to the real Biome, so the list
  is what actually breaks emitted source rather than what a table says is reserved.
  **TypeScript's soft keywords stay legal** — `type`, `as`, `any`, `namespace`, `from` and `of`
  are ordinary identifiers and a spec using one is unaffected. `package`, `private`, `protected`,
  `public`, `eval` and `arguments` are refused despite being absent from the tokenizer's
  keyword list: they are reserved in strict mode, which every emitted module is.

* **validate:** four more identifiers are reserved — `Date`, `Math`, `Number` and `undefined`.
  The first three are globals the client-credentials token exchange calls directly, and were the
  missing half of a list that already reserved their siblings. **`undefined` is the one worth
  reading twice:** an env accessor named `undefined` typechecks cleanly and turns its own guard
  into `undefined === undefined`, so it throws "not set" however the variable is configured — a
  connector that fails identically whether or not anything is wrong.

* **validate:** `tools[].rows` and `env[].bindings[]` are now checked against the other
  identifiers the same package emits. `rows: "root"` emitted a second `const root`; a binding
  naming what its own accessor reads produced a self-referential initializer. The `bindings` rule
  is **entry-scoped** — `token`/`cachedToken`/`tokenExpiresAt` refused only on a
  `client-credentials` entry, `trimTrailingSlash` only alongside
  `transform: "trimTrailingSlashFn"` — because a flat check against every emitted name would
  reject `bindings: ["u"]` and `bindings: ["token"]`, both correct and byte-locked today.

* **spec:** an env entry with no `auth`, no `default`, and `required` left at its schema default
  of `false` is refused rather than emitted. It is the one shape for which no guard is emitted,
  so the accessor returns `process.env[…]?.trim()` — `string | undefined` — from a function the
  emitter declares as `(): string`. **An entry setting any one of the three is unaffected**, which
  is every entry in the fixture corpus.

  Three of its six variants failed the generated package's own typecheck (TS2322, or
  TS18048/TS2345 once `transform` is set). The other three — those setting `prefix`, `suffix` or
  both — **typechecked cleanly and returned the eight characters `"undefined"` at runtime**,
  because the value lands in a template literal, so the fetch helper requested
  `https://undefined/…`. Set `required: true`, or give the variable a `default`.

* **openapi:** `--from-openapi` refuses an operation whose parameter name is a reserved word,
  where it previously mapped it. This is the one change here with a real cost, and the only one
  not measured: the argument name is spec-internal and never reaches the URL, so renaming it
  would be lossless, and `claimArgument` records that as the thing to revisit. No gate currently
  measures OpenAPI reach, so the size of the cost is argued rather than known.

## [0.10.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.9.0...create-nimbus-connector-v0.10.0) (2026-08-07)


### Features

* **derive:** close the recognizer set, widen three frame idioms, and state the corpus ceiling ([#66](https://github.com/nimbus-agent/create-nimbus-connector/issues/66)) ([b27cac2](https://github.com/nimbus-agent/create-nimbus-connector/commit/b27cac2f79417f8cd9918332ec9971542cfb9815))

## [0.9.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.8.0...create-nimbus-connector-v0.9.0) (2026-08-06)


### Features

* **derive:** recover the style fields, hoisted base, search and env accessors ([#64](https://github.com/nimbus-agent/create-nimbus-connector/issues/64)) ([45e7c82](https://github.com/nimbus-agent/create-nimbus-connector/commit/45e7c82c1052f02ab4e50db6bfa4fa0ce5a9652d))

## [0.8.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.7.0...create-nimbus-connector-v0.8.0) (2026-08-06)


### Features

* **derive:** read the read-only-kit and rest-kit frames, and name every frame blocker ([#59](https://github.com/nimbus-agent/create-nimbus-connector/issues/59)) ([9a20648](https://github.com/nimbus-agent/create-nimbus-connector/commit/9a20648da6851cee713ea41384953be993d85659))
* **derive:** ship the spec deriver as --from-connector ([#62](https://github.com/nimbus-agent/create-nimbus-connector/issues/62)) ([16196d1](https://github.com/nimbus-agent/create-nimbus-connector/commit/16196d1f0fd1f9b4959413d02471c6a541cb31bd))

## [0.7.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.6.0...create-nimbus-connector-v0.7.0) (2026-08-04)


### Features

* **reach:** measure corpus regeneration coverage with its method ([#57](https://github.com/nimbus-agent/create-nimbus-connector/issues/57)) ([e64d777](https://github.com/nimbus-agent/create-nimbus-connector/commit/e64d7770f3311c75ce6ca97b61d1f945aee0767a))

## [0.6.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.5.0...create-nimbus-connector-v0.6.0) (2026-08-03)


### Features

* Stage E — conditional query parameters, and the corpus reach with its method ([#54](https://github.com/nimbus-agent/create-nimbus-connector/issues/54)) ([b635ec3](https://github.com/nimbus-agent/create-nimbus-connector/commit/b635ec3bb779589d2379416b903a47583c19333e))

* **spec:** a tool may declare a `query` array — `{ "name", "arg", "omitWhen"? }` — for a
  parameter the fixed `path` template DSL cannot express: one sent only when an optional
  argument is present (`omitWhen: "absent"`) or non-empty (`omitWhen: "empty"`, string args
  only), or unconditionally when `omitWhen` is omitted. Composes `new URL(...)` and guarded
  `searchParams.set(...)` calls; the value is wrapped in `String(...)` for a `number` or
  `boolean` arg and passed bare for a `string`, by type, not by whether the entry is guarded.
  Rejected on a `"stub"` or `"search"` tool, alongside a `path` containing `"?"`, an undeclared
  `arg`, a duplicate `name`, and either half of an `omitWhen`/undefinedness mismatch — see the
  README for the full list. `discord` and `google-meet` are the two fixtures exercising it;
  neither reaches a byte-exact `src/server.ts`, for reasons unrelated to `query` itself — see
  `docs/ROADMAP.md`'s *Known limitations*. See **Breaking** below for the identifiers now
  reserved.

### Breaking (spec validation)

* **validate:** three more identifiers are reserved: `u`, `URL` and `url`. All three are names
  the new `query` feature's emitted handler binds itself: a tool declaring `query` emits
  `const u = new URL(<path>)` and calls the global `URL` directly, and every fetch helper — not
  only rest-kit's, which already declared it unconditionally before this change — now emits
  `const url = path.startsWith("http") ? path : ...` whenever the spec declares any query tool
  at all. Each is reserved unconditionally, matching how `token` and `root` were handled
  earlier: the list is checked before any style or tool kind is considered, so a conditional
  entry would mean a spec validating or failing depending on a field elsewhere in the file.

  **`u` and `url` are ordinary words, more so than `root` was.** A spec published against
  0.5.0 or earlier may already spell a `fetchHelper.local` `"u"`, an env `local` `"url"`, or a
  `fetchHelper.baseConst` `"url"` — none of those collided with anything before this release.
  Rename the field; nothing else changes. (`URL`, being a global identifier already reserved
  everywhere in this list's neighboring entries such as `fetch` and `JSON`, is the less likely
  of the three to be in use, but is reserved for the same reason.)

## [0.5.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.4.0...create-nimbus-connector-v0.5.0) (2026-08-02)


### Features

* Stage E — path and tag entries in filter.fields ([#51](https://github.com/nimbus-agent/create-nimbus-connector/issues/51)) ([6864a4b](https://github.com/nimbus-agent/create-nimbus-connector/commit/6864a4b9c4a72eed14814ce021502fb9bf96664f))

* **spec:** `filter.fields` widens from a flat list of plain-key strings to three entry
  kinds — a plain key, `{ "path": [...] }` for a nested value, and `{ "tags": "text" |
  "objects" }` — composing the primitives `shared/search-filter.ts` and
  `@nimbus-dev/sdk/connector-kit` already ship, instead of always falling back to a throwing
  stub the moment a filter needs more than top-level keys. Measured against the checkout at
  `f4e9d93d`: of the 40 corpus filter files that hand-write an extractor, **26 can be
  expressed** this way and **14 cannot**; the 14 still emit the stub. `readwise` is one of the
  26 by that measure but is separately rejected for declaring two extractor-taking filters,
  so **25** are generatable today. An earlier note here said **9**, which was a method error —
  it asked whether a file defines a local helper rather than what that helper does; the
  correction and its method are in `docs/ROADMAP.md`'s *Measuring reach*.
  `filter.fields: string[]` and `filter.tags: boolean` keep their exact current meaning and
  byte output; see **Breaking** below for the identifiers now reserved.

### Breaking (spec validation)

* **validate:** eight more identifiers are reserved: `fieldsOf`, `asObjectish`, `stringField`,
  `nestedString`, `tagText`, `tagNamesFromObjects`, `makeQueryFilter` and `fieldsFromKeys`. The
  first six are declared or imported by the bespoke-extractor branch `filter.fields` can now
  reach (see Features, above); the last two were already emitted by the Stage D keyed-filter
  branch and simply never claimed until now. **`stringField` and `nestedString` are as ordinary
  as `root` was** — an env accessor or hoisted argument local carrying either name previously
  generated fine and now fails at parse time, naming the field.

* **validate:** every `filter.export` is now claimed against every other emitted identifier, so
  one colliding with the fetch helper, an env accessor, a hoisted argument local, or any
  reserved name is a parse-time error rather than two declarations of the same name in the
  generated package. This also closes a real bug: `filter.export: "makeQueryFilter"` previously
  emitted `export const makeQueryFilter = makeQueryFilter(...)`, a self-reference that failed
  the generated package's own typecheck.

* **spec:** three shapes that previously generated a broken or misleading package are now
  parse-time rejections. A `path` entry with fewer than two segments — a one-segment path emits
  the same call as the plain-string spelling, so accepting both is an ambiguity rather than a
  courtesy. Legacy `filter.tags: true` combined with a `fields` list that forces the extractor
  branch — the extractor never reads `tags`, so it was silently dropped: the tool compiled,
  passed every gate, and simply never matched on tags. And more than one search filter per
  connector taking the extractor branch — the emitted extractor is always named `fieldsOf`, so a
  second one is a duplicate declaration.

## [0.4.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.3.3...create-nimbus-connector-v0.4.0) (2026-08-02)


### Features

* Stage D — the read-only-kit style and search tools ([#47](https://github.com/nimbus-agent/create-nimbus-connector/issues/47)) ([82e9508](https://github.com/nimbus-agent/create-nimbus-connector/commit/82e9508a6e108bf04ecccc0a34c819d197de3e80))

### Output changes (user-visible)

* **emit(server):** an `auth: "headers"` env entry that declares a **single** variable now
  returns its header object on one line. Regenerating an existing connector built with
  0.3.3 or earlier will therefore show a diff in `src/server.ts`:

  ```diff
  -  return {
  -    "X-Api-Key": k,
  -    Accept: "application/json",
  -  };
  +  return { "X-Api-Key": k, Accept: "application/json" };
  ```

  Semantically neutral — same object, same keys, same values — and it matches what every
  corpus connector with one custom header writes. An entry declaring two or more variables
  is unchanged and still expands. There is no spec field to opt out: the two forms are a
  formatting convention, not a behaviour, and carrying a switch for it would outlive its
  usefulness. A connector using `auth: "bearer"`, `auth: "basic"`, or `inlineHeaders` is
  unaffected.

### Breaking (spec validation)

* **validate:** eight identifiers are now reserved and a spec reusing one is rejected at parse
  time: `runReadOnlyMcpConnector`, `ZodToolRegistrar`, `searchToolInputSchema`, `matchesResult`,
  `McpListResult`, `ZodObjectSchema`, `SearchMatchOptions` and `root`. Each is a name the
  emitted `src/server.ts` declares or imports for the new `read-only-kit` style or a search
  tool, so reusing one previously emitted two declarations of it and failed the generated
  package's own `typecheck` — this moves that failure to parse time, where the error names the
  field. Reserved unconditionally, matching how `token` and `cachedToken` were handled in 0.3.0.

  **`root` is the one likely to affect an existing spec**, being an ordinary word: a search tool
  with `rows` emits `const root = await <fetchHelper.local>(…)`. Rename the `local`; nothing
  else changes.

### Bug Fixes

* **emit(manifest):** a `filesystem` path containing `$&`, `` $` ``, `$'` or `$$` no longer
  corrupts `nimbus.extension.json`. The one-line collapse of `permissions.filesystem` passed
  its replacement to `String.prototype.replace` as a string, which expands those tokens; a
  path of `"$&BAD"` produced a manifest `JSON.parse` rejects, and `"A$$B"` was silently
  written as `"A$B"`. Only reachable from a spec that declares `permissions.filesystem`,
  which is new in this same release.

## [0.3.3](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.3.2...create-nimbus-connector-v0.3.3) (2026-08-01)


### Bug Fixes

* **golden:** clear 21 SonarCloud issues incl. the unsafe sort comparator ([#37](https://github.com/nimbus-agent/create-nimbus-connector/issues/37)) ([b89e9d9](https://github.com/nimbus-agent/create-nimbus-connector/commit/b89e9d9706b16421dc741f1cd64af304b1d983f8))

## [0.3.2](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.3.1...create-nimbus-connector-v0.3.2) (2026-08-01)


### Bug Fixes

* **cli:** --version, flag suggestions, and a checkout test for --gateway-wiring ([#31](https://github.com/nimbus-agent/create-nimbus-connector/issues/31)) ([af93ffc](https://github.com/nimbus-agent/create-nimbus-connector/commit/af93ffcf09b1a7b1ab4dd5eb21de6a31b7b2494a))
* **prompts:** validate each answer where it is given ([#33](https://github.com/nimbus-agent/create-nimbus-connector/issues/33)) ([444b009](https://github.com/nimbus-agent/create-nimbus-connector/commit/444b0092e1c5e5e05e5a099dc60e173db5626755))

## [0.3.1](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.3.0...create-nimbus-connector-v0.3.1) (2026-08-01)


### Bug Fixes

* **cli:** reject {id} and /:id path templates, and add --help ([#27](https://github.com/nimbus-agent/create-nimbus-connector/issues/27)) ([858ef62](https://github.com/nimbus-agent/create-nimbus-connector/commit/858ef62b2b0a05969c38012061165d4220784341))

## [0.3.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.2.2...create-nimbus-connector-v0.3.0) (2026-08-01)


### Features

* Stage C — write tools, hitlRequired, client-credentials OAuth, Gateway wiring ([#23](https://github.com/nimbus-agent/create-nimbus-connector/issues/23)) ([0a122aa](https://github.com/nimbus-agent/create-nimbus-connector/commit/0a122aa13a81bd5dd016dd9beedd4ccde5d77f4a))

## [0.2.2](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.2.1...create-nimbus-connector-v0.2.2) (2026-07-31)


### Bug Fixes

* address SonarCloud findings ([#18](https://github.com/nimbus-agent/create-nimbus-connector/issues/18)) ([4ddb372](https://github.com/nimbus-agent/create-nimbus-connector/commit/4ddb372012c7c255354b300bee31b696841c82d3))

## [0.2.1](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.2.0...create-nimbus-connector-v0.2.1) (2026-07-31)


### Bug Fixes

* **dependabot:** use the bun ecosystem, not npm ([#15](https://github.com/nimbus-agent/create-nimbus-connector/issues/15)) ([46ab544](https://github.com/nimbus-agent/create-nimbus-connector/commit/46ab544ebb24b383b02809be92b680289cbfc1a5))

## [0.2.0](https://github.com/nimbus-agent/create-nimbus-connector/compare/create-nimbus-connector-v0.1.0...create-nimbus-connector-v0.2.0) (2026-07-31)


### Features

* acceptance harness with guaranteed monorepo cleanup ([78fe166](https://github.com/nimbus-agent/create-nimbus-connector/commit/78fe166d74d41c251bfd7c30a3d1de794e628709))
* **cli:** --license &lt;spdx&gt;, and stop stamping standalone packages AGPL ([608617b](https://github.com/nimbus-agent/create-nimbus-connector/commit/608617b9ebe9765f9b6bac2e8f72d43838699137))
* **cli:** --standalone flag and standalone default out-dir ([be646db](https://github.com/nimbus-agent/create-nimbus-connector/commit/be646dba5f2cbd86614a011fbf3a78cc17cd7df7))
* **cli:** interactive prompts, --spec and --dry-run ([6c2463c](https://github.com/nimbus-agent/create-nimbus-connector/commit/6c2463c904fb6f0746911d625f3aa23caecb31e8))
* create-nimbus-connector — monorepo and standalone connector scaffolding ([d13de0b](https://github.com/nimbus-agent/create-nimbus-connector/commit/d13de0bbf07f63f961506f601d95aa6f9e591d0c))
* **emit:** add generate target, emitting the published kit for standalone ([0ba4686](https://github.com/nimbus-agent/create-nimbus-connector/commit/0ba4686c262eb278da421492321279d32e2806ef))
* **emit:** compose server.ts and the generate() entry point ([a0616cf](https://github.com/nimbus-agent/create-nimbus-connector/commit/a0616cf1ccf9ce80ca25c2f07dacda145c480677))
* **emit:** env accessor emitter with fixed transform pipeline ([afe5eea](https://github.com/nimbus-agent/create-nimbus-connector/commit/afe5eea6ba982d5735201b47d13cb8a6173d47ce))
* **emit:** fetch helper emitter with explicit object expansion ([c05744e](https://github.com/nimbus-agent/create-nimbus-connector/commit/c05744ea77b7a54528bc330cf4a1b7d8d9ba7f4e))
* **emit:** hand-rolled style tool registrations ([0d2230b](https://github.com/nimbus-agent/create-nimbus-connector/commit/0d2230b2483f28c9ddb742475190f94f1907dce6))
* **emit:** manifest and README emitters ([2fc19f8](https://github.com/nimbus-agent/create-nimbus-connector/commit/2fc19f814bb3f4cc3fadf514c6d23957687eb754))
* **emit:** package.json, tsconfig and sandbox test emitters ([a32bda5](https://github.com/nimbus-agent/create-nimbus-connector/commit/a32bda5ca703c5556307756689b10b32e6577a39))
* **emit:** path template parser and renderer ([b60abbf](https://github.com/nimbus-agent/create-nimbus-connector/commit/b60abbf1123ea3184c824eef7d5d886b113b09fb))
* **emit:** rest-tool-kit style tool registrations ([ce027bb](https://github.com/nimbus-agent/create-nimbus-connector/commit/ce027bbb70e14b32c594a7a7fa2ed1464af07da0))
* **emit:** standalone package.json, tsconfig and README ([8f82430](https://github.com/nimbus-agent/create-nimbus-connector/commit/8f82430fa3de1a6e396742c9f7f7451a96381362))
* **emit:** zod schema and hoist rendering for tool arguments ([2127cc6](https://github.com/nimbus-agent/create-nimbus-connector/commit/2127cc65539cb4375283de2f285c406e7694632d))
* **format:** in-process Biome WASM formatting ([44d9111](https://github.com/nimbus-agent/create-nimbus-connector/commit/44d9111ebfd6623e88d4498e564bde9ea4dd9706))
* **format:** make Biome optional via initFormatter, keeping formatAll sync ([7f3a9f5](https://github.com/nimbus-agent/create-nimbus-connector/commit/7f3a9f53d258aac4ca599bb7a15e454b0ac3da20))
* **golden:** datadog, grafana and sentry fixtures at zero diff ([a10e2d2](https://github.com/nimbus-agent/create-nimbus-connector/commit/a10e2d255230c701bf386b7600d4ddb48a779da2))
* **golden:** diff harness and newrelic fixture at zero diff ([c73257a](https://github.com/nimbus-agent/create-nimbus-connector/commit/c73257a70e4b8c19faea483e1f3c9d241e0b3cab))
* **golden:** expectation tracking for fixture identical-file counts ([1b4111c](https://github.com/nimbus-agent/create-nimbus-connector/commit/1b4111cdc211217b1234c96ca5777965808258af))
* **golden:** style R fixtures with documented coverage gaps ([2ced617](https://github.com/nimbus-agent/create-nimbus-connector/commit/2ced61724aabeb8d438e6d97b1db1c2ea4bf55bc))
* project scaffolding and GeneratedFile type ([afc1e78](https://github.com/nimbus-agent/create-nimbus-connector/commit/afc1e782f2f06593ffa326dab36fcad15b5b9496))
* publishing metadata and Stage B acceptance results ([8a9dcee](https://github.com/nimbus-agent/create-nimbus-connector/commit/8a9dcee7d7083a3dc1103b579fa03ef5bbbbfc10))
* **spec:** strict ConnectorSpec schema with derived defaults ([d01f6ac](https://github.com/nimbus-agent/create-nimbus-connector/commit/d01f6ace6b51e5db6502e51106cc828722b6e46b))
* **standalone:** --registry mode, and correct the now-stale SDK claims ([285e897](https://github.com/nimbus-agent/create-nimbus-connector/commit/285e897d0ba812affb9b9e3a9cd13196104af6e5))
* **standalone:** sdk-root resolver and live stdio acceptance harness ([392c82c](https://github.com/nimbus-agent/create-nimbus-connector/commit/392c82c70bccc442ab30602bb6319284c1234381))
* **validate:** flat identifier-uniqueness check ([d9814a8](https://github.com/nimbus-agent/create-nimbus-connector/commit/d9814a8a6da95d0caa1c9cad3f2a50a7a31198d5))


### Bug Fixes

* **cli:** reject malformed flags/combos, wrap errors cleanly ([d34c250](https://github.com/nimbus-agent/create-nimbus-connector/commit/d34c250f478bfa44f3c5ae3292f31905e7ec7804))
* consolidated pre-merge review fixes (F1,F2,F3,F5,F6,F7,F8,F11,F12,F13a) ([6846894](https://github.com/nimbus-agent/create-nimbus-connector/commit/684689423be1ecd6fc6f69b40718b928315f1aaa))
* **docs:** correct the last two dist-resolution claims, and accept --sdk-root ([dd0738a](https://github.com/nimbus-agent/create-nimbus-connector/commit/dd0738af44f870da25ff6d44c0e3dd63ea6302a1))
* **docs:** scope dist-resolution claims to typecheck/existence, not bun-spawned runtime ([70945df](https://github.com/nimbus-agent/create-nimbus-connector/commit/70945df6accb69defcc4b0f93850c63b4436cfbe))
* drop the leading ./ from the bin path ([789eacf](https://github.com/nimbus-agent/create-nimbus-connector/commit/789eacf5bac392bdfa2fb407246195c76d478130))
* drop the leading ./ from the bin path ([de1e1d1](https://github.com/nimbus-agent/create-nimbus-connector/commit/de1e1d1e39997f8552e2e722891fb50e462b704b))
* **emit:** add malformed placeholder validation to path-template parser ([7b50588](https://github.com/nimbus-agent/create-nimbus-connector/commit/7b50588ddf198b8df57f1d68d3842c43bbceea5e))
* **emit:** correct sandbox test and import specifier checks ([b710fbd](https://github.com/nimbus-agent/create-nimbus-connector/commit/b710fbdb43aeb6d6d0f348123adfe78d53ef6e28))
* **emit:** omit unused handler parameter in hand-rolled tools ([e761351](https://github.com/nimbus-agent/create-nimbus-connector/commit/e76135144e88dc2815abdd4a9fa5015781ed84a8))
* **format:** distinguish an absent optional dependency from a broken one ([89eebd9](https://github.com/nimbus-agent/create-nimbus-connector/commit/89eebd9aa9d185211bdd3dad7ee4f8e9b7a69388))
* **format:** format emitted JSON through Biome, not just TypeScript ([e6dc645](https://github.com/nimbus-agent/create-nimbus-connector/commit/e6dc64544ab6b85ff4fb4235ec6142b4a2c2670a))
* **format:** narrow initFormatter's try to the dynamic import only ([92b41a9](https://github.com/nimbus-agent/create-nimbus-connector/commit/92b41a9ce9cdac856df6b7803cc22919033ffdc5))
* **format:** validate Biome diagnostics and throw on parse errors ([0e56925](https://github.com/nimbus-agent/create-nimbus-connector/commit/0e5692596c19f8514c6234d6d4ea6d92c113c920))
* **golden:** compare which files matched, not how many ([c6b6542](https://github.com/nimbus-agent/create-nimbus-connector/commit/c6b65420ca1442f075d2a67b120138395de939df))
* **golden:** reject empty/unknown fixture selections; make resolver test hermetic ([d78923d](https://github.com/nimbus-agent/create-nimbus-connector/commit/d78923db4a9f30a39b0da8db6d85d54a41d5f378))
* **scripts:** replace grep spawn with pure-Bun scan in standalone-acceptance ([1dc313c](https://github.com/nimbus-agent/create-nimbus-connector/commit/1dc313c213c64839896e595d2188baf6be0ba013))
* **spec,emit:** reject undefined env-accessor calls in rest-kit fetchHelper; drop unused imports ([fec793d](https://github.com/nimbus-agent/create-nimbus-connector/commit/fec793d8f9a926aebbd8b55d75b1fe1543b9b50a))
* **spec:** add EnvSchema refinements for auth and multi-var constraints ([500fc8b](https://github.com/nimbus-agent/create-nimbus-connector/commit/500fc8bc164f7b907bcfda66b9c9c3088ffa9486))
* **spec:** enforce rest-kit env validation and update tests ([b358a61](https://github.com/nimbus-agent/create-nimbus-connector/commit/b358a6142e3f5fa198801b42bf1bbcc3ad4d941c))
* **spec:** reject rest-kit fetchHelper fields the emitter would silently drop ([ce671b9](https://github.com/nimbus-agent/create-nimbus-connector/commit/ce671b97dd5ba93ca11e5cfc74da041c37237e40))
* **spec:** satisfy biome lint (no-non-null-assertion, template-curly false positive) ([ea69091](https://github.com/nimbus-agent/create-nimbus-connector/commit/ea690912d18b792653273c50de3ae2db773df630))
* **spec:** use record-key regex for better arg-name diagnostics ([d81a381](https://github.com/nimbus-agent/create-nimbus-connector/commit/d81a381968c80d00f64fabbab10fa6d61ed286e0))
* **spec:** validate argument names, boolean defaults, and type constraints ([65f34f3](https://github.com/nimbus-agent/create-nimbus-connector/commit/65f34f30b0c641a78902a1af06e526c6334122f9))
* **standalone:** also drive tools/list against the built dist/server.js ([2935a93](https://github.com/nimbus-agent/create-nimbus-connector/commit/2935a93fdf655ca30538885299efbb0504dfc2fb))
* **standalone:** drop the empty credentials fence, and ignore generated output ([4eb457d](https://github.com/nimbus-agent/create-nimbus-connector/commit/4eb457d5fb748ae6c6348465fc035c8605e36ead))
* **standalone:** make generated packages pass their own lint and typecheck ([64ed8cd](https://github.com/nimbus-agent/create-nimbus-connector/commit/64ed8cd45946f7ccd8d2678fe7cebf225e92da83))
* **validate:** add registrar identifier to flat namespace check ([fb08186](https://github.com/nimbus-agent/create-nimbus-connector/commit/fb08186d96c4b92d39cc9df80ec95f7ba48f2eb2))
