/**
 * Release guard — every fact this repo is forced to state twice must state it the same way.
 *
 * Publishing spans four files that GitHub and release-please give us no way to keep in
 * sync: `package.json`, `.release-please-manifest.json`, `release-please-config.json` and
 * `.github/workflows/release.yml`. Each duplicated value below is one fact written in two
 * places because there is no single place to write it, and each one fails *silently* when
 * it drifts — the release goes green and ships the wrong thing, or skips the publish and
 * says nothing. So the relationships are asserted here, at every commit, and drift fails
 * on the PR that introduces it rather than on the release that suffers from it.
 *
 * npm cannot unpublish after 72 hours. That is the whole reason this file exists at the
 * *test* layer instead of as a step inside the release job.
 *
 * The one thing that CANNOT live here is the changelog gate. CHANGELOG.md's Unreleased
 * section is *supposed* to hold notes for most of a release cycle, so a test asserting it
 * is empty would fail every pull request between writing a note and cutting the release.
 * The emptiness check therefore has to run only on the release commit — a step inside
 * release.yml — and what this file guards is that the step still exists and still runs
 * before the publish. Its LOGIC is a different question and lives in a different file:
 * scripts/_lib/changelog-gate.ts, exercised by test/scripts/changelog-gate.test.ts. The
 * split matters, because for a while only this half existed and the rule underneath could
 * be deleted outright with every assertion here still passing.
 *
 * Not every describe below is a release fact. This file is also where the repository-wide
 * workflow invariants live, having no other home: one Bun pin everywhere, harden-runner first
 * in every job, every action SHA-pinned, a bounded `timeout-minutes` on every job, a per-ref
 * concurrency group on every workflow with `cancel-in-progress` stated rather than defaulted,
 * the license-boundary gate, the CLA token's narrowing, no checkout in a `pull_request_target`
 * workflow, and the two static-analysis gates that fail open. The ones that can read the workflow
 * DIRECTORY rather than a list of filenames do, so a workflow added later inherits them
 * without anyone remembering to enrol it — which is exactly how the Bun pin came to be
 * checked in only two of the four files that state it.
 *
 * `Bun.YAML.parse` rather than a `yaml` dependency: this project is Bun-only and Bun has
 * shipped a YAML parser since 1.2.21 (present on the pinned 1.3.14). Adding an npm
 * package to read a file would be a strange way to guard a Bun-only project.
 */

import { describe, expect, it } from "bun:test";
import { UNRELEASED_PLACEHOLDER } from "../scripts/_lib/changelog-gate.ts";
import { bunVersion, ci, read, type Step, type Workflow } from "./support/workflows.ts";

const readJson = <T>(path: string): T => JSON.parse(read(path)) as T;

/** Every environment variable name a workflow sets, at any of the three levels. */
const envNames = (w: Workflow): string[] => [
  ...Object.keys(w.env ?? {}),
  ...Object.values(w.jobs).flatMap((job) => [
    ...Object.keys(job.env ?? {}),
    ...(job.steps ?? []).flatMap((step) => Object.keys(step.env ?? {})),
  ]),
];

type PackageJson = {
  name: string;
  version: string;
  repository?: { url?: string };
};

type ReleasePleaseConfig = {
  packages: Record<string, { "release-type"?: string; "package-name"?: string }>;
};

const pkg = readJson<PackageJson>("package.json");
const manifest = readJson<Record<string, string>>(".release-please-manifest.json");
const config = readJson<ReleasePleaseConfig>("release-please-config.json");
const release = Bun.YAML.parse(read(".github/workflows/release.yml")) as Workflow;

/** The manifest key for a single-package repo: release-please's root path. */
const ROOT = ".";

/**
 * The literal CHANGELOG.md's Unreleased section carries when it holds nothing, and the
 * string release.yml's changelog gate grades that section against. Transcribed here rather
 * than imported, so this file grades the other two statements of it instead of agreeing
 * with one of them; all three are asserted below.
 */
const CHANGELOG_PLACEHOLDER = "*Nothing pending.*";

/** The command that gate is. Its rule is scripts/_lib/changelog-gate.ts, tested separately. */
const CHANGELOG_GATE_COMMAND = "bun scripts/check-changelog.ts";

const releaseSteps = (jobId: string): Step[] => release.jobs[jobId]?.steps ?? [];

const stepIndex = (jobId: string, predicate: (step: Step) => boolean): number =>
  releaseSteps(jobId).findIndex(predicate);

/**
 * Does this step's script *invoke* `command`, as opposed to merely mentioning it?
 *
 * Anchored to the start of a line, because these scripts are heavily commented and a
 * substring search does not survive that: the pack-and-execute step explains why it uses
 * `npm pack` rather than `bun pm pack` "because that is the packer `npm publish` will
 * use" — and a naive `run.includes("npm publish")` matched that comment, found the wrong
 * step, and reported the publish as happening before itself. Caught by these very tests.
 *
 * Scans lines rather than building a `RegExp` from `command`. The callers pass literals, so
 * a dynamic pattern was never exploitable here — but constructing a regex from an argument
 * is a security finding on sight (Sonar rated it, correctly, without knowing the inputs),
 * and a plain string comparison expresses the same rule without the question arising.
 */
const invokes = (step: Step, command: string): boolean =>
  (step.run ?? "").split("\n").some((line) => {
    const code = line.replace(/^[ \t]+/, "");
    if (!code.startsWith(command)) return false;
    // Word boundary, so `npm pack` does not match a hypothetical `npm packfoo`.
    const next = code.charAt(command.length);
    return next === "" || !/[\w$]/.test(next);
  });

const publishStep = (): Step | undefined =>
  releaseSteps("publish").find((s) => invokes(s, "npm publish"));

describe("release-please configuration", () => {
  it("tracks the version package.json actually declares", () => {
    // THE load-bearing assertion, and the only one whose failure is invisible until it is
    // too late. release-please computes the next version from the manifest, not from
    // package.json. Hand-editing package.json to 0.2.0 while the manifest still says
    // 0.1.0 makes the next release PR "bump 0.1.0 -> 0.1.1" and rewrite package.json
    // backwards — a version that is lower than the one already on disk, published under
    // a tag that names neither.
    expect(
      manifest[ROOT],
      ".release-please-manifest.json must record the version package.json declares — " +
        "release-please releases from the manifest, so a hand-edited package.json " +
        "version silently desyncs the next release",
    ).toBe(pkg.version);
  });

  it("names the package npm will actually receive", () => {
    // release-please writes changelogs and tag/PR titles from `package-name`. A mismatch
    // is cosmetic on the PR and permanent in the changelog.
    expect(config.packages[ROOT]?.["package-name"]).toBe(pkg.name);
  });

  it("releases the repository root as a node package", () => {
    expect(config.packages[ROOT]?.["release-type"]).toBe("node");
  });

  it("declares exactly one package, at the root", () => {
    // This is what entitles release.yml to read *unprefixed* outputs (`release_created`
    // rather than `<path>--release_created`): release-please-action only emits the bare
    // names for a root component. Move this package into a subdirectory and the outputs
    // silently become undefined — which stringifies to '', never equals 'true', and so
    // skips the publish job without failing anything.
    expect(Object.keys(config.packages)).toEqual([ROOT]);
    expect(Object.keys(manifest)).toEqual([ROOT]);
  });
});

describe("the release workflow", () => {
  it("gates publish on the output the release-please job actually exports", () => {
    // Two halves of one wire, in two jobs. If either name changes alone the publish job
    // is skipped in silence: GitHub does not error on an `if:` that references an output
    // nobody set.
    expect(release.jobs["release-please"]?.outputs?.release_created).toBe(
      "${{ steps.release.outputs.release_created }}",
    );
    expect(release.jobs.publish?.if).toBe("needs.release-please.outputs.release_created == 'true'");
  });

  it("scopes the release-bot token to this repository", () => {
    // The App token is scoped to a repository *by name*. Scoped to the wrong one, the
    // token mints fine and release-please 403s on the push — which reads as a broken App
    // installation rather than a typo. The repository and the package share a name here.
    const step = releaseSteps("release-please").find((s) =>
      s.uses?.startsWith("actions/create-github-app-token@"),
    );
    expect(step?.with?.repositories).toBe(pkg.name);
  });

  it("validates the artifact on the same Bun that CI validates every PR with", () => {
    // The published `bin` is TypeScript run by Bun, so the Bun that proves the tarball
    // works is part of the guarantee. Letting the two workflows drift means the release
    // gate runs on a Bun no PR was ever tested against.
    const pinned = bunVersion(release, "publish");
    expect(pinned, "release.yml's publish job must pin bun-version").toBeDefined();
    expect(pinned).toBe(bunVersion(ci, "check"));
  });

  it("proves the packed tarball runs before it publishes it", () => {
    // Matched on the `run:` body rather than the step name, so a cosmetic rename cannot
    // make this guard go blind to the step being deleted outright.
    const packIndex = stepIndex("publish", (s) => invokes(s, "npm pack"));
    const publishIndex = stepIndex("publish", (s) => invokes(s, "npm publish"));
    expect(
      packIndex,
      "the publish job must pack the tarball and execute the installed bin — `bin` points " +
        'at ./src/cli.ts and `files` is ["src", "schema", "README.md"], so a bad `files` array ' +
        "produces a package that installs and then cannot run, and no test in this repo " +
        "would notice because they all run against the working tree",
    ).toBeGreaterThanOrEqual(0);
    expect(publishIndex).toBeGreaterThanOrEqual(0);
    expect(
      packIndex,
      "the pack-and-execute check must run BEFORE the publish — npm cannot unpublish " +
        "after 72h, so a check that runs afterwards reports damage instead of preventing it",
    ).toBeLessThan(publishIndex);
  });

  it("requires OIDC and a trusted-publishing npm before it publishes", () => {
    const preflightIndex = stepIndex(
      "publish",
      (s) => s.run?.includes("ACTIONS_ID_TOKEN_REQUEST_TOKEN") === true,
    );
    const publishIndex = stepIndex("publish", (s) => invokes(s, "npm publish"));
    expect(preflightIndex).toBeGreaterThanOrEqual(0);
    expect(preflightIndex).toBeLessThan(publishIndex);
  });

  it("publishes with provenance", () => {
    // The entire point of the Node/npm exception in an otherwise Bun-only project.
    // Dropping the flag publishes successfully and unattested, which is exactly the
    // failure that looks like success.
    const step = publishStep();
    expect(step?.run).toContain("--provenance");
    expect(step?.run).toContain("--access public");
  });

  it("refuses to publish while the changelog's Unreleased section still holds notes", () => {
    // CHANGELOG.md's Unreleased section is hand-written, and release-please inserts its
    // generated section BELOW it rather than above — so the notes do not move on their own
    // and the move is manual. It was missed on 0.4.0, 0.5.0 and 0.6.0, each of which shipped
    // with its own notes still filed as unreleased, and nothing in the repository noticed.
    //
    // Matched on what the step RUNS rather than on its name, for the same reason the
    // pack-and-execute assertion is: a rename must not make this guard blind to the step
    // being deleted. `invokes` rather than `includes`, so the sentence in the comment block
    // above the step that names the script cannot satisfy this on its own.
    const gateIndex = stepIndex("publish", (s) => invokes(s, CHANGELOG_GATE_COMMAND));
    const publishIndex = stepIndex("publish", (s) => invokes(s, "npm publish"));
    expect(
      gateIndex,
      `the publish job must run \`${CHANGELOG_GATE_COMMAND}\`, which grades CHANGELOG.md's ` +
        `Unreleased section against its ${CHANGELOG_PLACEHOLDER} placeholder`,
    ).toBeGreaterThanOrEqual(0);
    expect(
      gateIndex,
      "the changelog check must run BEFORE the publish — npm cannot unpublish after 72h, " +
        "so a check that runs afterwards reports a wrong changelog instead of preventing it",
    ).toBeLessThan(publishIndex);
  });

  it("runs the changelog gate before the ten minutes of typecheck, lint, test and pack", () => {
    // Not decoration on the ordering above. The gate needs no `bun install` and costs a
    // second; placed after the long steps it would still prevent the publish, but every
    // release that trips it would burn ten minutes first. That is the difference between a
    // cheap gate and one people start wanting to skip.
    const gateIndex = stepIndex("publish", (s) => invokes(s, CHANGELOG_GATE_COMMAND));
    // `findIndex` returns -1 for a step that is not there, and -1 is less than every real
    // index — so without this, deleting the gate outright would satisfy both orderings below.
    expect(gateIndex, "the changelog gate step must exist to be ordered").toBeGreaterThanOrEqual(0);
    expect(gateIndex).toBeLessThan(stepIndex("publish", (s) => invokes(s, "bun run typecheck")));
    expect(gateIndex).toBeLessThan(stepIndex("publish", (s) => invokes(s, "npm pack")));
  });

  it("checks the changelog against the placeholder that file actually documents", () => {
    // One fact in three files: CHANGELOG.md's convention header names the literal so a reader
    // knows what to leave behind, scripts/_lib/changelog-gate.ts grades against it, and this
    // is an independent transcription of both. Rename it in one place and the gate would
    // grade against a string nothing will ever contain again — a gate that fails every
    // release for the wrong reason, or (if inverted) never fires. The header names the
    // literal on purpose so this assertion holds while notes ARE pending, which is the normal
    // mid-development state and must not fail CI.
    expect(read("CHANGELOG.md")).toContain(CHANGELOG_PLACEHOLDER);
    expect(UNRELEASED_PLACEHOLDER).toBe(CHANGELOG_PLACEHOLDER);
  });

  it("never authenticates with a token", () => {
    // release.yml authenticates solely through npm trusted publishing (GitHub OIDC).
    // A NODE_AUTH_TOKEN here would be a *silent* fallback: if the OIDC binding were
    // ever removed or misconfigured, publishing would keep working via the token and
    // nothing would report that the guarantee had been lost. Failing closed is the
    // entire value of the binding, so the absence of a token is a property worth
    // asserting rather than a thing to remember.
    //
    // The one-time bootstrap publish that claimed the name on npm deliberately DID
    // carry a token — a trusted-publisher binding cannot be configured for a package
    // that does not exist yet. That workflow was deleted once the binding was in
    // place, so no such file is in .github/workflows/ today; this assertion is scoped
    // to release.yml, the only workflow that publishes.
    // Structural, not textual. release.yml *documents* its own absence of a token in a
    // comment ("No NODE_AUTH_TOKEN: the trusted-publisher binding authenticates ..."),
    // so a `toContain` on the file body matches the explanation and fails on a correct
    // workflow. That is the same mention-vs-use trap `invokes()` above exists for, and
    // the first version of this assertion fell into it.
    // Proves the detector is not vacuous before trusting its negative: a broken
    // envNames() returning [] would satisfy the assertion below while seeing nothing.
    expect(envNames(release)).toContain("PUBLISHED_VERSION");

    expect(envNames(release)).not.toContain("NODE_AUTH_TOKEN");
  });
});

describe("provenance metadata", () => {
  // npm refuses to generate provenance when package.json's repository does not match the
  // repository the workflow is running in ("Provenance generation in GitHub Actions
  // requires 'repository.url' to be set"), and the post-publish verifier grades the
  // signed attestation against `expected-repo`. Three statements of one fact.
  const expectedRepo = releaseSteps("publish").find((s) =>
    s.uses?.includes("verify-npm-provenance"),
  )?.with?.["expected-repo"];

  it("the workflow verifies provenance against a repository it names", () => {
    expect(expectedRepo).toBeDefined();
  });

  it("package.json's repository url points at that same repository", () => {
    expect(pkg.repository?.url).toBe(`git+https://github.com/${expectedRepo}.git`);
  });

  it("the published package name is the one the verifier checks", () => {
    const step = releaseSteps("publish").find((s) => s.uses?.includes("verify-npm-provenance"));
    expect(step?.with?.package).toBe(pkg.name);
  });
});
