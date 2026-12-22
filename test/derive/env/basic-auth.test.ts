/** Reading back `auth: basic` accessors. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { run } from "./run-recognize-env.ts";

beforeAll(async () => {
  await initParser();
});

describe("recognizeEnv: auth: basic", () => {
  it("recovers auth: basic with a decorated username (zendesk authHeader)", () => {
    const source = [
      "function authHeader(): Record<string, string> {",
      '  const email = process.env["ZENDESK_EMAIL"]?.trim();',
      '  if (email === undefined || email === "") {',
      '    throw new Error("ZENDESK_EMAIL is not set");',
      "  }",
      '  const token = process.env["ZENDESK_API_TOKEN"]?.trim();',
      '  if (token === undefined || token === "") {',
      '    throw new Error("ZENDESK_API_TOKEN is not set");',
      "  }",
      "  return {",
      "    Authorization: encodeBasicAuthHeader(`${email}/token`, token),",
      '    Accept: "application/json",',
      "  };",
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([
      {
        vars: ["ZENDESK_EMAIL", "ZENDESK_API_TOKEN"],
        local: "authHeader",
        bindings: ["email", "token"],
        required: false,
        auth: "basic",
        prefix: "",
        suffix: "/token",
      },
    ]);
    expect(unclaimed).toEqual([]);
  });

  it("recovers auth: basic with a bare username (airflow shape, no prefix/suffix)", () => {
    const source = [
      "function authHeader(): Record<string, string> {",
      '  const user = process.env["AIRFLOW_USER"]?.trim();',
      '  if (user === undefined || user === "") {',
      '    throw new Error("AIRFLOW_USER is not set");',
      "  }",
      '  const pass = process.env["AIRFLOW_PASSWORD"]?.trim();',
      '  if (pass === undefined || pass === "") {',
      '    throw new Error("AIRFLOW_PASSWORD is not set");',
      "  }",
      "  return {",
      "    Authorization: encodeBasicAuthHeader(user, pass),",
      '    Accept: "application/json",',
      "  };",
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([
      {
        vars: ["AIRFLOW_USER", "AIRFLOW_PASSWORD"],
        local: "authHeader",
        bindings: ["user", "pass"],
        required: false,
        auth: "basic",
      },
    ]);
    expect(unclaimed).toEqual([]);
  });

  it("rejects a combined (auth: headers style) guard rather than treating it as basic", () => {
    // renderBasic's own docstring: "Deliberately NOT the combined `a === "" || b === ""` guard
    // guardLines builds for auth: 'headers'". A connector writing that combined guard AROUND an
    // encodeBasicAuthHeader() call is not a shape either recognizer models.
    const source = [
      "function authHeader(): Record<string, string> {",
      '  const email = process.env["ZENDESK_EMAIL"]?.trim();',
      '  const token = process.env["ZENDESK_API_TOKEN"]?.trim();',
      '  if (email === undefined || email === "" || token === undefined || token === "") {',
      '    throw new Error("ZENDESK_EMAIL and ZENDESK_API_TOKEN must be set");',
      "  }",
      "  return {",
      "    Authorization: encodeBasicAuthHeader(email, token),",
      '    Accept: "application/json",',
      "  };",
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([]);
    expect(unclaimed).toHaveLength(1);
  });

  it("rejects a callee other than encodeBasicAuthHeader", () => {
    const source = [
      "function authHeader(): Record<string, string> {",
      '  const email = process.env["X_EMAIL"]?.trim();',
      '  if (email === undefined || email === "") {',
      '    throw new Error("X_EMAIL is not set");',
      "  }",
      '  const token = process.env["X_TOKEN"]?.trim();',
      '  if (token === undefined || token === "") {',
      '    throw new Error("X_TOKEN is not set");',
      "  }",
      "  return {",
      "    Authorization: someOtherHelper(email, token),",
      '    Accept: "application/json",',
      "  };",
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([]);
    expect(unclaimed).toHaveLength(1);
  });

  it("recovers auth: basic from a ONE-var accessor (lever/greenhouse: literal empty password)", () => {
    // Lever and greenhouse read ONE var and pass a literal empty string as the second
    // encodeBasicAuthHeader argument. This used to be out of scope — renderBasic required
    // exactly two vars, enforced by EnvSchema's own refine and mirrored by
    // recognizeBasicAuth's own `reads.length !== 2` check — until this rule relaxed to "one or
    // two", specifically to reach this shape (see EnvSchema's basic refine in src/spec.ts).
    // `matchBasicHeaderObject`'s `passBinding` is `undefined` here, so it checks the argument is
    // the literal `""` rather than a second binding.
    const source = [
      "function authHeader(): Record<string, string> {",
      '  const key = process.env["LEVER_API_KEY"]?.trim();',
      '  if (key === undefined || key === "") {',
      '    throw new Error("LEVER_API_KEY is not set");',
      "  }",
      "  return {",
      '    Authorization: encodeBasicAuthHeader(key, ""),',
      '    Accept: "application/json",',
      "  };",
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([
      {
        vars: ["LEVER_API_KEY"],
        local: "authHeader",
        bindings: ["key"],
        required: false,
        auth: "basic",
      },
    ]);
    expect(unclaimed).toEqual([]);
  });

  it("refuses a ONE-var accessor whose password is a non-empty literal, not a binding", () => {
    // The one shape a one-var basic entry can never regenerate: a literal that is not "".
    // `passBinding` is undefined (only one read exists to bind), so the check is exactly
    // `stringLit(callArguments[1]) === ""` — anything else, literal or identifier, is refused.
    const source = [
      "function authHeader(): Record<string, string> {",
      '  const key = process.env["LEVER_API_KEY"]?.trim();',
      '  if (key === undefined || key === "") {',
      '    throw new Error("LEVER_API_KEY is not set");',
      "  }",
      "  return {",
      '    Authorization: encodeBasicAuthHeader(key, "x"),',
      '    Accept: "application/json",',
      "  };",
      "}",
    ].join("\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([]);
    expect(unclaimed).toHaveLength(1);
  });
});
