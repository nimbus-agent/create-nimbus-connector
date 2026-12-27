# Using create-nimbus-connector

A start-to-finish guide to generating a Nimbus MCP connector. To look a spec field up, see
[SPEC.md](./SPEC.md); for the rules that reject a spec, and how the fields work together, see
[SPEC-RULES.md](./SPEC-RULES.md); for every flag, the [README](../README.md#cli-reference); for
how the generator is built see [ARCHITECTURE.md](./ARCHITECTURE.md).

**Bun is required.** The CLI carries a `#!/usr/bin/env bun` shebang, so it needs Bun however
you invoke it — `bunx` included. Generated connectors are Bun-only too.

---

## 1. Pick your target first

This is the one decision that changes everything downstream, so make it before you start.

**Standalone** — a self-contained package that runs anywhere. It resolves its helpers from the
published `@nimbus-dev/sdk`, needs no Nimbus checkout, and gains `dev` and `build` scripts.
This is what you want for a third-party connector, and what you want if you are unsure.

```bash
bunx create-nimbus-connector my-service --standalone
```

**nimbus-mcp-servers** — the default. A package written as `connectors/<id>/` of a
[`nimbus-mcp-servers`](https://github.com/nimbus-agent/nimbus-mcp-servers) checkout, in the layout
that repository's own connectors use: a `src/server.ts` that is only the bootstrap, a `src/tools.ts`
holding `register<Title>Tools` and `<ID>_TOOL_NAMES`, `../../../shared/*` imports, a `tsconfig.json`
extending `../../tsconfig.base.json`, and `private: true`. Those imports resolve only inside the
checkout. Run the command from inside one:

```bash
cd /path/to/nimbus-mcp-servers
bunx create-nimbus-connector my-service --spec ./my-service.spec.json
```

The CLI finds the checkout by walking up from `--out-dir`, or from the current directory, to a
directory holding `shared/connector-server.ts` and `connectors/`. It writes the connector, **adds the
`exports` key to the root `package.json`**, and reads the dependency ranges from that root (a
missing one prints a note and falls back to pinned defaults). Outside a checkout it writes
`connectors/<name>/` under the current directory, prints a note that root edits were skipped, and
prints the edits you must make by hand.

**The edits it prints, and you apply.** The checkout pins facts about its own connector set in several
places, and the CLI prints each edit as exact replace/with text rather than making it:

- `scripts/connector-gates.test.ts` — raise the connector-directory count by one;
- `docs/standalone-launcher.md` — raise the two eligibility counts by one;
- for a connector with write tools, `scripts/connector-write-scope/work.ts` — add the `WORK_WRITES`
  entry and its import (the checkout joins four such tables, so you may move the entry to `cloud.ts`,
  `code.ts` or `data.ts` beside it);
- for a connector with `cli` tools, `scripts/connector-tool-contract/exceptions.ts` — add its
  `CLI_BACKED` entry, naming the binary it spawns — and `scripts/cli-argument-guards.test.ts` — add it to
  `EXPECTED_SPAWNING`.

**Apply them before generating another connector**; the next run computes its edits from the
checkout's current files, so a second connector on top of an unapplied first prints edits that
no longer match. If `connectors/<id>/` already holds files the CLI stops and writes nothing unless you
pass `--force`, which also covers an existing `exports` key.

Standalone output needs no checkout of either repository.

---

## 2. Two ways to drive it

### Interactive

Run it with a name and answer the prompts — display name, service label, description, base API
URL, auth type, credential env var, a header name when the auth type is `token` or `basic`, and
the read tools to register. The name itself is the positional argument; run with neither a name
nor `--spec` and the session asks for it first:

```bash
bunx create-nimbus-connector my-service --standalone
```

Good for a first connector or a simple one. Every prompt has a default; pressing Enter through
all of them produces a working single-tool connector.

### From a spec file

Everything the prompts collect, plus everything they do not, lives in a JSON spec:

```bash
bunx create-nimbus-connector --spec ./my-service.spec.json --standalone
```

`--spec` and a positional name are mutually exclusive — the name comes from the file. **Use a
spec file for anything real.** It is reviewable, diffable, and the only way to reach write
tools, OAuth, search tools and the manifest fields.

---

## 3. Writing a spec

Start minimal. This is a complete, valid spec:

```json
{
  "name": "acme",
  "displayName": "Acme",
  "description": "Acme connector. Surfaces widgets as `acme:widget` items.",
  "serviceLabel": "Acme",
  "style": "hand-rolled",
  "network": ["api.acme.com"],
  "env": [
    { "vars": ["ACME_TOKEN"], "local": "authHeader", "bindings": ["t"], "auth": "bearer" }
  ],
  "fetchHelper": {
    "local": "acmeGet",
    "base": "https://api.acme.com",
    "headers": "authHeader"
  },
  "tools": [
    { "name": "acme_widget_list", "description": "List widgets.", "path": "/v1/widgets" },
    {
      "name": "acme_widget_get",
      "description": "Fetch one widget by id.",
      "args": { "id": { "type": "string", "min": 1 } },
      "path": "/v1/widgets/${arg.id|enc}"
    }
  ]
}
```

Then grow it. The pieces you are most likely to reach for next:

| Want | Add |
| --- | --- |
| A write tool | `"method": "POST"`, `"effect": "write"`, optionally `"body"`; then `writeScope.kinds` on the connector and `mutates`, `recoverable`, `scopeTarget` (plus `preState` when not recoverable) on the tool — required, see [Write safety](./SPEC-RULES.md#write-safety-writescope-mutates-recoverable-scopetarget-and-prestate) |
| Substring search | `"impl": "search"` with `rows`, `maxLimit`, `filter` |
| OAuth | an env entry with `"auth": "client-credentials"`, `tokenUrl`, `credentialsIn` |
| A tool you cannot express | `"impl": "stub"` — a typed handler that throws, never a silent guess |

[SPEC-RULES.md](./SPEC-RULES.md) documents each of these in full, with the corpus measurements
behind the defaults.
`fixtures/*.spec.json` are working examples — `fixtures/sentry.spec.json` for a plain read
connector, `fixtures/mercury.spec.json` for search, `fixtures/zzwrite.spec.json` for writes.

**Three rules that will save you time:**

1. **Unexpressible fields are hard errors, not downgrades.** If the spec says something the
   emitter cannot render, generation fails with a message naming the field. It will never
   silently emit something other than what you described.
2. **You cannot reuse the emitter's own identifier names.** `token`, `root`, `matchesResult`
   and others (`input` and `openMcpInput` among them) are reserved because the generated file declares them. The error names the
   collision; rename your `local`.
3. **`style` matters more than it looks.** `rest-kit` cannot do OAuth or search;
   `read-only-kit` and `hand-rolled` can. Pick `hand-rolled` if you are unsure.

---

## 4. Look before you write

`--dry-run` prints the file tree with byte sizes and writes nothing:

```bash
bunx create-nimbus-connector --spec ./acme.spec.json --standalone --dry-run
```

**Use it, because it also reports what a real run would refuse.** On the nimbus-mcp-servers target a
non-empty connector directory is refused without `--force` (and `--dry-run` says so), but a
**standalone** run has no existence check and no prompt: `writeFiles` creates parent directories and
writes each file, replacing a connector already there. The two Gateway wiring files refuse to
overwrite unless you pass `--force`.

---

## 5. What you get

Seven files on the nimbus-mcp-servers target, plus `src/search-filter.ts` when the spec declares a
search tool:

```
src/server.ts            the bootstrap: createConnectorServer (or runReadOnlyMcpConnector)
src/tools.ts             register<Title>Tools, <ID>_TOOL_NAMES, and every tool registration
src/search-filter.ts     only when a search tool is declared
test/sandbox.test.ts     the corpus-standard sandbox test
package.json             private, with dependency ranges read from the checkout's root
nimbus.extension.json    id, displayName, permissions, hitlRequired, syncInterval
tsconfig.json            extends ../../tsconfig.base.json
README.md                carries the public-tier H2 the target's audit requires
```

A standalone package has a single `src/server.ts` (no `tools.ts`) and gains a `biome.json`. One that
the spec declares `contractVersions` for also gains `src/handshake.ts`, and its server performs the
contract-version handshake before serving MCP; a refusal exits with code 20. The default target
refuses such a spec, so use `--standalone`.

**Write tools declare their safety in the spec.** The connector has `writeScope.kinds`; each write
tool has `mutates`, `recoverable` (there is no default), `scopeTarget { kind, arg }` and, only when
it is not recoverable, `preState { path }` (`{ command }` on a `cli` tool). A
`scopeTarget.arg` must be a required argument, or an optional
one with a string default. Write tools register through the consent registrar
(`createWriteToolRegistrar`; rest-kit uses `makeRestWriteToolRegistrar`). [SPEC-RULES.md](./SPEC-RULES.md)
has each field. `--from-openapi` fills these with `TODO:` placeholders, which fail validation until you
replace them.

---

## 6. Verify it

For a nimbus-mcp-servers connector, verify it with that repository's own checks: apply the printed
edits, then run the checkout's `bun run check`. Against a checkout you are not contributing to,
`bun run acceptance --servers-root <checkout>` does exactly that over a copy, for every fixture of
this repository.

For a standalone package, run its own scripts — they are real, not decorative:

```bash
cd acme
bun install
bun run typecheck    # tsc --noEmit
bun run lint         # biome check src/
bun run build        # bun build src/server.ts --outdir dist --target bun
bun run dev          # serves MCP over stdio
```

**Do not treat `bun test` in a generated package as verification.** The generated
`test/sandbox.test.ts` is wrapped in `describe.skipIf(!process.env["NIMBUS_TEST_HARNESS"])`,
which only nimbus-mcp-servers' `test:sandbox` sets, so the test skips. It exists to match the corpus
shape. The real bar is `typecheck` + `lint` + the server actually answering `tools/list`.

To confirm it serves MCP, run it and send a `tools/list` request over stdio; the connector
reads credentials from the environment only, so export your `env.vars` first.

---

## 7. First-party connectors: the Gateway wiring

A first-party connector also needs type-coupled registration in the Gateway, which this tool does
**not** generate — sync handlers live in `packages/gateway/src/connectors/` of the Nimbus repository
and no connector package contains one.

`--gateway-wiring <nimbus-root>` emits a wiring skeleton and prints the two edits it can state
exactly, to paste into `platform/assemble-sync-registrations.ts` and
`connectors/connector-catalog.ts`. The other registration sites a first-party connector needs —
`connectors/connector-secrets-manifest.ts` and `sync/rate-limiter.ts` — are **not** in that
checklist and stay yours to make:

```bash
bun src/cli.ts --spec ./acme.spec.json --gateway-wiring /path/to/Nimbus
```

It refuses to overwrite existing wiring files unless you pass `--force`. `--gateway-wiring` is
incompatible with `--standalone`, since a standalone connector has no Gateway to wire into.

`<nimbus-root>` is a Nimbus checkout, recognised by `packages/gateway/src/connectors` plus
`packages/gateway/package.json`; anything else is refused by name. The
[README](../README.md#gateway-wiring) has the rest.

---

## 8. Deriving a spec from an existing connector

`--from-connector <dir>` runs the pipeline in reverse: point it at a connector this tool generated
— a directory holding `src/server.ts` and `nimbus.extension.json`, plus `src/tools.ts` on the
default target (a `--standalone` package is one `src/server.ts` and has none) — and it prints the
`ConnectorSpec` JSON that would regenerate it, instead of writing anything.

```bash
# inside a nimbus-mcp-servers checkout
bunx create-nimbus-connector my-service
bunx create-nimbus-connector --from-connector connectors/my-service > my-service.spec.json
```

**What it can read — and the bar.** It reads this generator's **own output**: the `server.ts`
bootstrap, `tools.ts`, and the write-safety fields. A live nimbus-mcp-servers connector written in
forms the generator never emits gets a blocker report rather than a spec: measured against
nimbus-mcp-servers at `24ae1f0` on 2026-12-11, **1 of 100** live connectors derives without a blocker
([ROADMAP § Known limitations](./ROADMAP.md#known-limitations) has what stops them). Expect a blocker
report on anything you wrote by hand; `--partial` gives a draft to work from.

This is an authoring aid, not a second output format: the printed JSON goes back through
`--spec` to regenerate the package, and is meant to be read, edited and diffed like any
other spec in this repo's `fixtures/`. **One field is recovered but not guaranteed**, and it is
worth knowing before you trust a derived spec unread: for `style: "rest-kit"`, `title` is
recovered by inverting the registrar name, and that sanitization is many-to-one — a title with a
space regenerates the same `src/server.ts` and a different `README.md`. Check `title` by eye;
[ROADMAP.md's Known limitations](./ROADMAP.md#known-limitations) has the entry.
[`docs/LICENSING.md`](./LICENSING.md) is the full answer
on what that is and is not — the short version is that running this against a checkout you
already have is not vendoring, but a spec derived from a **real Nimbus connector** may never be
committed to this project's own `fixtures/`.

**Two outcomes, not one.** A connector this generator's spec language cannot fully describe is
`blocked`, not silently approximated: the CLI prints which constructs stopped the read, as
labels (`frame:…`, `import-from:…`, `missing-file:…`, `unreadable-file:…`) each followed by its
detail, and exits non-zero. This includes a spec that
reads back cleanly but then trips `RESERVED_IDENTIFIERS` (`src/validate.ts`) — e.g. a
hand-authored connector whose fetch helper happens to be named `token` or `url` — reported as a
`rejected-by-validate` blocker rather than printed as if it were a success: every spec that
reaches stdout on exit 0 has already passed `parseSpec` and `validateSpec`, which is what makes
the round-trip claim below true rather than aspirational. Add `--partial` to get a draft instead
of only the report — the draft carries a `$partial` marker key that `ConnectorSpecSchema` refuses
by construction, so it cannot be generated until you resolve every blocker and delete the key by
hand. The one exception is an input that is missing or cannot be read
(`missing-file:…`, `unreadable-file:…`): there is no source to draft from, so `--partial` still
exits non-zero with the report. Either way, watch stderr: an `effect` (`read`/`write`/`delete`) that could not be pinned to
one tool is printed as a note asking you to confirm it, because the manifest's `hitlRequired` set
alone does not always say which tool earned it. So is a `title` that `README.md`'s
`# <title> Connector` heading did not confirm: everywhere else the title appears with spaces and
punctuation stripped, so `Google Meet` reads back as `GoogleMeet` unless the README says otherwise.

**A `--standalone` write connector does not read back whole.** Standalone output does not emit
the write-safety fields (`writeScope` and each write tool's `mutates`, `recoverable`, `scopeTarget`
and `preState`) — the spec must declare them, and they are validated, but nothing in the package
records them. `--from-connector` on one exits non-zero with a `standalone-write-safety` blocker that
names every field to state. With `--partial` the draft carries the derived tools and a `"TODO: …"`
placeholder in each of those fields — the same placeholders `--from-openapi` prints — and a stderr
note listing them; the placeholders fail validation until you replace them. Keep the spec you
generated a standalone write connector from: it is the only place those facts live.

`--from-connector` is mutually exclusive with a positional name, `--spec`, `--gateway-wiring`,
`--out-dir`, `--standalone`, `--license`, `--dry-run` and `--force`; `--partial` is accepted
only with it. It takes the connector's name and target from the directory it reads (the target
is printed as a stderr note, not asked for), and it only ever prints to stdout, so none of the
flags that shape a write have anything to act on.

---

## 9. Flag reference

| Flag | Effect |
| --- | --- |
| `--standalone` | Self-contained package; defaults output to `<name>/` |
| `--spec <path>` | Load a `ConnectorSpec` JSON file instead of prompting. Excludes a positional name |
| `--dry-run` | Print the file tree, write nothing |
| `--out-dir <path>` | Write somewhere other than the default. The nimbus-mcp-servers checkout is found by walking up from it |
| `--license <spdx>` | SPDX identifier for the generated `package.json`. **`--standalone` only** — a nimbus-mcp-servers connector is AGPL-3.0-only unconditionally, since it lives in the AGPL repo and imports AGPL code. Rejects npm's `SEE LICENSE IN <file>` form, which is not SPDX |
| `--gateway-wiring <root>` | Also emit the Gateway wiring skeleton and checklist. nimbus-mcp-servers target only |
| `--force` | Allow replacement: a non-empty connector directory, an existing root `exports` key, and existing **wiring** files. An error with `--standalone` and no `--gateway-wiring` |
| `--from-connector <dir>` | Read an existing connector directory and print its derived spec. Excludes a positional name, `--spec`, `--gateway-wiring`, `--out-dir`, `--standalone`, `--license` and `--dry-run` |
| `--partial` | With `--from-connector`, print a draft spec (marked so it cannot be generated) instead of only a blocker report. Only valid with `--from-connector` |
| `--from-openapi <doc>` | Read an OpenAPI 3 document (JSON or YAML) and print the spec for the operations `--op` selects. Excludes a positional name, `--spec`, `--from-connector` and every flag that shapes a write |
| `--list-operations` | With `--from-openapi`, list each operation as `operationId  METHOD  /path`, with the ones it cannot offer named on stderr. Only valid with `--from-openapi`, and not with `--op` |
| `--op <operationId>` | With `--from-openapi`, select an operation to become a tool. Repeatable; at least one is required unless `--list-operations` is given |
| `--help` | Usage |
| `--version` | Version |

An unrecognised flag is an error with a did-you-mean suggestion rather than being ignored.

---

## 10. Troubleshooting

**`command not found` / the shebang fails.** The CLI is Bun-only. Install Bun; `npx` will not
work.

**A validation error names a field I did not set.** Defaults are applied before refinements
run, so a rule can fire on a defaulted value — `maxLimit` is the usual one. The message names
the field that must change.

**`Identifier collision: "<name>"`.** A spec-supplied identifier matches either another one or
a name the emitter declares. `src/validate.ts`'s `RESERVED_IDENTIFIERS` is the authoritative
list.

**Standalone `bun install` cannot resolve `@nimbus-dev/sdk`.** The generated floor may name a
release that is not published yet. Check the version in the generated `package.json` against
what is on npm.

**`--from-connector` says `@babel/parser is not installed`.** It is an `optionalDependency`,
needed only to read an existing connector's source, not to generate one. Run
`bun add @babel/parser` and try again.

**`--from-connector` reports `cannot read <dir> into a spec`.** The directory uses a construct
the spec language does not model. Each line names the construct; [ROADMAP.md's Known
limitations](./ROADMAP.md#known-limitations) lists the ones that are permanent. Add `--partial`
for a draft to work from instead of only the report.

**The generated connector typechecks but a tool fails at runtime.** Credentials come from the
environment only. Confirm every `env.vars` name is exported; the accessor throws by design
when one is missing or empty.
