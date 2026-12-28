# Consolidation — two scaffolders, one job each

The organisation ships two connector scaffolders. The direction used to be that this one absorbs
the other. **Decided 2026-12-11: it does not.** This tool is the org's TypeScript connector
generator; `@nimbus-dev/create-connector` keeps `npm create` and Python; each links to the other.
Neither is deprecated, and neither published entry point changes.

This page is the four preconditions that retirement was gated on, kept as the record of how that
was decided. [ROADMAP § Stage G](./ROADMAP-SHIPPED.md#stage-g--consolidation-x) points here. Two of the
four were met (1, the handshake; 4, the `permissions` shape) and two settled the question against
retirement (2, Python; 3, `npm create`).

## How to read the cross-repo claims on this page

Almost everything below is a statement about **another repository's internals**, which nothing
in this repository can gate on. So each is recorded with the commit it was read at and the date
it was read, in the manner of
[ROADMAP § The measured ceiling](./ROADMAP-MEASUREMENTS.md#the-measured-ceiling). A cross-repo fact stated
timelessly is a claim that will eventually be wrong and that no reader can falsify.

| Repository | Read at | On |
| --- | --- | --- |
| [Nimbus](https://github.com/nimbus-agent/Nimbus) — AGPL-3.0-only | commit `0a32751f`, `packages/mcp-connectors` tree `94fd3623` | 2026-08-07 |
| [nimbus-sdk](https://github.com/nimbus-agent/nimbus-sdk) — MIT, `main` | commit `84f9c383` | 2026-08-07 |
| nimbus-sdk, the unmerged RFC-0010 branch `docs/rfc-0010-diagnostics-spec` | commit `a485a47` | 2026-08-07 |
| nimbus-sdk — MIT, `main`, **re-read** | commit `eb0633b` | 2026-12-07 |
| [nimbus-mcp-servers](https://github.com/nimbus-agent/nimbus-mcp-servers) — AGPL-3.0-only, `main` | commit `24ae1f0`, 100 connector manifests | 2026-12-07 |
| Nimbus — AGPL-3.0-only, `main`, **re-read** for precondition 1 only | commit `ed77e875f` | 2026-12-09 |

Both checkouts were read locally and **not re-fetched** that day, so upstream may have moved
past the commits named. **Every count of corpus connectors or manifests below is against that
`packages/mcp-connectors` tree**, `94fd3623` — the same tree
[The measured ceiling](./ROADMAP-MEASUREMENTS.md#the-measured-ceiling) was measured against, so the two pages
can be read together. Claims about *this* repository carry no date: they are checkable at HEAD,
which is where they must stay true. Nothing was copied out of the Nimbus checkout — reading it
to establish a fact is expected, transcribing it is not, and
[LICENSING.md](./LICENSING.md) is why.

**That tree is no longer at Nimbus's HEAD.** On 2026-08-27 Nimbus deleted
`packages/mcp-connectors/` (commit `2118cdd4`) and the connectors moved to
[`nimbus-mcp-servers`](https://github.com/nimbus-agent/nimbus-mcp-servers). **Re-read 2026-12-07**
(the two new rows above, both fetched that day): each precondition below keeps its 2026-08-07
statement as the record it is and carries a dated note where the fact has since moved. The
re-read moved the stated *reasons* under preconditions 2, 3 and 4; it moved none of the four
*conclusions*. Corpus counts marked 2026-12-07 are counts of nimbus-mcp-servers' `connectors/`. This generator
has since been re-targeted at nimbus-mcp-servers
([ROADMAP Stage H](./ROADMAP-SHIPPED.md#stage-h--re-target-nimbus-mcp-servers-x)); that changes the default
target, not any of the four preconditions' dated facts.

## The two tools

| | [`@nimbus-dev/create-connector`](https://github.com/nimbus-agent/nimbus-sdk/tree/main/tools/create-connector) | `create-nimbus-connector` (here) |
| --- | --- | --- |
| Approach | fixed templates | JSON spec → emitted source |
| Languages | TypeScript, Python | TypeScript |
| Output shape | the contract-version handshake, then MCP over stdio | MCP over stdio, the existing corpus shape; standalone packages that declare `contractVersions` handshake first |
| Starting point | greenfield project | a described connector |
| Runtime | Node (`engines.node >= 22`) | Bun |
| Verified by | CI generates, installs, builds and runs it | round trip, snapshots, and `acceptance` against a nimbus-mcp-servers checkout |

Two tools with near-identical names was the motivation for converging them. The answer reached is
to make the choice easy rather than to remove it: the READMEs cross-link, and each says when to
reach for the other.

## The four preconditions

### 1. The handshake — smaller than this repository used to say

**What it is.** The template tool's connector performs a contract-version handshake on stdio
before it serves MCP. This generator's output starts serving immediately.

**What was wrong here.** `docs/ROADMAP.md` and `README.md` both attributed that handshake to
`NimbusExtensionServer` and concluded that supporting it meant a second target on the
`GenerateTarget` seam. Neither half holds.

- `NimbusExtensionServer` (`sdks/typescript/src/server.ts`) is not what the template is built
  on, and it could not be: its `registerTool` ignores both of its arguments and registers
  nothing, and its `start()` does nothing but throw when `manifest.id` is empty. Its one
  substantive method is a thin delegate to the same free handshake function the template calls
  directly.
- The template's entry module (`tools/create-connector/templates/typescript/main.ts`) never
  imports `NimbusExtensionServer`. It imports the handshake from `@nimbus-dev/sdk/ipc`, the
  registrar primitives from `@nimbus-dev/sdk/connector-kit` — the same entry point this
  generator's `--standalone` output already imports — and then serves MCP through the same
  `McpServer` and `StdioServerTransport` classes this generator already emits.

So the two tools do not produce structurally different products. They produce the same product
with a prologue in front of one of them, and the prologue is a spec field plus an emitter path,
not a third `GenerateTarget` (`src/emit/index.ts` declares that type as
`"servers" | "standalone"` — `"monorepo"` when this was written — and nothing here needs a third
member).

**What it would actually cost.** More than one function, and the scope is worth stating
precisely rather than rounding to "small":

- The connect site is **not** a single function. At the standalone target `tail()`
  (`src/emit/server/server-files/glue.ts`) writes the transport construction and connect for
  `hand-rolled` and `rest-kit`; it returns `undefined` for `read-only-kit`, whose connect is
  written a few functions away, by `renderRunReadOnlyGlue()`. At the `servers` target this
  repository writes none of the three: the emitted bootstrap imports `createConnectorServer` or
  `runReadOnlyMcpConnector` from `../../../shared/`, and those modules in nimbus-mcp-servers
  construct and connect the transport themselves. So three of the six emitted shapes are reachable
  from here, and the other three only through a change there. (When this was written it was five of
  the six: `tail()` also wrote two styles at what was then the monorepo target.) The remainder is
  not a corner case: it includes the style
  [Stage D](./ROADMAP.md#stage-d--the-read-only-kit-style-and-search-tools-x) was built for.
- The transport cannot stay zero-argument. A handshake consumes bytes off stdin, and the peer's
  hello and its first request commonly arrive in one read, so the template hands its transport
  an explicit input stream that replays what the handshake reader already buffered. The emitted
  server would gain that stream and the imports behind it.
- Those imports are new module-scope names, so [CLAUDE.md](../CLAUDE.md)'s rule applies: they
  join `RESERVED_IDENTIFIERS` (`src/validate.ts`) **in the same change**, not afterwards.

**Nothing that runs connectors speaks it yet — checked 2026-12-08, Nimbus `1b10c2018`.** The
gateway spawns every extension through `@mastra/mcp`'s `MCPClient`
(`packages/gateway/src/connectors/lazy-mesh/extension-slot.ts`), which speaks MCP from its first
byte, and nothing under `packages/gateway/src` calls `performHandshake` — its one use of
`@nimbus-dev/sdk/ipc` is the line reader behind its own client IPC. A connector that waits for the
peer's hello before serving would therefore wait forever under the only host that runs it, and the
template tool's connectors would too. So this precondition is gated on a gateway change as well as
on precondition 4, and **building the prologue here before that change lands would emit connectors
that hang** — a path that typechecks and never works in Nimbus. `standalone-acceptance` would not
catch it either: no fixture declares `contractVersions`, so the prologue would be emitted for none
of them and the suite would pass without running it (a fixture that did enable it would fail there
too, since the harness sends MCP `initialize` with no hello and times out). It is not being built until the gateway sends a hello; re-check this
paragraph against Nimbus before starting it.

**The gateway speaks it now, opt-in — re-read 2026-12-09, Nimbus `ed77e875f` (#2351).** When an
installed extension's verified manifest declares `contractVersions`, the gateway spawns it behind
an unconfined `__nimbus-handshake` role. That role sends the gateway's hello first, waits for the
extension's (30 s), negotiates, and then relays MCP through byte for byte. A refusal fails the
start with `ERR_EXTENSION_RUN_HANDSHAKE`. A manifest that declares nothing spawns exactly as
before, with no hello. That is a deliberate departure from the contract-version spec's §4, under
which an absent field means `["1"]`: Nimbus reads absence as "does not handshake", because every
extension already installed speaks MCP from its first byte. Three consequences for the prologue
here:

- **The gateway half of the gate is lifted, for declaring connectors only.** The prologue must be
  emitted exactly when the emitted manifest declares `contractVersions`, and never otherwise. A
  connector that waits for a hello without declaring the field still hangs under Nimbus, so the
  manifest field and the emitter path are one switch, not two.
- **A declaring connector needs a gateway from `ed77e875f` on.** An older gateway ignores the field
  and speaks MCP at once, and a connector waiting for the hello hangs until the connect times out.
- **The spec and Nimbus disagree about absence**, and §4 is the SDK's to amend. Until it is, the
  generator follows the host (absent means no handshake), which is also what keeps every existing
  fixture's output unchanged.

**Built for the standalone target.** A spec may declare `contractVersions`; the manifest carries it,
and a declaring `--standalone` package gets `src/handshake.ts` (`openMcpInput()`, built on
`performHandshake` and `NdjsonLineReader` from `@nimbus-dev/sdk/ipc`) which `src/server.ts` awaits
before it connects MCP, in all three styles. A refusal writes one stderr line and sets exit code 20
through `process.exitCode`, never `process.exit`; bytes that arrive after the gateway's hello are
replayed to MCP. A spec that does not declare the field emits no prologue and no hello. The servers
target refuses a declaring spec by name, because its bootstrap is nimbus-mcp-servers' `shared/`
(see [ROADMAP Known limitations](./ROADMAP-LIMITATIONS.md)). `--from-connector` derives the
handshake back, and a manifest that disagrees with the server is a blocker. The fixture `zzhandshake`
declares the field, and `standalone-acceptance` plays the gateway's side against it: the hello first,
an `initialize` split mid-UTF-8, refusals that must exit 20, a BOM and CRLF that must be accepted, and
a check that a non-declaring connector writes no hello.

**Status: met (2026-12-11).** The standalone target handshakes; the servers target needs none.
Re-read at Nimbus `e9f031d88`: the gateway handshakes only with an installed extension or an eval
package, and a nimbus-mcp-servers connector is neither — it runs in-process under the gateway's
`__nimbus-connector` role from a fixed registry, with no handshake, and is built into the gateway it
would negotiate with. The generator refuses `contractVersions` on the servers target, naming
`--standalone` ([ROADMAP Known limitations](./ROADMAP-LIMITATIONS.md)). The SDK-side
companion work was [precondition 4](#4-the-permissions-shape-fork--owned-by-neither-repository). Two companion
nimbus-sdk changes landed alongside this one: RFC-0023, which states that an absent
`contractVersions` means no handshake (settling the disagreement with §4 above in the host's
favour), and RFC-0024, which makes the manifest validator accept the object-form `permissions` and
shipped in `@nimbus-dev/sdk` 3.1.0. The standalone SDK range moved to `^3.0.0` for this, a breaking change for regenerated
packages.

**Why it was byte-safe by construction** (when the byte invariant existed). The manifest field that would gate it,
`contractVersions`, is the SDK's own — its `ExtensionManifest` carries it and its v1 conformance
corpus has a valid case for it — and **zero of the 94 corpus manifests declare it**; the
identifier appears nowhere under Nimbus's `packages/` at all. A path gated on a field the corpus
never sets cannot move `newrelic`, `datadog`, `grafana` or `sentry`, which is the bar
[Pillar 1](./ROADMAP.md#1-fidelity--the-output-is-what-the-target-accepts) sets for
every new emitter path. **Still true 2026-12-07:** none of nimbus-mcp-servers' 100 manifests at
`24ae1f0` declares `contractVersions`, nor does anything under its `connectors/` or `shared/`.

### 2. Python — unschedulable here, and not because of effort

**Settled 2026-12-11: Python stays with the SDK's template.** What follows is why.

This is the one precondition that is not waiting on a decision. It is stated so that nobody
schedules it, because every quality mechanism this project has is unavailable for Python output:

- ~~**There is no Python connector-kit to emit against.**~~ **No longer true — and no longer
  the reason.** As written 2026-08-07: the SDK's TypeScript package exported a `./connector-kit`
  subpath, its Python distribution published no equivalent, and the Python template inlined the
  lines such a kit would absorb. Re-read 2026-12-07 at nimbus-sdk `eb0633b`:
  `nimbus_sdk.connector_kit` exists, its module docstring says it "now covers the whole path a
  hand-rolled connector walks" (transport, tool router, the two REST factories among it), and the
  Python template imports `ToolRouter` and `json_result` from it rather than inlining them. A
  Python emitter would have a kit to target. The two bullets below are what carry this
  precondition now, and neither has moved.
- **`formatAll()` runs Biome**, which has no Python formatter. Output that is not run through
  the same formatter the corpus is formatted with cannot be held to this project's bar, because
  that bar is byte equality.
- **Decisively, there is no Python corpus.** All 94 corpus manifests declare `"runtime": "bun"`,
  and `packages/mcp-connectors/` contains no Python source at all. Re-read 2026-12-07: all 100 of
  nimbus-mcp-servers' manifests at `24ae1f0` declare `"runtime": "bun"`, and that repository
  tracks no `.py` file. The since-retired `diff:golden`
  and `reach` would have had nothing to diff against — so Python output would be verified
  by generating it and reading it, which is exactly the standard
  [CLAUDE.md](../CLAUDE.md) refuses.

Against a fixed template that a tree copy already reproduces exactly, that is a large amount of
machinery to give up for no gain. Emitting Python is therefore not a roadmap item awaiting
capacity; it is a thing this generator would do worse than the tool that already does it.

### 3. `npm create` — release infrastructure, not a generator feature

**Settled 2026-12-11: the entry point stays with the SDK.** No takeover, no shim, no deprecation
notice. What follows is why that was the answer.

`npm create @nimbus-dev/connector` resolves to `@nimbus-dev/create-connector`, which is
published (`latest` 0.1.0 on the npm registry, checked 2026-08-07; `latest` 0.3.1, published
2026-08-25, checked 2026-12-07 — still `engines.node >= 22`). Retiring an invocation that
is already on people's command lines is a publishing problem, and it sits outside this
repository twice over:

- **The name cannot simply move here.** The SDK's own design documents record choosing the
  scoped name *over* the unscoped `create-nimbus-connector` — the name this repository holds —
  because npm's unscoped namespace is flat and the project had already lost `nimbus-sdk` on
  PyPI to an unrelated package. A name inside a scope you own cannot be taken from you. That
  reasoning was not about this repository, and it does not become wrong because this repository
  exists.
- **`npm create` is a Node entry point, and this project is Bun-only.** The SDK's scaffolder
  declares `engines.node >= 22` and ships a built `dist/`. This repository's `bin` points at
  `src/cli.ts`, which carries a `#!/usr/bin/env bun` shebang, so Bun is still required however
  the command is spelled — the invocation does not adapt the runtime, it only changes who types
  what. The single Node path this project has is `npm publish --provenance` in CI, and
  [ROADMAP § Non-goals](./ROADMAP.md#non-goals) keeps it that way.

So the condition is not "build a feature". It is: own the entry point, or provide a migration
that does not silently change what people get when they run a command they already run.

### 4. The `permissions` shape fork — owned by neither repository

The two repositories currently disagree about the type of a required manifest member.

- **nimbus-sdk `main` treats it as an array.** Every valid case in the v1 manifest conformance
  corpus writes `permissions` as an array of strings, and the SDK's contract-test validator
  enforces that with an array type rule plus a per-entry rule — so it is the validator's shape,
  not merely the fixtures'.
- **Nimbus treats it as an object.** All 94 corpus manifests write `"permissions": {`, and the
  gateway reads named members off it (`permissions.network`, `permissions.filesystem.read`,
  `permissions.filesystem.write`).

This generator emits the object, because it reproduces the corpus.

**Still forked, re-read 2026-12-07.** nimbus-sdk `eb0633b`'s v1 manifest conformance corpus
still writes `permissions` as an array in all nine valid cases and still carries
`invalid-permissions-not-array.json`; all 100 of nimbus-mcp-servers' manifests at `24ae1f0` write
`"permissions": {`.

**The fork has resolution running in this generator's favour, now on `main`.** As read
2026-08-07 on the then-unmerged RFC-0010 branch, and re-read 2026-12-07 with RFC-0010 merged
(`docs/rfcs/0010-diagnostics-contract-v0.md`, **Status: accepted**): the sandbox conformance case
schema describes `permissions` as accepting any JSON value, because the harness must tolerate
*the legacy array form*, null, and an absent object without failing. The array is the form being
called legacy. The SDK is not sitting on a rival contract; it is moving toward the shape this
generator already emits — but its manifest validator has not followed yet, which is the fork.

**This generator will not add a translation layer.** Emitting two manifest shapes behind a flag
would mean emitting one that no consumer in the corpus accepts, and it would let this
repository paper over a contract fork between two others — making the fork permanent and
invisible rather than resolved. That is the false-green pattern at organisational scale, and
this repository removes those rather than adding them.

**What it actually blocks, and when.** Precondition 1 and nothing else. Python and `npm create`
are untouched by it. And it blocks that target only *if it is still unresolved when the target
ships* — which, given RFC-0010, it may well not be. RFC-0010 has landed (accepted, above), so
what to watch now is the SDK's manifest validator: the fork closes when its conformance corpus
accepts the object form.

**Status: met (2026-12-11).** RFC-0024, "manifest validator accepts object-form `permissions`",
closes the fork from the SDK's end and shipped in `@nimbus-dev/sdk` 3.1.0. `standalone-acceptance`
checks every generated manifest with the SDK-under-test's `validateManifest`. A local checkout always
runs it, whatever its version; under `--registry`, an installed SDK older than 3.1.0 reports that
check as `SKIP` by name rather than failing it. The generator still emits
the object form and still adds no translation layer.

## The free interim item

The cross-link is one-directional. This repository's [README](../README.md) points at
`@nimbus-dev/create-connector` and says when to prefer it; as of 2026-08-07 at nimbus-sdk
`84f9c383`, **no tracked file in that repository links here.** Five of its Markdown files
mention this package by name, all of them naming a roadmap box or recording why the scoped name
was chosen — none is a link. An author who arrives at the SDK first has no way to learn this
tool exists. That costs
nothing to fix and is not blocked by anything above — but the fix belongs in the other
repository, which is why it is recorded here rather than tracked as work.

**Done upstream since.** Re-read 2026-10-03 at nimbus-sdk `758c87e`: its `docs/README.md` has
linked this repository, and this page's four preconditions, since `ad4a99a` (2026-08-19,
nimbus-sdk #134), saying when to reach for each tool; its `docs/ROADMAP.md` links here as the
home of spec-driven generation. The cross-link now runs both ways.

## What consolidation does not mean

- **It is not a deprecation.** Nothing above schedules a removal; both tools ship, each for its
  own job.
- **It is not absorbing the other tool's decisions.** The scoped-name reasoning, the Python
  template's inlined kit lines and the SDK's manifest contract are the SDK's to change. This
  page records them; it does not overrule them.
- **It does not change what a connector *does*.** See
  [ROADMAP § Non-goals](./ROADMAP.md#non-goals) — the manifest vocabulary and the tool-output
  envelope are Nimbus's to define either way.
