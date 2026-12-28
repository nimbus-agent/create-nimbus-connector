---
name: cnc-deriver
description: >
  The spec deriver — `src/derive/`, the inverse of the emitters, and
  `--from-connector`. The totality rule, guarded AST accessors, byte-range
  claims, the two-list frame contract, the bar it is held to (this generator's
  own output) and why live nimbus-mcp-servers connectors hit a blocker report.
  Use when writing or changing anything under `src/derive/`, adding a
  recognizer, reading a blocker report, or asking why a connector is blocked /
  why a fixture must appear in `test/derive/round-trip.test.ts`.
---

# The deriver

`src/derive/` turns connector source back into a spec: `src/emit/` turns a spec into source,
the deriver reads it back, and the round trip (`test/derive/round-trip.test.ts`) is the proof the
two agree. It ships, and `--from-connector <dir>` is the same code pointed at a user's directory.

**The bar is this generator's own output.** The deriver reads the `server.ts` bootstrap plus
`tools.ts` that the servers target emits, and the write-safety fields (`writeScope`, `mutates`,
`recoverable`, `scopeTarget`, `preState`). A live nimbus-mcp-servers connector written in forms
the generator never emits gets a blocker report, not an approximation. Measured against
nimbus-mcp-servers at `24ae1f0` (2026-12-11): **1 of 100** live connectors derives without a blocker;
`docs/ROADMAP-LIMITATIONS.md`'s *Known limitations* has what stops them, and the two bootstrap forms read as
case 2. That is the measurement, not a shortcoming of it: the byte-comparison corpus gates (`diff:golden` and the
`reach` tier harness) that once told "how far the deriver gets on the real corpus" are retired,
and the deriver is held to emit -> derive -> re-emit equality instead. `docs/ROADMAP-LIMITATIONS.md`'s
*Known limitations* has what widening the bar would take.

## Layout

```
src/derive/
  ast.ts        the Babel boundary — parseModule, the AstNode type
  read.ts       THE ONLY place (with read/) that reads a node's fields
  claims.ts     byte-range claims and containment coverage
  blockers.ts   an unclaimed statement -> a blocker label
  manifest.ts   nimbus.extension.json -> spec fields
  search-filter.ts  src/search-filter.ts -> filter entries, its own totality rule
  index.ts      deriveSpec(files) -> Derivation
  from-connector.ts  a connector DIRECTORY -> a spec, or named blockers (--from-connector)
  server/       one recognizer module per src/emit/server/ module:
                args, body, bootstrap, cli, consent, env, fetch-helper, index, path-template,
                query, search, tools-hand, tools-rest
                ...plus four with NO emitter counterpart: frame, hoists,
                conditional-path (the inverse of tools-hand's guard ladder, not
                a module mirror) and kit-imports (the shared-kit import names
                held to the derived spec)
test/derive/*.test.ts          a test file per deriver module, plus the round trip
```

**A recognizer may import `src/spec.ts`; it may never import `src/emit/`.** `server/body.ts`
takes `parsePathTemplate` from `src/spec.ts` so its reconstruction of `renderBodyExpr`'s default
body uses the same path parser the emitter does — a private copy that under-parses leaves an arg
in the default set and produces a spurious explicit `body` that is byte-identical and invisible
to every gate, while one that over-parses throws. Sharing removes the only direction nothing can
see. That argument covers the spec language's **parsers** and nothing else: importing the
emitter's **renderer** would let a renderer bug agree with itself, which is the opposite trade.

**The deriver lives under `src/derive/`, and ships.** `package.json`'s `files` is
`["src", "schema", "README.md"]`, so it reaches npm — which is the point: `--from-connector` is
the same code pointed at a user's directory rather than at the corpus. `@babel/parser` is an
`optionalDependency`, following `@biomejs/js-api`, and `src/derive/ast.ts` imports it dynamically
so a consumer without it loses `--from-connector` and nothing else.

It lived under `scripts/` until the flag existed, because shipping unreachable code and an
unresolvable import in every tarball would have been the wrong trade. That reasoning expired when
the code stopped being unreachable.

## The invariants

### The totality rule, and no escape hatch

After every matcher runs, every top-level and function-body statement in `src/tools.ts` (standalone:
`src/server.ts`) must be
covered by a claim. **An unclaimed statement fails the connector.** There is no
ignore-the-rest path and there will not be one.

This is the whole difference between this harness and the hand counts that produced 12, then 7,
then 9: a scrape is silent about what it does not recognize, and silence reads as absence. The
number this prints is deliberately *lower* than a scrape would report. A connector using a
construct the spec language declines to support **is** blocked, and
that is the measurement, not a shortcoming of it.

**Blockers are discovered, not enumerated.** An unclaimed statement's `kind` is a normalized
descriptor of its syntactic head (`import-from:./tools.ts`, `call:makeQueryFilter`,
`frame:no-registrar`), and a blocker report is those strings. Never add a category
list; a shape nobody has named appears as its own bucket.

### `AstNode` has no index signature — that is the enforcement

`ast.ts`'s `AstNode` carries only `type`, `start`, `end` and `loc`. **Every other field read goes
through a guarded accessor in `read.ts`**, and `bunx tsc --noEmit` is what enforces it: with an
index signature, `node["computed"]` typechecks for any key and yields `undefined`, and whether
that `undefined` rejects or matches depends on which side of a comparison it lands on. Eight
defects across five files were instances of that one shape — a matcher that validates part of a
construct and claims the whole of it.

The totality rule cannot catch that class. It detects statements nobody claimed; it is blind to
statements claimed **wrongly**. So the guard sits where the value is obtained.

- **Reaching a node field with no accessor means adding an accessor under `read/`**, never
  casting at the call site.
- Accessors return `undefined` rather than throwing, so rejecting stays the cheap default.
- There is deliberately **no generic `getChildren`**: an untyped child list strips which *slot*
  a node came from, and the slot is what the guards depend on.
- One confined exception exists on purpose: `server/fetch-helper/tree-search.ts`'s `walk`/`find`
  recurse over `Object.entries()` to locate a `fetch()` call anywhere in a body. Neither is
  re-exported by `server/fetch-helper.ts`. `tsc` cannot enforce that confinement, so it holds by review.

### Claims are byte ranges; coverage is containment

Both are required, not incidental. A matcher may claim **several statements at once**, because
the emitter writes multi-statement constructs — hoisted argument consts, the query branch's
`new URL` trio, the client-credentials `token`/`cachedToken`/`tokenExpiresAt` bindings. And a
statement is covered when its range lies *inside* a claimed range, so nested statements need no
separate claim.

Containment is also the hazard the frame contract below exists to contain.

### The two-list frame contract

`Frame` hands downstream **two** statement lists, and they are not interchangeable:

- `toolStatements` — what the tool recognizers scan.
- `verifyStatements` — what the totality rule walks.

They differ for `read-only-kit` only. That style nests its registrations inside a container, so
*claiming* that container would cover every registration transitively: the totality rule would
find nothing unclaimed and a connector whose tools were never recognized would derive
successfully — a false `emits` produced by the very mechanism the rule exists to remove.

`recognizeReadOnlyFrame` reads **two entry shapes**, and the rule is the same for both:

- the inline wrapper, `await runReadOnlyMcpConnector("nimbus-x", (reg) => { ... })` — what this
  generator emits;
- the **named registrar**, an exported `register<X>Tools(reg: ZodToolRegistrar)` declaration
  passed by bare reference from an exported `startConnector()` — what ten pre-move corpus connectors
  wrote, and a case-2 shape the emitter never produces.

Either way the branch removes **exactly one** statement — the container — from
`verifyStatements`, splices its body in, and **never claims the container**. It is still fully
verified (for the wrapper: the await, the callee, arity 2, the `"nimbus-<name>"` literal, a
single-parameter `(reg) =>` block arrow, not async; for the named form the equivalent pins in
`namedReadOnlyStarter` / `namedRegistrarBody`); it is simply never granted coverage.

**If you add a frame style that nests registrations, it inherits this rule.**

### One recognizer module per emitter module

`src/derive/server/*` mirrors `src/emit/server/*`. A recognizer reads what its
counterpart writes, and the round-trip test is what keeps the pair honest — including the
places where the two must agree on a literal the other side chose (`tools-rest.ts` mirrors the
emitter's parameter name `parsed`, `tools-hand.ts` mirrors `p`). The mirror is not one-to-one in
both directions: `frame.ts`, `hoists.ts`, `conditional-path.ts` and `kit-imports.ts` model
constructs no single emitter module owns, so they have no counterpart — the four the *Layout*
block above lists, and `test/derive-server-mirror.test.ts` derives the set rather than trusting
either list.

Match only what the emitter can actually produce. Widening a matcher to accept a shape the
emitter never writes only widens what gets claimed — see the deliberate leading slash in
`RUN_READ_ONLY_SUFFIX`, and `isFrameImport` deliberately *not* matching it.

### `deriveSpec` returns a raw object, not a `ConnectorSpec`

`Derivation` is
`{ ok: true; spec: Record<string, unknown>; $effectAmbiguity?: string[]; $titleUnconfirmed?: string } | { ok: false; blockers: Blocker[] }`.
Both `$` keys are siblings of `spec`, never inside it, because `ConnectorSpecSchema` is strict;
`deriveFromDirectory` turns each into a stderr note.
Validation is a **boundary the caller crosses**, not something the deriver does: `deriveFromDirectory`
runs `parseSpec` + `validateSpec` after it and reports a failure as a `rejected-by-validate`
blocker, so a derived spec that trips `RESERVED_IDENTIFIERS` is *reported* rather than thrown.
Returning a `ConnectorSpec` would put `parseSpec` inside the deriver and turn that report into an
exception.

### Every fixture appears in exactly one of `ROUND_TRIP` / `PARTIAL_ROUND_TRIP`

`test/derive/round-trip.test.ts` holds both lists, and its `accounts for every fixture in
fixtures/` test fails when a fixture is in none or in more than one. `PARTIAL_ROUND_TRIP` records
the FILES a fixture that does derive still fails to reproduce (and why), so the gap is on screen on
every run rather than implied by absence. A `PARTIAL_ROUND_TRIP` file is asserted to actually
differ, so an entry that closes fails loudly instead of silently weakening the check. There is no
`BLOCKED` list: every fixture derives. If one is ever added on purpose, pin
`derivation.blockers`' kinds equal, in order, measured by running `deriveSpec` and never inferred.

**Adding a fixture means adding it to one of those lists.**

### `--from-connector` reads `server.ts` and `tools.ts`

`deriveFromDirectory` (`src/derive/from-connector.ts`) parses `src/server.ts` once, decides the
target from it (`targetOf`) and hands the same parse to `deriveSpec`. On the servers target it
requires `src/tools.ts` and reports `missing-file:src/tools.ts` without it. It also reads
`README.md`, when present, for one thing: the `# <title> Connector` heading. Every title recognizer
recovers `title` from an identifier, which strips spaces and punctuation, so `withReadmeTitle`
(`src/derive/index.ts`) adopts the heading when it is the same title up to that stripping, and
otherwise reports `$titleUnconfirmed`.

## Before you claim a deriver change works

```bash
bun test test/derive/       # per-module + round trip
bunx tsc --noEmit           # the read.ts guard is a TYPE rule
```

Then run `--from-connector` on something this generator just emitted and confirm the spec it
prints regenerates the same bytes. See the `cnc-preflight` skill for the rest of the gate order.
