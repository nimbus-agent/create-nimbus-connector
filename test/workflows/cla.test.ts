/** The CLA workflow's token and its required job. */

import { describe, expect, it } from "bun:test";
import { read, type Workflow } from "../support/workflows.ts";

const cla = Bun.YAML.parse(read(".github/workflows/cla.yml")) as Workflow & {
  env: { CLA_ALLOWLIST: string };
};

describe("the CLA workflow", () => {
  const mintStep = (cla.jobs["cla-assistant"]?.steps ?? []).find((s) =>
    s.uses?.startsWith("actions/create-github-app-token@"),
  );

  it("mints the App token with only the permission the CLA action uses", () => {
    // This token is handed to contributor-assistant/github-action — a third-party action —
    // on a `pull_request_target` trigger that any external contributor can fire by opening a
    // pull request. Without `permission-*` inputs, create-github-app-token mints a token
    // carrying the App INSTALLATION's whole permission set, which is far wider than the one
    // call the action makes with it.
    //
    // Read from the action's source at the pinned SHA rather than inferred: `getPATOctokit()`
    // is imported in exactly one module, src/persistence/persistence.ts, where it backs
    // `repos.getContent` and `repos.createOrUpdateFileContents` on the signatures file. Every
    // other API call — the PR comment and the workflow re-run — goes through
    // `getDefaultOctokitClient()`, i.e. GITHUB_TOKEN, governed by this job's own
    // `permissions:` block. So the App token needs `contents: write` and nothing else.
    //
    // Exact equality, not `toContain`: a permission added later should have to argue for
    // itself here rather than arrive as a passing diff.
    expect(mintStep, "cla-assistant must mint an App token").toBeDefined();
    expect(
      Object.keys(mintStep?.with ?? {})
        .filter((k) => k.startsWith("permission-"))
        .sort(),
    ).toEqual(["permission-contents"]);
    expect(mintStep?.with?.["permission-contents"]).toBe("write");
  });

  it("scopes the App token to the repository that holds the signatures, and no other", () => {
    // `repositories` was `${{ github.event.repository.name }},.github`, which also handed
    // this repository's contents to the third-party action. persistence.ts always addresses
    // `input.getRemoteRepoName()` — pinned to `.github` by the `remote-repository-name`
    // input below — so the second entry was never reachable by the token's only consumer.
    expect(mintStep?.with?.repositories).toBe(".github");
    expect(
      (cla.jobs["cla-assistant"]?.steps ?? []).find((s) =>
        s.uses?.startsWith("contributor-assistant/github-action@"),
      )?.with?.["remote-repository-name"],
      "the narrowing above is only sound while the signatures live in a remote repository",
    ).toBe(".github");
  });

  it("checks whoever wrote or opened a pull request after the signatures", () => {
    const steps = cla.jobs["cla-assistant"]?.steps ?? [];
    const signing = steps.find((s) => s.uses?.startsWith("contributor-assistant/github-action@"));
    const authors = steps.at(-1);
    expect(authors?.uses).toStartWith("nimbus-agent/.github/actions/cla-authors@");
    // The run of a comment has no pull request; it starts the failed run of the pull request again.
    expect(authors?.if).toBe("github.event_name == 'pull_request_target'");
    expect(authors?.with?.["signatures"]).toBe(signing?.with?.["path-to-signatures"]);
    // The people on the allowlist. Bots need no entry: the step reads the type of the account.
    expect(authors?.with?.["exceptions"]).toBe(
      cla.env.CLA_ALLOWLIST.split(",")
        .filter((login) => !login.includes("*"))
        .join(","),
    );
  });

  it("keeps the job name that branch protection requires as a status check", () => {
    // The one assertion here whose failure mode is a repository nobody can merge into.
    //
    // contributor-assistant publishes no status and no check run of its own — setupClaCheck.ts
    // at the pinned SHA ends in `core.info(...)` or `core.setFailed(...)` and nothing else — so
    // the ONLY thing branch protection can require is this job's own conclusion, under this
    // job's own name. Rename the key and the required context names a check no workflow
    // produces: every pull request then sits at "Expected — Waiting for status to be reported"
    // with every visible check green, which is exactly how PR #94 stalled while `cla` was
    // required and nothing in this repository had ever posted it.
    //
    // The name is duplicated into the branch ruleset by hand and cannot be read back from
    // here, so this test is the whole coupling. Changing it means changing the ruleset in the
    // same breath.
    expect(
      Object.keys(cla.jobs),
      "`cla-assistant` is a required status check on main — renaming the job renames the " +
        "required context and blocks every pull request until the ruleset is edited to match",
    ).toContain("cla-assistant");
  });

  it("exempts our bots, and nobody whose login merely contains `bot`", () => {
    // The action's own matching (checkAllowList.ts at the pinned SHA): exact, or an UNANCHORED
    // pattern for an entry with `*`.
    const exempt = (login: string): boolean =>
      cla.env.CLA_ALLOWLIST.split(",").some((entry) =>
        entry.includes("*")
          ? new RegExp(
              entry
                .split("*")
                .map((part) => part.replace(/[\\^$.*+?()[\]{}|]/g, "\\$&"))
                .join(".*"),
            ).test(login)
          : entry === login,
      );
    const bots = ["nimbus-release-bot[bot]", "dependabot[bot]", "github-actions[bot]"];
    expect([...bots, "asafgolombek", "claude"].filter((login) => !exempt(login))).toEqual([]);
    expect(["robot", "talbot", "bottega", "bot", "someone"].filter(exempt)).toEqual([]);
  });

  it("cannot skip the required job on a pull request", () => {
    // A skipped job reports `skipped`, and branch protection counts that as satisfied. So a
    // condition that can skip `cla-assistant` on a `pull_request_target` event does not turn
    // the check red — it turns it green, for every pull request, silently. That is the same
    // false-green shape as a gate that no-ops when its input is missing, and it is worth a
    // test precisely because the failure produces no signal at all.
    //
    // Asserted as "the PR arm is an unconditional disjunct": the `issue_comment` arm may
    // narrow all it likes, because those runs attach to the default branch rather than to any
    // pull request head and can satisfy nothing.
    const condition = (cla.jobs["cla-assistant"]?.if ?? "").replace(/\s+/g, " ");
    expect(condition, "cla-assistant must have a condition to grade").not.toBe("");
    expect(
      condition.split("||").map((arm) => arm.trim()),
      "one arm of the condition must be the bare `pull_request_target` event test, so the " +
        "required check always runs for real against a pull request head",
    ).toContain("github.event_name == 'pull_request_target'");
  });
});
