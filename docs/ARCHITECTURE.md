# Architecture

How `create-nimbus-connector` is built. For *what* it does see the
[README](../README.md); for how to drive it see [USAGE.md](./USAGE.md); for the operational
rules an agent working here needs see [CLAUDE.md](../CLAUDE.md).

## The pipeline

One direction, four stages, no cycles:

```text
JSON spec ──▶ parseSpec ──▶ validateSpec ──▶ generate ──▶ formatAll ──▶ writeFiles
              (src/spec)    (src/validate)  (src/emit)   (src/format)  (src/cli)
                   │              │              │            │
              zod schema   identifier      pure: spec →   real Biome
              + refinements  collisions   GeneratedFile[]
```

**`generate()` is pure.** Same spec in, same array out — no clock, no filesystem, no network.
That is what lets every emitter be unit-tested by calling it directly, and what lets the
snapshot tests and the round trip compare its output without side effects.

**Emitters return unformatted source.** Indentation is Biome's job. Emitters do control
*line breaks*, because Biome preserves author breaks in several positions, and in those
positions the break is part of the emitted bytes.

### Why formatting is a real stage

The generated connectors have to look like the hand-written ones in the target repository, and
those files are formatted by Biome. Re-implementing Biome's output would be a losing game, so `src/format.ts`
runs the actual `@biomejs/js-api` with `FORMATTER_CONFIG` (2-space, 100 columns, double
quotes, trailing commas, semicolons, LF).

Two consequences worth knowing. Biome's `organizeImports` sorts names *within* an import
clause, using a rule that is not a plain string sort — it buckets by the case-folded first
character of the **local** binding and puts `type` imports ahead of value imports in a shared
bucket. `src/emit/server/server-files/kit-names.ts` replicates that in `biomeNamedImportOrder`, verified
against the pinned binary rather than inferred. And the generated package's own `bun run lint`
re-checks the emitted formatting against the emitted `biome.json`, so a drift between the two
fails in acceptance.

## The two targets

`GenerateTarget = "servers" | "standalone"` is the seam every emitter consults. It is
threaded as a parameter rather than read from global state, so a single process can emit both.

|  | servers (default) | standalone |
| --- | --- | --- |
| Lives at | `connectors/<id>/` of a nimbus-mcp-servers checkout | `<name>/` |
| Entry point | `src/server.ts` is only the bootstrap (`createConnectorServer`, or `runReadOnlyMcpConnector` for `read-only-kit`); `src/tools.ts` holds `register<Title>Tools` and `<ID>_TOOL_NAMES` | one `src/server.ts` |
| Kit imports | `../../../shared/*.ts` | `@nimbus-dev/sdk/connector-kit` |
| `tsconfig` | extends `../../tsconfig.base.json` | self-contained |
| `package.json` | `private: true`, dependency ranges read from the root | plus `dev`, `build` scripts |
| Write tools | register through `createWriteToolRegistrar` (rest-kit: `makeRestWriteToolRegistrar`) | unchanged |
| Relative imports | may carry `.ts` | must not — `.js` specifier |

Around the servers target sits `src/servers-root.ts` and `src/next-steps.ts`. The CLI finds the
checkout by walking up from `--out-dir` (or the current directory) to a directory holding
`shared/connector-server.ts` and `connectors/`, writes the connector there, adds the root
`package.json` `exports` key by a line-oriented text edit that leaves every other byte alone, and
reads the three dependency ranges from the root (a missing one prints a note and falls back to
pinned defaults). Everything else the checkout pins about its connector set is **printed, never
written**: `src/next-steps.ts` computes each edit as exact replace/with text from the spec and the
checkout's files, because a generator that edited the counts would defeat the tests that exist to
notice a connector silently disappearing. The servers harness described under the verification layers parses that same output back and
applies exactly it.

**Some helpers cannot cross the seam, and the emitter compensates by inlining.**
`runReadOnlyMcpConnector` imports `@modelcontextprotocol/sdk` directly, so it cannot live in
the dependency-free SDK; `searchToolInputSchema` builds a zod schema, same problem. For the
standalone target both are emitted as local definitions, chosen so the *call site* is
the same across targets. Only the definitions differ.

## Module boundaries

Several modules below are a file plus a folder of the same name: `src/spec.ts` and `src/spec/`, for
example. The file holds no logic and re-exports what the rest of the code imports; the modules in
the folder are private to it. So a change goes into the folder, and an import names the file.
`src/emit/server/index.ts` and `src/derive/server/index.ts` are the same arrangement over
`server-files/` and `server-frame/`, and `src/derive/index.ts` over `assembly/`.

### `src/spec.ts` — the spec language

A zod schema plus refinements, and the single source of truth for what a connector spec may
say. Every rule that can be expressed as "this combination is invalid" lives here as a
refinement with a message that names the field, rather than in an emitter as a silent
fallback. Fields the emitters cannot render are a **hard error, never a downgrade** — a spec
that would silently generate something other than what it describes is rejected.

`parseSpec` also derives `title` (PascalCase from `name`) when absent, which is why
`ConnectorSpec` is `z.infer<...> & { title: string }`.

It also holds the spec language's **parsers**, alongside the schema: `resolveKeyedShape` and
`needsExtractor` for a search filter's field list, and `parsePathTemplate` for `tool.path`'s
`${env.X}` / `${arg.X|enc}` DSL. Those answer questions about a spec *field*, and three layers
need the same answer — `src/validate.ts` checks that every `${arg.X}` names a declared argument,
`src/emit/` renders it, `src/derive/` reads it back. This module is the one place all three
already depend on, so it is where the answer lives rather than in any one of them.

`src/spec/` is divided by what changes together:

```text
tool.ts            one tools[] entry; its kind rules, with cli.ts, path-when.ts, query.ts,
                   search-filter.ts, write-safety.ts and args.ts
env.ts             one env[] entry, its auth modes included
fetch-helper.ts    the fetchHelper block
connector.ts       the top level and the rules that span it
parse.ts           parseSpec and how a rejection is reported
path-template.ts   the path DSL's parser
identifiers.ts     the rule for any field that becomes an identifier (raw-splice.ts and
                   env-refs.ts guard the strings spliced raw)
naming.ts          names built from a spec
emission-facts.ts  questions the emitters and the deriver must answer alike
```

### `src/validate.ts` — identifier collisions

Separate from the schema because it is a *whole-spec* question, not a field question: does
any spec-supplied identifier collide with another, or with a name the emitter itself
declares? `RESERVED_IDENTIFIERS` is that second set. Its purpose is to move a failure that
would otherwise appear as a duplicate declaration in the generated package's `tsc` forward to
parse time, where the message can name the offending field.

`src/validate/` holds the list itself (`reserved-identifiers.ts`) and one module per kind of check:
env accessors, per-tool names, and the ordered whole-spec pass.

### `src/emit/` — one module per emitted file

`manifest.ts`, `package-json.ts`, `readme.ts`, `sandbox-test.ts`, `tsconfig.ts`,
`biome-json.ts`, `search-filter.ts`, `wiring.ts`, `handshake.ts`, and `server/` for the one file complex
enough to need splitting:

```text
server/index.ts         facade over server-files/: imports, wiring, glue, assembly
server/cli.ts           impl: "cli" tools
server/bootstrap.ts     the servers target's src/server.ts and the register<Title>Tools wrapper
server/consent.ts       the write-tool registrar and the write-safety declarations
server/env.ts           credential accessors, the auth modes
server/fetch-helper.ts  the read and write helpers: hand-written, or (servers target) the shared JSON client
server/args.ts          zod argument schemas
server/path-template.ts renderPath — the DSL's renderer (the parser is in src/spec/)
server/query.ts         conditional query-string parameters (query + omitWhen)
server/body.ts          request bodies for write tools
server/tools-hand.ts    hand-rolled + read-only-kit registrations
server/tools-rest.ts    rest-kit registrations
server/search.ts        impl: "search" registrations
```

`emit/index.ts` composes them into `GeneratedFile[]`. The servers target emits `src/server.ts`,
`src/tools.ts`, `test/sandbox.test.ts`, `package.json`, `nimbus.extension.json`, `tsconfig.json` and
`README.md`, plus `src/search-filter.ts` when the spec declares a search tool; standalone has one
`src/server.ts` and gains a `biome.json`.

### `src/derive/` — the inverse of `src/emit/`

`deriveSpec(files)` turns a connector's `src/server.ts`, `src/tools.ts` (servers target),
`nimbus.extension.json` and (when
present) `src/search-filter.ts` back into a spec, or into named blockers. It is what
`--from-connector` runs; it ships, because `package.json`'s `files` is
`["src", "schema", "README.md"]`.

```text
ast.ts             the Babel boundary — parseModule, the AstNode type
read.ts, read/     THE ONLY place that reads a node's fields, through guarded accessors
claims.ts          byte-range claims; coverage is containment
blockers.ts        an unclaimed statement -> a blocker label
manifest.ts        nimbus.extension.json -> spec fields
search-filter.ts   src/search-filter.ts -> filter entries
index.ts           deriveSpec(files) -> Derivation; the phases are in assembly/
from-connector.ts  a connector DIRECTORY -> a spec, or a blocker report
server/            mirrors src/emit/server/ — one recognizer per emitter module
                   (bootstrap.ts reads the servers target's src/server.ts and the
                   register<Title>Tools wrapper in src/tools.ts), plus frame.ts,
                   hoists.ts, conditional-path.ts and kit-imports.ts, which have no
                   emitter counterpart (conditional-path.ts inverts part of
                   tools-hand.ts's guard ladder rather than mirroring a module of its
                   own; kit-imports.ts holds the shared-kit import names, which
                   src/emit/server/server-files/ picks, to the derived spec)
```

Three properties hold it honest, and each exists because its absence produced a false pass:

- **The totality rule.** Every top-level and function-body statement must be covered by a claim;
  an unclaimed statement fails the connector. There is no ignore-the-rest path. A scrape would
  be silent about what it does not recognize, and silence reads as absence.
- **`AstNode` carries only `type`, `start`, `end`, `loc`**, so every other field read goes
  through `read.ts`. `bunx tsc --noEmit` is the enforcement: with an index signature,
  `node["computed"]` typechecks for any key and yields `undefined`, and a matcher that validates
  part of a construct while claiming the whole of it is exactly the defect the totality rule
  cannot see.
- **The dependency direction.** A recognizer may import the **spec language** — `src/spec.ts`'s
  `parsePathTemplate`, `resolveKeyedShape` — because a private copy that under-parses fails
  silently while the shared one fails loudly. It may **never** import `src/emit/`'s renderers:
  comparing rendered text against observed source would make a renderer bug self-consistent and
  invisible to every gate.

### `src/openapi/` — the document reader

`assembleSpec(doc, ops)` turns an OpenAPI 3 document plus a selection of its operations into a
spec, or into named refusals. It is what `--from-openapi` runs, and it writes nothing.

```text
schema.ts     the zod boundary — the SUBSET of OpenAPI this tool reads, in loose objects so
              parameters, requestBody and vendor extensions survive the parse
document.ts   text -> document: JSON or YAML, document-level $refs resolved, operations listed
              (operation input references are resolved only when mapping selected operations)
operation.ts  one operation -> one tool: path, method, args, query, body — or its refusals
              (operation/: one module per part of the request)
spec.ts       document + selected operations -> a whole spec, with its placeholders
              (spec/: server URL, credential, derived identifiers, assembly)
```

**It is the structural mirror of `src/derive/`:** both produce a spec from something that is not
one, and both **refuse by name** rather than approximate — one reads a foreign document, the other
reads this generator's own emitted source. The mirror is deliberate and so is the one place it
breaks: there is no counterpart to `derive/read.ts`, because a Babel AST has a hundred node types
and an index signature made eight wrong claims possible, while an OpenAPI document is plain JSON
that `OpenApiDocumentSchema` has already proved the shape of — **the schema is the guard**.

The two differ in what a quiet mis-read costs, which is why the reader's rule is stricter. A
deriver that under-reads re-emits different bytes and the round trip catches it; a mapper that
drops the one parameter it could not express produces a connector that compiles, passes every
gate and sends the wrong request. So an operation maps completely or not at all, every refusal in
a run is collected rather than only the first, and `assembleSpec` puts its own output through the
real `parseSpec` and `validateSpec` before returning it — the spec it prints has already been
accepted by the pipeline that will consume it.

### `src/golden/` — fixture machinery

Root resolution (`resolve.ts`, `resolve-root.ts`, `sdk-root.ts`), snapshots (`snapshots.ts`) and
`run.ts`, the subprocess wrapper the harnesses share. `resolve.ts` finds a Nimbus checkout by
`NIMBUS_GATEWAY_MARKER` (`packages/gateway/src/connectors`, from `src/servers-root.ts`, which
`--gateway-wiring` shares so the flag and `wiring:conformance` agree by construction). Kept out of
`scripts/` deliberately: these are the parts that decide something from their arguments alone, so
they can be unit-tested, while `scripts/` holds what genuinely needs subprocesses.

## The verification layers

Five checks, each answering a question the others cannot. They are layered, and the ordering is
by how much of the world they need. **`bun run preflight --nimbus-root <path> --servers-root <path>`
is the runner over the gates** — `scripts/_lib/preflight.ts` holds the gate sequence as data and the
decision of whether a run may call itself fully verified; `scripts/preflight.ts` is the driver that
spawns. Which emitted shape each layer actually covers, and which of them can pass while proving
nothing, is [TESTING.md](./TESTING.md).

1. **`bun test`** — emitters called directly. Includes `emitted-typecheck.test.ts`, which
   compiles emitted output with the real TypeScript compiler; substring assertions cannot see
   an unbalanced brace or an unused import. It also holds the **round trip** (emit, derive,
   re-emit) and the **snapshot** comparison below, which is the only byte-level ground truth in
   the repo that needs no external checkout. `preflight` runs **`bun test --coverage`** as a
   separate gate beside this one rather than in place of it: Bun evaluates `bunfig.toml`'s per-file
   floors only on a run carrying the flag, so the two fail for different reasons and a single entry
   covering both would conflate them.
2. **`wiring:conformance`** — the emitted Gateway skeleton against Nimbus's real sync interface.
   Needs a Nimbus checkout, so it cannot run in CI.
3. **`acceptance`** — generate every fixture into a copy of a nimbus-mcp-servers checkout and run
   that repository's own `check` (its `tsc --noEmit` and `biome check` among the steps) over the result. Proves the output survives where it will actually
   live, and that the CLI's printed edits are exactly the ones the checkout needs. Needs the
   checkout, so it cannot run in CI.
4. **`standalone-acceptance`** — generate into a temp dir, install a real SDK, then typecheck,
   lint, build, and **drive the server over stdio** — from source and again from the bundled
   `dist/server.js`, because a bundler can strip an import in a way that leaves every
   source-level check green. For the fixture that declares `contractVersions` the harness plays the
   gateway's side (`scripts/_lib/handshake-peer.ts`): the hello first, then an `initialize` split
   mid-UTF-8, refusals that must exit 20, a BOM and CRLF that must be accepted, and a check that a
   non-declaring connector writes no hello. Every generated manifest is also checked with the
   SDK-under-test's `validateManifest`. A local checkout always runs it, whatever its version;
   under `--registry` it is a named `SKIP` when the installed SDK predates RFC-0024 (3.1.0).

`runtime:acceptance` sits alongside 4, executing generated connectors against a loopback HTTP
server and asserting on the requests they actually make — the only check that observes runtime
behaviour rather than inferring it from text.

**Retired.** Two byte gates used to sit beside these. `diff:golden` byte-diffed a fixture's output
against the real connector in a Nimbus checkout; `reach` derived a spec from each of the 94 real
connectors and bucketed the result into tiers, with a baseline (`fixtures/reach-baseline.json`) and
a hand-maintained expectations file (`fixtures/expectations.json`). Both read the pre-move
`packages/mcp-connectors` tree, which Nimbus deleted on 2026-08-27, and the target's layout moved
with it, so a byte match with that tree stopped being evidence a connector works. They are deleted
together with their fixtures files; [ROADMAP](./ROADMAP-SHIPPED.md#stage-h--re-target-nimbus-mcp-servers-x) Stage H and the changelog record why.

### 1a. `fixtures/snapshots/` and `fixtures/snapshots-servers/` — checked-in ground truth for the shapes no real connector has

`fixtures/snapshots/<fixture>/` holds a complete generated **standalone** package, and
`fixtures/snapshots-servers/<fixture>/` the same fixture generated for the default **servers**
target — its `src/server.ts` bootstrap and the `src/tools.ts` holding every write registrar. Both
are checked in file by file, and `test/golden/snapshots.test.ts` regenerates each and byte-compares
the tree (`SNAPSHOT_TARGETS` in `src/golden/snapshots.ts` names the two directories).
It exists because the shapes this generator emits are not all in any one real connector: the
real-connector fixtures declare no write tool, so `method`, `effect`, `body` and the `<local>Send`
helper have no hand-written file to be compared with. A snapshot is the substitute — weaker than a
real connector, because it only proves the bytes did not *change*, but it is a byte comparison and
it runs in CI.

**Which fixtures get one is derived, never listed.** `listWriteFixtures` (`src/golden/snapshots.ts`)
selects every fixture with at least one non-`read`-effect tool, and both the test and the update
script import that one definition — a script that snapshots fixtures the test never checks, or
the reverse, would defeat either. Adding a write fixture therefore adds a snapshot requirement
automatically, and `loadSnapshot` refuses an absent **or empty** directory rather than comparing
against nothing.

```bash
bun run snapshot:update            # regenerate every snapshot tree
```

Run it after any change that legitimately moves write-fixture output for either target, and **read the diff it
produces before committing it** — this is the one gate in the repo whose expected value is
rewritten by a command, a snapshot regenerated to absorb an unintended emitter change turns the check into decoration.

### 2. Root resolution

`wiring:conformance` resolves the Nimbus root by precedence: the `--nimbus-root` flag, then
`$NIMBUS_ROOT`, then a sibling directory named `Nimbus` or `nimbus`. A resolved path must contain
`packages/gateway/src/connectors` and `packages/gateway/package.json` or resolution fails loudly,
rather than producing a wall of missing-file errors. An explicit flag or env value is an assertion,
not a hint: a typo must fail rather than fall through to a sibling, because falling through would
make a bogus root resolve to a real checkout and report PASS for something that was not asked for.
`acceptance` takes `--servers-root` and, unlike the CLI, does not search for it.

### 3. The nimbus-mcp-servers acceptance harness

```bash
bun run acceptance --servers-root /path/to/nimbus-mcp-servers
```

"Proven to work" is the bar, not "looks like the corpus". The gate:

1. copies the checkout to a temp directory, without `node_modules` or `.git`, so the author's tree is
   never written, and checks afterwards that the source's `git status` did not move;
2. generates every fixture into the copy through the real CLI binary, from the copy's cwd and with
   no `--out-dir`, so root discovery, the default `connectors/<id>/` path and the `exports` edit run
   exactly as they do for an author (a fixture whose id is taken is generated as `<id>-gen`);
3. applies exactly the target-side edits the CLI printed — parsed back out of its output; a step
   printed as manual fails the gate — and then refuses the run unless the copy differs from the
   source only by the generated connectors, their `exports` keys and those printed edits;
4. runs `bun install --frozen-lockfile`, then each step of the copy's own `check` script one by
   one, read from its `package.json`, so a failure is reported by the step's name with its last 40
   lines;
5. checks each generated connector's `<ID>_TOOL_NAMES` against what it registers, itself, because
   the target's `audit:tool-names` prints no list of what it checked and silently skips one-line
   names lists, so its PASS alone cannot show a generated connector was checked.

Every decision that needs no subprocess lives in `scripts/_lib/acceptance-plan.ts`, where the tests
and the per-file coverage floor reach it.

### 4. The standalone acceptance harness, and its two modes

There is no live ground truth for standalone connectors — no standalone Nimbus connector exists
yet — so this harness substitutes an end-to-end run: generate into a temp directory outside the
any checkout, resolve `@nimbus-dev/sdk`, `bun install`, `bunx tsc --noEmit`, run the generated
package's **own** `typecheck` and `lint` scripts (which resolve `tsc` and `biome` through its
own `node_modules`, and re-check the emitted formatting and import order against the emitted
`biome.json`), assert no `../../` import escapes `src/`, drive the server over real MCP stdio
against both `src/server.ts` and the `bun run build`-produced `dist/server.js`, then remove the
temp directory whether or not a step threw.

```bash
bun run standalone-acceptance --registry                 # the published tarball
bun run standalone-acceptance /path/to/nimbus-sdk        # a local SDK checkout
```

**The two modes answer different questions and both are kept.** Passing both is an error, not a
precedence question.

- **`--registry`** installs exactly what the generator emitted, unmodified, from npm. It is the
  only check that verifies the artifact real consumers get: a `dist` missing from the published
  `files` array surfaces here and nowhere else. Run it before publishing this CLI.
- **Local checkout** rewrites the dependency to `file:<sdk-root>/sdks/typescript`. It is the
  pre-release gate — it can be pointed at an SDK branch that is not on npm and cannot be, so it
  stays useful for every future SDK change. Run it before releasing an SDK version.

**A fixture whose declared SDK floor is not published yet reports `SKIP`, not `FAIL`.** The
registry mode's question is genuinely unanswerable for such a fixture, and answering "no" would
be wrong — but the skip is narrow by construction. `isUnpublishedFloorFailure` requires bun's
own unresolvable-range message naming both the exact declared range and `@nimbus-dev/sdk`; an
outage, a 500, a missing package or a frozen lockfile all still fail. A skipped run prints what
was skipped and does **not** print the sentence a fully-verified run prints, and nothing in the
predicate names a version or a fixture, so it expires by itself the moment the release lands.

In local-checkout mode the SDK must already be built, because `tsc` resolves the kit's types
from `dist/connector-kit/index.d.ts`. That is genuine `dist` coverage for **types** and for
**install-time existence**, but not for runtime JS: Bun applies the SDK's `"bun"` export
condition, which points `./connector-kit` at TypeScript source, so both `bun src/server.ts` and
`bun dist/server.js` run the kit from source. Runtime coverage of the built `dist` JS is the
SDK's own `node-smoke` CI job. What `--registry` adds is proof the published tarball *contains*
`dist` at all.

### The wiring conformance script

```bash
bun run wiring:conformance --nimbus-root /path/to/Nimbus
```

`test/emit/emitted-typecheck.test.ts` compiles the emitted Gateway wiring pair against a
stand-in written *in this repo*, because Nimbus is AGPL-3.0-only and its real `sync/types.ts`
cannot be vendored. That proves the skeleton is internally well-typed and free of unread
declarations — and proves **nothing** about whether it still matches Nimbus.

That is not hypothetical: the stand-in once shipped with `upserted`/`deleted` while the real
`SyncResult` spells them `itemsUpserted`/`itemsDeleted`, and every test was green.

This script reads the real interface and checks two things — that the emitted skeleton supplies
every member `Syncable` **requires**, and that the stand-in agrees with the real field names. It
reads Nimbus and writes nothing to it. Like `acceptance` it needs a checkout and so cannot run
in CI; run it before merging a wiring change.

Both halves of that sentence are load-bearing, and each was wrong once:

- **`requires` means required.** The member parse discarded `?`, so every optional member read as
  mandatory. `SyncResult.bytesTransferred` was patched around by *name*; when Nimbus's `Syncable`
  later grew an optional `fetchOne`, there was no such patch and the gate failed `preflight` at a
  defect the generator did not have. Optional members are now reported, never failed on — a
  connector may legitimately omit `fetchOne`, and Nimbus answers `no_targeted_fetch` for one that
  does. A gate that cries wolf stops being run, which costs exactly what a false green costs.
- **"supplies" means *the object literal* supplies it.** The check searched the whole emitted
  file, and the file's own generated docstring says `sync() below throws` — so `\bsync\s*[:(]`
  matched as English regardless of what the skeleton declared. Renaming the emitted method to
  `syncMUTANT` left the gate green. It now reads the literal's top-level keys
  (`scripts/_lib/object-literal-keys.ts`), which is the scoping the second check had already
  been given, with a comment explaining why, while the first check kept the bug that comment
  describes.

### 5. The runtime acceptance harness

Every other check is static — string assertions, `tsc`, `biome`, a snapshot comparison, and `tools/list`,
which proves a server starts and describes itself but never *invokes* a tool. Until this harness
existed, no generated connector's `fetch` had ever run and every belief about runtime behaviour
was inference from reading emitted text.

It stands up a `Bun.serve` on an ephemeral loopback port, points a generated connector's base
URL at it, drives the connector over stdio with real `tools/call` requests, and asserts on the
traffic produced: that the bearer token arrives as `Authorization: Bearer …`; that an unset
optional boolean is `?flag=false` in the URL and **absent** from the JSON body; that a boolean
in a body is a real JSON `true`, not `"true"`; that a defaulted arg is sent with its default
applied; that path args are percent-encoded and excluded from the default write body; that a
`DELETE` whose only arg is in the path sends no body; that a non-2xx becomes a tool error naming
the status; and that `client-credentials` exchanges its token *before* the API call, sends the
credentials where `credentialsIn` says, and **caches** — two tool calls producing one exchange.

It needs only the SDK from npm and no checkout, so unlike `acceptance` and
`wiring:conformance` it **does** run in CI, in `.github/workflows/acceptance.yml`, on pull
requests touching `src/`, `scripts/`, `fixtures/`, `package.json` or `bun.lock`, and daily.

That workflow is deliberately separate from the merge gate: both network-dependent harnesses
live there, so a registry outage cannot red-X a pull request that changed nothing related. The
daily run exists because the published SDK can change without anything in this repo changing —
which is exactly what `--registry` mode is for.

## Why the fixtures are hand-written

The repo is MIT and Nimbus and nimbus-mcp-servers are AGPL-3.0-only, so no connector source may be
copied here. The fixtures are therefore hand-written specs, and the gates that need a checkout read
it from a path passed at runtime. This is a licensing constraint expressed as an architecture: it is
also why `wiring-conformance.ts` exists, since the wiring test in `test/` compiles against a
locally-written stand-in that proves internal consistency and nothing about whether the
skeleton still matches Nimbus.
