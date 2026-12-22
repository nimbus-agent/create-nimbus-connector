/** recognizeWriteHelper. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser, parseModule } from "../../../src/derive/ast.ts";
import { createClaimSet } from "../../../src/derive/claims.ts";
import { functionName } from "../../../src/derive/read.ts";
import {
  type FetchHelperFields,
  recognizeFetchHelper,
  recognizeWriteHelper,
} from "../../../src/derive/server/fetch-helper.ts";
import { initFormatter } from "../../../src/format.ts";
import { emitted } from "./sample-helpers.ts";

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

// ---------------------------------------------------------------------------
// The write helper — renderWriteHelper. Emitted IFF some tool is non-GET, and carrying no spec
// field of its own: every line is derived from `fetchHelper`, `serviceLabel` and that fact. So it
// is claimed-and-verified whenever a read helper stands beside it, and is the module's ONLY
// source of those fields when one does not (a connector whose every tool is a write emits no read
// helper at all — see renderReadHelper).
// ---------------------------------------------------------------------------

/**
 * The two helpers a spec with one GET and one POST emits, hand-written here and PINNED against
 * real emitter output by the first test below — so a formatting or shape change in
 * renderWriteHelper fails loudly rather than leaving these constants quietly describing a shape
 * the emitter stopped writing.
 */
export const ZZ_BOTH_READ = [
  "async function zzGet(path: string): Promise<unknown> {",
  "  const res = await fetch(`https://api.zzboth.test${path}`, { headers: headers() });",
  "  const text = await res.text();",
  "  if (!res.ok) {",
  "    throw new Error(`ZZ Both ${String(res.status)}: ${text.slice(0, 400)}`);",
  "  }",
  "  return JSON.parse(text) as unknown;",
  "}",
].join("\n");

export const ZZ_BOTH_WRITE = [
  "async function zzGetSend(path: string, method: string, body: string | undefined): Promise<unknown> {",
  "  const res = await fetch(`https://api.zzboth.test${path}`, {",
  "    method,",
  '    headers: { ...headers(), "Content-Type": "application/json" },',
  "    ...(body === undefined ? {} : { body }),",
  "  });",
  "  const text = await res.text();",
  "  if (!res.ok) {",
  "    throw new Error(`ZZ Both ${String(res.status)}: ${text.slice(0, 400)}`);",
  "  }",
  "  try {",
  "    return JSON.parse(text) as unknown;",
  "  } catch {",
  "    return null;",
  "  }",
  "}",
].join("\n");

/** The fields `recognizeFetchHelper` recovers from ZZ_BOTH_READ — the write helper's cross-check. */
const ZZ_BOTH_FIELDS: FetchHelperFields = {
  local: "zzGet",
  base: "https://api.zzboth.test",
  serviceLabel: "ZZ Both",
  headers: "headers",
};

/** One GET and one POST, so renderReadHelper and renderWriteHelper both fire. */
export const ZZ_BOTH_SPEC = {
  name: "zzboth",
  displayName: "ZZ Both",
  description: "Fixture for a module carrying both fetch helpers.",
  serviceLabel: "ZZ Both",
  style: "hand-rolled",
  env: [{ vars: ["ZZBOTH_TOKEN"], local: "headers", auth: "bearer" }],
  // The hand-written helpers this file reads (`handWritten`): on the servers target a spec like this
  // one otherwise fetches through the shared JSON client — see json-api.test.ts.
  fetchHelper: {
    local: "zzGet",
    base: "https://api.zzboth.test",
    headers: "headers",
    handWritten: true,
  },
  tools: [
    { name: "zzboth_item_list", description: "List items.", path: "/v1/items", args: {} },
    {
      name: "zzboth_item_create",
      description: "Create an item.",
      method: "POST",
      effect: "write",
      args: { title: { type: "string", min: 1 } },
      path: "/v1/items",
    },
  ],
};

export function runWrite(source: string, readHelper?: FetchHelperFields) {
  const statements = parseModule(source);
  const claims = createClaimSet();
  const matched = recognizeWriteHelper(statements, claims, readHelper);
  return {
    fields: matched?.fields,
    passthrough: matched?.passthrough,
    awaitedHeaders: matched?.awaitedHeaders,
    claims,
    statements,
  };
}

// Every write helper recognizeWriteHelper must refuse, each with the reason it exists. One row per
// case: the assertions are identical in all of them — no fields recovered, and nothing claimed.
// Each is one edit away from ZZ_BOTH_WRITE, which the first test pins to real emitter output, so
// a row that stops being a mutation of a producible shape fails there rather than here.
const REFUSED_WRITE_HELPERS: ReadonlyArray<readonly [string, string]> = [
  [
    "refuses `body: string` where the emitter writes `body: string | undefined`",
    ZZ_BOTH_WRITE.replace("body: string | undefined", "body: string"),
  ],
  [
    "refuses a third parameter that is not named `body`",
    ZZ_BOTH_WRITE.replace("body: string | undefined", "payload: string | undefined"),
  ],
  [
    "refuses a catch arm returning { raw: text } — that is the READ helper's jsonFallbackRaw form",
    ZZ_BOTH_WRITE.replace("    return null;", "    return { raw: text };"),
  ],
  [
    "refuses a missing `...(body === undefined ? {} : { body })` spread",
    ZZ_BOTH_WRITE.replace("    ...(body === undefined ? {} : { body }),\n", ""),
  ],
  [
    "refuses a body spread whose guard tests something other than `body === undefined`",
    ZZ_BOTH_WRITE.replace("body === undefined ?", "method === undefined ?"),
  ],
  [
    "refuses `{ body: body }` where the emitter writes the shorthand `{ body }`",
    ZZ_BOTH_WRITE.replace("{} : { body })", "{} : { body: body })"),
  ],
  [
    "refuses `method: method` where the emitter writes the shorthand `method,`",
    ZZ_BOTH_WRITE.replace("    method,", "    method: method,"),
  ],
  [
    "refuses `): Promise<void>`, which shares the head name typeAnnotationName reports",
    ZZ_BOTH_WRITE.replace("): Promise<unknown> {", "): Promise<void> {"),
  ],
  [
    // countFetchCalls, and a real hole rather than defence in depth: the accessor branch of
    // `matchWriteHelperHeaders` accepts ANY zero-argument call, and `fetch()` is one — so without
    // that guard this recovers `fetchHelper.headers: "fetch"`, a spec that re-emits the identical
    // bytes and which therefore no byte-diff could ever catch.
    "refuses a second fetch() call smuggled in as the headers accessor",
    ZZ_BOTH_WRITE.replace("...headers()", "...fetch()"),
  ],
  [
    "refuses a missing Content-Type header",
    ZZ_BOTH_WRITE.replace(
      '{ ...headers(), "Content-Type": "application/json" }',
      "{ ...headers() }",
    ),
  ],
  [
    "refuses an extra statement inserted mid-body, which the whole-function claim would otherwise cover",
    ZZ_BOTH_WRITE.replace(
      "  const text = await res.text();",
      "  const retries = 3;\n  const text = await res.text();",
    ),
  ],
  [
    "refuses a function whose name is exactly `Send` — fetchHelper.local is never empty",
    ZZ_BOTH_WRITE.replaceAll("zzGetSend", "Send"),
  ],
  [
    "refuses a function whose name does not end in Send at all",
    ZZ_BOTH_WRITE.replaceAll("zzGetSend", "zzGetPost"),
  ],
  // No row drops the `async` keyword: the body awaits `fetch` and `res.text()`, so a non-async
  // version of this function is not parseable JavaScript at all. `matchWriteHelperFunction`'s
  // `isAsyncFunction` guard therefore has no reachable near miss to pin — the same reason
  // `recognizeFetchHelper`'s own table has none.
  [
    "refuses a fetch URL template with text after the path expression",
    ZZ_BOTH_WRITE.replace("${path}`, {", "${path}.json`, {"),
  ],
];

describe("recognizeWriteHelper", () => {
  it("recognizes and claims the write helper `<local>Send`, which carries no spec field of its own — every line of renderWriteHelper is derived from fetchHelper, serviceLabel and the presence of a non-GET tool", () => {
    // Real emitter output, not a transcription: the two constants above are pinned against it
    // here so every refusal row below is provably one edit away from a shape renderWriteHelper
    // actually writes.
    const { tools } = emitted(ZZ_BOTH_SPEC);
    expect(tools).toContain(ZZ_BOTH_READ);
    expect(tools).toContain(ZZ_BOTH_WRITE);

    const statements = parseModule(tools);
    const claims = createClaimSet();
    const read = recognizeFetchHelper(statements, claims);
    expect(read?.fields).toEqual(ZZ_BOTH_FIELDS);

    const write = recognizeWriteHelper(statements, claims, read?.fields);
    // It recovers the same fields the read helper does — that is what makes it a cross-check
    // rather than a second source. `deriveSharedStyleSpec` spreads the READ helper's into the
    // spec; these are asserted only to show the two genuinely agree.
    expect(write?.fields).toEqual(ZZ_BOTH_FIELDS);
    expect(write?.passthrough).toBe(false);

    const fn = statements.find((s) => functionName(s) === "zzGetSend");
    expect(fn).toBeDefined();
    expect(claims.covers(fn!)).toBe(true);
  });

  it("recovers the fetch-helper fields on its own when the module has no read helper at all", () => {
    // zzwriteonly's shape: renderReadHelper emits nothing for a connector whose every tool is a
    // write, so `<local>Send` is the only place `local`, `base`, `serviceLabel` and the headers
    // appear. `local` comes off the function's own name, minus the `Send` suffix.
    const { fields, claims, statements } = runWrite(ZZ_BOTH_WRITE);
    expect(fields).toEqual(ZZ_BOTH_FIELDS);
    expect(claims.unclaimed(statements)).toEqual([]);
  });

  it("refuses a `<local>Send` whose error message names a different serviceLabel than the read helper's", () => {
    // Both helpers interpolate spec.serviceLabel, so a module where they disagree is one the
    // emitter cannot have written, and claiming it would derive a spec that regenerates neither.
    // On its own the mutated helper is perfectly well-formed — it recovers "ZZ Other" — which is
    // why only the cross-check can reject it.
    const src = ZZ_BOTH_WRITE.replace("`ZZ Both ${String", "`ZZ Other ${String");
    expect(src).not.toBe(ZZ_BOTH_WRITE);
    expect(runWrite(src).fields?.serviceLabel).toBe("ZZ Other");

    const { fields, claims } = runWrite(src, ZZ_BOTH_FIELDS);
    expect(fields).toBeUndefined();
    expect(claims.claims()).toEqual([]);
  });

  it("refuses a `<local>Send` whose base disagrees with the read helper's", () => {
    const src = ZZ_BOTH_WRITE.replace("https://api.zzboth.test", "https://elsewhere.test");
    expect(src).not.toBe(ZZ_BOTH_WRITE);
    const { fields, claims } = runWrite(src, ZZ_BOTH_FIELDS);
    expect(fields).toBeUndefined();
    expect(claims.claims()).toEqual([]);
  });

  it("refuses a `<local>Send` whose local does not match the read helper's", () => {
    // `${fh.local}Send` and the read helper's own name come from one spec field, so a module
    // where they disagree names a read helper the derived spec would not regenerate.
    const src = ZZ_BOTH_WRITE.replaceAll("zzGetSend", "otherGetSend");
    expect(src).not.toBe(ZZ_BOTH_WRITE);
    expect(runWrite(src).fields?.local).toBe("otherGet");
    expect(runWrite(src, ZZ_BOTH_FIELDS).fields).toBeUndefined();
  });

  it("refuses a `<local>Send` whose headers disagree with the read helper's", () => {
    const src = ZZ_BOTH_WRITE.replace("...headers()", "...otherHeaders()");
    expect(src).not.toBe(ZZ_BOTH_WRITE);
    expect(runWrite(src, ZZ_BOTH_FIELDS).fields).toBeUndefined();
  });

  it("reads inline headers out of the spread, matching what the read helper carries", () => {
    const src = ZZ_BOTH_WRITE.replace(
      "...headers()",
      '...{ "X-Api-Key": apiKey(), Accept: "application/json" }',
    );
    expect(src).not.toBe(ZZ_BOTH_WRITE);
    expect(runWrite(src).fields).toEqual({
      local: "zzGet",
      base: "https://api.zzboth.test",
      serviceLabel: "ZZ Both",
      inlineHeaders: { "X-Api-Key": "${env.apiKey}", Accept: "application/json" },
    });
  });

  it("reads an awaited headers accessor, reporting the await as evidence rather than refusing it", () => {
    // The client-credentials shape (`headerOption` awaits that accessor). This used to be a flat
    // refusal, correct only because `recognizeEnv` did not yet model the accessor that produces
    // it — task 8 landed that recognizer, which makes the shape reachable, so the check became a
    // cross-check in `deriveSharedStyleSpec` (the only place that can see both this helper and
    // the env entry `fetchHelper.headers` names) rather than a refusal here. `awaitedHeaders` is
    // what carries it there; the SPEC fields are unchanged, since which form appears is a fact
    // about the env, not about `fetchHelper`.
    const src = ZZ_BOTH_WRITE.replace("...headers()", "...(await headers())");
    expect(src).not.toBe(ZZ_BOTH_WRITE);
    const { fields, awaitedHeaders } = runWrite(src);
    expect(fields).toEqual(ZZ_BOTH_FIELDS);
    expect(awaitedHeaders).toBe(true);
    expect(runWrite(ZZ_BOTH_WRITE).awaitedHeaders).toBe(false);
  });

  it("still refuses `{ ...(await fetch()), … }` — countFetchCalls, not the accessor branch, is what closes that", () => {
    // `accessorCall` accepts any zero-argument call, awaited or not, and `fetch()` is one — so
    // this would recover `fetchHelper.headers: "fetch"`, a spec that re-emits the IDENTICAL bytes
    // and is therefore invisible to every byte diff. Widening the accessor branch to accept
    // `await` newly puts the awaited form of that hazard in reach; the two-fetch-call guard sees
    // it because `walk` finds the CallExpression inside the AwaitExpression just the same.
    const src = ZZ_BOTH_WRITE.replace("...headers()", "...(await fetch())");
    expect(src).not.toBe(ZZ_BOTH_WRITE);
    expect(runWrite(src).fields).toBeUndefined();
  });

  it("reads the absolute-URL passthrough const, which a query tool's presence puts in both helpers", () => {
    // renderWriteHelper writes the same statement renderFetchHelper does, under the same
    // hasQueryTool gate, and always over `path` — it has no pathPart form. Reused rather than
    // re-implemented: passthroughUrlTemplate already took pathVar as a parameter for this caller.
    const src = ZZ_BOTH_WRITE.replace(
      "  const res = await fetch(`https://api.zzboth.test${path}`, {",
      [
        '  const url = path.startsWith("http") ? path : `https://api.zzboth.test${path}`;',
        "  const res = await fetch(url, {",
      ].join("\n"),
    );
    expect(src).not.toBe(ZZ_BOTH_WRITE);
    const { fields, passthrough, claims, statements } = runWrite(src);
    expect(fields).toEqual(ZZ_BOTH_FIELDS);
    expect(passthrough).toBe(true);
    expect(claims.unclaimed(statements)).toEqual([]);
  });

  it("refuses a write helper that declares the passthrough const and then fetches something else", () => {
    const src = ZZ_BOTH_WRITE.replace(
      "  const res = await fetch(`https://api.zzboth.test${path}`, {",
      [
        '  const url = path.startsWith("http") ? path : `https://api.zzboth.test${path}`;',
        "  const res = await fetch(`https://elsewhere.test`, {",
      ].join("\n"),
    );
    expect(src).not.toBe(ZZ_BOTH_WRITE);
    expect(runWrite(src).fields).toBeUndefined();
  });

  it("recognizes a hoisted base const and claims its module-scope const", () => {
    const src = [
      'const ZZ_API = "https://api.zzboth.test";',
      ZZ_BOTH_WRITE.replace("`https://api.zzboth.test${path}`", "`${ZZ_API}${path}`"),
    ].join("\n");
    const { fields, claims, statements } = runWrite(src);
    expect(fields).toEqual({ ...ZZ_BOTH_FIELDS, baseConst: "ZZ_API" });
    // The same trap recognizeFetchHelper's hoisted-base test closes: without claiming the const's
    // own statement the totality rule re-blocks the connector on a statement:VariableDeclaration.
    expect(claims.unclaimed(statements)).toEqual([]);
  });

  it("returns undefined for a module with no `Send` function at all", () => {
    expect(runWrite(ZZ_BOTH_READ).fields).toBeUndefined();
  });

  // Every REFUSED_WRITE_HELPERS row: no fields recovered, and nothing claimed. See that table for
  // each case's own rationale. Each row asserts it actually mutated ZZ_BOTH_WRITE first — a
  // `replace` whose needle stopped matching would otherwise assert the pristine shape is refused,
  // which is the opposite of what the row claims.
  it.each(REFUSED_WRITE_HELPERS)("%s", (_name, src) => {
    expect(src).not.toBe(ZZ_BOTH_WRITE);
    const { fields, claims } = runWrite(src);
    expect(fields).toBeUndefined();
    expect(claims.claims()).toEqual([]);
  });
});
