# create-nimbus-connector — Claude Code Context

## What this is

An **MIT-licensed** CLI that generates a [Nimbus](https://github.com/nimbus-agent/Nimbus)
MCP connector package from a small JSON spec. Nimbus's first-party connectors were built from one
rigid shape — in the monorepo's `packages/mcp-connectors/` until 2026-08-27, in
[`nimbus-mcp-servers`](https://github.com/nimbus-agent/nimbus-mcp-servers) since; this turns that
shape into `bunx create-nimbus-connector <name>`.

It generates for two targets. **servers** is the default and the layout nimbus-mcp-servers uses:
`connectors/<id>/` holding a `src/server.ts` bootstrap (`createConnectorServer`, or
`runReadOnlyMcpConnector` for `read-only-kit`), a `src/tools.ts` (`register<Title>Tools`,
`<ID>_TOOL_NAMES`), `../../../shared/*` imports, a tsconfig extending `../../tsconfig.base.json`, and
`private: true`. Inside a checkout it finds the root, writes there and registers the root
`package.json` `exports` key; it prints every other edit the checkout needs (see
[the printed steps](#the-printed-steps)). **standalone** (`--standalone`) is self-contained,
imports `@nimbus-dev/sdk/connector-kit`, and runs anywhere.

Published to npm as `create-nimbus-connector`. See [`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md)
for how it is built, [`docs/ROADMAP.md`](./docs/ROADMAP.md) for where it is going,
[`docs/USAGE.md`](./docs/USAGE.md) for how to drive it, and
[`docs/SPEC-RULES.md`](./docs/SPEC-RULES.md) for the spec language in prose.

## ⚠️ The licensing constraint — read this before copying anything

Four repos, and the split is load-bearing:

| Repo | License | Role |
| --- | --- | --- |
| `create-nimbus-connector` (here) | **MIT** | the generator |
| [`Nimbus`](https://github.com/nimbus-agent/Nimbus) | **AGPL-3.0-only** | the monorepo — gateway and apps; held the connectors in `packages/mcp-connectors/` until 2026-08-27 |
| [`nimbus-mcp-servers`](https://github.com/nimbus-agent/nimbus-mcp-servers) | **AGPL-3.0-only** | the first-party connectors and their `shared/` since then, published as `@nimbus-dev/connectors`; the target this generator writes into |
| [`nimbus-sdk`](https://github.com/nimbus-agent/nimbus-sdk) | **MIT** | publishes `@nimbus-dev/sdk` |

**No connector source, and no `shared/` source, may be copied from Nimbus or
`nimbus-mcp-servers` into this repository.** Not into `src/`, not into `test/`, not into
`fixtures/`. That is a licensing violation, not a style preference.

**The one carve-out: description strings.** All fourteen real-connector fixtures reproduce that
connector's `nimbus.extension.json` description and its tool descriptions verbatim — 12,688
characters across the corpus (derived, and pinned by `test/fixture-description-budget.test.ts`;
do not hand-edit either number). Both repositories are `nimbus-agent`-owned, which is what makes
this a carve-out rather than an exception to the rule above. It is bounded strictly to these
description strings — it does not extend to connector code, `shared/` source, or filter-file
bodies, all of which stay hand-written.

**`--from-connector` reads a connector directory and prints the spec that would regenerate
it — an authoring aid, not a vendoring path.** [`docs/LICENSING.md`](./docs/LICENSING.md) is
the full answer: why deriving a spec locally is not vendoring, and the one thing that stays
forbidden — a spec derived from a real Nimbus connector may never be committed to `fixtures/`.

This shapes the whole test strategy and explains things that otherwise look like
over-engineering:

- The two gates that need another repository's checkout (`wiring:conformance` reads Nimbus,
  `acceptance` reads nimbus-mcp-servers) **read it at runtime** from a path you pass
  (`--nimbus-root`, `--servers-root`). They never vendor it, which is why neither can run in CI.
  `acceptance` copies the checkout and writes only the copy.
- `fixtures/*.spec.json` are **hand-written specs**, not extracted from connectors.
- `test/emit/emitted-typecheck.test.ts` compiles emitted Gateway wiring against a stand-in
  written *here*, because the real interface cannot be vendored — and
  `scripts/wiring-conformance.ts` exists precisely because a local stand-in proves nothing
  about whether the skeleton still matches Nimbus.

## Bun-only

This CLI and every connector it generates are Bun-only. `src/cli.ts` carries a
`#!/usr/bin/env bun` shebang, generated manifests declare `"runtime": "bun"`, generated tests
import `bun:test`, and the standalone build script is `bun build --target bun`. There is no
Node, npm or pnpm path in this project or its output.

The one exception is publishing: `.github/workflows/release.yml` sets up Node and runs
`npm publish --provenance`, because that is the only way to attach a sigstore attestation to
an npm tarball.

## Which checkout a root flag means

Two flags take a checkout of another repository, and each recognises it by a marker, refusing
anything else by name:

- `--servers-root <path>` — a **nimbus-mcp-servers** checkout, recognised by
  `shared/connector-server.ts` plus a `connectors/` directory (`src/servers-root.ts`). `acceptance`
  takes it. The CLI needs no flag for the default target: it walks up from `--out-dir`, or from the
  current directory, until it finds one.
- `--nimbus-root <path>` — a **Nimbus** checkout (the gateway), recognised by
  `packages/gateway/src/connectors` plus `packages/gateway/package.json`. `wiring:conformance` and
  `--gateway-wiring` take it. The pre-move `packages/mcp-connectors/shared/mcp-tool-kit.ts` marker
  is gone; nothing in this repository reads a pre-move tree any more.

An explicit flag or env value is an assertion, not a hint: a typo fails loudly rather than falling
through to a sibling directory (`src/golden/resolve-root.ts`).

## The printed steps

A nimbus-mcp-servers checkout pins facts about its own connector set in several places, each so that a
change which silently drops a connector fails. The CLI writes the connector and its `exports` key and
**prints, as exact replace/with text, every other edit it needs** (`src/next-steps.ts`) and never
makes them: the connector count in `scripts/connector-gates.test.ts`, the eligibility counts in
`docs/standalone-launcher.md`, for a write connector the `WORK_WRITES` entry and import in
`scripts/connector-write-scope/work.ts`, and for a `cli` connector its `CLI_BACKED` entry in
`scripts/connector-tool-contract/exceptions.ts` and its `EXPECTED_SPAWNING` entry in
`scripts/cli-argument-guards.test.ts`. **Apply those edits before generating another connector.**
`bun run acceptance` applies exactly the printed edits and refuses any other. `--force` governs
replacement: a non-empty existing connector directory is refused without it, and it also covers the
export key and the wiring files; a replacement (directory or export key already there) prints no
count or `WORK_WRITES` edit, only a manual step, because it adds no connector. An unreadable root
`package.json` refuses the run; a root that does not declare the three dependency ranges prints a
note and uses pinned defaults.

## The gates, and which ones can lie

This repo's defining concern is **false greens** — checks that pass while asserting nothing.
Several exist because an earlier version of the check was vacuous. Know what each one is
worth before quoting it as evidence.

**`bun run preflight --nimbus-root <path> --servers-root <path>` runs the six gates marked **P** below**,
in that order, stopping at the first failure. Without a root it reports the gate that needs it as
`SKIP` **by name**, keeps it in the report, and withholds the sentence a complete run prints — see
`scripts/_lib/preflight.ts`'s `fullyVerified`. It is the answer to "did I run everything", and a
gate no list names is a gate that silently stops being run.

| P | Command | What it proves | Needs |
| --- | --- | --- | --- |
| P | `bun test` | Unit + emitted-source typecheck | — |
| P | `bunx tsc --noEmit` | This repo typechecks | — |
| P | `bunx biome check src/ test/ scripts/` | This repo lints | — |
| P | `bun test --coverage` | `bunfig.toml`'s **per-file** floors, which a bare `bun test` never evaluates | — |
| P | `bun run wiring:conformance --nimbus-root <path>` | The wiring skeleton still matches Nimbus's real sync interface | Nimbus checkout |
| P | `bun run acceptance --servers-root <path>` | Every fixture, generated into a copy of the checkout, passes the target's own `check` | nimbus-mcp-servers checkout |
|  | `bun run standalone-acceptance <sdk-root>` | A standalone package builds and serves MCP, against an **unreleased SDK branch** | SDK checkout, built |
|  | `bun run standalone-acceptance --registry` | The same, against the **published** artifact | network |
|  | `bun run runtime:acceptance --registry` | Generated connectors make the right HTTP requests | network |

`acceptance` runs last of the six because it is by far the slowest (it runs the target's whole
`bun run check` over a copy of the checkout). It never writes the checkout it is given, and it
verifies afterwards that the source's `git status` did not move.

**Traps, each of which has bitten before:**

- **`--registry` and local-checkout mode answer different questions.** Local mode rewrites the
  SDK dependency to `file:`; only `--registry` can catch a `dist` missing from the published
  tarball's `files` array. Reporting a local run as though it were the registry run is a
  false green. A fixture whose declared SDK floor is not yet published reports `SKIP`, and a
  skipped run deliberately does **not** print the sentence a fully-verified run prints.
- **Generated `test/sandbox.test.ts` proves nothing.** It is wrapped in
  `describe.skipIf(!process.env["NIMBUS_TEST_HARNESS"])`, and nimbus-mcp-servers sets that variable
  only in `bun run test:sandbox`, which its CI does not run, so every such test is skipped there. (The 79
  in `src/emit/sandbox-test.ts`'s header is a different number — the corpus connectors whose
  copy of the file is byte-identical, 79 of 94, counted in the pre-move monorepo.) In THIS
  repository the copies under `fixtures/snapshots/` and `fixtures/snapshots-servers/` are not
  collected at all;
  `bunfig.toml`'s `pathIgnorePatterns` keeps them out, and discovered they would fail rather than
  skip. "The generated connector passes its tests" is not an acceptance bar. The real bar is
  `tsc --noEmit` + `biome check` + the target's own `check`, which is what `acceptance` runs.
- **The target's `audit:tool-names` skips one-line names lists, so its PASS alone proves nothing.**
  It prints no list of what it checked and silently skips some shapes. That is why
  `acceptance` checks each generated connector's `<ID>_TOOL_NAMES` against what it registers itself.
- **Two gates can never run in CI** — `wiring:conformance` and `acceptance`, each of which needs a
  checkout of an AGPL repository. They are local pre-merge gates, and `preflight` is the one command
  that names both whether or not it could run them. Do not add a CI job that skips when the root is
  absent; a silently-skipping gate is the failure mode this repo keeps removing.
- **"Runs in CI" and "is in the merge gate" are different claims**, and conflating them has
  already put a false sentence into a source file. `ci.yml` is the merge gate and runs three
  commands. `standalone-acceptance --registry` and `runtime:acceptance --registry` **do** run in
  CI — in `acceptance.yml`, on a daily cron and on pull requests touching `src/`, `scripts/`,
  `fixtures/`, `package.json` or `bun.lock` — but neither is a required check, deliberately,
  because both install from npm and a registry outage must not red-X an unrelated pull request.
- **Coverage floors are per-file, not aggregate**, and `src/cli.ts` / `src/prompts.ts` are
  excluded from the metric because they are driven through `Bun.spawnSync` on the real binary,
  which Bun cannot instrument. Do **not** "raise coverage" by adding in-process tests that
  duplicate the subprocess ones — see `bunfig.toml`. The halves
  that never needed a subprocess — the argument parser and `buildSpec` — live in
  `src/cli-args.ts` and `src/prompt-spec.ts`, which the floor does grade; logic that a test can
  call directly belongs there, not in the two excluded files.
- **A pure refactor can drop a file onto the floor with no test change.** Deleting a *covered*
  function from a file takes one off both halves of its ratio, and `(h-1)/(f-1) < h/f` whenever
  anything in that file is uncovered — so hoisting a shared helper OUT lowers the donor's
  function coverage. It nearly happened in the 2026-10 dedup: hoisting the query block out of
  `src/emit/server/tools-rest.ts` would have taken it from 10/11 functions to 8/9, under the
  floor, with no test changed. Its one uncovered function was a real untested branch, and a test
  for it went in first. Run `bun test --coverage` after a dedup,
  not only after adding code.

## What holds emission in place

The byte gates are retired: `diff:golden`, `reach`, `reach:baseline`, `fixtures/expectations.json`
and `fixtures/reach-baseline.json` are gone, because they compared output with a layout the target no
longer has and a byte match with a copy is not evidence a connector works. What holds emission in
place now:

- **The checked-in snapshots of the write fixtures**, byte-compared by
  `test/golden/snapshots.test.ts` for both targets: `fixtures/snapshots/<fixture>/` pins the
  standalone package and `fixtures/snapshots-servers/<fixture>/` the servers-target one, its
  `src/server.ts` bootstrap and `src/tools.ts` included. Only the write fixtures (selected by
  `listWriteFixtures`; a `cli` one has a servers tree only) have them. Both trees are rewritten
  only by `bun run snapshot:update` — **read the tree it writes before committing it**.
- **The round trip** (`test/derive/round-trip.test.ts`: emit, derive, re-emit) for every other
  fixture's servers-target output. It proves the deriver recovers what the emitter wrote, not that
  the bytes are unchanged: an emitter change the deriver follows passes it.
- **`acceptance`**, which proves generated connectors pass the target's own `check`, and pins no
  bytes. It needs a checkout and never runs in CI.

A change that moves emitted bytes for an existing spec is a breaking change for an existing user;
say so in the changelog.

**Write safety is declared in the spec, never defaulted.** A connector with write tools has
`writeScope.kinds`; each write tool has `mutates`, `recoverable` (no default), `scopeTarget { kind,
arg }` and, only when it is not recoverable, `preState { path }` (`{ command }` on
`cli`). A `scopeTarget.arg` must be required, or
optional with a string default. Write tools register through `createWriteToolRegistrar`, rest-kit
writes through `makeRestWriteToolRegistrar`. `--from-openapi` writes `TODO:` placeholders that fail
validation until filled in. Do not add an emitter path that supplies one of these when the spec did not.

## Reserved identifiers

The emitter declares module-scope names in the output, so a spec may not reuse them.
`src/validate.ts`'s `RESERVED_IDENTIFIERS` is the authoritative list — reusing one is a
parse-time error rather than a generated package that fails its own typecheck.

When you add an emitter path that declares or imports a new module-scope name, add it to that
list in the same change. Three waves have been missed already — the count
`test/emitted-globals.test.ts`'s header records — and each was found late, which is why that
test asks the emitters rather than enumerating the names by hand.

## Conventions

- **Emitters return UNFORMATTED source.** `generate()` is pure; output goes through
  `formatAll()`, which runs the real Biome. Never hand-align indentation — Biome reindents.
  Do hand-manage *line breaks*, which Biome preserves.
- **Never commit on `main`.** Work on a branch.
- **Conventional Commits** drive release-please. A `feat:` bumps the minor, `fix:` the patch.
- **Dependencies are updated by hand**, in periodic bulk pull requests — Dependabot is retired.
  [`CONTRIBUTING.md`](./CONTRIBUTING.md#updating-dependencies)'s *Updating dependencies* lists
  what must move together and which ranges `bun outdated` cannot see: the ones
  `src/emit/package-json.ts` emits, and the fallback defaults that must follow nimbus-mcp-servers' root.
- Comments explain **why**, and cite the corpus measurement behind a choice where one exists.
  This codebase's comments carry reasoning, not restatement; match that.
- Before claiming anything works, run it. "Generated and it looked right" is not verification.

## Layout

```
src/spec.ts        zod schema + parseSpec, and the spec language's own parsers
                   (parsePathTemplate, resolveKeyedShape) that emit/ and derive/ share
src/spec/          what src/spec.ts re-exports, one module per part of the language
src/validate.ts    identifier collision rules, RESERVED_IDENTIFIERS
src/validate/      what src/validate.ts re-exports, the reserved list among it
src/types.ts       GeneratedFile — the { path: segments[], content } every emitter returns —
                   and displayPath, the one place those segments become a "/" string
src/by-code-unit.ts  the one sort order: UTF-16 code unit, the same on every machine
src/license.ts     SERVERS_LICENSE / DEFAULT_STANDALONE_LICENSE and validateLicense, the
                   --license SPDX-expression check (a syntax check, never a registry lookup)
src/emit/          one module per emitted file; emit/server/ splits by concern
src/derive/        the spec deriver — the inverse of src/emit/
src/openapi/       the OpenAPI document reader — the mirror of src/derive/, producing a
                   spec from a foreign document instead of from emitted source
src/format.ts      the Biome integration
src/optional-dep.ts
                   isMissingModule — tells a genuinely absent optionalDependency from one
                   that is installed but whose OWN import failed. src/format.ts and
                   src/derive/ast.ts both branch on it and must NOT degrade alike: a
                   missing formatter falls back to unformatted output, a missing parser
                   cannot fall back at all
src/golden/        checkout-root resolution (Nimbus, SDK), snapshots, the subprocess wrapper
src/cli.ts         main() and its I/O: reading specs and documents, writeFiles, USAGE
                   (excluded from coverage with prompts.ts — driven through the real binary)
src/cli-args.ts    arg parsing and the flag combinations the CLI refuses
src/cli-plan.ts    what the CLI decides around its I/O: output location, refusals, USAGE, and every
                   line a dry run or a real run prints (graded; cli.ts only prints and writes them)
src/cli-openapi.ts --from-openapi's decisions: --op selection, refusal and listing text
src/prompts.ts     the interactive spec questionnaire (excluded from coverage with cli.ts)
src/prompt-spec.ts buildSpec — the questionnaire's answers turned into a spec
src/questionnaire.ts the questions, validators and bounded re-asking, over an injected `ask`
src/servers-root.ts  finding a nimbus-mcp-servers checkout, registering the export, reading its dependency ranges
src/next-steps.ts  the target-side edits the CLI prints (count, launcher doc, write-scope table)
                   and never makes, and the parser `bun run acceptance` applies them with
src/next-steps/    what src/next-steps.ts re-exports, one module per kind of edit
scripts/           the harnesses (each documented in its own header)
schema/            the published ConnectorSpec JSON Schema, generated by `bun run schema`
fixtures/          hand-written specs, plus snapshots/ and snapshots-servers/ (the write
                   fixtures' checked-in packages, standalone and servers target)
test/              mirrors src/, plus test/scripts/ and the repo-wide gates
                   (source-hygiene, coverage-gate, the two workflow guards)
docs/              ARCHITECTURE, ROADMAP, USAGE, and the project docs. The spec language is
                   documented in two halves: SPEC.md is generated from the schema (edit
                   scripts/_lib/build-spec-doc.ts, never the page), SPEC-RULES.md is the
                   hand-written prose — features, cross-field rules, what rejects a spec
```

**Where the reasoning lives.** Every per-stage design document and implementation plan has been
retired, `docs/superpowers/` with them, once their durable conclusions were folded into the docs
above and into the source comments that enforce them; git history has the originals, and nothing
tracked cites them. **Do not resurrect that directory and do not cite a document that is not on
disk** — a citation to a file nobody can open is worse than none, because it reads as evidence.
[`docs/README.md`](./docs/README.md)'s *Where the reasoning lives* is the map of where each kind
of thing went. In short: what the generator cannot do and why is
[`docs/ROADMAP-LIMITATIONS.md`](./docs/ROADMAP-LIMITATIONS.md); proposals measured and rejected are
in [`docs/ROADMAP-DECLINED.md`](./docs/ROADMAP-DECLINED.md); harness behaviour is
[`docs/ARCHITECTURE.md`](./docs/ARCHITECTURE.md); what a green check proves is
[`docs/TESTING.md`](./docs/TESTING.md); the deriver's vocabulary is
[`docs/GLOSSARY.md`](./docs/GLOSSARY.md). Corpus measurements sit in
[`docs/SPEC-RULES.md`](./docs/SPEC-RULES.md) next to the field they justify. **Do not restate live
numbers** — `acceptance` and the test suite are the answer, and a document repeating one goes stale silently.

The **one** exception is *The measured ceiling* in `docs/ROADMAP-MEASUREMENTS.md`, which is history: the corpus
regeneration counts as they were measured against the pre-move `packages/mcp-connectors` tree, with the
date and the tree it carries. The harness that took them is retired, so nothing re-measures it; a number
without a date and a tree is what the rule above forbids.
