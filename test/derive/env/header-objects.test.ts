/** The spelling of every emitted header object, and the trimTrailingSlash helper. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { OPTIONAL, run } from "./run-recognize-env.ts";
import { SPLIT_BEARER_READER, SPLIT_BEARER_WRAPPER } from "./split-bearer.test.ts";

beforeAll(async () => {
  await initParser();
});

/**
 * The datadog `auth: "headers"` shape, the one accessor in this file whose keys are a SPEC FIELD
 * (`headerNames`) rather than constants — so it is the one where both spellings are producible and
 * `quoteMinimalProps`, not `bareKeyedProps`, is the rule. Mirrors the "recovers auth: headers with
 * headerNames" test above; kept as its own constant so the two spelling directions can corrupt it.
 */
const HEADERS_AUTH = [
  "function headers(): Record<string, string> {",
  '  const ak = process.env["DD_API_KEY"]?.trim();',
  '  const app = process.env["DD_APP_KEY"]?.trim();',
  '  if (ak === undefined || ak === "" || app === undefined || app === "") {',
  '    throw new Error("DD_API_KEY and DD_APP_KEY must be set");',
  "  }",
  "  return {",
  '    "DD-API-KEY": ak,',
  '    "DD-APPLICATION-KEY": app,',
  '    Accept: "application/json",',
  "  };",
  "}",
].join("\n");

const BEARER_AUTH = [
  "function authHeaders(): Record<string, string> {",
  '  const tok = process.env["GRAFANA_API_TOKEN"]?.trim();',
  '  if (tok === undefined || tok === "") {',
  '    throw new Error("GRAFANA_API_TOKEN is not set");',
  "  }",
  '  return { Authorization: `Bearer ${tok}`, Accept: "application/json" };',
  "}",
].join("\n");

const BASIC_AUTH = [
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

/**
 * Every header object `src/emit/server/env.ts` writes, corrupted in its key SPELLING alone.
 *
 * `objectProps` resolves `{ "Accept": … }` and `{ Accept: … }` to the same `key`, so before these
 * pins each row below recovered an `EnvEntry` identical to the pristine one and re-emitted the
 * bare form — different bytes, an unchanged spec, invisible to the since-retired `diff:golden`, to
 * the round trip and to the totality rule alike, since each of those emits what it just read.
 *
 * Only the NEEDLESSLY-quoted direction is testable per key: a name `IDENTIFIER_KEY_RE` rejects
 * cannot be written bare at all (`{ DD-API-KEY: ak }` is a syntax error), so the other direction
 * is pinned by the positive tests below instead.
 */
const REFUSED_KEY_SPELLINGS: ReadonlyArray<readonly [string, string, string]> = [
  [
    "a quoted Authorization in a bearer accessor's return (recognizeOne's classifyAuthReturn)",
    BEARER_AUTH,
    BEARER_AUTH.replace("{ Authorization:", '{ "Authorization":'),
  ],
  [
    "a quoted Accept in a headers accessor's return — the trailing constant, beside two header names that must STAY quoted",
    HEADERS_AUTH,
    HEADERS_AUTH.replace('    Accept: "application/json",', '    "Accept": "application/json",'),
  ],
  [
    "a quoted Authorization in a basic accessor's return (recognizeBasicAuth)",
    BASIC_AUTH,
    BASIC_AUTH.replace("    Authorization: encode", '    "Authorization": encode'),
  ],
  [
    "a quoted Accept in a basic accessor's return",
    BASIC_AUTH,
    BASIC_AUTH.replace('    Accept: "application/json",', '    "Accept": "application/json",'),
  ],
];

describe("recognizeEnv: the key SPELLING of every emitted header object", () => {
  for (const [reason, pristine, corrupted] of REFUSED_KEY_SPELLINGS) {
    it(`refuses ${reason}`, () => {
      expect(corrupted).not.toBe(pristine);
      // The pristine form is recognized — so the row proves the SPELLING is what was refused,
      // not that the source was malformed in some other way.
      const before = run(pristine);
      expect(before.entries).toHaveLength(1);
      expect(before.unclaimed).toEqual([]);

      const { entries, unclaimed } = run(corrupted);
      expect(entries).toEqual([]);
      expect(unclaimed).toHaveLength(1);
    });
  }

  // The split-bearer wrapper needs its own two rows rather than a table entry: it is only ever
  // offered the statement immediately after a matched reader, so the source is the PAIR, and a
  // refused wrapper leaves the reader standing alone as a plain required entry rather than
  // leaving nothing at all — the same fallback the "wrong callee" test above asserts.
  for (const [reason, wrapper] of [
    [
      "a quoted Authorization",
      SPLIT_BEARER_WRAPPER.replace("{ Authorization:", '{ "Authorization":'),
    ],
    [
      "a quoted Accept",
      SPLIT_BEARER_WRAPPER.replace('Accept: "application/json"', '"Accept": "application/json"'),
    ],
  ] as const) {
    it(`does not form a split-bearer pair from a wrapper with ${reason} — renderSplitAccessor writes both bare`, () => {
      expect(wrapper).not.toBe(SPLIT_BEARER_WRAPPER);
      const source = [SPLIT_BEARER_READER, "", wrapper].join("\n\n");
      const { entries, unclaimed } = run(source);
      expect(entries).toEqual([
        { vars: ["MERCURY_TOKEN"], local: "apiToken", bindings: ["t"], required: true },
      ]);
      expect(unclaimed).toHaveLength(1);
    });
  }

  it("keeps a header name the emitter MUST quote quoted — the direction a bare-key pin would break", () => {
    // `returnLines` writes `IDENTIFIER_RE.test(header) ? header : JSON.stringify(header)`, so
    // datadog's two header names are producible ONLY quoted. Pinning `bareKey === true` here
    // would refuse datadog — the same wrong claim as accepting `"Accept"`, pointed the other way.
    expect(HEADERS_AUTH).toContain('"DD-API-KEY": ak,');
    expect(run(HEADERS_AUTH).entries[0]?.headerNames).toEqual(["DD-API-KEY", "DD-APPLICATION-KEY"]);
  });

  it("still accepts an identifier-shaped header name written BARE, which the same rule requires", () => {
    // The mirror of the row above, and the reason the rule is `bareKey === IDENTIFIER_KEY_RE.test`
    // rather than "quoted is always fine": a spec whose headerNames are all valid identifiers
    // emits them bare, and that must keep deriving.
    const source = HEADERS_AUTH.replace('"DD-API-KEY": ak,', "ddApiKey: ak,").replace(
      '"DD-APPLICATION-KEY": app,',
      "ddAppKey: app,",
    );
    expect(source).not.toBe(HEADERS_AUTH);
    expect(run(source).entries[0]?.headerNames).toEqual(["ddApiKey", "ddAppKey"]);
  });

  it("refuses that same identifier-shaped header name written QUOTED", () => {
    const source = HEADERS_AUTH.replace('"DD-API-KEY": ak,', '"ddApiKey": ak,').replace(
      '"DD-APPLICATION-KEY": app,',
      "ddAppKey: app,",
    );
    expect(source).not.toBe(HEADERS_AUTH);
    expect(run(source).entries).toEqual([]);
  });
});

/**
 * Every header object above, corrupted in its trailing `Accept: "application/json"` alone.
 *
 * `headerObjectLines` (src/emit/server/env.ts) appends that property LAST to each of them, and one
 * reader — env.ts's `headerObjectProps` — checks it for all three recognizers. Pinned per shape
 * rather than once, so a recognizer that stopped going through that reader fails here by name:
 * the property out of position, carrying another value, and standing alone with no auth property
 * in front of it.
 */
const ACCEPT_CORRUPTIONS: ReadonlyArray<readonly [string, string, string]> = [
  [
    "a bearer return with the Accept moved in front",
    BEARER_AUTH,
    BEARER_AUTH.replace(
      '{ Authorization: `Bearer ${tok}`, Accept: "application/json" }',
      '{ Accept: "application/json", Authorization: `Bearer ${tok}` }',
    ),
  ],
  [
    "a bearer return whose Accept is not application/json",
    BEARER_AUTH,
    BEARER_AUTH.replace('Accept: "application/json"', 'Accept: "text/plain"'),
  ],
  [
    "a bearer return carrying the Accept alone",
    BEARER_AUTH,
    BEARER_AUTH.replace("Authorization: `Bearer ${tok}`, ", ""),
  ],
  [
    "a headers return with the Accept moved in front",
    HEADERS_AUTH,
    HEADERS_AUTH.replace(
      '    "DD-API-KEY": ak,\n    "DD-APPLICATION-KEY": app,\n    Accept: "application/json",',
      '    Accept: "application/json",\n    "DD-API-KEY": ak,\n    "DD-APPLICATION-KEY": app,',
    ),
  ],
  [
    "a headers return whose Accept is not application/json",
    HEADERS_AUTH,
    HEADERS_AUTH.replace('Accept: "application/json"', 'Accept: "text/plain"'),
  ],
  [
    "a headers return carrying the Accept alone",
    HEADERS_AUTH,
    HEADERS_AUTH.replace('    "DD-API-KEY": ak,\n    "DD-APPLICATION-KEY": app,\n', ""),
  ],
  [
    "a basic return with the Accept moved in front",
    BASIC_AUTH,
    BASIC_AUTH.replace(
      '    Authorization: encodeBasicAuthHeader(user, pass),\n    Accept: "application/json",',
      '    Accept: "application/json",\n    Authorization: encodeBasicAuthHeader(user, pass),',
    ),
  ],
  [
    "a basic return whose Accept is not application/json",
    BASIC_AUTH,
    BASIC_AUTH.replace('Accept: "application/json"', 'Accept: "text/plain"'),
  ],
  [
    "a basic return carrying the Accept alone",
    BASIC_AUTH,
    BASIC_AUTH.replace("    Authorization: encodeBasicAuthHeader(user, pass),\n", ""),
  ],
];

describe("recognizeEnv: the trailing Accept of every emitted header object", () => {
  for (const [reason, pristine, corrupted] of ACCEPT_CORRUPTIONS) {
    it(`refuses ${reason}`, () => {
      expect(corrupted).not.toBe(pristine);
      // The pristine form is recognized, so the row proves it is the Accept that was refused.
      const before = run(pristine);
      expect(before.entries).toHaveLength(1);
      expect(before.unclaimed).toEqual([]);

      const { entries, unclaimed } = run(corrupted);
      expect(entries).toEqual([]);
      expect(unclaimed).toHaveLength(1);
    });
  }

  // The split-bearer wrapper is the pair again, for the reason the spelling rows above give: a
  // refused wrapper leaves the reader standing as a plain required entry, not nothing at all.
  for (const [reason, wrapper] of [
    [
      "the Accept moved in front",
      SPLIT_BEARER_WRAPPER.replace(
        '{ Authorization: `Bearer ${apiToken()}`, Accept: "application/json" }',
        '{ Accept: "application/json", Authorization: `Bearer ${apiToken()}` }',
      ),
    ],
    [
      "an Accept that is not application/json",
      SPLIT_BEARER_WRAPPER.replace('Accept: "application/json"', 'Accept: "text/plain"'),
    ],
    [
      "the Accept alone",
      SPLIT_BEARER_WRAPPER.replace("Authorization: `Bearer ${apiToken()}`, ", ""),
    ],
  ] as const) {
    it(`does not form a split-bearer pair from a wrapper with ${reason}`, () => {
      expect(wrapper).not.toBe(SPLIT_BEARER_WRAPPER);
      const pristine = run([SPLIT_BEARER_READER, "", SPLIT_BEARER_WRAPPER].join("\n\n"));
      expect(pristine.entries).toHaveLength(1);
      expect(pristine.entries[0]?.tokenLocal).toBe("apiToken");

      const { entries, unclaimed } = run([SPLIT_BEARER_READER, "", wrapper].join("\n\n"));
      expect(entries).toEqual([
        { vars: ["MERCURY_TOKEN"], local: "apiToken", bindings: ["t"], required: true },
      ]);
      expect(unclaimed).toHaveLength(1);
    });
  }
});

describe("recognizeEnv: the shared trimTrailingSlash helper", () => {
  const HELPER = [
    "function trimTrailingSlash(s: string): string {",
    '  return s.endsWith("/") ? s.slice(0, -1) : s;',
    "}",
  ].join("\n");

  const CALLS_HELPER = [
    "function baseUrl(): string {",
    '  const v = process.env["ZENDESK_URL"]?.trim();',
    '  if (v === undefined || v === "") {',
    '    throw new Error("ZENDESK_URL is not set");',
    "  }",
    "  return trimTrailingSlash(v);",
    "}",
  ].join("\n");

  it("claims the helper when an entry actually calls it (zendesk baseUrl)", () => {
    const source = [HELPER, "", CALLS_HELPER].join("\n\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([
      {
        vars: ["ZENDESK_URL"],
        local: "baseUrl",
        bindings: ["v"],
        required: true,
        transform: "trimTrailingSlashFn",
      },
    ]);
    expect(unclaimed).toEqual([]);
  });

  it("leaves the helper unclaimed when no entry calls it", () => {
    const source = [HELPER, "", OPTIONAL].join("\n\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toHaveLength(1);
    // Only the helper itself is left over — nothing claims a trimTrailingSlash declaration that
    // no recovered entry's transform justifies, regardless of whether the function EXISTS.
    expect(unclaimed).toHaveLength(1);
  });

  it("leaves a same-named helper with a different body unclaimed, matching bytes not names", () => {
    // The gate gets fed a real trimTrailingSlashFn transform (from CALLS_HELPER, which matches
    // on the callee's NAME the same way matchTransformExpr always has — that part is unchanged
    // by this task). What must NOT happen is claiming the module's actual `trimTrailingSlash`
    // statement when its own body is the OTHER inlined form (`.replace(/\/$/, "")`) rather than
    // src/emit/server/env.ts's `TRIM_TRAILING_SLASH_FN` text.
    const wrongBodyHelper = [
      "function trimTrailingSlash(s: string): string {",
      '  return s.replace(/\\/$/, "");',
      "}",
    ].join("\n");
    const source = [wrongBodyHelper, "", CALLS_HELPER].join("\n\n");
    const { entries, unclaimed } = run(source);
    expect(entries).toEqual([
      {
        vars: ["ZENDESK_URL"],
        local: "baseUrl",
        bindings: ["v"],
        required: true,
        transform: "trimTrailingSlashFn",
      },
    ]);
    expect(unclaimed).toHaveLength(1);
  });
});
