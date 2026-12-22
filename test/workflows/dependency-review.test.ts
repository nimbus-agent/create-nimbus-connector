/** The license-boundary gate in dependency-review.yml. */

import { describe, expect, it } from "bun:test";
import { type Job, workflows } from "../support/workflows.ts";

describe("the dependency-review gate", () => {
  const workflow = workflows.find((w) => w.file === "dependency-review.yml")?.workflow;
  const step = Object.values(workflow?.jobs ?? {})
    .flatMap((j) => j.steps ?? [])
    .find((s) => s.uses?.startsWith("actions/dependency-review-action@"));
  const denied = (step?.with?.["deny-licenses"] ?? "").split(",").map((s) => s.trim());

  it("runs on every pull request", () => {
    // The action reads the dependency-graph diff between base and head, which only exists
    // for a pull_request event. On any other trigger it needs base-ref/head-ref and would
    // grade nothing here.
    expect(workflow, ".github/workflows/dependency-review.yml must exist").toBeDefined();
    expect(Object.keys(workflow?.on ?? {})).toContain("pull_request");
  });

  it("denies every SPDX spelling of AGPL and GPL", () => {
    // This repository's number-one invariant is a license boundary: MIT generator, AGPL-only
    // monorepo, and no source may cross. test/license.test.ts guards the license string the
    // generator EMITS — it says nothing about this repo's own dependency tree, which is what
    // an AGPL transitive dependency would poison. It matters most on a dependency-update pull
    // request, where a bulk bump moves many packages at once and a license change rides in on
    // one that nobody reads.
    //
    // Both the deprecated bare ids and the -only/-or-later forms, because a package can
    // declare either and the action compares the declared expression against this list.
    // Every id below was checked against spdx-license-ids (current + deprecated) and parsed
    // with spdx-expression-parse: the action THROWS on an id it cannot parse, so a typo here
    // is loud rather than silently unmatched.
    expect(step, "the workflow must run actions/dependency-review-action").toBeDefined();
    for (const id of [
      "AGPL-1.0",
      "AGPL-1.0-only",
      "AGPL-1.0-or-later",
      "AGPL-3.0",
      "AGPL-3.0-only",
      "AGPL-3.0-or-later",
      "GPL-1.0",
      "GPL-1.0-only",
      "GPL-1.0-or-later",
      "GPL-2.0",
      "GPL-2.0-only",
      "GPL-2.0-or-later",
      "GPL-3.0",
      "GPL-3.0-only",
      "GPL-3.0-or-later",
    ]) {
      expect(denied, `deny-licenses must list ${id}`).toContain(id);
    }
  });

  it("never downgrades itself to a warning", () => {
    // `warn-only: true` makes the action always exit 0. That is the exact false-green shape
    // this repository keeps deleting: a required check that reports success while the thing
    // it checks is broken.
    expect(step?.with?.["warn-only"]).toBeUndefined();
    // allow-licenses and deny-licenses are mutually exclusive — the action refuses both —
    // and an allow-list would replace the denial above rather than add to it.
    expect(step?.with?.["allow-licenses"]).toBeUndefined();
    expect(step?.with?.["license-check"]).toBeUndefined();
  });

  it("grants nothing beyond contents: read", () => {
    const granted = {
      ...(workflow?.permissions ?? {}),
      ...Object.fromEntries(
        Object.values(workflow?.jobs ?? {}).flatMap((j) =>
          Object.entries((j as Job & { permissions?: Record<string, string> }).permissions ?? {}),
        ),
      ),
    };
    expect(granted).toEqual({ contents: "read" });
  });
});
