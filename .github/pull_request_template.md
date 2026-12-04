<!--
Conventional Commits drive the release. The PR title becomes the squashed subject:
  fix:  patch    feat:  minor    feat!: / BREAKING CHANGE:  major
  docs: test: chore: refactor: style:  no release
-->

## What and why

<!-- What changes, and what made it necessary. If a corpus measurement motivated it, give the
     number and how you counted — that is the currency this repo trades in. -->

## Gates

CI cannot run the **two** gates that need a checkout of another repository: a Nimbus checkout
(`wiring:conformance`) and a nimbus-mcp-servers checkout (`acceptance`); CONTRIBUTING.md's *The
gates* says which. Run them locally and paste the real output — not a summary, and not copied
from a plan.

`bun run preflight --nimbus-root <path> --servers-root <path>` runs the six boxes below it, in
order, and names any it could not run. Tick that one and paste its verdict, or tick them
individually.

- [ ] `bun run preflight --nimbus-root <path> --servers-root <path>` — and it printed the **fully verified** sentence
- [ ] `bun test`
- [ ] `bunx tsc --noEmit`
- [ ] `bunx biome check src/ test/ scripts/`
- [ ] `bun test --coverage` (the per-file floors; a bare `bun test` does not evaluate them)
- [ ] `bun run wiring:conformance --nimbus-root <path>` (if the wiring skeleton changed)
- [ ] `bun run acceptance --servers-root <path>` (if emission changed) — every fixture generated
      into a copy of the checkout and the target's own `check` green
- [ ] `bun run standalone-acceptance --registry` (if standalone emission changed)
- [ ] `bun run runtime:acceptance --registry` (if auth, bodies or path encoding changed)

<details><summary>Output</summary>

```
```

</details>

If a gate could not run, say which and why. **Do not substitute a weaker gate that passed** —
in particular, a local-checkout `standalone-acceptance` run is not a `--registry` run, and
reporting it as one is a false green.

## Emitted-byte changes

- [ ] This changes the bytes a generated connector contains

If checked: describe the diff an existing user sees when they regenerate, and add it to the
`Unreleased` section of `CHANGELOG.md`. Release-please derives its notes from commit subjects,
which will not mention this.

## Spec compatibility

- [ ] A spec that parsed before still parses

If not — a new reserved identifier, a new refinement — name the field and the fix, and record
it in `CHANGELOG.md`.

## Checklist

- [ ] A new emitter path that changes existing output is deliberate, and `fixtures/snapshots/` and
      `fixtures/snapshots-servers/` were regenerated (`bun run snapshot:update`) rather than
      edited by hand
- [ ] Any new module-scope name the emitter declares is in `RESERVED_IDENTIFIERS`
- [ ] Comments explain *why*, and cite the measurement where there is one
- [ ] No Nimbus (AGPL) source was copied into this repo
