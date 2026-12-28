# Known limitations

Part of [Roadmap](./ROADMAP.md).

Measured, not guessed, and each one kept on screen rather than hidden. They are listed here so
nobody rediscovers them the hard way. Entries about the retired byte gates are kept as history and
say so.

## The contract-version handshake, and the servers target

- **The servers target does not emit the handshake, and a spec that declares `contractVersions`
  is refused there by name — permanently, not pending a change elsewhere.** Re-read 2026-12-11 at
  Nimbus `e9f031d88`: the gateway handshakes only with what it spawns from a manifest — an installed
  extension (`extensions/extension-runtime.ts`) or an eval package (`eval-spawn-spec.ts`). A
  nimbus-mcp-servers connector is not one of those. It ships in `@nimbus-dev/connectors` and runs
  in-process under the gateway's `__nimbus-connector` role from the fixed `BUNDLED_CONNECTORS`
  registry (`connectors/run-bundled-connector.ts`), which performs no handshake. A servers connector
  that waited for a hello would wait forever under the gateway, and there is nothing to negotiate:
  it is built into the same gateway it would negotiate with. So a declaring spec is refused,
  naming `--standalone`, rather than emitting a manifest that promises a handshake. Adding one to
  `shared/` would not change this; only a gateway that spawned bundled connectors as extensions
  would.
- **A declaring connector's MCP input passes through the SDK's `NdjsonLineReader`**, so it inherits
  that reader's per-line size cap (`IPC_MAX_LINE_BYTES`), and it normalises CRLF to LF and drops
  blank lines. MCP's own stdio reader treats those the same way, so the difference is not observable
  there; it is stated because it is a change to the bytes MCP sees.
- **After the transport closes, stdin is still read until EOF.** The replay keeps draining the
  gateway's side after the handshake, so a connector that closes its own transport exits when the
  gateway closes stdin, not at the moment it closed the transport. The same holds for code that
  destroys the replay stream while it waits on stdin: `Readable.from` cannot cancel the pending
  read, so the release waits for a chunk that completes a non-blank frame, or EOF — a partial or
  blank line does not count. The MCP transport only pauses its input,
  so nothing generated does that.

## The other limitations

**Content no spec field can derive.**

- **Hand-authored READMEs.** Several real connectors carry prose naming their specific item
  types, their tool names and their deferred follow-ups. The generator emits boilerplate. This
  is a content gap, not a formatting one, and no rewording closes it.
- **`*-mapping.ts` bodies.** No spec field describes a service's API response shape.

**Constructs outside the spec language.**

Every entry here says what the generator cannot express **today**, which is not the same as
saying it never will. Three of them are also open [Stage E](./ROADMAP-STAGE-E.md) tasks, and
those three link to the bullet that carries the measurement rather than restating a shorter version
of it — a construct described in two places drifts, and the shorter description is the one a reader
trusts. The rest carry their reason in place, because for those the reason *is* the whole entry:
a deliberate divergence, a rule chosen over a spec field, or a gap this repository cannot close
alone.

- **Conditional query parameters, the remaining gaps.** The construct itself — `query` plus
  `omitWhen` — now exists; the gaps are narrower now. An **inlined default**: real connectors
  write `p.pageSize ?? 50` at the call site, but a `default`-bearing arg is always hoisted to a
  named const at the top of the handler (`isHoisted` in `src/emit/server/args.ts`), so
  `google-meet`'s two `pageSize` consts differ from the real file on that one line even though the
  request they build is identical. **Repeating, multi-value parameters** — `gmail` sends
  `labelIds` and `metadataHeaders` more than once via `searchParams.append`, and `pagerduty`
  does the same with `statuses[]` — are out of scope; `query` models one value per name. **A
  slashless path**: the query branch threads the fetch helper's
  base straight into `renderPath`'s `prefix` with no separator and none of the leading-slash
  normalization the non-query path gets, so `query` is rejected at parse time on any tool whose
  `path` does not begin with `/`.
- **An upstream defect this generator deliberately does not reproduce.** Eight corpus
  connectors' hand-written path builders return `` `${u.pathname}${u.search}` ``, measured
  2026-08-06: `circleci`, `discord`, `github`, `github-actions`, `google-meet`, `google-photos`,
  `outlook` and `pagerduty`. `u.pathname` already carries the base's own path component — the
  base is spliced into `new URL(...)` as a literal string prefix, not passed as the URL's
  origin — and the connector's fetch helper prepends that same base a second time
  (`resolveUrlWithBase` concatenates verbatim for any path not starting `http`). The real
  `discord` connector therefore requests
  `https://discord.com/api/v10/api/v10/channels/123/messages`, a doubled `/api/v10`; verified
  by running the connector's own code. **Which of the eight actually double is decided by the
  base, not the tail:** `discord`, `circleci`, `google-meet`, `google-photos` and `outlook`
  (whose `GRAPH` base carries `/v1.0`) have a path component to double; `github`,
  `github-actions` and `pagerduty` escape only because `api.github.com` and
  `api.pagerduty.com` have none. This generator emits `` `${u}` `` — the absolute URL — instead, which
  the fetch helper's own `startsWith("http")` short-circuit passes through untouched,
  producing one correct request. That is a deliberate divergence from a defect, not a
  generator shortcoming, and it is why `discord` and `google-meet` do not byte-match
  `src/server.ts` even though both now use `query` for real, non-stub tools.
- **`auth: "bearer"` could not express two real shapes. The spec language now expresses both, and
  `discord` — the fixture this entry was written against — still cannot use either FIELD.**
  Rewritten rather than deleted: the general claim stopped being true, the connector-specific one
  did not, and collapsing the two is how this entry got written imprecisely in the first place.
  "Cannot use either field" is not "cannot reach either shape", and the paragraphs below keep them
  apart — one of the two shapes was always reachable on this connector by another route.

  The two shapes are Discord's literal `Bot ${token}` scheme and the static `User-Agent` header it
  sends alongside `Authorization`. `env[].authScheme` and `env[].extraHeaders` carry them — see
  [SPEC-RULES](./SPEC-RULES.md#env-auth-authscheme-extraheaders-tokenlocal-and-one-var-basic) — and
  `intercom` byte-matches its `src/server.ts` on the strength of the second.

  **`discord` reaches neither, because it is `rest-kit`.** Both fields are `env[]` fields, and a
  rest-kit connector emits no env accessor at all: `makeRestToolRegistrar` resolves the credential
  itself and the `Authorization` line is written by the rest-kit fetch helper, whose only
  header seam is `fetchHelper.inlineHeaders`. So the `User-Agent` half was in fact reachable
  *before* this work, through `inlineHeaders` rather than through any env field — verified
  2026-08-14 by generating `fixtures/discord.spec.json` with
  `"inlineHeaders": { "User-Agent": … }` added, which reproduces the real connector's header object
  exactly, `Bearer`-for-`Bot` aside. This entry previously said no field carried a static extra
  header, full stop, which was already wrong on that half. The scheme half remains a **spec-language
  gap**, recorded below under *Alternate fetch-helper shapes*.

  **And `discord`'s byte gap is neither of them.** It does not match `src/server.ts` because of the
  URL-doubling divergence recorded above under *An upstream defect this generator deliberately does
  not reproduce* — a deliberate refusal to reproduce a defect, untouched by this work and not
  proposed for closing. Closing the scheme gap would not move its tier or its file count.
- **An unguarded optional argument interpolated into a path emits a package that does not
  typecheck.** An arg with `"optional": true` and no `"default"` is `string | undefined` in the
  emitted `z.object`, and `renderPath`'s `|enc` mode wraps it in `encodeURIComponent`, which
  accepts `string | number | boolean`. So `"path": "/x/${arg.a|enc}"` with
  `"a": { "type": "string", "optional": true }` emits
  `encodeURIComponent(p.a)` and the generated package fails `tsc` under its own strict
  `tsconfig.json`. Nothing rejects the spec — the arg IS used, so the unreferenced-arg checks
  pass, and hoisting does not apply because there is no default to hoist. **A `pathWhen` guard
  narrows only the arg it names**, so this survives the guard ladder: a tool whose fallthrough
  path interpolates a *second*, unguarded optional arg takes the block form and still emits the
  uncompilable call. `fixtures/zzcond.spec.json` compiles only because its one guard happens to
  cover its one path argument; the emitter does not guarantee that pairing.

  **No gate in the merge gate catches it.** `test/emit/emitted-typecheck.test.ts`'s own header
  (`:63`) records that hand-rolled and rest-kit `src/server.ts` are compiled nowhere in `bun test`
  at either target, apart from the servers-target write tools; the read-only-kit × servers cases that *are* compiled there do
  not include this shape. The since-retired `diff:golden` was a byte comparison against real
  connectors, and no real connector writes it. Pre-existing and unrelated to the conditional-endpoint work, which
  neither introduced nor closed it. The cheap close is a read-only-kit × servers case in
  `emitted-typecheck.test.ts` — that path IS compiled — which would turn this from an
  uncaught defect into a failing test naming the arg.
- **A `pathWhen` ladder cannot be combined with a hoisted argument the guards do not read.**
  `renderTool` emits every hoisted-argument const above the guard ladder, and `splitHoists` reads
  a hoist run only off the front of a handler block. A connector that writes the hoist *below* its
  guards — because the guarded branch has no use for it — therefore differs by two lines and is
  refused by the deriver. This is **one of the two** reasons `fixtures/codemagic.spec.json` reports
  5/7 — it accounts for `src/server.ts`, and `README.md` is the other, the *Hand-authored READMEs*
  gap above that `mercury`, `zendesk` and `bitrise` carry too and that closing this rule would not
  touch. It is **not** the reason `codemagic` did not move a tier: derivation from the real
  connector halts at `call:reg` and two search-tool imports before any byte is compared, and those
  three blockers are identical on this branch and on `main`. This is a byte-diff gap sitting
  downstream of a blocker that fires first. The [Stage E
  bullet](./ROADMAP-STAGE-E.md) carries the isolation, the corpus count and what closing it
  would cost. **Open Stage E work**, not a permanent ceiling — but it is worth 6/7, not 7/7, and
  no tier.
- **A `pathWhen` ladder over the write helper is emitted but never read back.** `pathWhen` is
  legal on a non-GET tool, and `renderTool` writes the ladder correctly — every rung repeats
  `renderBodyExpr`'s output around its own path. `recognizeConditionalPath` refuses that shape
  outright (`plainReadPath`, in `src/derive/server/conditional-path.ts`): accepting it would mean
  pinning the rungs' body expressions equal to each other and to the fallthrough's, and nothing
  at the tool-recognizer layer can compare two expression *nodes* — only the module source could,
  which the recognizers do not have. Reading only the fallthrough's body and ignoring the rungs'
  would claim a module that re-emits with the wrong body in every guard. So the refusal is
  deliberate and it under-claims into `blocked`, never into a wrong spec: a write ladder shows up
  by name in the blocker histogram rather than deriving successfully and re-emitting differently.
  No corpus connector carries the shape — measured 2026-08-10 against the pre-move `packages/mcp-connectors`
  tree `67c7390a`, none declares a `<local>Send` write helper at all (see [*The write helper*](./ROADMAP-MEASUREMENTS.md#three-constructs-the-histogram-cannot-show)) — so this costs no reach today; it is recorded because
  the emitter can write something the deriver will not read, which is the asymmetry every other
  entry here exists to make visible.
- **Multi-file connectors.** The servers target now emits `src/server.ts` and `src/tools.ts`
  (Stage H); `--standalone` keeps the server and its tools in `src/server.ts`. For the earlier measurements, the
  [Stage E bullet](./ROADMAP-STAGE-E.md) carries the count, why the since-retired `bun run reach` labelled these
  `frame:tools-in-second-file` rather than as import blockers, and which stage of the deriver
  applies the label.
- **CLI-backed connectors, beyond one command per tool.** `impl: "cli"` runs one command line per
  tool and returns its JSON; a handler that runs several commands, projects or reshapes the result,
  or searches a CLI's rows has no expression, and the standalone target refuses a `cli` spec. The
  [Stage E bullet](./ROADMAP-STAGE-E.md) names the corpus connectors and what is still out.
- **A connector with no `createZodToolRegistrar` at all.** `apple`, `fastmail`, `imap` and
  `protonmail` wire their tools through a bespoke `registerXTools(server, …)` call instead.
  Reported as `frame:no-registrar`.
- **At most one extractor-branch search filter per connector.** The emitted `fieldsOf` function
  is always that name, so a second search tool taking the extractor branch in the same
  `src/search-filter.ts` would redeclare it — `validateSpec` rejects this at parse time rather
  than auto-suffixing or adding a spec field to name the extractor. Measured: the only corpus
  connector with two extractors in one file is `readwise` (`fieldsOf` and `bookFieldsOf`). Its
  field lists are otherwise expressible — it is one of the 26 counted under
  [Measuring reach](./ROADMAP-MEASUREMENTS.md#measuring-reach) — so this rule is the sole reason it is not generatable
  today, not a second, independent gap stacked on top of one.
- **Bespoke search extractors, past what `path` and tag entries reach.** `filter.fields` omitted
  still emits a throwing stub. Of the 40 corpus filter files that hand-write an extractor, **14**
  need logic no declarative field list expresses — a join over a non-`tags` array, a numeric
  coercion, an alternate tag shape, a conditional array search, a per-item concatenation — and
  `zoom`, which does not use `makeQueryFilter` at all, is one of those 14, not an extra on top
  of them. The other 26 are expressible; [Stage E](./ROADMAP-STAGE-E.md) names the cause
  for each of the 14 and [Measuring reach](./ROADMAP-MEASUREMENTS.md#measuring-reach) gives the method. **Defining a
  local helper function is not on its own disqualifying** — an earlier count of 30 asked that
  structural question instead of a semantic one, and understated reach by more than half. A
  local *variable* binding that just projects a sub-object before reading flat keys off it is
  not in this group either — that shape is exactly what a `path` entry expresses.

**Shape variance the emitter models one way.**

- **Alternate fetch-helper shapes.** A rest-kit connector using a different shared fetch
  primitive or a non-bearer auth scheme cannot be expressed — the rest-kit `fetchHelper` has no
  `authScheme` field and forbids `${env.*}` references, since the credential is resolved by the
  registrar rather than an env accessor. (An extra *static* header is the one part of this that is
  expressible, through `fetchHelper.inlineHeaders`; it was listed here as unreachable and was not.)

  **The env-side auth fields were accepted on a rest-kit spec and silently dropped. They are now
  refused**, by one style-scoped rule rather than three per-field ones. Measured 2026-08-14 by
  generating `fixtures/discord.spec.json` with `authScheme`, `extraHeaders` and `tokenLocal` added
  to its env entry: each parsed, validated and emitted a `src/server.ts` carrying none of the
  three — the "validated then discarded" class this repository keeps closing elsewhere, reached by
  a field that had no rule yet rather than by a new mechanism.

  The rule names those three and stops there, and the pre-existing
  *exactly one `auth: "bearer"` single-var entry* rule is what makes that exhaustive rather than
  arbitrary: under the shape it pins, `prefix`/`suffix`/`transform` are already refused beside any
  `auth`, `headerNames` needs `auth: "headers"` and `tokenUrl` needs client-credentials. `local`
  and `bindings` stay accepted-and-ignored, and that IS the older hole this one sat next to —
  `local` is required by `EnvSchema` and every rest-kit spec including `discord` sets it, so
  refusing it would refuse the style. Naming a required field as droppable is the one thing a rule
  here cannot do.
- **Registrar and helper naming.** Derived by formula. A connector whose author picked a
  shorter name by hand will differ on that line.
- **A recovered `title` is only as exact as the README that confirms it.** The deriver recovers
  `spec.title` from identifiers (`register<Title>Tool`, `register<Title>Tools`, the search filter's
  type alias), and the sanitization behind every one of them is many-to-one. `README.md` is the one
  consumer that writes it verbatim, so `withReadmeTitle` (`src/derive/assembly/entry.ts`) reads its heading
  to tell `Google Meet` from `GoogleMeet`. Without a README, or with a hand-written heading that is
  not the same title up to that stripping, the identifier's spelling is kept and `--from-connector`
  prints a note saying the title is unconfirmed — a wrong README, reported, never a wrong identifier.
- **Wiring and tail idiom.** The emitter always writes the one-line registrar form
  (`const reg = createZodToolRegistrar(createRegisterSimpleTool(mcp));`) and a named transport
  const. Real connectors write two other forms, and `recognizeFrame`
  (`src/derive/server/server-frame/recognize.ts`) now **reads** both: the **split registrar**, which hoists the
  inner call to its own `const registerSimpleTool = …;` one line above, and the **inlined
  transport tail**, `await <mcpVar>.connect(new StdioServerTransport());` as the file's last
  statement with no transport const at all. Neither axis is rest-kit-only: the split registrar
  mixes hand-rolled connectors (e.g. `bitbucket`, `notion`) with rest-kit ones (e.g. `discord`,
  `github`), and a connector may write both (`google-meet`, `google-photos`) — which is why the
  two recognizers had to land together, since `frameFailureKind` checks the registrar element
  before the transport one and such a connector stays blocked while either is missing. Reading a
  form is not emitting it: `wiring()` and `tail()` (`src/emit/server/server-files/glue.ts`) still write the
  one-line registrar and the named transport const. What recognizing these forms buys is that a
  connector writing one **gets past the frame** — and it then blocks on whatever is behind it.
  That is the measured result, not a prediction: all 27 connectors on these axes are `blocked`
  today, on statement-level blockers the frame used to hide. **Not one reaches `emits`** — and no
  connector in the corpus carries that tier as its verdict, since the only six that derive and
  emit all go on to `server-identical`. (the since-retired `bun run reach` printed the tiers cumulatively, so
  "spec derived + emits 6/94" beside "server.ts identical 6/94" is that same fact, not a
  separate six.) The frame widening reveals rather than clears, which is what it was for.
  The `emits` ceiling stated here is what these axes would impose *if* everything behind them
  were recognized — a connector in either form would then re-emit in **this generator's** form,
  reaching `emits` and never `server-identical`. No cosmetic spec field is added to close that
  gap — the operative bar is "no cosmetic field without a fixture that byte-matches *because of*
  it", and no such fixture can exist until what sits behind those frames has itself been
  measured, which reading them is what makes possible. There is no majority to converge on, so
  the emitter picks one form per axis and the other differs.
- **A read-only-kit callback that is a named function reference, not an inline arrow.**
  `argocd`, `bigeye`, `flux`, `looker`, `mlflow`, `monte-carlo`, `powerbi`, `snowflake`,
  `tableau` and `workday` write three top-level statements where the emitter writes one: an
  exported `register<X>Tools(reg: ZodToolRegistrar)`, an exported `async startConnector()` whose
  body awaits `runReadOnlyMcpConnector("nimbus-<x>", register<X>Tools)` with a **bare function
  reference**, and `if (import.meta.main) await startConnector();`. `recognizeReadOnlyFrame`
  reads this as a second entry shape alongside the inline wrapper, splicing
  `register<X>Tools`' **body** into `verifyStatements` rather than claiming the declaration —
  see `src/derive/server/frame.ts` on why claiming it would cover every registration by
  containment. As with the wiring and tail idioms above, `renderTools` still writes the inline
  `(reg) => { … }` arrow at the call site, so `emits` rather than `server-identical` is the best
  any of these ten could reach — and none reaches it: all ten get past the frame and block on
  statements behind it, which is the whole of what recognizing the shape changed. This entry used
  to promise a
  `frame:readonly-callback-not-inline` histogram bucket, which upstream commit `b3a6f159`
  emptied when it refactored these ten into the shape above; until this recognizer existed they
  were reported as `frame:no-mcp-server`, that shape having no top-level `McpServer` const at
  all. The divergence was found by tracing why the read-only-kit frame recognizer moved 50
  connectors rather than the roughly 60 predicted going in — see
  [Measuring reach](./ROADMAP-MEASUREMENTS.md#measuring-reach) on reading what the code does rather than trusting a
  prediction.
- **`permissions.filesystem` is always collapsed to one line**, which is what 27 of the 29
  manifests declaring it do.
- **The type alias in a filter file** is emitted always, following 47 of 49 connectors; the
  other two cannot byte-match.
- **Expressible is not the same as byte-identical, and almost none of the 26 byte-match.**
  Expressing a field list correctly says nothing about reproducing the file that carries it —
  `netlify` is the clearest case, generated correctly and textually different on every line of
  its extractor, because the real file declares a local `subStringField` where the emitter
  calls the shared `nestedString`. Four gaps account for the rest. The guard: `argocd` writes
  `asRecord(item)`, the emitter
  always writes `asObjectish(item)`, and the two differ semantically (`asObjectish` admits
  arrays, `asRecord` rejects them). The extractor form: `firebase` and `testflight` write
  `const buildFields: FieldExtractor = (item) => …`, an arrow expression with an explicit type
  annotation, where the emitter always writes a `function fieldsOf(item: unknown)` declaration.
  The extractor's name: `firebase` calls it `releaseFields` and `testflight` calls it
  `buildFields`; the emitter's is always `fieldsOf`. And a hand-written 4–5 line doc comment
  explaining the service's response shape, present in `canva`, `figma`, `firebase`, `hubspot`,
  `miro`, `salesforce` and `testflight` — the same content gap already recorded above for
  hand-authored READMEs, not a formatting one. `dependencytrack` **does** byte-match: it guards
  with `asObjectish`, names its extractor `fieldsOf`, and carries no hand-written doc comment,
  so none of the four gaps applies to it — the exception shows these are gaps in what a spec
  can carry, not a ceiling the emitter itself imposes.

**Absences.**

- **A connector with no `test/sandbox.test.ts`.** 15 of the 94 pre-move connectors lacked one; the
  generator always emits it (the retired `diff:golden` reported `MISSING` rather than `DIFF`).

**What the byte gates did not reach (history), and what the re-target did not close.**

Gaps in *verification* rather than in the generator, recorded here because each is a place where
the fixture list implies coverage that does not exist. [TESTING.md](./TESTING.md) carries the
per-shape matrix and the probes behind these.

- **No real-connector fixture declares a write tool.** Verified by `test/fixture-write-tools.test.ts`
  over every non-`zz` fixture: not one transcribed from a real Nimbus connector declares a tool with
  `effect: "write"` or a non-`GET` `method`. `method`, `effect`, `body`, `hitlRequired` and the
  `<local>Send` write helper are exercised only by the synthetic `zz*` fixtures. While `diff:golden`
  existed it had zero purchase on those paths (the `zz*` entries in `expectations.json` were empty
  lists, a pass that compared against nothing). Holding them in place now: `fixtures/snapshots/` and
  `fixtures/snapshots-servers/`, `test/derive/round-trip.test.ts`, the servers write-tool typecheck, `acceptance` and
  `standalone-acceptance` / `runtime:acceptance` — all real, none ground truth. **No corpus connector
  closes this**: no pre-move corpus connector declared `<local>Send` at all (see [*The write helper*](./ROADMAP-MEASUREMENTS.md#three-constructs-the-histogram-cannot-show)), so there is nothing to transcribe a fixture from.
- **`read-only-kit` + `client-credentials` is documented and has no fixture.** The
  [SPEC-RULES § OAuth](./SPEC-RULES.md#oauth-client-credentials) section documents the pairing; every
  `read-only-kit` fixture uses `bearer`, `basic`, plain headers or no credential, and the one fixture declaring
  `client-credentials` is `hand-rolled`. The single check on the combination is the standalone
  KIT-import ordering case in `test/emit/emitted-typecheck/standalone-lint.test.ts`, and that case is a
  `biome check`, not a compile.
- **`read-only-kit` × standalone is byte-compared nowhere in this repository.** Both byte
  comparisons inside `bun test` miss it by construction: `listWriteFixtures`
  (`src/golden/snapshots.ts`) selects snapshot fixtures on `effect !== "read"` and no
  `read-only-kit` fixture has a write tool, while `test/derive/round-trip.test.ts` runs at the
  servers target. Measured rather than reasoned (before the re-target) — a plain `TS2322` emitted
  into that file passed the entire suite with zero failures, including the real `biome check`, because
  an exported const is read by definition and Biome has no type information.
  `standalone-acceptance` catches it, in `acceptance.yml`, which is outside the merge gate.
- **The target's `audit:tool-names` silently skips one-line `<ID>_TOOL_NAMES` lists.** It prints no
  list of what it checked and skips some shapes, so its PASS alone cannot show
  that a generated connector was checked. `bun run acceptance` checks each generated connector's names
  constant against what it registers itself, which is why that check exists; it is a workaround in
  this repository for a gap in another one.
- **`--from-connector` reads this generator's own output, not live connectors.** It parses the
  `server.ts` bootstrap, `tools.ts` and the write-safety fields in the forms the generator emits. A
  live nimbus-mcp-servers connector written in other forms gets a blocker report. Widening the bar
  means new recognizers for the forms the live connectors use, each held to the case 1 / case 2 rule
  in [GLOSSARY.md](./GLOSSARY.md#reach-and-derivation).

  **Measured by hand, against nimbus-mcp-servers at `24ae1f0` on 2026-12-08: 0 of 100 derive
  without a blocker.** By the first blocker each reports: a fetch through
  `shared/env-json-api.ts` (36), a register-function signature (10), a missing `tools.ts` (9), a
  consent import (9), the bootstrap (7), an import from `shared/cli-json-kit.ts` (7), a missing
  `<ID>_TOOL_NAMES` (5), and a tail of other shared or local modules. A blocker is the *first* one
  only, so clearing one reveals the next rather than deriving the connector.

  **The env-json-api count did not move when the generator began writing that module's JSON client
  (0.17.0).** Re-measured on the same tree afterwards: 0 of 100, the same histogram. 35 of the 36 also
  import its env accessors — `envAuthHeaders` (27), `requiredEnv` (14), `requiredBaseUrl` or
  `optionalBaseUrl` (12), `optionalEnv` (3) — which the generator did not write, and the import
  is refused whole. Since 0.18.0 it writes `requiredEnv` and `optionalEnv` (as a binding's read
  inside its accessor; see `docs/SPEC-RULES.md`'s *The servers target's fetch helpers*), and
  `envAuthHeaders` inline in the client's config, not yet the base-URL readers (`requiredBaseUrl`
  strips every trailing slash and refuses credentials in the URL, a behaviour change rather than a
  spelling).

  **Re-measured 2026-12-11, same tree `24ae1f0`, generator 0.20.1: 1 of 100 derives without a
  blocker** — `newrelic`, whose one env-json-api import (`createJsonGetter`, `envAuthHeaders`) is now names the
  generator writes. Since the
  tree did not move, every change below is the generator's. By first blocker: `shared/env-json-api.ts`
  20 (from 36), a register-function signature 10, `shared/mcp-search-tool.ts` 9 (surfaced from
  behind env-json-api), a missing `tools.ts` 9, a consent import 9, the bootstrap 7,
  `shared/cli-json-kit.ts` 7, a missing `<ID>_TOOL_NAMES` 5, and a tail of one to three each. Of
  the 20 still stopped at env-json-api, 10 import a base-URL reader (`requiredBaseUrl` 8,
  `optionalBaseUrl` 2), the behaviour change named above. **What it does not support:** choosing a
  Stage E feature by these counts. A first blocker hides the rest — 54 of the 99 report three or
  more distinct blocker labels — so clearing any one bucket moves connectors to their next blocker,
  not to deriving.

  **Two bootstrap forms are read as case 2**, the divergence recorded here as the rule requires: a
  block-bodied read-only callback holding only the register call, `(reg) => { registerX(reg); }`,
  and a renamed server binding, `const { server: mcp, start } = …` passed to the register call. Each
  recovers the same id, register function and entry as the emitted form, which
  `test/derive/bootstrap.test.ts` asserts, and re-emitting writes the emitted form. Before they were
  read, 64 of the 100 stopped on the bootstrap (measured at `413f9b7`).

**`--from-connector`'s report shape.**

- **`--partial` prints less than the report it replaces.** `partialResult`
  (`src/derive/from-connector.ts`) keeps only each blocker's `kind`; `renderBlockers`, the exit-1
  report `--partial` stands in for, prints the `kind`, the source line **and** the detail.
  `docs/USAGE.md` calls the flag "a draft to work from," which is true of the one thing it reliably
  carries — the `$partial` marker key `ConnectorSpecSchema`'s `z.strictObject` refuses by
  construction, so the draft cannot reach `generate()` until a human deletes it — but the exit-0
  draft is strictly less informative than the exit-1 report it replaces. The mechanism is sound;
  the label overstates what ships with it. The one exception is a `--standalone` write connector,
  whose draft carries the derived tools, `TODO:` placeholders in the write-safety fields and a note
  naming each of them.

**What `--from-openapi` cannot fill.**

The mechanical majority of a spec is in the document — endpoints, methods, arguments, request
bodies, the base URL, the network host, the auth mode — and the reader takes all of it. What is
left is not remaining work on this side: it is the part of a connector that encodes *Nimbus*
conventions rather than API facts, and no document states it. The output is a **starting point a
human edits**, and the `TODO:` markers are how it says so.

- **The connector's own identity and shape are placeholders.** `style`, `syncInterval`,
  `minNimbusVersion`, `displayName`, `serviceLabel`, the connector `description`, and a tool
  description for an operation carrying no `summary`. Each prose one carries a `TODO:` marker;
  `style` is an enum and `syncInterval` a positive integer, so neither can hold prose and both
  carry a value that parses and is obviously provisional instead. They live in one `PLACEHOLDER`
  const (`src/openapi/spec/assemble.ts`) so the set is readable at a glance rather than scattered.
- **`effect` is never guessed from the HTTP method.** It is left unset on every operation — which
  means `"read"`, so the manifest asks for no confirmation — and each non-GET carries a note asking
  for it. The corpus does not support deriving human-in-the-loop confirmation from the verb, and a
  wrong default here is worse than an absent one, because it is the one field whose error ships a
  mutating tool that runs unconfirmed.
- **Search tools do not come from a document.** `impl: "search"`, `filter`, `rows` and `maxLimit`
  describe how a connector presents results to an agent; an OpenAPI operation describes a request.
  Every mapped operation becomes a plain tool.
- **Tool names are `operationId`s verbatim, and that collides with the Gateway wiring's one
  convention.** `mapOperation` (`src/openapi/operation/map-operation.ts`) sets `name: op.operationId`, while
  `emitWiring`'s `findListTool` (`src/emit/wiring.ts`) selects the tool whose name
  `endsWith("_list")` and **throws** when none does — the same corpus convention `src/questionnaire.ts`
  defaults a hand-authored tool name to, as `${name}_list`. So a document declaring
  `operationId: listWidgets` produces a spec `--gateway-wiring` **refuses outright**, not one that
  merely wires the wrong tool. Rename the tool before wiring it.
- **A refusal names its operation by method and path, not by `operationId`.** `mapOperation` builds
  its refusal context as `` where: `${op.method} ${op.path}` ``, and every refusal routes through
  the one `refuse()` sink, so selecting `--op listWidgets` produces refusals headed `GET /widgets`.
  Correct, and worth knowing before reading the output.
- **An exclusive bound is widened to an inclusive one, with a note.** `exclusiveMinimum` /
  `exclusiveMaximum` have no counterpart in the spec language, so they become `min` / `max` and the
  note records the widening. This is the one knowing divergence in the whole path — the tool will
  accept a value the API rejects — and the note is the entirety of its honesty.
- **Everything else it cannot express is refused by name**, per document and per operation: a
  header or cookie parameter, an `array` or `object` argument, `oneOf`/`anyOf`/`allOf`, a body that
  is not flat `application/json`, an absent or ambiguous `servers` entry, a security scheme with no
  env auth mode. The [README](../README.md#what-an-openapi-document-can-and-cannot-supply) carries
  the full vocabulary; what belongs here is the rule behind it. **An operation maps completely or
  not at all** — a tool missing the one parameter that could not be expressed is a connector that
  compiles, passes every gate, and sends the wrong request.

**The published JSON Schema.**

- **It cannot express the refinements, so it accepts specs the generator rejects.**
  `schema/connector-spec.schema.json` is generated from `ConnectorSpecSchema` and byte-compared
  against a fresh build by `test/schema.test.ts`, so it cannot drift from the *shape* of the spec
  language. The rules that are not shape have no JSON Schema expression and are simply absent from
  the document: cross-field requirements, `RESERVED_IDENTIFIERS`, style-specific constraints, and
  the string-safety refinements that stop a spec value becoming executable code in the generated
  package. An editor therefore reports green on a spec the CLI refuses — a false green in the
  direction this repository normally removes, kept because the alternative is not publishing a
  schema at all. It is a property of the format rather than unfinished work: completion and
  structural checking are what it buys, and `bun src/cli.ts --spec <path> --dry-run` is what says a
  spec is actually accepted.
  [SPEC-RULES § Editor support](./SPEC-RULES.md#editor-support-the-published-json-schema-and-what-it-cannot-check)
  states the same limit beside the editor setup, where somebody wiring it up will meet it.
