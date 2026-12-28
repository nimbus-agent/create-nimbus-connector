# Measured reach (history)

Part of [Roadmap](./ROADMAP.md).

## Measuring reach

> **History.** The harnesses this section mentions (`reach`, `diff:golden`) are retired; see
> [Stage H](./ROADMAP-SHIPPED.md#stage-h--re-target-nimbus-mcp-servers-x). The hand-measured extractor method below is the
> part that outlives them.

Stage E asks for the corpus reach to be published **with its method**, because the number is
easy to get wrong and was — three times, each wrong in a way the next pass exposed.

**The question.** For how many of the 40 hand-written extractor files can the three entry
kinds — a plain key, a nested-path read, a tag helper — express the file's whole field list?
That is the *expressible* question, and it is narrower than *generatable*: a connector can be
expressible and still not be one the generator actually emits, when a separate rule blocks it.
`readwise` is the case in point — its field lists are expressible, but it declares two
extractors and this generator allows at most one per connector, so it is expressible without
being generatable. Two extractors behave the same when, for any row that connector's API
actually returns, the haystack `filterByQuery` builds contains the same substrings in the same
order — so `.includes(needle)` answers identically for every query.

**The method.** Read every file. For each element of the returned array, classify it as a plain
key, a nested-path read of any depth, or a tag helper — and for every *local* helper, diff its
guard and body against the shared primitive rather than matching on its name. A file is
expressible only if every element maps to one of the three entry kinds; one unexpressible
element disqualifies the file, since the emitter writes one extractor, not a partial one.

**Why the earlier numbers were wrong**, recorded because each error was a method error:

- **12** came from pattern-matching helper names instead of reading bodies.
- **7** came from a script whose range was `/^function fieldsOf/,/^}/`, which cannot see
  `firebase` and `testflight` — they write `const releaseFields: FieldExtractor = (item) => …`,
  an arrow. Structurally identical files landed on opposite sides of the split.
- **9** came from asking a *structural* question — "does this file define a local function?" —
  when the goal is a *semantic* one. A helper that walks a path is expressible; a helper that
  joins an array is not. Defining a helper says nothing on its own. This is the error that
  understated reach by more than half, and `netlify` is the fixture that demonstrates it:
  its `subStringField(row, "build_settings", "repo_url")` is exactly
  `nestedString(row, ["build_settings", "repo_url"])`.

**A pattern worth naming**, since it caused two of the three: a check for `String(` also matches
inside `nestedString(`, and a check for `.join(` fires on helpers that are exact
re-implementations of `tagText`. Both silently move files to the wrong side.

The counts this method produces are in [Stage E](./ROADMAP-STAGE-E.md). They describe
*behaviour*, not bytes — byte-matching is a stricter question, answered in
[Known limitations](./ROADMAP-LIMITATIONS.md) and, while it existed, by `diff:golden`.

This section is about the search-extractor question specifically, hand-measured before the
harness existed. The whole-corpus regeneration question — how many of the 94 connectors this
generator can derive a spec for, and how far each gets — was measured mechanically, the same
way it is *derived* mechanically, by the since-retired `bun run reach --nimbus-root <path>`. It is the same kind of
question, asked with the same discipline the three wrong counts above forced on this file — read
what the code actually does, not what its name suggests — pointed at a script instead of a
person, so the count cannot go stale from being restated by hand.

The corpus-wide question is asked across all three frame styles a connector's wiring can take —
`hand-rolled`, `rest-kit` and `read-only-kit` — not just the first one the deriver recognized.
A connector's frame style decides which tool recognizer runs next; it says nothing on its own
about whether that recognizer can express what the connector's tools do.

---

## The measured ceiling

> **History — nothing re-measures this.** The `reach` harness that took these numbers read the
> pre-move `packages/mcp-connectors` tree and is retired ([Stage H](./ROADMAP-SHIPPED.md#stage-h--re-target-nimbus-mcp-servers-x)).
> They describe the corpus as it stood on 2026-08-14, not nimbus-mcp-servers, and no tool in this
> repository reports how far the deriver gets on a live connector today (it was measured once by hand:
> 1 of 100 derives without a blocker, at `24ae1f0` on 2026-12-11 — see [Known limitations](./ROADMAP-LIMITATIONS.md)).

**Re-measured 2026-08-14 against the pre-move `packages/mcp-connectors` tree `23c90b92` (Nimbus
commit `a8f76942`).** This is the one place in this repository where the corpus *regeneration* counts
are written down, and it carries the date and the corpus tree so a reader can tell when it was
true. (Source comments carry measurements of their own, inventoried by
`test/measurement-hygiene.test.ts` — see [*How to read this*](./ROADMAP.md) at the top of the roadmap.) It was
re-measured with `bun run reach --verbose --nimbus-root <path>` against a Nimbus checkout from before
2026-08-27, the day the corpus left the monorepo, with the per-connector tiers in
`fixtures/reach-baseline.json`; both are deleted.

The tree moved from `67c7390a` on its own — the corpus is not this repository's to hold still, and
it moved under two consecutive re-baselines (`94fd3623` → `67c7390a` → `23c90b92`). Both
times, re-baselining across it changed **one line**, the tree stamp: every per-connector tier was
identical on both trees, and `reach --baseline` reported *"No connector lost a tier"* against the
new one. That is what makes this re-baseline a record rather than a reset.
The tier map is also what makes the auth-expressiveness result below attributable: the tiers on
`23c90b92` were confirmed identical to the recorded ones *before* that branch landed, so nothing in
the paragraphs that follow is the tree move in disguise.

**6 of 94 reach `server-identical`. 4 of those 94 reach `all-identical`** — the byte-locked
fixtures. The remaining **88 are `blocked`, and every one of them has a named cause.**

The grouping below is what makes the number a ceiling rather than a score. Each cause is either
a **spec-language gap** — a construct the spec cannot express, which no recognizer can close —
or a **recognizer gap**, a construct the spec *can* express and `src/derive/` does not read,
which is remaining work. A number without that split says nothing about which half is
achievable.

| Cause | Connectors | Which gap |
| --- | --- | --- |
| **Frame** — `frame:no-registrar` (4) | 4 | **spec-language** |
| **Manifest** — `manifest:missing-syncInterval` (`iac`) | 1 | **spec-language** |
| **Tool registration** — `call:reg`, the single-connector `call:register<X>Tool` buckets, `const-call:makeRestToolRegistrar` | 79 | mostly **spec-language**; see below |
| **Hoisted helper functions** — 196 distinct `function:<name>` buckets | 78 | **spec-language** |
| **Hoisted consts and schemas** — `statement:VariableDeclaration`, `method-call:.object`, `.extend` | 47 | **spec-language**, plus one downstream case |
| **Local type declarations** — `TSTypeAliasDeclaration`, `TSInterfaceDeclaration` | 9 | **spec-language** |
| **Imports** — 30 buckets: shared primitives, node builtins, per-connector modules | 72 | mixed, and mostly downstream |

**Those columns do not add to 88, and that is the most important thing to know about them.** A
connector is blocked by *every* statement nothing claimed, so one refusal upstream produces
several buckets downstream: a connector whose fetch helper is refused also reports its hoisted
base-URL const, its imports and its registrations as unclaimed, none of which is an independent
cause. **5 connectors carry exactly one bucket**, and only for those is the bucket the whole
story: `apple`/`fastmail`/`imap`/`protonmail` on `frame:no-registrar`, and `iac` on its manifest.
Read the histogram as a map of constructs, not as a ranking of causes.

**That figure was 8 before the auth-expressiveness branch, and the three that left it are the
reason a "sole bucket" reading is not evidence.** `intercom`, `lever` and `readwise` each reported
`function:authHeader` and nothing else. Closing that construct (`authScheme`, `extraHeaders`, a
generalized `tokenLocal`, one-var `basic`) removed the bucket from all three — and each of them
then reported four or five *new* buckets, in a file the deriver had never reached. **The histogram
is a leading-edge report, not an inventory.** A connector's blockers are the unclaimed statements
at the stage derivation halts; what a later stage would have refused is invisible until the earlier
one is closed. Budget a predicted increment against that, not against a bucket count — see the
prediction recorded below.

That figure was **19** on the previous tree, and the eleven that left it are the shims: reading
`src/tools.ts` replaced each one's single `frame:tools-in-second-file` bucket with several real
ones. Every row above rose for the same reason — the constructs were always there, and the
deriver could not see them. **A row growing here is the histogram getting more honest, not the
corpus getting worse**, which is exactly why a number in this table is worth nothing without the
tree stamp above it.

**The headline 6 has now survived two written predictions, of 7 and of 8.**

- **7, from the conditional-endpoint work (`pathWhen`).** It was designed on the stated
  expectation that `codemagic` would go `blocked` → `server-identical` and take this figure
  6/94 → 7/94; it shipped, both halves work, and the figure did not move. The
  [Stage E bullet](./ROADMAP-STAGE-E.md) records the prediction, what actually happened and
  the one-statement cause.
- **8, from the auth-expressiveness work (`authScheme`, `extraHeaders`, a `tokenLocal` no longer
  tied to bearer, one-var `basic`).** The prediction named `intercom` and `lever` as landing —
  both carried `function:authHeader` as their *sole* bucket, verified live — with `readwise` a
  stated maybe, not banked. Measured 2026-08-14 against tree `23c90b92` with
  the since-retired `bun run reach --verbose --nimbus-root <path>`: still **6/94**, and all three are still
  `blocked`. The construct itself closed exactly as designed — `function:authHeader` fell from
  **15** connectors to **7**, and `intercom`, `lever` and `readwise` are no longer in that bucket —
  and the emitter reaches the shape for real: `fixtures/intercom.spec.json` and
  `fixtures/lever.spec.json` reproduce those connectors' `src/server.ts` **byte-for-byte** under
  the since-retired `diff:golden` (5/7 each; the gaps are the hand-written `README.md` and `src/search-filter.ts`).
  **What the prediction got wrong was reading a one-bucket report as a complete list of what stood
  in the way.** All three block on their own `src/search-filter.ts` — `function:fieldsOf`, the
  `../../shared/search-filter.ts` import, an exported filter const and one or two bespoke field
  helpers apiece — a file the deriver never got to while the auth helper was refusing first.

Read both before treating any *predicted* increment to this number as banked. Neither prediction is
deleted, because in both cases what it got wrong is the useful part: the first was wrong about
*which constraint was binding*, and the second about *how many there were*.

Four groups are worth naming precisely, because each is a *different* kind of gap:

- **The frame group is now four connectors, and the eleven that left it answered the question they
  were blocking.** `apple`, `fastmail`, `imap` and `protonmail` wire through a bespoke
  `registerXTools(server, …)` with no `createZodToolRegistrar`, and `style` has three values, none
  of which is that. A spec-language gap: no recognizer can close it, because the emitter cannot
  write what it would be reading.

  The other eleven — `athena`, `bigquery`, `cloud-logging`, `cloudwatch`, `dataprofile`,
  `elasticsearch`, `great-expectations`, `localdb`, `sagemaker`, `storybook`, `vertex-ai` — put
  their tools in `src/tools.ts`, and `frame:tools-in-second-file` was the only thing anyone could
  say about them. The deriver then read that file (through `second-file.ts`, since removed with
  the single-file layout; the servers-target pair is now read by `src/derive/server/bootstrap.ts`), **all
  eleven splice successfully with zero refusals**, and what they were hiding is this:

  | Bucket | Connectors |
  | --- | --- |
  | `import-from:zod` | 11 |
  | `import-from:../../shared/mcp-tool-kit.ts` | 11 |
  | `statement:ExportNamedDeclaration` | 11 |
  | `function:isRecord` / `function:strField` | 7 each |
  | `function:asArray` | 6 |
  | `import-from:../../shared/safe-cli-arg.ts` | 5 |

  and `call:reg` rose 62 → 73 as their registrations became visible and unrecognized. **The
  headline did not move**, which was the prediction and is the point: every one of those buckets
  is a spec-language gap that an emitter split would not touch. **The frame was never the binding
  constraint** — see [Considered and declined](./ROADMAP-DECLINED.md#considered-and-declined) for why the split is not
  being built.
- **The named argument-schema const is the largest single closable-looking shape, and it is
  not one recognizer.** **13** connectors hoist `const <name>Schema = z.object({ … })` — **66**
  such declarations — and pass it to `reg` by name. Re-measured 2026-08-09 against tree
  `67c7390a` with

  ```bash
  grep -rE '^const [A-Za-z_$][A-Za-z0-9_$]*Schema\s*=\s*z\.object\(' */src/*.ts
  ```

  run from the pre-move `packages/mcp-connectors`, and scoped to `src/*.ts` rather than `src/server.ts`
  because the deriver now reads both files.

  This paragraph previously said **20** connectors and **109** declarations, taken on tree
  `94fd3623`. Those figures do not reproduce here under any pattern tried, including a
  deliberately loose one counting every `const …Schema` however initialised (14 / 92). The
  earlier method was not written down, so whether the corpus changed or the count was wider than
  its own description cannot be settled — which is the argument for the command above being
  printed beside the number rather than the number standing alone. **Five** connectors compose with
  `.extend` (`bitbucket`, `circleci`, `github`, `github-actions`, `gitlab`), and only four of them
  produce a bucket for it: the other four hoist the composed schema into a module-scope const,
  while `circleci` writes `.extend` only inside its registrar call's arguments, where it is part
  of a registration nothing claimed rather than a hoisted declaration of its own.
  That produces both their `method-call:.object` buckets *and* their `call:reg` ones,
  since a registration whose third argument is an identifier is not a shape any tool recognizer
  reads. Closing it is a spec-language gap **plus** an emitter change: `argsSchemaStyle` chooses
  between inline forms only, and a recognizer that read the hoisted form without the emitter
  writing it would derive a spec that re-emits differently — reaching `emits` and never
  `server-identical`.
- **`function:authHeader` was the narrowest-looking gap in the corpus, it has been closed, and it
  was worth no tier.** This bullet used to read "the narrowest gap in the whole corpus is two env
  fields", on the evidence that the bucket blocked **15** connectors and was the *only* bucket for
  `intercom`, `lever` and `readwise`. The fields were built — `authScheme` for an alternate scheme
  word (`readwise`'s `` `Token ${…}` ``), `extraHeaders` for a static header beside the auth one
  (`intercom`'s `Intercom-Version`), one-var `auth: "basic"` for a credential whose password half is
  a literal `""` (`lever`), and a `tokenLocal` no longer restricted to bearer so the split accessor
  those three write is expressible under any mode.

  Re-measured 2026-08-14 against tree `23c90b92`: the bucket now blocks **7** (`figma`,
  `salesforce`, `stackoverflow`, `testflight`, `vercel`, `workday`, `zotero`), and the eight it
  lost are `dbt`, `flagsmith`, `greenhouse`, `intercom`, `lever`, `readwise`, `snowflake` and
  `snyk`. **No connector changed tier**, and the headline stayed 6/94. Five of the eight were
  independently blocked on `call:reg` and their search imports all along; the other three —
  `intercom`, `lever`, `readwise` — moved from one bucket to four or five, every one of them in
  `src/search-filter.ts`, a file derivation had never reached. What the emitter gained is real and
  is measured elsewhere: `fixtures/intercom.spec.json` and `fixtures/lever.spec.json` reproduce
  those connectors' `src/server.ts` byte-for-byte. What the *bucket* was worth was nothing, and the
  paragraph above on reading the histogram is the general form of that lesson.

  `auth: "headers"` never reached these shapes and still does not: it maps each var to a header
  name and emits the binding bare, with no scheme prefix and no literal-valued key. That is what
  `extraHeaders` adds, and the two compose.
- **The lone `statement:IfStatement` bucket is not a guard-ladder near-miss.** It is one
  connector, `outlook`, and its `if`s are module-scope
  `if (outlookToolShouldRegister("<tool>", grantedOutlookScopes)) { … }` gates wrapping ten
  registrations — a scope-conditional registration shape, not a path-conditional handler. Stated
  because the bucket's name invites the other reading: `blockerFor` only ever sees *top-level*
  unclaimed statements, and a `pathWhen` ladder's `if`s live inside a `reg(...)` argument, which
  buckets as `call:reg`. There is no corpus evidence in this bucket for or against the
  conditional-endpoint work; budgeting it as one would be counting a shape nobody looked at.
- **`const-call:makeRestToolRegistrar` looks like a recognizer gap and is not.** `gmail`,
  `onedrive` and `outlook` all pass a fifth registrar option, `snippetMax: 200`, which
  `renderRestKitTools` never writes and no spec field carries. Reading it would need the field
  first.

The two largest import buckets — `./search-filter.ts` (43) and `../../shared/mcp-search-tool.ts`
(39) — are downstream in the same way: `claimSearchImports` (`src/derive/server/search.ts`) claims
both imports, and it never ran for these connectors because their search registration was not
recognized — it is called only once at least one search tool has been positively recognized. No
connector in the corpus is blocked by imports alone.

### Three constructs the histogram cannot show

These do not appear as buckets at all. Each is a construct this generator **emits** and the
corpus **writes differently**, so the connectors carrying it are blocked earlier and the
divergence never surfaces. All three were measured 2026-08-06 against tree `94fd3623`. **The
cost of closing each is named; none is proposed.**

- **The query tail.** Ten connectors write `new URL(...)` inside a path-builder lambda. Eight
  end it `` return `${u.pathname}${u.search}` `` (`circleci`, `discord`, `github`,
  `github-actions`, `google-meet`, `google-photos`, `outlook`, `pagerduty`) and two end it
  `return u.toString()` (`gitlab`, `gmail`). **None writes `` return `${u}`; ``,** which is what
  this generator emits, deliberately — see [*An upstream defect this generator deliberately does
  not reproduce*](./ROADMAP-LIMITATIONS.md#known-limitations). A further **22** build a query string from a standalone
  `new URLSearchParams` with no `new URL` at all. Cost: the first is **a change to what the
  emitter writes** — recognizing the pathname+search tail without emitting it derives a spec
  that re-emits the other form, and emitting it means reproducing the doubling defect. The
  second turned out to need no spec shape of its own: since 0.18.0 the servers target writes a
  `query` through the shared JSON client as exactly that construct — `new URLSearchParams()`,
  `search.set(...)`, a relative `` `${path}?${search.toString()}` `` — and the deriver reads it
  back (`docs/SPEC-RULES.md`'s *Conditional query parameters*).
- **The write helper.** **No corpus connector declares `<local>Send`** — the two-helper
  read/write split is this generator's own convention. Three carry a generic `<x>Post(path,
  body)` (`argocd`, `mlflow`, `snyk`); **16** route reads *and* writes through a single helper
  taking `init?: RequestInit` and supply the verb there. Cost: **a change to what the emitter
  writes** — a second hand-rolled helper shape, chosen per connector, which means a spec field
  to choose it and a second emitter path gated on a field the four then byte-locked fixtures never
  set.
- **The token exchange.** Three connectors run a client-credentials grant (`powerbi`, `ramp`,
  `wiz`) and no two share a shape. **`expires_in` appears nowhere in any connector's source**,
  and none of the three caches an expiry: the corpus's four `let cachedToken` declarations have
  four different types, and the only one carrying an `expiresAt` belongs to `firebase`, which is
  not a client-credentials connector. This generator's `token()` reads `expires_in`, renews
  early and halves the skew for short-lived tokens. Cost: **a change to what the emitter
  writes**, and one that would have to be optional — emitting the corpus's cache-forever shape
  by default would remove a correctness property from every connector this tool generates.
