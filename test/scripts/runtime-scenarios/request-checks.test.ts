/** The rest-kit, query, header-auth and token-expiry checks, and the report they are summed into. */

import { beforeAll, describe, expect, it } from "bun:test";
import type { Check } from "../../../scripts/_lib/checks.ts";
import type { Recorded } from "../../../scripts/_lib/fake-api.ts";
import {
  headerAuthChecks,
  queryChecks,
  restKitChecks,
  runtimeReport,
  tokenExpiryChecks,
} from "../../../scripts/_lib/runtime-scenarios.ts";
import { initFormatter } from "../../../src/format.ts";
import { failing, output, req, verdicts } from "./recorded-traffic.ts";

beforeAll(async () => {
  await initFormatter();
});

describe("restKitChecks", () => {
  const AUTH = "Bearer rest-tok";
  const json = (body: string) => ({ auth: AUTH, contentType: "application/json", body });

  it("passes every check on a correct rest-kit connector's traffic", () => {
    const checks = restKitChecks([
      req("GET", "/items", { auth: AUTH }),
      req("POST", "/items", json('{"title":"made","draft":true}')),
      req("PATCH", "/items/p1", json('{"title":"renamed"}')),
    ]);
    expect(checks.map((c) => c.name)).toEqual([
      "rest-kit sends the bearer token the registrar resolves itself",
      "rest-kit buildInit produces the declared method and a JSON body",
      "rest-kit applies the D5 path-arg exclusion too",
    ]);
    expect(failing(checks)).toEqual([]);
  });

  it("fails the D5 check when the path arg is repeated in the body", () => {
    const checks = restKitChecks([
      req("GET", "/items", { auth: AUTH }),
      req("POST", "/items", json('{"title":"made","draft":true}')),
      req("PATCH", "/items/p1", json('{"id":"p1","title":"renamed"}')),
    ]);
    expect(failing(checks)).toEqual(["rest-kit applies the D5 path-arg exclusion too"]);
  });

  it("fails the buildInit check when the boolean arrives as a string", () => {
    const checks = restKitChecks([
      req("GET", "/items", { auth: AUTH }),
      req("POST", "/items", json('{"title":"made","draft":"true"}')),
      req("PATCH", "/items/p1", json('{"title":"renamed"}')),
    ]);
    expect(failing(checks)).toEqual([
      "rest-kit buildInit produces the declared method and a JSON body",
    ]);
  });

  it("fails the token check when the registrar sends no Authorization", () => {
    const checks = restKitChecks([
      req("GET", "/items"),
      req("POST", "/items", json('{"title":"made","draft":true}')),
      req("PATCH", "/items/p1", json('{"title":"renamed"}')),
    ]);
    expect(failing(checks)).toEqual([
      "rest-kit sends the bearer token the registrar resolves itself",
    ]);
    expect(output(checks, "rest-kit sends the bearer token the registrar resolves itself")).toBe(
      "Authorization: absent",
    );
  });
});

describe("queryChecks", () => {
  it("passes both checks when the base's path component appears exactly once", () => {
    const checks = queryChecks([req("GET", "/v2/items?limit=10&after=abc")]);
    expect(failing(checks)).toEqual([]);
  });

  it("fails both checks on the doubled base this scenario exists to catch", () => {
    const checks = queryChecks([req("GET", "/v2/v2/items?limit=10&after=abc")]);
    expect(failing(checks)).toEqual([
      "a query tool's request path carries the base's path component exactly once",
      "the base's own path segment is not duplicated in the request",
    ]);
    expect(output(checks, "the base's own path segment is not duplicated in the request")).toBe(
      "GET /v2/v2/items?limit=10&after=abc",
    );
  });

  it("fails only the exact-path check when the base is right but a query parameter is lost", () => {
    const checks = queryChecks([req("GET", "/v2/items?limit=10")]);
    expect(failing(checks)).toEqual([
      "a query tool's request path carries the base's path component exactly once",
    ]);
  });

  it("fails both checks when the base's path component is dropped entirely", () => {
    const checks = queryChecks([req("GET", "/items?limit=10&after=abc")]);
    expect(failing(checks)).toHaveLength(2);
  });
});

describe("headerAuthChecks", () => {
  const NAME = 'auth: "headers" sends the named header, not Authorization';

  it("passes when only the named header carries the key", () => {
    const checks = headerAuthChecks([req("GET", "/items", { apiKey: "key-9" })]);
    expect(verdicts(checks)).toEqual({ [NAME]: true });
    expect(output(checks, NAME)).toBe("X-Api-Key: present, as expected / Authorization: absent");
  });

  it("fails when the key is ALSO sent as Authorization", () => {
    const checks = headerAuthChecks([
      req("GET", "/items", { apiKey: "key-9", auth: "Bearer key-9" }),
    ]);
    expect(verdicts(checks)).toEqual({ [NAME]: false });
  });

  it("fails when the named header is missing, without printing what arrived instead", () => {
    const checks = headerAuthChecks([req("GET", "/items", { apiKey: "key-LEAKED-4" })]);
    expect(verdicts(checks)).toEqual({ [NAME]: false });
    expect(output(checks, NAME)).not.toContain("key-LEAKED-4");
  });
});

describe("tokenExpiryChecks", () => {
  const BASIC = "Basic aWQtMjpzZWNyZXQtMg==";
  const exchange = (extra: Partial<Recorded> = {}) =>
    req("POST", "/oauth/token?short", {
      auth: BASIC,
      body: "grant_type=client_credentials",
      ...extra,
    });
  const api = (auth: string | undefined) => req("GET", "/items", { auth });

  it("passes every check when each expiry is followed by a fresh exchange and a new token", () => {
    const checks = tokenExpiryChecks([
      exchange(),
      api("Bearer short-1"),
      exchange(),
      api("Bearer short-3"),
      exchange(),
      api("Bearer short-5"),
    ]);
    expect(checks.map((c) => c.name)).toEqual([
      'credentialsIn: "basic" sends the credentials as an Authorization: Basic header',
      "an expired token is re-exchanged rather than reused",
      "the API call after re-exchange carries the NEW token",
    ]);
    expect(failing(checks)).toEqual([]);
    expect(output(checks, "an expired token is re-exchanged rather than reused")).toBe(
      "3 exchange(s) for 3 API call(s)",
    );
  });

  it("fails both expiry checks when one token is reused for every call", () => {
    const checks = tokenExpiryChecks([
      exchange(),
      api("Bearer short-1"),
      api("Bearer short-1"),
      api("Bearer short-1"),
    ]);
    expect(failing(checks)).toEqual([
      "an expired token is re-exchanged rather than reused",
      "the API call after re-exchange carries the NEW token",
    ]);
  });

  it("fails the new-token check when the call after re-exchange carries no token at all", () => {
    const checks = tokenExpiryChecks([
      exchange(),
      api("Bearer short-1"),
      exchange(),
      api(undefined),
    ]);
    expect(failing(checks)).toEqual(["the API call after re-exchange carries the NEW token"]);
    expect(output(checks, "the API call after re-exchange carries the NEW token")).toBe(
      "last call carries Authorization: false; first and last Authorization differ: true",
    );
  });

  it("fails the Basic check when the secret travels in the body instead", () => {
    const checks = tokenExpiryChecks([
      exchange({ auth: undefined, body: "grant_type=client_credentials&client_secret=secret-2" }),
      api("Bearer short-1"),
      exchange(),
      api("Bearer short-3"),
    ]);
    expect(failing(checks)).toEqual([
      'credentialsIn: "basic" sends the credentials as an Authorization: Basic header',
    ]);
    expect(
      output(
        checks,
        'credentialsIn: "basic" sends the credentials as an Authorization: Basic header',
      ),
    ).toBe("Basic scheme: false; secret kept out of the body: false");
  });

  it("never prints the Basic credential or a token", () => {
    const checks = tokenExpiryChecks([
      exchange(),
      api("Bearer short-1"),
      exchange(),
      api("Bearer short-3"),
    ]);
    for (const c of checks) {
      expect(c.output).not.toContain("aWQtMjpzZWNyZXQtMg");
      expect(c.output).not.toContain("short-");
    }
  });
});

describe("runtimeReport", () => {
  const pass: Check = { name: "a", ok: true, output: "GET /a" };
  const fail: Check = { name: "b", ok: false, output: "GET /b" };

  it("prints every check with its evidence, passes included, then the tally", () => {
    const { lines, failure } = runtimeReport([pass, pass]);
    expect(lines).toEqual([
      "PASS  a",
      "        GET /a",
      "PASS  a",
      "        GET /a",
      "",
      "2/2 runtime checks passed.",
    ]);
    expect(failure).toBeUndefined();
  });

  it("names how many failed, and still prints the passes beside them", () => {
    const { lines, failure } = runtimeReport([pass, fail]);
    expect(lines).toEqual([
      "PASS  a",
      "        GET /a",
      "FAIL  b",
      "        GET /b",
      "",
      "1/2 runtime checks passed.",
    ]);
    expect(failure).toBe("1 runtime check(s) failed.");
  });

  it("refuses to report a pass for a run that checked nothing", () => {
    const { lines, failure } = runtimeReport([]);
    expect(lines).toEqual([]);
    expect(failure).toBe("No runtime checks ran. Refusing to report a pass with nothing checked.");
    expect(failure).not.toContain("0/0");
  });
});
