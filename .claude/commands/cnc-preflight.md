---
name: cnc-preflight
description: >
  How to verify a create-nimbus-connector change before pushing: the full gate
  list, which gates CI cannot run, and which ones can pass while proving nothing.
  Use when the user asks "what should I run", "is this ready to push", "why did
  CI fail", "run the gates", "preflight", or before claiming any change works.
---

# create-nimbus-connector — Pre-flight

**`bun run preflight --nimbus-root <path> --servers-root <path>` runs all six in order** and is the
fastest way to answer "is this ready to push" — with `--nimbus-root` a Nimbus checkout and
`--servers-root` a nimbus-mcp-servers checkout. It stops at the first failure, and — this is the
part that matters — **a gate whose root it was not given is reported as `SKIP` by name, and the run
refuses to print its fully-verified sentence.** A skip is never dressed up as a pass.

The gate list below is what it runs, and is still worth reading: two of the six need a checkout of
another repository, and they answer different questions that are easy to conflate. Run an
individual gate directly when you are iterating on the thing it checks.

## 1. The gates CI also runs

```bash
bun test
bunx tsc --noEmit
bunx biome check src/ test/ scripts/
bun test --coverage
```

**`bun test --coverage` is a gate of its own, not a fancier spelling of the first one.** Bun
evaluates `bunfig.toml`'s per-file `coverageThreshold` only on a run that carries the flag, so a
bare `bun test` leaves every floor unchecked. When this one fails and the one above passed, no
test broke — a file dropped below its floor. `ci.yml` runs the coverage form and gets both.

`bun test` includes `test/emit/emitted-typecheck.test.ts`, which compiles emitted output with
the real TypeScript compiler. That is the one that catches an unbalanced brace or an unused
import in generated source — substring assertions cannot.

`biome check` reporting `Found N infos` is **not** a failure. Every info this repo reports is
`useLiteralKeys`, on deliberate bracket access into `Record<string, unknown>` shapes — Babel AST
nodes in `src/derive/read.ts`, JSON-schema keys in the generators and their tests. Only errors
fail. Biome classifies the rewrite as an **unsafe** fix, so `--write` leaves them alone and the
count is stable; clearing them means `--write --unsafe`, which rewrites every one of those
reads for no behaviour change and is out of scope for any change that is not about them.

## 2. The gates CI cannot run

These need a checkout of an AGPL repository, which CI does not have and this MIT repo must not
vendor. **They are local pre-merge gates. Do not add a CI job that skips when the root is
absent** — a silently-skipping gate reads as coverage while asserting nothing.

```bash
bun run wiring:conformance --nimbus-root <nimbus>      # if the wiring skeleton changed
bun run acceptance --servers-root <nimbus-mcp-servers> # if emission changed
```

**`acceptance` is the gate that matters most.** It copies the checkout to a temp directory (never
writing the one you pass, and verifying afterwards that its `git status` did not move), generates
every fixture into the copy with the real CLI from the copy's cwd, applies exactly the edits the CLI
printed (the connector count, the `docs/standalone-launcher.md` counts, the write-scope table) and
refuses any other edit or shape, then runs `bun install --frozen-lockfile` and each step of the
target's own `check` script one by one, reporting a failure by the step's name with its last 40
lines. It also checks each generated connector's `<ID>_TOOL_NAMES` against what it registers
itself, because the target's `audit:tool-names` silently skips one-line names lists (18 of 29
fixtures), so its PASS alone cannot show a generated connector was checked. Read its output, do not
just check the exit code. It is slow (minutes: the target's whole `check`).

**`wiring:conformance`** compares the emitted Gateway skeleton with Nimbus's real sync interface;
a Nimbus checkout is recognised by `packages/gateway/src/connectors` plus
`packages/gateway/package.json`.

## 3. The two standalone modes — do not confuse them

```bash
bun run standalone-acceptance --registry              # the PUBLISHED SDK
bun run standalone-acceptance C:/gitrep/nimbus-sdk    # an UNRELEASED SDK branch
```

They answer different questions:

- `--registry` installs exactly what the generator emitted, from npm. Only this mode can catch
  a `dist` missing from the published tarball's `files` array.
- Local-checkout mode rewrites the dependency to `file:` and proves an unreleased SDK branch
  satisfies the contract. It is the pre-release gate.

**Reporting a local-checkout run as though it were the registry run is a false green.** If the
registry run cannot pass — a fixture declaring an SDK floor that is not published yet — it
reports `SKIP` for that fixture and says on screen that it was not verified. A skipped run
deliberately does not print the sentence a fully-verified run prints. Quote what it actually
said.

A local run needs the SDK built (`bun run build` in the checkout) or it refuses to start.

For a fixture that declares `contractVersions` (`zzhandshake`), the harness plays the gateway:
its hello and a split-mid-character `initialize` in one write, a refusal that must exit 20, and
BOM and CRLF hellos. Every other fixture must write no hello. Every manifest goes through the
SDK-under-test's `validateManifest`. A local checkout always runs it; under `--registry` that one
check reports `SKIP` by name only when the installed SDK predates object-form `permissions` (`RFC0024_FIRST_RELEASE`, 3.1.0, in
`scripts/_lib/handshake-peer.ts`), and a skip withholds the fully-verified sentence. A `--registry`
run installs `^4.0.0`, which resolves to 3.1.0 or later, so a skip there is a failure to chase.

`bun test --coverage` is measured under the Bun version CI pins (`ci.yml`'s `bun-version`). A different
local Bun can score `src/format.ts` and `src/derive/ast.ts` below the floor on a tree CI passes;
run `bunx bun@<pinned> test --coverage` before concluding a file fell under it.

`bun run runtime:acceptance --registry` additionally drives generated connectors against a
loopback HTTP server, asserting on the requests they actually make. Run it when auth, bodies,
or path encoding changed.

## What "it works" does not mean

- **Not** that `bun test` in a *generated* package passed. `test/sandbox.test.ts` is wrapped in
  `describe.skipIf(!process.env["NIMBUS_TEST_HARNESS"])` and that variable is set nowhere in
  Nimbus — all 79 such tests skip on every run. It is emitted to match the corpus, not as
  evidence.
- **Not** that the output "looked right". Typecheck it, and run `acceptance` against a nimbus-mcp-servers checkout.

## Reporting

State which gates ran and which did not, and paste real output rather than summarising it. If
a gate could not run, say so plainly instead of substituting a weaker one that passed.
