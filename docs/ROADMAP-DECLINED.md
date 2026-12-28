# Follow-ups and declined proposals

Part of [Roadmap](./ROADMAP.md).

## Three follow-ups, and what became of them

- **Closed 2026-12-07: the recovered `title` is confirmed or reported per run.** Went further than
  the note this bullet asked for. `deriveSpec` now reads `README.md`'s `# <title> Connector`
  heading (`withReadmeTitle`, `src/derive/assembly/entry.ts`) and adopts it when it is the recovered title up
  to the identifier stripping, so every identifier is unchanged by construction and the README is
  reproduced; `google-meet` left `PARTIAL_ROUND_TRIP` for the full round trip. When no heading
  confirms it, `Derivation` carries `$titleUnconfirmed` beside `$effectAmbiguity`, and
  `--from-connector` prints it as a note. Applies to every style, not only rest-kit: the servers
  target's `register<X>Tools` and the search filter's type alias are recovered from identifiers too.
  `scripts/_lib/reach.ts`, the third consumer this bullet named, had already been retired.
- **The `derive → emit` layering, and the rule that keeps it safe.** `parsePathTemplate` now
  lives in `src/spec/path-template.ts`, not `src/emit/server/path-template.ts`, so `src/derive/server/body.ts`
  imports the spec language rather than the emitter. The rule that placement encodes:
  **`src/derive/` may share the spec language's parser; it may never import the emitter's
  renderer.** Sharing a parser removes the only failure direction nothing can see — a private
  copy that under-parses leaves an arg in the default body set and emits a spurious explicit
  `body` that is byte-identical, invisible to the since-retired `diff:golden`, to the round trip and to every
  other gate, while one that over-parses throws. Comparing *rendered* text against observed
  source is the opposite: it would let a renderer bug agree with itself and disappear.
- **Closed 2026-12-07: the property *shorthand* spelling is now pinned the way the key spelling
  is.** `objectProps` (`src/derive/read/objects.ts`) refuses any property whose value is the identifier its
  key names unless it is written shorthand, so both exported readings inherit the pin and no
  recognizer can skip it — `isRestReturnStatement`'s `{ json: json }` included. Unconditional,
  because the emitter has no position that writes the longhand: every fixture emitted for both
  targets carried 61 same-named values, all shorthand. Kept here rather than deleted, because the
  key sweep and this one are the same argument and the next reader should find both.

## Considered and declined

Recorded so they are not re-proposed. Each was measured before being rejected.

- **Coercing the row set before `matchesResult`** (`accounts ?? []`). The guard already exists
  one level down — `matchesResult` does `Array.isArray(rows) ? … : []`, so `undefined`, `null`
  and any non-array already yield an empty match set. The coercion would be dead code that
  changes a byte-exact fixture's bytes.
- **Recovering `rows` from a hoisted pluck helper.** Proposed as a case-2 widening — the rule
  is in [GLOSSARY § Reach and derivation](./GLOSSARY.md#reach-and-derivation): corpus connectors commonly hoist
  `function <name>From(root: unknown): unknown[]` above their registrations and pluck the row
  array there, so a recognizer could read that key back as `rows` even though `renderSearchTool`
  writes the narrowing inline. The proposal drew a careful line between the pluck bodies that are
  behaviourally identical to the inline form and the ones that fall back to the root array, which
  `rows` cannot express. That line was correct and irrelevant: **the connectors that hoist a
  pluck helper are exactly the ones that never call `matchesResult`.** They build the
  `{ matches }` envelope by hand — `const matches = filterX(<pluck>(root), { query: p.query,
  limit: p.limit }); return jsonResult({ matches });` — and `recognizeSearchTool` requires
  `matchesResult` before it inspects a handler body at all. Every corpus `matchesResult` call
  site instead passes a bare identifier, `root` or the narrowed const, which
  `recognizeNoRowsBody` and `recognizeRowsBody` already read. The proposal was made in a document
  whose own trap list had measured this from the other side — a connector that carries
  `src/search-filter.ts` without calling `matchesResult` builds its own envelope and is out of the
  recognizer's reach *by construction, not by omission* — so the proposal and the trap could not
  both be true, and the trap is the half backed by a measurement. Recorded because that is the
  useful part: two halves of one document contradicting each other is what a design document does
  when it is read once and never re-read.

  Recognizing the **hand-written result tail** instead would be a legitimate case-2 widening —
  `matchesResult`'s own docstring calls it the verbatim equivalent of that tail — and is declined
  because it moves no connector out of `blocked`. Two separate things stop it, each sufficient
  alone: `recognizeTools` is all-or-nothing, and several of these connectors also call the pluck
  helper from an unmodeled *list* handler (`jsonResult({ items: <pluck>(root) })`), so nothing in
  those modules would be claimed; and `matchSearchKitImport` requires `matchesResult` in a clause
  these connectors import only `searchToolInputSchema` from. A bespoke result envelope is bespoke
  code — a matcher for it would add surface area and a case-2 divergence to maintain, and change
  no number.

  A **third** reason was recorded here and has since died: that the connectors whose read-only-kit
  callback is a named function reference never reach a statement-level blocker at all, failing
  earlier at `frame:no-mcp-server`. `recognizeReadOnlyFrame` now reads exactly that shape — see
  [*A read-only-kit callback that is a named function reference*](./ROADMAP-LIMITATIONS.md#known-limitations) — so all ten do reach
  statement-level blockers. It is struck rather than deleted because the conclusion did not
  depend on it, and a reason that expires is worth showing as expired.

  The sweep behind the proposal also under-counted the helper's own body shapes, and a table that
  claims to be exhaustive and is not is worth recording as such: beside the keyed pluck, the
  root-array pluck, the array-first prelude and the keyed-first root fallback, `figma` writes a
  loop flattener returning `Array<{ id; name }>` rather than `unknown[]`, so it keeps a
  `function:<name>From` blocker under any correct guard.
- **A validation warning on a large `maxLimit`.** It measures the wrong quantity. `maxLimit`
  caps how many matches are *returned*, not how many rows are *fetched* — the connector has
  already awaited the full response. A connector with `maxLimit: 50` against an endpoint
  returning 100,000 rows carries the whole memory cost and would draw no warning, while a
  legitimate 2000 would. Warning on response size would be defensible; warning on `maxLimit`
  would train authors to lower a number that is not the problem.
- **Making the URL/body treatment of an unset optional boolean consistent.** Both halves are
  right for their medium and one matches the corpus. See
  [SPEC-RULES § Writes](./SPEC-RULES.md#writes-method-effect-and-body).
- **Generating a working Gateway `sync()`.** The shape it would assume fits 6 of the 98 real
  `*-sync.ts` files, and producing it would mean reproducing AGPL source nearly verbatim in an
  MIT repo. (The 6 is a re-measurement: this said 2, which was the two files the shape was
  find/replaced from rather than the number carrying it. The licensing half of the reason does
  not depend on the count.)
- **Splitting the emitter to write `src/tools.ts` and a shim `src/server.ts`.** (Since shipped, Stage H.) Declined on a
  measurement taken 2026-08-09 against tree `67c7390a`, and it is the clearest case in this file
  of a plausible feature killed by looking rather than by arguing.

  Eleven connectors reported `frame:tools-in-second-file` and nothing else, which reads like a
  frame problem with an obvious fix: teach the emitter to write two files. Nobody could see
  inside those second files, so the fix was gated on reading them first. The deriver now does —
  **all eleven splice with zero refusals** — and behind the frame are `zod` and
  `mcp-tool-kit.ts` value imports (11 each), `statement:ExportNamedDeclaration` (11), hoisted
  helpers `isRecord` and `strField` (7 each) and `asArray` (6), five `safe-cli-arg` CLI
  connectors, and eleven newly-visible unrecognized registrations (`call:reg` 62 → 73).

  Not one of those is a frame gap. **The frame was never the binding constraint**; it was the
  first thing the deriver happened to refuse on. Splitting the emitter would have moved all
  eleven from one blocker to several and changed no tier, at the cost of a second emitted file,
  a spec field to select it, and an emitter path gated on a field the four then byte-locked fixtures
  never set.

  Worth keeping for the method rather than the conclusion: the ROADMAP precedent said frame
  widening *reveals rather than clears* — measured once, on the split-registrar and
  inlined-transport axes, where 27 connectors got past the frame and not one reached `emits`.
  That precedent predicted this result before the work started, and the work was scoped as a
  measurement because of it. The reading half is kept: it is what makes the eleven's real
  blockers visible to whoever closes them.
- **Growing the spec with purely cosmetic fields.** `local` and `bindings` are permitted
  everywhere; beyond those, a field that changes only appearance is refused and the difference
  is recorded as an irreducible diff instead. Spec surface is the cost being controlled — a
  generator whose input is harder to write than its output is a failed generator.

  The bar is sharper than "no cosmetic fields", because `handlerStyle`, `argsSchemaStyle` and
  `staticPathStyle` are exactly that and were each admitted. It is **no cosmetic field without a
  fixture that byte-matches *because of* it** — which is why the frame idiom axes get none: no
  such fixture can exist until what sits behind those frames has itself been measured.

### On the `query` design

Six alternatives, each measured while conditional query parameters were being designed.

- **Extending the path-string DSL** with optionality and default markers (`${arg.after|enc?}`,
  `${arg.limit|num=50}`). Declined: it encodes control flow as punctuation, `?` and `=` would
  each mean two things, and query-versus-path would stop being structurally distinguishable. The
  DSL already rejects `{id}` and `/:id` because ambiguous path syntax caused real bugs.
- **Setting every parameter unconditionally**, letting absent ones render empty. Declined
  because it changes the request: `?after=` is not `after` omitted, several APIs treat an empty
  cursor differently from no cursor, and every corpus connector guards.
- **A `default` field on the query entry.** Declined as a second source of truth for a value the
  argument already carries.
- **An "inline this default" knob** to reach `google-meet`'s form. Declined as a formatting
  reproduction knob, consistent with the [extractor guard/form/name decisions](./ROADMAP-LIMITATIONS.md#known-limitations).
- **Adding `!== null` to the `omitWhen: "empty"` guard.** Declined because `null` is
  unreachable: `ArgSchema` types an argument `string`, `number` or `boolean`, and zod's
  `.optional()` widens to `| undefined`, never `| null` — a JSON `null` fails the schema before a
  handler runs. Every corpus entry using the `"empty"` predicate guards on exactly
  `!== undefined && !== ""`. That is a claim about the `"empty"` entries specifically, not about
  all guarded entries: `circleci` and `github-actions` guard other args on `!== undefined` alone,
  which is the separate `"absent"` predicate, not this one with a clause missing. A third clause
  would emit a check that can never fire *and* forfeit every byte match it was added to protect.
- **Renaming the emitted URL local from `u`** to something less collision-prone (`urlObj`,
  `__url`). Declined, though the concern is fair. The corpus is genuinely split — across all
  connectors the name is `search` ×23, `u` ×20, `params` ×15, `qs` ×10, `body` ×2, `q` ×1 — so
  any choice matches some files and not others, exactly like the registrar naming and the
  transport tail. `u` is what `discord` and `google-meet` write, the two connectors this branch
  targets. Reserving it costs a spec author one rename of their own identifier.

### On the search-filter field entries

- **A tagged discriminated union for field entries** — `{ "type": "nested", "path": [...] }`
  rather than `{ "path": [...] }`. Declined: the required-key sets are already disjoint under
  `strictObject`, so the untagged form is unambiguous today and stays extensible — a future
  coercion kind is either a new disjoint shape or an optional key on an existing one. The cost
  would be paid on every entry an author writes. If union error messages prove poor in practice,
  the fix is a `superRefine` naming the unrecognised entry shape, not a keyword on every entry.
- **A deprecation warning on legacy `tags: true`.** Declined, and it would have been actively
  harmful. `tags: true` is not superseded — it is the *only* spelling that reaches the
  `fieldsFromKeys` form, which is what `zendesk` uses. Steering authors off it
  would push them to the `fieldsOf` form and break byte matches.
- **Numeric or boolean extraction primitives** (`nestedNumber`, `booleanField`). Declined on two
  grounds. `stringField` and `nestedString` do not coerce — both are
  `typeof v === "string" ? v : ""` — and the connectors that need coercion (`databricks`, `dbt`,
  `flagsmith`) are among the 14 already out of reach. More decisively,
  `shared/search-filter.ts` exports no such primitive, and **the emitter may only compose helpers
  that already ship**: adding one means a change to the AGPL Nimbus repo *and* a release of the
  MIT SDK, neither of which this repository can make unilaterally.
