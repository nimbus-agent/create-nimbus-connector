/** Invariants every workflow in the directory holds: hardened runners, pinned actions, bounded jobs, one Bun pin and safe pull_request_target use. */

import { describe, expect, it } from "bun:test";
import { bunVersion, ci, workflows } from "../support/workflows.ts";

/** Every job in the repository, tagged with the workflow it came from. */
const allJobs = workflows.flatMap(({ file, workflow }) =>
  Object.entries(workflow.jobs).map(([jobId, job]) => ({ file, jobId, job })),
);

/** Every `oven-sh/setup-bun` step in the repository, with the Bun it pins. */
const bunPins = allJobs.flatMap(({ file, jobId, job }) =>
  (job.steps ?? [])
    .filter((s) => s.uses?.startsWith("oven-sh/setup-bun@"))
    .map((s) => ({ file, jobId, version: s.with?.["bun-version"] })),
);

describe("runner hardening", () => {
  it("hardens the runner as the first step of every job in every workflow", () => {
    // harden-runner installs an eBPF egress monitor into the runner; anything that runs
    // before it is unobserved, so its position is part of what it is worth — not a style
    // point. cla.yml was the only workflow without it, and the one where the audit log is
    // worth most: it is the `pull_request_target` workflow that hands a minted App token to
    // a third-party action, on a trigger an external contributor controls.
    expect(
      allJobs.length,
      "the collector must find jobs — an empty list satisfies the loop below silently",
    ).toBeGreaterThanOrEqual(8);
    for (const { file, jobId, job } of allJobs) {
      expect(job.steps?.[0]?.uses, `${file} / ${jobId}: first step`).toStartWith(
        "step-security/harden-runner@",
      );
    }
  });

  it("pins every action to a full-length commit SHA", () => {
    // The org requires it, and nothing else in the repository checked. A moving tag is a
    // supply-chain hole that reads as a normal `uses:` line.
    const uses = allJobs.flatMap(({ file, jobId, job }) =>
      (job.steps ?? []).flatMap((s) =>
        s.uses === undefined ? [] : [{ file, jobId, ref: s.uses }],
      ),
    );
    expect(uses.length).toBeGreaterThanOrEqual(20);
    for (const u of uses) {
      expect(u.ref, `${u.file} / ${u.jobId}`).toMatch(/@[0-9a-f]{40}$/);
    }
  });
});

describe("the runner budget", () => {
  it("gives every job a timeout-minutes", () => {
    // GitHub's default is 360 minutes. A job that hangs — a harness waiting on a token that
    // never expires, a `bun install` against a registry that accepted the connection and then
    // stopped answering — holds a runner for six hours before anything notices, and on a repo
    // with concurrency groups that also blocks the next push to the same ref. Every job carries
    // one today; nothing made that true, which is the same shape as the Bun pin below.
    expect(
      allJobs.length,
      "the collector must find jobs — an empty list satisfies the loop below silently",
    ).toBeGreaterThanOrEqual(8);
    for (const { file, jobId, job } of allJobs) {
      const limit = job["timeout-minutes"];
      expect(limit, `${file} / ${jobId} must declare timeout-minutes`).toBeDefined();
      expect(typeof limit, `${file} / ${jobId}: timeout-minutes must be a number`).toBe("number");
      // An upper bound as well as a lower one: `timeout-minutes: 360` is the default written
      // out longhand, which passes a presence check while changing nothing. The longest job
      // here is CodeQL at 30.
      expect(limit, `${file} / ${jobId}: timeout-minutes ${limit}`).toBeGreaterThan(0);
      expect(limit, `${file} / ${jobId}: timeout-minutes ${limit}`).toBeLessThanOrEqual(60);
    }
  });

  it("gives every workflow a per-ref concurrency group", () => {
    expect(workflows.length, "the collector must find workflows").toBeGreaterThanOrEqual(7);
    for (const { file, workflow } of workflows) {
      const group = workflow.concurrency?.group;
      expect(group, `${file} must declare a concurrency group`).toBeDefined();
      // A constant group is a repository-wide lock: every run of that workflow queues behind
      // every other, whatever ref it is for. The interpolation is what makes the group per-ref
      // (or per-pull-request, in the `pull_request_target` workflow), so it is the part worth
      // asserting rather than mere presence.
      expect(group, `${file}: concurrency group "${group}" is constant`).toContain("${{");
    }
  });

  it("never cancels a run that publishes or posts a verdict", () => {
    // cancel-in-progress is right for a check and wrong for a release: cancelling release.yml
    // mid-publish can leave a tag pushed with no npm artifact behind it, and this org's release
    // tags are immutable, so the recovery is to abandon the version. The two that must not
    // cancel are the one that publishes and the one that runs on `pull_request_target` and
    // reports a per-PR verdict a cancelled run would leave un-posted.
    const NEVER_CANCEL = ["cla.yml", "release.yml"];
    for (const file of NEVER_CANCEL) {
      const found = workflows.find((w) => w.file === file);
      expect(found, `${file} is missing — update this list or restore the workflow`).toBeDefined();
      expect(found?.workflow.concurrency?.["cancel-in-progress"], `${file}`).toBe(false);
    }
    // Stated explicitly everywhere, not only in the two above: an omitted key is `false` by
    // default, so a check workflow that meant to cancel and forgot the line queues superseded
    // runs instead of dropping them, with nothing in the diff to point at.
    for (const { file, workflow } of workflows) {
      expect(
        workflow.concurrency?.["cancel-in-progress"],
        `${file} must state cancel-in-progress explicitly`,
      ).toBeTypeOf("boolean");
    }
  });
});

describe("the Bun pin", () => {
  it("is one version, stated the same way in every workflow that installs Bun", () => {
    // The pin is one fact written in four files, and until this guard existed only two of
    // them were read — `bunVersion(release, "publish")` against `bunVersion(ci, "check")`,
    // above. acceptance.yml runs the two harnesses that actually EXECUTE generated
    // connectors, the strongest checks in this repo, and it could drift to a Bun no pull
    // request was ever tested against with nothing to say so; sonar.yml computes the
    // coverage the per-file threshold is graded on, on a Bun of its own. Verified by
    // mutation: acceptance.yml at 1.3.13 passes every other test in this repository.
    expect(
      bunPins.map((p) => p.file),
      "the collector must see every workflow that pins Bun — a collector that sees nothing " +
        "satisfies the equality below while asserting nothing",
    ).toEqual(expect.arrayContaining(["acceptance.yml", "ci.yml", "release.yml", "sonar.yml"]));

    const canonical = bunVersion(ci, "check");
    expect(canonical, "ci.yml's check job is the canonical pin").toBeDefined();
    for (const pin of bunPins) {
      // An absent `bun-version` is not the neutral case: setup-bun then resolves `latest`,
      // which is the same drift with no line in the diff to point at.
      expect(pin.version, `${pin.file} (${pin.jobId}) must pin bun-version`).toBeDefined();
      expect(
        pin.version,
        `${pin.file} (${pin.jobId}) pins Bun ${pin.version}, ci.yml pins ${canonical}`,
      ).toBe(canonical);
    }
  });
});

describe("pull_request_target workflows", () => {
  // `pull_request_target` runs with the BASE repository's permissions and secrets. Combined
  // with checking out the pull request's code, that is the canonical GitHub Actions
  // privilege-escalation shape: untrusted code executing with write access to the repository
  // it is proposing changes to.
  //
  // A workflow on this trigger is safe only while it never checks anything out — it reads
  // event metadata and calls the API. That is a property of the file, not of anyone's
  // intention, so it is asserted here, over every workflow on the trigger rather than a named
  // one. The rule was first written for dependabot-auto-merge.yml alone; when that workflow
  // was retired with Dependabot it was widened to the directory instead of deleted, because
  // cla.yml — on the same trigger, handing a minted App token to a third-party action — had
  // never been graded by it at all.
  const targets = workflows.filter(({ workflow }) =>
    Object.keys(workflow.on ?? {}).includes("pull_request_target"),
  );

  it("finds the workflows the rules below grade", () => {
    // Non-vacuity: with nothing collected, both loops below pass while asserting nothing.
    expect(targets.map((t) => t.file)).toContain("cla.yml");
  });

  it("never checks out code", () => {
    for (const { file, workflow } of targets) {
      const steps = Object.values(workflow.jobs).flatMap((j) => j.steps ?? []);
      expect(steps.length, `${file}: there must be steps to inspect`).toBeGreaterThan(0);
      expect(
        steps.filter((s) => s.uses?.startsWith("actions/checkout")).map((s) => s.uses),
        `${file} runs on pull_request_target and must not check out code`,
      ).toEqual([]);
    }
  });

  it("grants nothing workflow-wide", () => {
    // `permissions: {}` at the top, so every grant is job-scoped and argued for where it is
    // used. An omitted block is not the same thing: the token then carries the repository's
    // default permissions, on a trigger any external contributor can fire.
    for (const { file, workflow } of targets) {
      expect(workflow.permissions, `${file} must declare \`permissions: {}\``).toEqual({});
    }
  });
});
