# Stage E — the corpus tail `[~]`

Part of [Roadmap](./ROADMAP.md).

The shapes still unreachable, each already measured and documented as a limitation rather than
discovered later.

**Half-closed, stated accurately.** The stage's measurement half is done — the deriver is a
complete inverse of the emitter, every fixture round-trips, and every blocked corpus connector
has a named cause. The *raising* half is not: several bullets below are still `[~]`, and the
headline count did not move. See [The measured ceiling](./ROADMAP-MEASUREMENTS.md#the-measured-ceiling) for the number,
its denominator and which of those causes are permanent.

**An open bullet here is also a limitation today, and appears under
[Known limitations](./ROADMAP-LIMITATIONS.md) as one.** That pairing is deliberate, not a duplicate: the
two sections answer different questions — *what is planned* and *what an author will hit this
afternoon* — and deleting either entry leaves a reader who checked the wrong section with the wrong
answer. What is forbidden is **describing the construct twice**, because two descriptions drift and
the shorter one is trusted without being checked. So each construct is described in one place and
linked from the other: this stage owns the three still-open constructs and `query`'s closed
history, while *Known limitations* owns what `query` still does not reach, and the `[x]` bullet
points there rather than restating it. Which section owns a given construct is settled by where the
measurement lives, not by which is more prominent.

**A limitation with no bullet here is one no bullet would help** — a deliberate divergence, a rule
chosen over a spec field, or a gap this repository cannot close alone. That is a statement about
the individual entry and not about its category: `frame:tools-in-second-file` has a bullet below
and `frame:no-registrar` does not, though both are frame gaps and [*The measured ceiling*](./ROADMAP-MEASUREMENTS.md#the-measured-ceiling) groups
them on one row.

- [~] **Bespoke field extractors.** `filter.fields` now takes plain keys, `path` entries and
      tag entries, composing the primitives `shared/search-filter.ts` already exports instead
      of always emitting a throwing stub. Measured against the checkout at `f4e9d93d`, of the
      40 corpus filter files that hand-write an extractor, **26 can be expressed** and **14
      cannot** — "expressed" means the entry kinds can state the field list, not that the
      generator can actually emit the file. `readwise` is one of the 26 by that measure, but
      `src/validate.ts` separately rejects it because it declares two extractor-taking filters
      (`fieldsOf` and `bookFieldsOf`), and this generator allows at most one per connector (see
      [Known limitations](./ROADMAP-LIMITATIONS.md)). So **25** of the 26 are generatable today. The
      method, and why an earlier count said 9, are in [Measuring reach](./ROADMAP-MEASUREMENTS.md#measuring-reach).

      Of the 26: **22** produce an identical haystack; **3** (`prefect`, `readwise`, `ramp`)
      differ only in whitespace. For `prefect` and `ramp`, a local helper filters empty parts
      before joining where the shared entry does not — `ramp` is the one where that is
      observable, since a query spanning an absent middle field would match the hand-written
      filter and not the generated one. `readwise` runs the opposite direction: its local
      `tagNames` does *not* filter empty parts, while the shared `tagNamesFromObjects` filters
      `name !== ""`, so there the generated haystack is the narrower one. **1** (`stackoverflow`)
      rests on an API assumption this repository cannot verify, and drops out if it is wrong.

      The 14 that cannot each have a named cause: a join over a non-`tags` array (`snyk`,
      `airflow`, `greenhouse`, `mendeley`, `wiz`), a numeric coercion (`databricks`, `dbt`),
      an alternate tag shape (`dagster` reads key *and* value, `zotero` reads `tag["tag"]`,
      `intercom` nests at `row.tags.tags[]`, `flagsmith` maps numbers through `String`),
      a conditional array search (`flux`), a per-item concatenation (`mlflow`), and `zoom`,
      which is hand-rolled and does not use `makeQueryFilter` at all.

      See [Known limitations](./ROADMAP-LIMITATIONS.md) for the separate question of byte-matching,
      which only `dependencytrack` achieved while the byte gates ran.
- [x] **Multi-file connectors.** *History (superseded 2026-12-03): this bullet describes the
      single-file servers layout and the shim reader that went with it. The servers target now
      emits `src/server.ts` as a bootstrap plus `src/tools.ts`, the deriver reads that pair
      (`src/derive/server/bootstrap.ts`), and the shim reader (`second-file.ts`,
      `applySecondFile`, `collapseSecondFileBlockers`) was removed. The text below is kept as the
      record of what was measured then.* **16** connectors carry `src/tools.ts` (e.g. `elasticsearch`,
      `storybook`) and `server.ts` imports it in 15 of them; the generator assumes one source
      file. Carrying the file and being *blocked by* it are different questions, and the answer
      is now the sharper of the two: the ones that are pure shims report as
      `frame:tools-in-second-file` under the since-retired `bun run reach --verbose`, rather than as an
      `import-from:./tools.ts` statement blocker plus a per-connector `call:register<X>Tools`
      one. **How many is in [The measured ceiling](./ROADMAP-MEASUREMENTS.md#the-measured-ceiling)**, with its date and
      corpus tree, rather than restated here where it would go stale unmarked. The label does
      **not** come from `recognizeFrame`, which *succeeds* for every one of them — they are a
      well-formed read-only-kit frame. It comes from `collapseSecondFileBlockers` (`src/derive/index.ts`),
      called from `deriveSharedStyleSpec` at the totality rule, after the env, fetch-helper and
      tool recognizers have already run. Those recognizers find nothing to do, because a shim's
      `src/server.ts` is nothing but the frame plus those two statements — so the unclaimed set
      is exactly the pair, and the label collapses it into the one thing the pair shares. The
      `frame:` prefix names the ceiling, not the stage that detected it.

      **Measured, and the answer closed the bullet at the time.** The since-removed
      `second-file.ts` spliced the registrar body out of `src/tools.ts` and the totality rule walks that file's remaining
      module-scope statements, so these connectors now report what is actually behind the frame.
      All eleven splice with zero refusals, and behind the frame are `zod` and `mcp-tool-kit.ts`
      value imports, hoisted helpers (`isRecord`, `strField`, `asArray`) and unrecognized
      registrations — every one a spec-language gap the emitter split would not touch. The
      headline `server-identical` count did not move, exactly as predicted. The histogram, with
      its date and corpus tree, is [The measured ceiling](./ROADMAP-MEASUREMENTS.md#the-measured-ceiling); the decision it
      informed is in [Considered and declined](./ROADMAP-DECLINED.md#considered-and-declined).

      **So the emitter split was not built at that time, and this bullet stayed `[~]` until Stage H
      shipped it.** The measuring half was done and the raising half declined, which was not the same
      as finished — five of the eleven are the CLI-backed connectors this stage lists separately,
      and their blockers are real work whoever wants it.

      **A real shim can still block, just under a different bucket.** `recognizeEnv`,
      `recognizeFetchHelper` and `claimSearchImports` all read `frame.verifyStatements`, which is
      `src/server.ts`'s alone — `applySecondFile` (since removed) handed `src/tools.ts`'s own statements back
      separately, as `ForeignStatements`, walked against their own claim set. A shim whose fetch
      helper or env accessor is written in `tools.ts` rather than `server.ts` is therefore not
      unblocked by this change: its blocker moves from the collapsed `frame:tools-in-second-file`
      label to whatever `blockerFor` says about that statement in `tools.ts`'s own coordinates.
      Whether the corpus's sixteen behave that way, or turn out to be pure shims after all, is
      part of the same unmeasured number above.
- [x] **Conditional query parameters.** A `query` array on a tool — `new URL(...)` plus
      guarded `searchParams.set(...)`, the guard chosen by `omitWhen` — lets a parameter be
      sent only when an optional argument is present or non-empty. See
      [SPEC-RULES § Conditional query parameters](./SPEC-RULES.md#conditional-query-parameters-query)
      for the field and its rejections, and [Known limitations](./ROADMAP-LIMITATIONS.md) for what it
      still doesn't reach.
- [~] **Conditional endpoint selection.** `pathWhen` — an ordered array of `{ absent, path }`
      guards, with the tool's own `path` as the unguarded fallthrough — now exists in the spec
      language (`src/spec.ts`), is emitted as a guard ladder (`renderTool`, in
      `src/emit/server/tools-hand.ts`) and is read back by `recognizeConditionalPath`
      (`src/derive/server/conditional-path.ts`). Both halves are built **for read tools**, and
      both fixtures that exercise them (`zzcond`, `codemagic`) round-trip. A ladder over the
      *write* helper is emitted but deliberately never read back — see
      [Known limitations](./ROADMAP-LIMITATIONS.md) for why that asymmetry is a refusal rather than a
      gap. **The headline count did not move.**

      **The design predicted `codemagic` would go `blocked` → `server-identical`, taking the
      headline 6/94 → 7/94. It did not.** Measured 2026-08-09 against the pre-move `packages/mcp-connectors`
      tree `67c7390a`: `bun run reach` still reports **6/94**, and `codemagic` is still `blocked`
      on `call:reg`. The prediction is recorded rather than deleted — it was written down in
      advance so that it could be wrong in public, and what it got wrong is the useful part.

      **The whole of the miss is one statement's position.** `codemagic_list` declares a
      defaulted `limit`, and the real connector writes `const limit = p.limit ?? 50;` *after* its
      guard, where the guarded branch (`/apps`) has no use for it. `renderTool` writes every hoist
      before the ladder, and `splitHoists` (`src/derive/server/hoists.ts`) takes a hoist run only
      off the *front* of a handler block — so the emitted bytes differ by those two lines, and the
      deriver refuses the rung run outright rather than reading a shorter ladder. Nothing else
      about the connector's `src/server.ts` is unreached:
      the since-retired `bun run diff:golden` reported it identical apart from those two lines, both ladders, the
      search tool, the `x-auth-token` accessor and the `CODEMAGIC_API` fetch helper included. The
      isolation is exact rather than inferred — moving that one statement in a *generated* (MIT)
      `codemagic` reproduces the real connector's blocker report label-for-label and line-for-line
      (`call:reg` at lines 27, 45, 60, plus the two downstream search imports).

      **The byte diff is a wider claim than the tier, and the two must not be conflated.**
      `codemagic` reports **5/7**, not 6/7, because `README.md` is hand-written prose as well —
      the [*Hand-authored READMEs*](./ROADMAP-LIMITATIONS.md) gap `mercury`, `zendesk` and `bitrise`
      carry too, independent of this one and untouched by closing it. Closing the placement rule
      is worth `codemagic` 5/7 → **6/7**; it is not worth 7/7.

      **And it is worth no tier at all — closing it would not have made the prediction come
      true.** A tier is decided by *derivation from the real connector*, and derivation halts at
      `call:reg` and the two search-tool imports long before any byte is compared. Measured
      2026-08-10 against the pre-move `packages/mcp-connectors` tree `67c7390a`:
      `bun run reach --verbose codemagic` (since retired) reported the same three blockers on this
      branch and on `main` — `call:reg`, `import-from:../../shared/mcp-search-tool.ts`,
      `import-from:./search-filter.ts` — so reading the guard ladder changed `codemagic`'s
      blocker report not at all. The placement rule is a **byte-diff** gap sitting downstream of
      a blocker that fires first. The prediction was wrong about which constraint was binding,
      not merely about a line's position; `codemagic` needs the search-tool frame before the
      ladder can matter to reach.

      **Closing it is a placement rule in both halves, and it is worth one connector.** The
      emitter would have to write a hoist after the ladder when no guard's path reads it, and
      `recognizeConditionalPath` would have to accept a hoist run between the last rung and the
      fallthrough. Measured 2026-08-09 against tree `67c7390a`, **3** corpus connectors place a
      defaulted-argument hoist after a `=== undefined` guard in the same block — `codemagic`,
      `snyk` and `sonarqube` — and both of the others are independently blocked several times over.
      Re-checked 2026-08-14 against tree `23c90b92`, after the auth-expressiveness work removed
      `function:authHeader` from `snyk`: `snyk` still reports `call:reg`, both search-tool imports
      and `function:snykPost`, and `sonarqube` reports `call:reg`, both search-tool imports,
      `statement:VariableDeclaration`, `function:apiBase` and `function:stripTrailingSlashes`. So
      the rule moves `codemagic`'s byte diff and nothing else — and no connector's tier. Not built
      here: it is a change to what the emitter writes, gated on a spec field, for one connector.
- [x] **The env `Authorization` shapes the `auth` modes could not state.** Four constructs, all
      `env[]` fields, all emitted and read back, and only the first two of them bearer's:
      `authScheme` (the scheme word, replacing the literal `Bearer`, and bearer-only), and
      `extraHeaders` (static literal-valued headers between the auth entry and the trailing
      `Accept`, valid under `bearer`, `basic` and `headers` alike). The other two are not header
      shapes at all: a `tokenLocal` no longer restricted to bearer — it splits the READ into its
      own accessor, and is valid on any single-var entry declaring an `auth` mode — and
      `auth: "basic"` accepting one var as well as two, the one meaning a literal `""` password.
      See
      [SPEC-RULES § Env auth](./SPEC-RULES.md#env-auth-authscheme-extraheaders-tokenlocal-and-one-var-basic)
      for each field's rejections and the corpus measurement under it.

      **`fixtures/intercom.spec.json` and `fixtures/lever.spec.json` reproduce those connectors'
      `src/server.ts` byte-for-byte**, which is what the constructs bought;
      `fixtures/zzauth.spec.json`, `zzauthbasic.spec.json` and `zzauthextra.spec.json` are the
      synthetics that exercise the shapes no real fixture does (one fixture until 2026-12-03,
      when an uncalled accessor became a validation error). **The headline `server-identical` count did not move**, against a written prediction
      that it would go 6/94 → 8/94 — [The measured ceiling](./ROADMAP-MEASUREMENTS.md#the-measured-ceiling) records the
      prediction, the measurement and why a one-bucket blocker report was the wrong evidence to
      predict from. Marked `[x]` on the constructs, which are complete; the raising half of this
      stage stays open on the `[~]` bullet below.
- [x] **Enum arguments, and the guard-with-a-query shape `bitrise`'s ladders carry.** An
      argument's `values` emits `z.enum`, a query entry's `map` emits the lookup table
      (`String({ "not-finished": 0, … }[p.status])`), and a `pathWhen` guard may carry its own
      `query` — each guard's, not one shared list, because the two endpoints take different
      parameters. `bitrise_list` and `bitrise_get` are no longer stubs in
      `fixtures/bitrise.spec.json`, and the deriver reads all three back (the round trip, plus
      `test/derive/enum-map.test.ts`'s near-misses). What was matched is the *behaviour*: the
      fixture is hand-written, so the emitted handler is this generator's shape — one `new URL`
      run per guard — and not the real connector's `params` array or its bound `const path`.
      `--from-openapi` now maps a string `enum` to `values` rather than noting it.
- [~] **CLI-backed connectors, and both sets now surface.** Nine connectors shell out instead of
      calling `fetch`, in two shapes that used to report very differently:

      | Shape | Bucket | Connectors |
      | --- | --- | --- |
      | `shared/safe-cli-arg`, from `src/tools.ts` | `import-from:../../shared/safe-cli-arg.ts` | `athena`, `cloud-logging`, `cloudwatch`, `sagemaker`, `vertex-ai` |
      | `shared/run-cli-json`, from `src/server.ts` | `import-from:../../shared/run-cli-json.ts` | `aws`, `azure`, `gcp`, `kubernetes` |

      **This bullet used to say the first construct "is never reached"** — true when the deriver
      stopped at `frame:tools-in-second-file` and never opened the second file, and false as of
      the 2026-08-09 measurement, which is what reading `src/tools.ts` changed. The five are now
      reported under the same kind of bucket as the four, so the construct can be counted rather
      than inferred. Recorded rather than quietly corrected, because the claim was invalidated by
      this repository's own change and the next reader deserves to know a sentence here moved.

      Nothing about the *gap* changed: shelling out is unexpressible in the spec language either
      way, and closing it means a spec construct for a subprocess call plus an emitter path for
      it — not a recognizer.

      **The construct now exists (2026-12-08): `impl: "cli"`.** A connector declares its command
      line once in `cli` and each tool its own words and `flags`; reads run through the target's
      `createCliJsonRunner`, writes through the consent registrar and `runCliOkThrowing`, with a
      `preState.command` before-state read, and the AWS and gcloud environments are both in.
      [SPEC-RULES § CLI tools](./SPEC-RULES.md#cli-tools-impl-cli) has the rules; `zzcli`,
      `zzcliwrite` and `zzcliproject` are its fixtures, and the deriver reads it back. A write is
      bound to its scope: `scopeTarget.arg` must reach the argv it runs, so `cli.projectArgs` is
      refused beside a write. **It stays `[~]`** because the
      language is the generator's shape, not those nine connectors' own: one command per tool, so
      a handler that runs two commands or projects the result has no expression; no search over a
      CLI's rows; and the standalone target refuses a `cli` spec, since the runner and the
      argument guards are nimbus-mcp-servers modules the SDK does not carry.
- [~] Raise the measured regeneration coverage of the 94-connector corpus, and publish the
      number with its method. **Retired with Stage H:** the harness below no longer exists, so this
      bullet is a historical record, not an open task. **The publishing half is closed; the raising half is not, and
      this bullet stays `[~]` for that reason rather than being marked done.** The method is no
      longer a hand count: the since-retired `bun run reach --nimbus-root <path>` derived a spec from every real
      connector's `src/server.ts` and `nimbus.extension.json`, ran it through the same
      `parseSpec` → `validateSpec` → `generate()` pipeline the CLI uses, and reported a tier
      histogram plus the connectors blocking each tier. The since-retired `bun run reach:baseline` recorded a
      per-connector snapshot in `fixtures/reach-baseline.json`; `bun run reach --baseline`
      failed when a connector regressed a tier against it. The number itself, with its date, its
      corpus tree and a named cause for every connector under it, is
      [The measured ceiling](./ROADMAP-MEASUREMENTS.md#the-measured-ceiling).
