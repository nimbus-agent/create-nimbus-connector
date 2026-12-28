# Shipped stages F, G and H, and closed limitations

Part of [Roadmap](./ROADMAP.md).

## Stage F — authoring experience `[x]`

**Closed, and each bullet judged on its own.** Two of the four close with a limit stated on the
bullet rather than silently, because in both cases the gap is permanent and no further work here
removes it: an OpenAPI document does not carry Nimbus's conventions, and JSON Schema cannot
express a cross-field refinement. A limit that cannot be closed is a limitation, not an unfinished
task — `[~]` is for work that is genuinely half-done, which is why [Stage E](./ROADMAP-STAGE-E.md)
still carries it and this stage does not.

- [x] **Spec authoring from an OpenAPI document.** `--from-openapi` reads an OpenAPI 3 document
      (JSON or YAML, `$ref`s resolved), `--list-operations` prints what it found, and each `--op`
      selects an operation to become a tool. It fills what the document actually states —
      endpoints, methods, arguments, request bodies, base URL, network permission, auth mode — and
      **refuses by name** every construct the spec language cannot express, since an operation maps
      completely or not at all. What it cannot fill is the part of a connector that encodes *Nimbus*
      conventions rather than API facts, and that part is placeholders and notes, not omissions. See
      [What `--from-openapi` cannot fill](./ROADMAP-LIMITATIONS.md) for the constructs, and the
      [README](../README.md#what-an-openapi-document-can-and-cannot-supply) for the full refusal
      vocabulary.
- [x] **`--from-connector`**, deriving a starting spec from an existing connector directory, to
      make regeneration coverage measurable in bulk rather than one hand-written fixture at a
      time. Shipped, with `--partial` for a draft from a module that blocks; the since-retired
      `bun run reach` was the bulk half, running the same deriver over a whole checkout. See
      [Known limitations](./ROADMAP-LIMITATIONS.md) for what its report does and does not carry.
- [x] **Better validation errors**, pointing at the JSON path rather than naming the field. Every
      `parseSpec` issue now renders as `tools[0].args.limit.max: <why> (received "ten")` — the whole
      path with bracketed indices, and the value that was actually there. `validateSpec`'s
      whole-spec rules still locate by name — `Tool "widgets_list" path references "${arg.id}", but
      declares no arg named "id"` — and that is deliberate: an identifier collision or a dangling
      reference is a relation between two places, so a single path would name only one end of it.
- [x] A JSON Schema for `ConnectorSpec`, published so editors can complete and validate a spec
      file — **structurally**, which is as far as the format reaches.
      `schema/connector-spec.schema.json` is generated from `ConnectorSpecSchema` itself and
      byte-compared against a fresh build on every test run, so it cannot drift from the language it
      describes. It does **not** carry the refinements, and therefore accepts specs the generator
      rejects. Closed with that limit stated rather than left open, because nothing on this side
      closes it — see [Known limitations](./ROADMAP-LIMITATIONS.md).

## Stage G — consolidation `[x]`

**Closed 2026-12-11 by deciding its endpoint, not by retiring the other scaffolder.** The stage was
"retire `@nimbus-dev/create-connector`", gated on four preconditions. Two are met and two settled
the question the other way, so the endpoint is now the division of labour in
[Consolidation](./ROADMAP.md#consolidation): this tool generates TypeScript connectors, the SDK's scaffolder
keeps `npm create` and Python, and each links to the other (both directions since nimbus-sdk #134).

- **Precondition 1, the handshake — met.** A spec may declare `contractVersions`, and a declaring
  `--standalone` package handshakes before it serves MCP; `standalone-acceptance` plays the
  gateway's side against the `zzhandshake` fixture. The servers target needs no handshake, because
  the gateway never performs one with a bundled connector (see
  [Known limitations](./ROADMAP-LIMITATIONS.md)). It became buildable when the gateway began handshaking
  with a declaring extension, Nimbus `ed77e875f` (#2351); before that a waiting connector would
  have hung.
- **Precondition 4, the `permissions` shape — met.** RFC-0024 shipped in `@nimbus-dev/sdk` 3.1.0,
  and `standalone-acceptance --registry` runs every generated manifest through the published
  `validateManifest`. `RFC0024_FIRST_RELEASE` in `scripts/_lib/handshake-peer.ts` is `3.1.0`.
- **Precondition 2, Python — settled: stays with the SDK.** This generator would emit Python with
  no corpus to check it against and no formatter to hold it to; the SDK's template does it better.
- **Precondition 3, `npm create` — settled: stays with the SDK.** The entry point is the SDK's
  published Node package; this tool is Bun-only, and a shim would make `npm create` require Bun.

`[x]` rather than `[x]`-with-a-limit: nothing is left open here. Retiring the SDK's scaffolder is
no longer a goal, so its absence is not a gap. [CONSOLIDATION.md](./CONSOLIDATION.md) has each
precondition in full, with the commit and date it was checked against.

## Stage H — re-target nimbus-mcp-servers `[x]`

**Shipped 2026-12-04, as a breaking change.** Nimbus deleted `packages/mcp-connectors/` on 2026-08-27
and its connectors live in [`nimbus-mcp-servers`](https://github.com/nimbus-agent/nimbus-mcp-servers)
as `connectors/<id>/`. The generator's default target followed.

- [x] **The default target is `servers`.** It writes `connectors/<id>/`: a `src/server.ts` bootstrap
      (`createConnectorServer`, or `runReadOnlyMcpConnector` for `read-only-kit`), a `src/tools.ts`
      (`register<Title>Tools`, `<ID>_TOOL_NAMES`), `../../../shared/*` imports, a tsconfig extending
      `../../tsconfig.base.json`, and `private: true`. `--standalone` is unchanged.
- [x] **Write safety is declared in the spec.** `writeScope.kinds` on the connector; `mutates`,
      `recoverable` (no default), `scopeTarget { kind, arg }` and, only when not recoverable,
      `preState { path }` on each write tool. Write tools register through
      `createWriteToolRegistrar` (rest-kit: `makeRestWriteToolRegistrar`). `--from-openapi` writes
      `TODO:` placeholders that fail validation until filled in. A `scopeTarget.arg` must be required,
      or optional with a string default.
- [x] **Inside a checkout the CLI finds the root, writes there and registers the export.** The root is
      found by walking up from `--out-dir` or the current directory; the root `package.json`
      `exports` key is added and the dependency ranges are read from it (a missing range prints a
      note and uses pinned defaults). It **prints every edit the checkout still needs** as exact
      replace/with text — the connector count, the `docs/standalone-launcher.md` counts, and for a
      write connector the `WRITES` entry and import — and never makes them. `--force` governs
      replacement; an unreadable root `package.json` refuses the run.
- [x] **`--gateway-wiring` and `wiring:conformance` recognise a Nimbus checkout by the gateway
      marker** (`packages/gateway/src/connectors` plus `packages/gateway/package.json`), not the
      deleted `packages/mcp-connectors/shared/mcp-tool-kit.ts`.
- [x] **`--from-connector` reads `server.ts` and `tools.ts` and the write-safety fields.** Its bar is
      this generator's own output; a live connector written in forms the generator never emits gets
      a blocker report: **1 of 100** live connectors derives without one —
      [Known limitations](./ROADMAP-LIMITATIONS.md) has the dated measurement and what stops them.
- [x] **Validation.** `validate` refuses an env accessor nothing calls, and an import is emitted as
      `import type` when every imported name is a type.
- [x] **Gates.** The byte gates are retired — `diff:golden`, `reach`, `reach:baseline`,
      `fixtures/expectations.json` and `fixtures/reach-baseline.json` are deleted. New:
      `bun run acceptance --servers-root <checkout>` copies the checkout, generates every fixture into
      it with the CLI from the copy's cwd, applies exactly the printed edits (refusing any other edit
      or shape), runs the target's own `check` steps one by one with `--frozen-lockfile`, runs its
      own `<ID>_TOOL_NAMES` check, and verifies the source checkout was untouched.
      `bun run preflight` takes `--nimbus-root` and `--servers-root`; each root gate SKIPs by name
      without its root.

**What an existing user must change.** The default output path and layout moved, so a command that
used to write `packages/mcp-connectors/<name>/` now writes `connectors/<name>/`, and a spec with a
write tool no longer parses until it carries `writeScope` and each tool's `mutates`,
`recoverable` and `scopeTarget` (and `preState` when not recoverable). A pre-move Nimbus checkout is
no longer a valid root for anything. The [changelog](../CHANGELOG.md) has the full list.

**Known limits of the re-target** are under [Known limitations](./ROADMAP-LIMITATIONS.md), *What the
re-target did not close*.

## Limitations that were closed

These stood under [Known limitations](./ROADMAP-LIMITATIONS.md) until they were fixed.

- **Closed 2026-12-07: hoisted argument locals are checked per tool.** `src/validate.ts` used to
  claim every tool's hoisted locals into one connector-wide map, though `renderHoists` declares
  each inside its own tool's handler, so two tools sharing a defaulted arg name were refused for a
  collision that could not happen. Each tool's hoists are now checked against a copy of the module
  scope (every module-scope name and filter export, claimed first), so a hoist still cannot shadow
  a module-scope name or another hoist of the same tool. `google-meet`'s `"local":
  "searchPageSize"` workaround is gone, and `acceptance` passes with both tools hoisting `pageSize`.
- **Closed 2026-12-07: a missing or unreadable input refuses under `--partial` too, and says so.**
  `--partial` downgrades every other blocker to a draft because the draft carries what was
  recovered; with `src/server.ts`, `src/tools.ts` or the manifest absent nothing was, so it exits 1
  with the report. That was always the behaviour — what changed is that it is now chosen, pinned by
  a test and stated in `docs/USAGE.md`. A path that exists but cannot be read (a directory where the
  file should be, or no permission) no longer throws raw: it is an `unreadable-file:<path>` blocker
  in the same report, the optional `src/search-filter.ts` included.
- **[x] The corpus left the monorepo, and every gate here read the layout it left behind.** Closed
  by [Stage H](#stage-h--re-target-nimbus-mcp-servers-x). On 2026-08-27 Nimbus deleted
  `packages/mcp-connectors/` (commit `2118cdd4`, #1347) and its connectors moved to
  [`nimbus-mcp-servers`](https://github.com/nimbus-agent/nimbus-mcp-servers); this repository did not
  follow until Stage H, so for three months the default target emitted the deleted layout and every
  root-taking gate refused a current checkout by name. Read 2026-10-03 at `nimbus-mcp-servers`
  `3d0c7818`, the layout that had to be followed was `connectors/<name>/` importing
  `../../../shared/*`, **85 of the 94** with a `src/tools.ts` beside `src/server.ts`, every
  `package.json` `"private": true` — where all 94 in the pre-move tree declared `"private": false`.
  Stage H followed it by emitting that layout and replacing the byte gates, not by changing a path.
- **[x] The byte gates themselves.** `diff:golden` and `reach --baseline` compared output with a
  tree that no longer exists, and `fixtures/expectations.json` / `fixtures/reach-baseline.json` were
  the two expected values that could be edited to hide a mismatch. All four are deleted; `acceptance`
  asks the target instead. The cost, stated: **nothing now measures how far the deriver gets on a live
  connector** (see *`--from-connector` reads this generator's own output* under
  [Known limitations](./ROADMAP-LIMITATIONS.md)).
