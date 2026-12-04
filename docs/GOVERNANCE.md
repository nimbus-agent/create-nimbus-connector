# Governance

How decisions get made about `create-nimbus-connector`. Deliberately lightweight — this is a
single-package developer tool, not a contract many products depend on. It is a statement of how
the project is run, not a legal document.

Contract-shaped decisions belong upstream: `@nimbus-dev/sdk`'s surface is governed in
[nimbus-sdk](https://github.com/nimbus-agent/nimbus-sdk/blob/main/docs/GOVERNANCE.md), and what a
connector *is* is governed in [Nimbus](https://github.com/nimbus-agent/Nimbus). This repo
governs one question: **what the generator emits, and how we know it is right.**

## Principles

- **The corpus decides.** When a design question has a factual answer in the corpus (measured on the 94 pre-move connectors; a measurement carries its date and tree),
  that answer wins over preference. "27 of 29 manifests write it collapsed" settles a formatting
  debate. Measure before arguing, and record the measurement next to the choice.
- **A gap is documented, never hidden.** Where the generator cannot reproduce something, it says
  so — a stub tool, an entry under [Known limitations](./ROADMAP.md#known-limitations), a
  `PARTIAL_ROUND_TRIP` entry. Weakening a check to make a failure disappear is the one thing that
  is never acceptable.
- **No check that passes while asserting nothing.** A gate must state what it proves. A gate that
  silently skips when its input is missing is worse than no gate, because it reads as coverage.
- **Emitted bytes are a public interface.** Users regenerate connectors. A change to the bytes is
  a change users see, and it belongs in the CHANGELOG even when no commit subject would carry it.
- **Claims are qualified honestly.** If a gate could not run, say so rather than substituting a
  weaker one that passed.

## Roles

- **Maintainers** — merge rights, releases, and responsibility for the byte-safety invariant.
  Today a small first-party group.
- **Contributors** — anyone opening a PR. See [CONTRIBUTING.md](../CONTRIBUTING.md).

## Decisions

**Ordinary changes** — a new spec field, an emitter fix, a fixture — are decided in the pull
request.

**Stage-shaped changes** — anything that widens what the spec language can express — start by
**measuring the corpus**, before any code. Four stages have gone through this, and it exists
because the alternative is expensive: discovering the corpus does not look the way you assumed,
halfway through an emitter.

State in the PR what you counted and how, what you decided, and what you decided *against*.
Then put the durable half where it will still be read: a gap the generator cannot close goes
under [Known limitations](./ROADMAP.md#known-limitations), a measured-and-rejected proposal
under [Considered and declined](./ROADMAP.md#considered-and-declined), and a measurement that
justifies a default goes in [SPEC-RULES.md](./SPEC-RULES.md) beside the field it justifies.

Earlier stages produced long standalone design documents. **All of them have been retired** into
the pages above — reasoning that lives only in a dated document nobody opens again is reasoning
that gets re-litigated. The rule that leaves is: a design document is the right artifact while a
stage is being built and the wrong one afterwards, so the durable half moves to a page that stays
and the document goes to git history. [docs/README.md](./README.md)'s *Where the reasoning lives*
records where each kind of thing went.

**Changes that move emitted bytes** need explicit justification in the PR, a regenerated snapshot
tree you have read (`bun run snapshot:update`) and, when emission changed, a `bun run acceptance`
run against a nimbus-mcp-servers checkout.

**Direction** — [ROADMAP.md](./ROADMAP.md). Its consolidation section states an intent to
absorb `@nimbus-dev/create-connector`; that is a direction with stated conditions, not a
deprecation. Changing it is a maintainer decision made in the open.

## Reviews

Every PR gets a human review. Automated review (CodeRabbit, Sonar, CodeQL) runs alongside and
is advisory: a finding is verified against the code before it is implemented or dismissed, and
the reasoning is recorded in the thread. Neither a bot's approval nor its objection decides
anything on its own.

## Keeping the unattended checks running

This repository is built to sit quiet for long stretches. Two of its checks are the ones that
matter most in exactly that state, and both are the kind that stop running without turning
anything red. **A maintainer who checks in twice a year should read this section first.**

**The two scheduled workflows are auto-disabled after 60 days of repository inactivity.** That
is a GitHub platform behaviour, not a setting in this repository, and it applies to
`acceptance.yml`'s daily `--registry` run and `codeql.yml`'s weekly scan. Those two are
precisely the unattended safety nets: the daily acceptance run exists because the published
`@nimbus-dev/sdk` can change without a single commit here, and the weekly CodeQL run exists so a
newly published query finds existing code rather than waiting for someone to touch it. Nothing
keeps that window open on its own. Dependabot's weekly branch pushes once did, incidentally, and
Dependabot is retired, so the only activity left is a maintainer's — the periodic
dependency-update pull requests among it. The protection therefore lapses exactly when the
repository is quiet, the case it was for.

GitHub emails the repository admins before disabling them, so the instruction is short and it is
the whole of the mitigation: **re-enable them, and do not read a green Actions tab as proof they
ran.** A disabled schedule shows no failure. Check the workflow's last run date, not its last
result. A keep-alive workflow was considered and declined — it would manufacture activity to
defeat a mechanism whose purpose is to detect its absence, which is the same shape as a gate
that passes while asserting nothing.

**The `sonar` workflow can go red for a reason no commit fixes.** SonarCloud's quality gate
includes `new_security_hotspots_reviewed`, which is satisfied by a human reviewing the hotspot
in the SonarCloud UI and recording a verdict — not by changing code. A red `sonar` check is
therefore not automatically a defect in the pull request. Read the finding first: if it is an
unreviewed hotspot, review it there and say so in the thread, the same way any other advisory
finding is verified before being implemented or dismissed.

## Compatibility

Pre-1.0, so the version number does not carry the usual semver promise. In practice:

- **Spec compatibility** is taken seriously — a spec that parsed under a published version
  should keep parsing. Where that has broken (a newly reserved identifier), it is called out in
  the CHANGELOG with the fix.
- **Emitted-byte compatibility** is not promised, because tracking the corpus is the point. It
  is always *disclosed*.
- **Internal modules** carry no compatibility promise. The CLI and the spec format are the
  interface.

## Licensing

MIT, and it stays MIT. **No AGPL source may be copied into this repository** — see
[GLOSSARY.md](./GLOSSARY.md#the-four-repos). This is a hard constraint that shapes the test
strategy, and any change that would vendor Nimbus source is rejected on that ground alone.
