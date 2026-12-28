# create-nimbus-connector — Roadmap

`create-nimbus-connector` is the **MIT-licensed generator** for Nimbus MCP connectors. You
describe a connector as a small JSON spec; it emits a package in the layout the live
`nimbus-mcp-servers` repository uses (or, with `--standalone`, a self-contained one), and the
target's own checks accept it.

**North star:** make writing a Nimbus connector a *specification* task rather than a copying
task — for first-party and third-party authors alike, in any language Nimbus supports, with
the generated result held to the target repository's own checks.

The gateway's product sequencing lives in the
[Nimbus roadmap](https://github.com/nimbus-agent/Nimbus/blob/main/docs/roadmap.md); the
authoring contract's lives in the
[SDK roadmap](https://github.com/nimbus-agent/nimbus-sdk/blob/main/docs/ROADMAP.md). This
document owns everything generator-shaped.

> **How to read this.** The **[pillars](#pillars)** are the durable areas of investment — the
> *what* and *why*. The **[stages](#stages)** are the execution plan, in order. Stages are
> ordering, not dates. Tasks are `[ ]` not started, `[~]` in progress, `[x]` done.
>
> **Measured results are deliberately not repeated here.** Fixture counts and pass rates move
> with the corpus, and a roadmap that restates them goes stale silently. `bun run acceptance
> --servers-root <path>` and the test suite are the live answer; [known limitations](./ROADMAP-LIMITATIONS.md)
> records the durable gaps.
>
> **The rule is about undated numbers, not about numbers.** [The measured ceiling](./ROADMAP-MEASUREMENTS.md#the-measured-ceiling)
> states the corpus regeneration counts as history, with the date and the pre-move
> `packages/mcp-connectors` tree they were measured against; it is the only place in the roadmap
> that does. A handful of source
> comments carry a measurement too, because the measurement is the rationale for the choice above
> it and deleting it would leave a decision with no stated reason. **A measurement should state its
> date, its tree, and the command that re-measures it** — a number carrying those can be checked;
> one without them is what the rule above forbids.
>
> **That is the standard, not a description of the tree.** This paragraph used to name
> `src/emit/wiring.ts`, `src/spec.ts` and `test/derive/frame.test.ts` as "the three" source
> comments carrying a measurement. A sweep found dozens across the repository, most of them
> undated, and `src/spec.ts` alone carries several — so the sentence was wrong about its own
> subject while stating the rule that forbids exactly that. It is no longer a count, and the
> inventory now lives where it can go red: `test/measurement-hygiene.test.ts` holds every file
> still carrying an undated measurement, refuses a new one, and refuses an entry that has been
> cleaned up but left in the list. **What it cannot do is tell a current number from a stale one**
> — nothing can, short of re-running the measurement, and both failures that prompted it were
> stale figures in comments that already existed.

---

## Pillars

### 1. Fidelity — the output is what the target accepts

The generator earns trust by producing packages the target repository accepts: `bun run acceptance`
generates every fixture into a copy of a nimbus-mcp-servers checkout and runs that repository's own
`check` over the result, and the CLI prints exactly the edits the checkout still needs. Where a
fixture cannot pass, the difference becomes one of two things: a spec field the template must expose,
or a documented limitation that stays on screen. It never becomes a weakened check.

*History.* This pillar used to be byte reproduction: output diffed against a real Nimbus checkout,
with `newrelic`, `datadog`, `grafana` and `sentry` locked at 6/6 files and every new emitter path
gated on a field those four never set. That bar read the pre-move `packages/mcp-connectors` tree and
was retired when the generator was re-targeted ([Stage H](./ROADMAP-SHIPPED.md#stage-h--re-target-nimbus-mcp-servers-x)).

### 2. Coverage — the spec language reaches the whole corpus

Each stage has added a shape the previous one could not express: writes and HITL, OAuth
client-credentials, the `read-only-kit` registration style, search tools. The corpus is the
backlog, and the honest measure of coverage is how many of the corpus's connectors could be
regenerated from a spec — not how many features the spec language has.

### 3. Honest verification — no gate that passes while asserting nothing

The strongest checks here exist because a weaker version of them was vacuous. Generated
`sandbox.test.ts` files skip on every CI run; the registry and local-checkout acceptance modes
answer different questions and one must never be reported as the other. Every gate states what
it proves and what it does not. This is a permanent pillar, not a phase.

### 4. Reach — third parties, not just the monorepo

Standalone generation makes a connector that runs anywhere with no Nimbus checkout, resolving
its helpers from the published SDK. The direction of travel is that an external author's
experience is the *default* one rather than the second target.

### 5. One scaffolder per job

Two tools scaffold Nimbus connectors, and each has a job the other does not do: this one
generates TypeScript connectors from a spec, the SDK's templates a blank TypeScript or Python
project behind `npm create`. Neither replaces the other — see [Consolidation](#consolidation).

---

## Consolidation

The org currently ships two connector scaffolders: this one, and
[`@nimbus-dev/create-connector`](https://github.com/nimbus-agent/nimbus-sdk/tree/main/tools/create-connector)
in the SDK repository, which templates a greenfield TypeScript or Python project from fixed
templates rather than emitting source from a spec.

**Decided 2026-12-11: both ship, divided by job, and neither is retired.** The intent used to be
that this repository becomes the single scaffolder and `@nimbus-dev/create-connector` is retired.
That was gated on four preconditions, and two of them settled against it. Python (precondition 2)
is something this generator would do worse than the SDK's template, with no corpus to verify it
against and no formatter to hold it to. `npm create @nimbus-dev/connector` (precondition 3) is the
SDK's published Node entry point, and this tool is Bun-only. So the endpoint is a division of
labour rather than a retirement:

- **This tool is the org's TypeScript connector generator** — spec-driven, for nimbus-mcp-servers
  and for standalone packages, including the contract-version handshake.
- **`@nimbus-dev/create-connector` keeps `npm create` and Python** — a blank project from fixed
  templates, unchanged.
- **Each points at the other**, so an author can tell which one they want.

**[CONSOLIDATION.md](./CONSOLIDATION.md)** keeps the four preconditions as the record of how this
was decided, with the commit and date each was checked against, and the side-by-side comparison of
the two tools.

**A third tool overlaps (noted 2026-11-12; no decision).** The gateway's CLI has its own
`nimbus scaffold` command. It scaffolds an extension for the gateway's extension runtime, and
with `--from-openapi` drafts one from an OpenAPI document, which is close to what this tool's
own `--from-openapi` does for a first-party-style connector. It is not one of the two tools
the consolidation above is about, and nothing here decides what happens to it. It is recorded
so that "two scaffolders" in this section is not read as the whole count.

**Nothing here is a deprecation.** Neither tool's published entry point changes.

---

## Stages

### Stage A — monorepo-internal generation `[x]` (the pre-move layout)

The generator, the six-file tree, `--dry-run`, and the golden-fixture diff harness.

### Stage B — standalone generation `[x]`

Connectors that run outside the monorepo, resolving helpers from
`@nimbus-dev/sdk/connector-kit`; the standalone acceptance harness; published to npm.

### Stage C — writes, HITL and OAuth `[x]`

`method`, `effect` and `body`; `hitlRequired` in the manifest; `client-credentials`; the
Gateway wiring skeleton and its conformance script.

### Stage D — the `read-only-kit` style and search tools `[x]`

The registration style 60 of the 94 connectors use, and search tools with their seventh emitted
file, `src/search-filter.ts`. The search kit shipped in `@nimbus-dev/sdk` 1.15.0, so
`standalone-acceptance --registry` verifies the search fixtures against the published artifact
rather than skipping them.

### Stage E — the corpus tail `[~]`

The shapes still unreachable, each already measured and documented as a limitation. The measurement
half is done and the raising half is not. [Stage E](./ROADMAP-STAGE-E.md) has each bullet.

### Stage F — authoring experience `[x]`

Closed: `--from-openapi`, `--from-connector`, validation errors that point at the JSON path, and a
published JSON Schema. Some limits are stated rather than closed.
[Stage F](./ROADMAP-SHIPPED.md#stage-f--authoring-experience-x).

### Stage G — consolidation `[x]`

Closed 2026-12-11 by deciding its endpoint, not by retiring the other scaffolder: the two divide the
work by job. [Stage G](./ROADMAP-SHIPPED.md#stage-g--consolidation-x).

### Stage H — re-target nimbus-mcp-servers `[x]`

Shipped 2026-12-04, as a breaking change: the generator's default target is now
`nimbus-mcp-servers`. [Stage H](./ROADMAP-SHIPPED.md#stage-h--re-target-nimbus-mcp-servers-x).

---

## What is open

These [Stage E](./ROADMAP-STAGE-E.md) bullets are marked `[~]`:

- **Bespoke field extractors.** Some corpus filter files need logic no declarative field list states.
- **Conditional endpoint selection.** `pathWhen` is built for read tools. A ladder cannot yet be
  combined with a hoisted argument that its guards do not read.
- **CLI-backed connectors.** `impl: "cli"` runs one command per tool. Several commands, reshaped
  results, search over a CLI's rows and the standalone target are not expressible.

The fourth `[~]` bullet, raising the measured coverage of the pre-move corpus, was retired with
Stage H and is a historical record. What an author will hit today is in
[Known limitations](./ROADMAP-LIMITATIONS.md).

---

## The pages

| Page | What it holds |
| --- | --- |
| [Known limitations](./ROADMAP-LIMITATIONS.md) | What the generator cannot express, derive or verify, and why |
| [Stage E](./ROADMAP-STAGE-E.md) | The corpus tail, bullet by bullet |
| [Shipped stages F, G and H, and closed limitations](./ROADMAP-SHIPPED.md) | Authoring experience, consolidation, the re-target, and four limitations that were fixed |
| [Measured reach (history)](./ROADMAP-MEASUREMENTS.md) | How reach was measured, and the measured ceiling |
| [Follow-ups and declined proposals](./ROADMAP-DECLINED.md) | Three follow-up notes, two of them closed 2026-12-07, and what was considered and declined |

---

## Non-goals

- **Generating Gateway sync handlers.** They live in `packages/gateway/src/connectors/` and are
  type-coupled to the Nimbus repository. The generator prints a verified checklist of the sites to
  touch instead of guessing at code.
- **Vendoring any Nimbus source.** This repo is MIT and Nimbus and nimbus-mcp-servers are AGPL-3.0-only. The
  harnesses read a checkout at runtime; that constraint is permanent.
- **A Node/npm runtime path.** Bun-only by decision, for the CLI and its output alike. The sole
  exception is `npm publish --provenance` in CI, which is the only way to attach a sigstore
  attestation.
- **Changing what a connector *does*.** Search semantics, the tool-output envelope and the
  manifest vocabulary are Nimbus's to define. This generator reproduces them.
