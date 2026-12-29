# Contributing

Thanks for considering a contribution. This document covers what is specific to this repository; the [organisation-wide guidance](https://github.com/nimbus-agent/.github/blob/main/CONTRIBUTING.md), code of conduct, and security policy apply as well.

## Questions

There is one Discussions board for the whole organisation — on the [Nimbus repository](https://github.com/nimbus-agent/Nimbus/discussions) — and no satellite repo has its own, so a question belongs there rather than in whichever repo looked closest. That includes "would you accept a PR that does X?", which is a great deal cheaper asked before the PR than after it.

Anything concrete about *this* repository stays here as an issue: a generator that emits the wrong output, a spec that should validate and doesn't, a fixture that stopped round-tripping.

## Before your first PR

You will be asked to sign the [Individual CLA](https://github.com/nimbus-agent/.github/blob/main/CLA/ICLA.md) by commenting on your pull request. Contributing on behalf of an employer? See the [Corporate CLA](https://github.com/nimbus-agent/.github/blob/main/CLA/CCLA.md).

The check also needs every commit to carry an e-mail address of a GitHub account that has signed, and the account that opens the pull request to have signed too.

## Setup

**Bun only.** There is no Node, npm, or pnpm path through this project — not in `src/`, `scripts/`, `test/`, or the connectors it generates. The single exception is `release.yml`, which uses `npm publish --provenance` because that is the only way to attach a sigstore attestation, and it says so where it does it.

```bash
bun install
```

## The gates

One command runs the whole local sequence:

```bash
bun run preflight --nimbus-root /path/to/Nimbus --servers-root /path/to/nimbus-mcp-servers
```

It executes six gates in order, stops at the first failure, and — the part that matters — when you give it no root it reports the gate that needs one as **`SKIP`, by name**, and deliberately does not print the sentence a fully-verified run prints. A preflight that quietly omitted gates would be the exact false green this project exists to remove.

The six, in the order it runs them:

| Gate | Needs |
| --- | --- |
| `bun test` | — |
| `bunx tsc --noEmit` | — |
| `bunx biome check src/ test/ scripts/` | — |
| `bun test --coverage` — the per-file floors, which a bare `bun test` never evaluates | — |
| `bun run wiring:conformance --nimbus-root <path>` | **a Nimbus checkout** |
| `bun run acceptance --servers-root <path>` | **a nimbus-mcp-servers checkout** |

Run an individual gate directly when you are iterating on the thing it checks.

**Which checkout.** `--servers-root` is a [`nimbus-mcp-servers`](https://github.com/nimbus-agent/nimbus-mcp-servers) checkout, recognised by `shared/connector-server.ts` plus a `connectors/` directory. `--nimbus-root` is a [Nimbus](https://github.com/nimbus-agent/Nimbus) checkout, recognised by `packages/gateway/src/connectors` plus `packages/gateway/package.json`. Anything else is refused by name. `acceptance` copies its checkout and writes only the copy, so it is safe to point at your working tree.

## CI's permanent ceiling — the two gates you have to run yourself

**CI runs four of those six, and that will never change.** It gets those four in *three* commands — `ci.yml` runs `bun test --coverage`, `bun run typecheck` and `bun run lint`, and the coverage form satisfies the `bun test` gate and the `bun test --coverage` gate at once — so do not read the command count as a gate count. The other two in the table above need a checkout of an AGPL-3.0-only repository; this repository is MIT. Vendoring either was refused — see [`docs/LICENSING.md`](./docs/LICENSING.md) for the whole boundary — so the harnesses read it at runtime from a path you pass, and a CI runner has no such path.

**This is not a backlog item, and the tempting fix is refused explicitly**: do not add a CI job that skips when the root is absent. A job that is green because it did nothing is worse than a job that is absent, because the absent one is visible. [`docs/TESTING.md`](./docs/TESTING.md) states, per emitted shape, exactly what a green CI run does and does not prove.

What each of the two answers that nothing else can:

| Gate | The question only it answers |
| --- | --- |
| `wiring:conformance` | Does the emitted Gateway skeleton still match Nimbus's real `Syncable`? |
| `acceptance` | Does every fixture, generated into a copy of a nimbus-mcp-servers checkout, pass that repository's own `check`? |

If you change anything under `src/emit/`, run them before opening a PR and say in the PR that you did. `acceptance` applies exactly the edits the CLI printed and refuses any other, so a change that makes the CLI print a new edit, or fail to print one the checkout needs, fails it. The byte gates that used to sit beside these (`diff:golden`, `reach`) are retired; the [changelog](./CHANGELOG.md) has why.

Two further harnesses need the npm registry rather than a checkout, so they **do** run in CI — in `acceptance.yml`, daily and on pull requests touching `src/`, `scripts/`, `fixtures/`, `package.json` or `bun.lock` — but neither is a required check, because a registry outage must not red-X an unrelated pull request. Run them yourself when you change standalone emission:

```bash
bun run standalone-acceptance --registry          # against the published @nimbus-dev/sdk
bun run standalone-acceptance /path/to/nimbus-sdk # against a local SDK checkout
bun run runtime:acceptance --registry             # what the connectors actually send
```

## The licensing boundary

This repository is MIT. The Nimbus monorepo is AGPL-3.0-only, and so is `nimbus-mcp-servers`, where the first-party connectors have lived since 2026-08-27 and which this generator writes into. **No connector source from either may be copied into this repository** — not into `src/`, `test/`, `fixtures/`, or documentation. The fixtures are hand-written specs, and the gates that need a checkout read it at runtime instead. A PR that vendors monorepo source will be asked to remove it regardless of how small the excerpt is.

## Commits

Conventional commits, because release-please reads them to decide the next version and to build the changelog. `feat:` and `fix:` produce releases; `chore:`, `ci:`, `docs:`, `test:` and `refactor:` do not.

Pull requests are squash-merged, so the PR title becomes the commit subject — give it the same conventional-commit shape.

## Tests that assert nothing

This project exists partly because a suite of 79 tests in the monorepo silently skipped on an environment variable that was set nowhere, reporting success while asserting nothing. Please avoid recreating that:

- a test that would still pass if the code under test were deleted is worse than no test;
- prefer asserting on real values and error paths over on "it did not throw";
- if you add a conditional skip, say in a comment what sets the condition and where.

## SonarCloud coverage

SonarCloud reported **0.0% coverage on new code** on every pull request for a long time — not because the code was untested, but because **Automatic Analysis cannot ingest a coverage report** and none was ever uploaded. `.github/workflows/sonar.yml` replaces it with a CI-based analysis that runs `bun test --coverage --coverage-reporter=lcov` and uploads `coverage/lcov.info`.

The two modes are mutually exclusive — SonarCloud **refuses** a CI analysis while Automatic Analysis is enabled — so switching has an order, and getting it wrong leaves the project with no analysis at all:

1. Add a `SONAR_TOKEN` repository or organization secret (SonarCloud → My Account → Security → Generate Token). Without it the scanner fails with *"Not authorized or project not found"* before it ever reaches the analysis-mode question.
2. Turn Automatic Analysis off: SonarCloud → the project → Administration → Analysis Method.
3. Re-run the `sonar` check on the pull request. It should now pass.
4. Merge.

Both switches precede the merge deliberately. The alternative — merge first, then disable — means merging a pull request whose own checks are red, which is a habit worth not starting. The cost is a window of minutes between steps 2 and 3 where `main` has no analysis; the pull request's own run covers the code going into it.

`bunfig.toml`'s per-file `coverageThreshold` still applies during that run, so the gate does not become advisory just because a reporter was added.

### If you are contributing from a fork

**The `sonar` check will show as skipped on your pull request, and that is expected — it is not something you did.** GitHub withholds repository secrets from pull requests opened from a fork, so `SONAR_TOKEN` is unavailable and the scanner cannot authenticate. Until this was handled the check failed outright on every external contribution, which meant a red mark nobody could act on.

**Your coverage is still enforced.** `ci.yml` runs `bun test --coverage` on your pull request, and `bunfig.toml`'s per-file floors apply there. What you lose is the SonarCloud *report*, not the gate — a maintainer sees the analysis once the change is on `main`.

Nothing about this makes the scan optional for the repository itself: pushes to `main` and pull requests from branches in this repository run it unguarded, so a missing or expired `SONAR_TOKEN` still turns `main` red on the next merge.

## Coverage floors

Coverage is enforced **per file, not in aggregate** — an average lets one well-covered file hide an uncovered one. `src/cli.ts` and `src/prompts.ts` are excluded from the metric because both are driven through `Bun.spawnSync` on the real binary, which Bun cannot instrument; spawning the real binary is the better test, since it proves the shipped entry point works.

**Do not raise coverage by adding in-process tests that duplicate the subprocess ones.** That moves the number without adding assurance, which is the false-green pattern this project keeps removing. Raise the floor only when a real gap closes. `bunfig.toml` explains this at the point of enforcement.

## Updating dependencies

Dependencies are updated by a maintainer, in periodic bulk pull requests; no bot opens dependency-update pull requests here. Run `bun outdated`, edit the ranges in `package.json`, run `bun install`, and run the full checks — `bun run preflight --nimbus-root /path/to/Nimbus --servers-root /path/to/nimbus-mcp-servers`, as [The gates](#the-gates) describes — before opening the pull request. A pull request that changes `package.json` or `bun.lock` also triggers `acceptance.yml`, so the two registry harnesses run on the pull request itself. GitHub's Dependabot *alerts* stay enabled, so an advisory published against something this repository installs is still surfaced; only the update pull requests were retired.

What the retired automation's configuration recorded, rewritten for the person doing the update by hand:

- **Update through Bun, never npm.** The lockfile is `bun.lock`, and CI installs with `bun install --frozen-lockfile`, so a `package.json` changed by a tool that leaves `bun.lock` behind fails CI at the install step, before a single test runs. Dependabot's npm ecosystem did exactly that, and every pull request it opened here died there. Commit `bun.lock` with the ranges it resolves.
- **The Biome packages move together, to one version.** `@biomejs/wasm-nodejs` (an optional dependency) is the engine `src/format.ts` formats emitted source with; `@biomejs/biome` (a dev dependency) is the CLI `bun run lint` runs here, and its range is the one every emitted standalone package declares. A split bump cannot be made to pass — `test/emit/static.test.ts`'s *matches the Biome ENGINE that produced the bytes* exists to fail on it — and the bump is not finished until `BIOME_VERSION` in `src/emit/biome-json.ts` and the `$schema` in this repository's own `biome.json` have moved with it, and `acceptance` has been re-run against a nimbus-mcp-servers checkout, which CI cannot do.
- **Pinned actions never move on their own.** Every GitHub Action here is pinned to a full commit SHA because the organisation requires it, so a pin nobody refreshes rots, and a stale pinned action is not more secure than an unpinned one. Re-resolve each tag to its SHA and update the `# vX.Y.Z` comment beside it. An action with several entry points moves as one: `github/codeql-action`'s `init` and `analyze` on different versions hard-fail with *"Loaded a configuration file for version X, but running version Y"*. The Bun version `setup-bun` installs is one pin written in four workflows, and `test/workflows/every-workflow.test.ts` fails until all four agree. The organisation's own `verify-npm-provenance` action, in `nimbus-agent/.github`, publishes no tags or releases, so it is pinned to a `main` commit with no version comment, and an update moves it to `main`'s tip.
- **The ranges the generator emits are not in this `package.json`.** `src/emit/package-json.ts` writes them as literals, one set per target, so `bun outdated` never sees them; compare each with `bun info <package> version`, run from this repository's root. Inside a nimbus-mcp-servers checkout the generator reads the three ranges from that checkout's root `package.json`; `SERVERS_DEPENDENCIES` is only the fallback for a run outside one, and it follows what that root declares rather than the latest release — a connector disagreeing with its workspace root is a lockfile conflict. `STANDALONE_DEPENDENCIES` matches no corpus and moves to the latest release — `@nimbus-dev/sdk` to the first release of its current major, unless an emitted import needs a newer symbol, as that file explains. The standalone `@biomejs/biome` range follows `BIOME_VERSION` and the standalone `typescript` range follows this repository's own `typescript` pin; `test/emit/static.test.ts` fails until each matches. Moving a `SERVERS_DEPENDENCIES` range means `bun run snapshot:update`, because `fixtures/snapshots-servers/` pins the fallback ranges in each write fixture's `package.json`. Moving a standalone range means `bun run snapshot:update` and `bun run standalone-acceptance --registry`, which is the one check that installs, typechecks, lints, builds and serves a generated package under the new set.
- **Regenerate what the toolchain produces; never hand-edit it.** A `zod` release can change the JSON Schema `z.toJSONSchema` emits, and has before. `test/schema.test.ts` and `test/spec-doc.test.ts` then fail until `bun run schema` and `bun run build:spec-doc` rewrite the committed schema and `docs/SPEC.md`. `bun run snapshot:update` rewrites `fixtures/snapshots/` and `fixtures/snapshots-servers/` and lists every file it changed. A change that reaches the bytes a generated connector contains also goes in `CHANGELOG.md`'s *Unreleased* section, because a user who regenerates sees it.
- **A major version gets its own reading.** The first automated update pull request here proposed TypeScript 5.9 → 7.0; it happened to typecheck cleanly, and could as easily not have. Read the changelog of each major in the batch, and name the majors in the pull request description.
- **Read the dependency review before merging** — the `review` check from `dependency-review.yml`. It flags any AGPL- or GPL-licensed package a pull request adds to this repository's own dependency tree — the licensing boundary above, applied to what this package installs — and a bulk update is the likeliest way one arrives. It is not a required check, so its verdict binds only if the person merging reads it.
