/** The SonarCloud and CodeQL gates, which fail open if misconfigured. */

import { describe, expect, it } from "bun:test";
import { read, type Step, workflows } from "../support/workflows.ts";

/** The CodeQL config both the workflow and the assertions below must be talking about. */
const CODEQL_CONFIG = ".github/codeql/codeql-config.yml";

const stepsOf = (file: string, prefix: string): Step[] =>
  Object.values(workflows.find((w) => w.file === file)?.workflow.jobs ?? {})
    .flatMap((j) => j.steps ?? [])
    .filter((s) => s.uses?.startsWith(prefix));

describe("the static-analysis gates", () => {
  // Both settings asserted here FAIL OPEN. Delete either and every workflow stays green
  // while analysing less — no red check, no diff anyone has to argue with. That is the
  // property worth a test: a weakening that produces a failure needs no guard, and a
  // weakening that produces silence is the only kind this repository has ever shipped.

  it("makes SonarCloud's verdict fail the workflow rather than only a web page", () => {
    // Without `sonar.qualitygate.wait` the scanner uploads its report and exits 0 whatever
    // the gate then concludes, so the workflow is green while findings pile up unread. They
    // reached 87 that way once. The bound gate ("Sonar way") grades `new_*` metrics only, so
    // this blocks a pull request that makes its own diff worse — not one that merely fails to
    // fix the backlog.
    const scan = stepsOf("sonar.yml", "SonarSource/sonarqube-scan-action@")[0];
    expect(scan, "sonar.yml must run the SonarSource scan action").toBeDefined();
    expect(scan?.with?.args ?? "").toContain("-Dsonar.qualitygate.wait=true");
  });

  it("never lets the sonar job skip itself on a missing token", () => {
    // sonar.yml's header rejects `if: env.SONAR_TOKEN != ''` at length, and until now that
    // rejection was prose — the exact shape test/measurement-hygiene.test.ts exists because of.
    // A token-presence guard fails open twice over: the workflow goes green while analysing
    // nothing, and it stays green forever if the secret is never added, so the one signal that
    // the prerequisite is unmet is the one it deletes.
    //
    // The job's `if` is allowed to skip the runs where GitHub structurally withholds the
    // Actions secret store — a fork's pull request, as sonar.yml's header explains. That is a
    // condition on where the run came from, checkable from the event payload alone. Reading the
    // secret is a different thing, and this asserts the difference rather than the wording:
    // the condition may say anything at all except "is the token set".
    const sonar = workflows.find((w) => w.file === "sonar.yml")?.workflow;
    expect(sonar, "sonar.yml must exist").toBeDefined();
    const condition = sonar?.jobs?.["sonar"]?.if ?? "";
    expect(condition, "the sonar job must carry a condition").not.toBe("");
    expect(condition).not.toContain("SONAR_TOKEN");
    expect(condition).not.toContain("secrets.");

    // And the push-to-main run stays unguarded, which is what makes a missing secret loud:
    // widen the skip to cover `push` and forgetting SONAR_TOKEN produces silence instead of a
    // red main. Pinned as a substring for the same reason the scanner arg above is — the
    // property is one clause of an expression no test can evaluate.
    expect(condition).toContain("github.event_name != 'pull_request'");
  });

  it("runs CodeQL's security-extended suite without dropping the default one", () => {
    const config = Bun.YAML.parse(read(CODEQL_CONFIG)) as {
      queries?: { uses?: string }[];
      "disable-default-queries"?: boolean;
    };
    expect(config.queries?.map((q) => q.uses)).toContain("security-extended");
    // `disable-default-queries` REPLACES the default suite rather than extending it. Set
    // alongside the line above, the config would read as "more queries" while running fewer.
    expect(config["disable-default-queries"]).toBeUndefined();
  });

  it("grades the CodeQL config the workflow actually loads", () => {
    // The assertion above reads CODEQL_CONFIG by path. Point codeql.yml's `config-file` input
    // at anything else and it grades a file no scan reads — the same "a guard that reads only
    // the file agreeing with it" failure that let release.yml run a bare `bun test` for the
    // whole life of a rule requiring --coverage.
    const init = stepsOf("codeql.yml", "github/codeql-action/init@")[0];
    expect(init?.with?.["config-file"]).toBe(CODEQL_CONFIG);
  });
});
