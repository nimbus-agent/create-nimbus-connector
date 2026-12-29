import { describe, expect, it, spyOn } from "bun:test";
import { runQuestionnaire } from "../src/questionnaire.ts";

/**
 * A scripted stand-in for Bun's `prompt()`: answers in order, then the fallback — exactly what
 * `prompt()` does on EOF, which is the behaviour the bounded re-ask exists for.
 */
function scripted(answers: readonly (string | undefined)[]) {
  const asked: { question: string; fallback: string | undefined }[] = [];
  let i = 0;
  const ask = (question: string, fallback?: string): string => {
    asked.push({ question, fallback });
    const given = answers[i++];
    return given === undefined || given === "" ? (fallback ?? "") : given;
  };
  return { ask, asked };
}

/** Run `fn` with stderr captured, since every rejected answer is reported there. */
function withStderr<T>(fn: () => T): { result: T; stderr: string[] } {
  const stderr: string[] = [];
  const spy = spyOn(console, "error").mockImplementation((...a: unknown[]) => {
    stderr.push(a.join(" "));
  });
  try {
    return { result: fn(), stderr };
  } finally {
    spy.mockRestore();
  }
}

describe("runQuestionnaire", () => {
  it("derives every default from the name when each answer is left empty", () => {
    const { ask, asked } = scripted([]);
    const spec = runQuestionnaire(ask, "acme-crm");
    expect(asked.map((a) => [a.question, a.fallback])).toEqual([
      ["Display name", "Acme-crm"],
      ["Service label used in error messages", "Acme-crm"],
      ["Description", "Acme-crm connector. Read-focused."],
      ["Base API URL", "https://api.acme-crm.com"],
      ["Auth type (bearer | token | basic)", "bearer"],
      ["Credential env var", "ACME_CRM_TOKEN"],
      ["Read tool names (comma-separated)", "acme-crm_list"],
    ]);
    expect(spec.name).toBe("acme-crm");
  });

  it("refuses a wrong name from the command line before the first question", () => {
    const { ask, asked } = scripted([]);
    expect(() => runQuestionnaire(ask, "Bad Name")).toThrow(
      'Connector name: "Bad Name" is not lower-kebab-case',
    );
    expect(asked).toEqual([]);
  });

  it("asks for the name when none was seeded, and trims it", () => {
    const { ask, asked } = scripted(["  acme  "]);
    expect(runQuestionnaire(ask).name).toBe("acme");
    expect(asked[0]?.question).toBe("Connector name (lower-kebab-case)");
  });

  it("re-asks a malformed name, reporting why, and accepts the corrected one", () => {
    const { ask, asked } = scripted(["Acme CRM", "acme"]);
    const { result, stderr } = withStderr(() => runQuestionnaire(ask));
    expect(result.name).toBe("acme");
    expect(asked.filter((a) => a.question.startsWith("Connector name"))).toHaveLength(2);
    expect(stderr).toEqual([
      '  "Acme CRM" is not lower-kebab-case — letters, digits and hyphens only, e.g. "acme-crm".',
    ]);
  });

  it("gives up after three attempts, naming the question and the last answer", () => {
    const { ask, asked } = scripted(["A", "B", "C", "D"]);
    const { stderr } = withStderr(() => {
      expect(() => runQuestionnaire(ask)).toThrow(
        'Connector name (lower-kebab-case): no valid answer after 3 attempts (last: "C"). ' +
          "If you are not answering interactively, write a spec file and pass --spec instead.",
      );
    });
    expect(asked).toHaveLength(3);
    expect(stderr).toHaveLength(3);
  });

  it("rejects an unrecognised auth type rather than falling back to bearer", () => {
    const { ask } = scripted(["", "", "", "", "oauth", "OAuth", "oauth"]);
    expect(() => withStderr(() => runQuestionnaire(ask, "acme"))).toThrow(
      "no valid answer after 3 attempts",
    );
  });

  it("forgives the case and whitespace of an auth type, and asks for a header for non-bearer", () => {
    const { ask, asked } = scripted(["", "", "", "", "  Basic ", "", "X-Custom"]);
    const spec = runQuestionnaire(ask, "acme");
    expect(asked.map((a) => a.question)).toContain("Header name");
    expect(spec.env?.[0]?.headerNames).toEqual(["X-Custom"]);
    expect(spec.tools.map((t) => t.name)).toEqual(["acme_list"]);
  });

  it("skips the header question for bearer", () => {
    const { ask, asked } = scripted([]);
    runQuestionnaire(ask, "acme");
    expect(asked.map((a) => a.question)).not.toContain("Header name");
  });

  it("rejects an empty display name, a non-URL, a lower-case env var and an empty tool list", () => {
    const run = (answers: (string | undefined)[]) => {
      const { ask } = scripted(answers);
      return withStderr(() => runQuestionnaire(ask, "acme")).stderr;
    };
    expect(run(["   ", "Acme"])).toEqual(["  Display name cannot be empty."]);
    expect(run(["", "", "", "not a url", "https://x.test"])).toEqual([
      '  "not a url" is not a URL — include the scheme, e.g. "https://api.acme.com".',
    ]);
    expect(run(["", "", "", "", "", "acme_token", "ACME_TOKEN"])).toEqual([
      '  "acme_token" is not an environment variable name — upper snake case, e.g. "ACME_TOKEN".',
    ]);
    expect(run(["", "", "", "", "", "", " , ,", "acme_list"])).toEqual([
      "  At least one tool name is required.",
    ]);
  });

  it("splits a comma list into trimmed tool names", () => {
    const { ask } = scripted(["", "", "", "", "", "", " acme_list , acme_get "]);
    const spec = runQuestionnaire(ask, "acme");
    expect(spec.tools.map((t) => t.name)).toEqual(["acme_list", "acme_get"]);
  });
});
