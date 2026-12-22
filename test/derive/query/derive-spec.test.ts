/** The query branch end to end, through deriveSpec. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { createClaimSet } from "../../../src/derive/claims.ts";
import { deriveSpec } from "../../../src/derive/index.ts";
import { recognizeTools } from "../../../src/derive/server/tools-hand.ts";
import { initFormatter } from "../../../src/format.ts";
import {
  corrupt,
  emit,
  emittedServer,
  HAND_SPEC,
  HOISTED_BASE_SPEC,
  registrationStatements,
  SPEC,
} from "./query-specs.ts";

/**
 * A query tool beside a tool whose path is fully static and therefore QUOTED — one of the two
 * pairs `voteStaticPathStyle` would block on if the query tool voted. See the abstention tests.
 */
const MIXED_QUOTED_SPEC = {
  ...SPEC,
  tools: [...SPEC.tools, { name: "zzqueryunit_ping", description: "Ping.", path: "/v1/ping" }],
};

/**
 * The MIRROR of it: the same pair under `staticPathStyle: "template"`, where the static tool
 * votes "template" and a query tool voting "quoted" would block instead. Abstention has two
 * directions and the quoted case alone proves only one — neither `discord` nor `google-meet`
 * covers this one, both using the schema's "quoted" default.
 */
const MIXED_TEMPLATE_SPEC = {
  ...MIXED_QUOTED_SPEC,
  fetchHelper: { ...SPEC.fetchHelper, staticPathStyle: "template" },
};

/** The mirror of `MIXED_TEMPLATE_SPEC` for the hand-rolled style — see that constant. */
const HAND_TEMPLATE_SPEC = {
  ...HAND_SPEC,
  fetchHelper: { ...HAND_SPEC.fetchHelper, staticPathStyle: "template" },
};

/**
 * `${env.X}` inside `fetchHelper.base` is legal for a hand-rolled connector — ConnectorSpecSchema
 * scopes that prohibition to rest-kit — and `baseExpr` resolves it, so the base reaches `new URL`
 * as an ACCESSOR CALL rather than text. Deriving it is refused deliberately, in the two places the
 * two forms reach: an accessor with nothing ahead of it produces an empty leading quasi, which
 * `prefixedPath` refuses (it is not the hoisted-const form it looks like); one with text ahead of
 * it takes the literal branch and is refused by `rebaseQueryTools`, since `base` still spells the
 * accessor `${env.apiRoot}` and no rendered quasi can contain those characters.
 */
const ENV_BASE_SPEC = {
  ...HAND_SPEC,
  env: [
    { vars: ["ZZQUERYHAND_URL"], local: "apiRoot", default: "https://api.zzqueryhand.test" },
    { vars: ["ZZQUERYHAND_TOKEN"], local: "headers", auth: "bearer" },
  ],
  fetchHelper: { local: "zzGet", base: "${env.apiRoot}", headers: "headers", handWritten: true },
};

const ENV_PREFIXED_BASE_SPEC = {
  ...ENV_BASE_SPEC,
  fetchHelper: { ...ENV_BASE_SPEC.fetchHelper, base: "https://${env.apiRoot}/api" },
};

/**
 * A query tool with NO hoisted arg, beside a concise one. `renderTool`'s query branch returns its
 * block form BEFORE the `used.size === 0 && spec.handlerStyle === "concise"` test is reached, so
 * this block is one a "concise" connector emits — and counting it as `handlerStyle` evidence would
 * make `recognizeTools` refuse the pair outright (block-without-hoists beside concise).
 */
const HOISTLESS_QUERY_SPEC = {
  ...HAND_SPEC,
  tools: [
    {
      name: "zzqueryhand_list",
      description: "List items.",
      path: "/v1/items",
      args: { q: { type: "string" }, after: { type: "string", optional: true } },
      query: [
        { name: "q", arg: "q" },
        { name: "after", arg: "after", omitWhen: "absent" },
      ],
    },
    { name: "zzqueryhand_ping", description: "Ping.", path: "/v1/ping" },
  ],
};

beforeAll(async () => {
  await initFormatter();
  await initParser();
});

describe("the query branch inside deriveSpec", () => {
  function derive(files: Map<string, string>, tools = files.get("src/tools.ts")!) {
    return deriveSpec({
      server: files.get("src/server.ts")!,
      tools,
      manifest: files.get("nimbus.extension.json")!,
    });
  }

  function expectRoundTrip(spec: unknown): void {
    const files = emit(spec);
    const derivation = derive(files);
    if (!derivation.ok) throw new Error(derivation.blockers.map((b) => b.kind).join(", "));
    const reEmitted = emit(derivation.spec);
    expect([...reEmitted.keys()].sort()).toEqual([...files.keys()].sort());
    for (const [path, content] of files) expect(reEmitted.get(path)).toBe(content);
  }

  it("round-trips a query connector with a literal base", () => {
    expectRoundTrip(SPEC);
  });

  it("round-trips a query connector with a hoisted base const", () => {
    expectRoundTrip(HOISTED_BASE_SPEC);
  });

  /**
   * The abstention that matters: `renderPath`'s fast path is `if (!dynamic && prefix === "")`, so
   * a query tool's non-empty prefix forces the template branch whatever `staticPathStyle` says.
   *
   * Both directions, because there are two plausible wrong votes and each is INVISIBLE against
   * one of the two static styles. A recognizer reporting the shape of the PREFIXED template votes
   * "template" (a literal base plus a static path is a zero-expression template literal), which
   * only disagrees with a `quoted` connector; a recognizer reporting the shape of the STRIPPED
   * path votes "quoted" (`/v1/items` carries no placeholder), which only disagrees with a
   * `template` one. Each was confirmed to fail exactly one of the two tests below, by forcing
   * that vote in `recognizeOneCall` and running them.
   *
   * The `expectRoundTrip` in each case carries the "not blocked" half — a `deriveSpec` reporting
   * `style:mixed-static-path` throws there.
   */
  function expectQueryToolAbstains(spec: unknown, expected: string | undefined): void {
    const derivation = derive(emit(spec));
    if (!derivation.ok) throw new Error(derivation.blockers.map((b) => b.kind).join(", "));
    const fetchHelper = derivation.spec.fetchHelper as Record<string, unknown>;
    expect(fetchHelper.staticPathStyle).toBe(expected);
    expectRoundTrip(spec);
  }

  it("does not let a query tool vote `template` against a quoted static path", () => {
    // Omitted, not "quoted": deriveRestKitSpec drops the value that reproduces the schema default.
    expectQueryToolAbstains(MIXED_QUOTED_SPEC, undefined);
  });

  it("does not let a query tool vote `quoted` against a template static path", () => {
    expectQueryToolAbstains(MIXED_TEMPLATE_SPEC, "template");
  });

  function expectBasePrefixMismatch(files: Map<string, string>, server: string): void {
    const derivation = derive(files, server);
    expect(derivation.ok).toBe(false);
    if (derivation.ok) return;
    expect(derivation.blockers.map((b) => b.kind)).toContain("query:base-prefix-mismatch");
  }

  it("blocks a hoisted prefix naming a const other than the fetch helper's baseConst", () => {
    const files = emit(HOISTED_BASE_SPEC);
    expectBasePrefixMismatch(
      files,
      corrupt(files.get("src/tools.ts")!, "${ZZ_BASE}/v1/items", "${OTHER}/v1/items"),
    );
  });

  it("blocks a literal prefix that is not the fetch helper's base", () => {
    const files = emit(SPEC);
    expectBasePrefixMismatch(
      files,
      corrupt(
        files.get("src/tools.ts")!,
        "new URL(`https://api.zzqueryunit.test/v1/items`)",
        "new URL(`https://other.test/v1/items`)",
      ),
    );
  });

  // The other half of that guard: a LITERAL prefix in a module whose fetch helper hoists its
  // base is a combination `baseExpr` cannot write — it returns one form or the other for the
  // whole connector — so it is refused rather than accepted on the strength of the text alone.
  it("blocks a literal prefix in a module whose fetch helper hoists its base", () => {
    const files = emit(HOISTED_BASE_SPEC);
    expectBasePrefixMismatch(
      files,
      corrupt(
        files.get("src/tools.ts")!,
        "new URL(`${ZZ_BASE}/v1/items`)",
        "new URL(`https://api.zzqueryunit.test/v1/items`)",
      ),
    );
  });
});

describe("the hand-rolled query branch inside deriveSpec", () => {
  function derive(files: Map<string, string>, tools = files.get("src/tools.ts")!) {
    return deriveSpec({
      server: files.get("src/server.ts")!,
      tools,
      manifest: files.get("nimbus.extension.json")!,
    });
  }

  function expectRoundTrip(spec: unknown): void {
    const files = emit(spec);
    const derivation = derive(files);
    if (!derivation.ok) throw new Error(derivation.blockers.map((b) => b.kind).join(", "));
    const reEmitted = emit(derivation.spec);
    expect([...reEmitted.keys()].sort()).toEqual([...files.keys()].sort());
    for (const [path, content] of files) expect(reEmitted.get(path)).toBe(content);
  }

  function expectBlockers(files: Map<string, string>, server: string, kind: string): void {
    const derivation = derive(files, server);
    expect(derivation.ok).toBe(false);
    if (derivation.ok) return;
    expect(derivation.blockers.map((b) => b.kind)).toContain(kind);
  }

  it("round-trips a hand-rolled query connector", () => {
    expectRoundTrip(HAND_SPEC);
  });

  it("recovers a non-GET query tool's method through the same reader a plain tool uses", () => {
    // Not a full deriveSpec round trip — but no longer because it COULDN'T be one. This used to
    // say the emitted `zzGetSend` was "a write helper no recognizer in this plan claims", so the
    // module blocked on that statement. `recognizeWriteHelper` has since landed, and this exact
    // module now derives and re-emits byte-identically (verified directly; `zzwriteonly` is the
    // fixture that holds the same path in the round-trip suite).
    //
    // recognizeTools is still run directly, because the assertion is narrow on purpose: that the
    // query branch recovers `method` through the same reader a plain tool uses. Reading it off
    // recognizeTools' own result names that reader; a whole-spec comparison would prove the same
    // byte equality every round-trip fixture already proves, and would go green even if `method`
    // arrived by some other route.
    const source = emittedServer({
      ...HAND_SPEC,
      tools: [{ ...HAND_SPEC.tools[0]!, method: "POST" }],
    });
    const result = recognizeTools(registrationStatements(source), createClaimSet(), "zzGet");
    expect(result?.tools.map((t) => (t as { method?: string }).method)).toEqual(["POST"]);
  });

  /**
   * The abstention, in both directions, exactly as the rest-kit half tests it — `renderPath`'s
   * `!dynamic && prefix === ""` fast path is shared by the two styles, so a hand-rolled query
   * tool carries no `staticPathStyle` evidence either. Each `expectRoundTrip` carries the "not
   * blocked" half: a deriveSpec reporting `style:mixed-static-path` throws there.
   */
  function expectQueryToolAbstains(spec: unknown, expected: string | undefined): void {
    const derivation = derive(emit(spec));
    if (!derivation.ok) throw new Error(derivation.blockers.map((b) => b.kind).join(", "));
    const fetchHelper = derivation.spec.fetchHelper as Record<string, unknown>;
    expect(fetchHelper.staticPathStyle).toBe(expected);
    expectRoundTrip(spec);
  }

  it("does not let a hand-rolled query tool vote `template` against a quoted static path", () => {
    // Omitted, not "quoted": deriveSharedStyleSpec drops the value reproducing the schema default.
    expectQueryToolAbstains(HAND_SPEC, undefined);
  });

  it("does not let a hand-rolled query tool vote `quoted` against a template static path", () => {
    expectQueryToolAbstains(HAND_TEMPLATE_SPEC, "template");
  });

  it("does not let a hoistless query tool vote `block` against a concise tool", () => {
    // Without the abstention this pair is refused outright by recognizeTools (a block with no
    // hoists beside a concise handler matches neither connector-wide handlerStyle), so a passing
    // round trip is the assertion.
    expectRoundTrip(HOISTLESS_QUERY_SPEC);
  });

  it("blocks a literal prefix that is not the hand-rolled fetch helper's base", () => {
    const files = emit(HAND_SPEC);
    expectBlockers(
      files,
      corrupt(
        files.get("src/tools.ts")!,
        "new URL(`https://api.zzqueryhand.test/v1/items`)",
        "new URL(`https://other.test/v1/items`)",
      ),
      "query:base-prefix-mismatch",
    );
  });

  // The env-ref base, refused in both of the places its two forms reach — see ENV_BASE_SPEC.
  // Neither is a mis-derivation: an `${env.X}` base is decided per request, so no static split of
  // the `new URL(...)` template can separate it from the path.

  it("refuses an ${env.X} base with nothing ahead of it, at the new URL template", () => {
    const derivation = derive(emit(ENV_BASE_SPEC));
    expect(derivation.ok).toBe(false);
    // prefixedPath refuses, so no tool recognizes and every reg() statement stays unclaimed —
    // reported by the totality rule rather than by a named cross-check.
    if (!derivation.ok) expect(derivation.blockers.map((b) => b.kind)).toContain("call:reg");
  });

  it("reads an ${env.X} base back through the shared client, whose query path is relative", () => {
    // What the two refusals around this test cannot carry, the shared client can: its query run
    // never splices the base into the path, so nothing has to split it back off.
    for (const spec of [ENV_BASE_SPEC, ENV_PREFIXED_BASE_SPEC]) {
      const { handWritten: _, ...fetchHelper } = spec.fetchHelper;
      const shared = { ...spec, fetchHelper };
      const files = emit(shared);
      expect(files.get("src/tools.ts")).toContain("const search = new URLSearchParams();");
      const derivation = derive(files);
      expect(derivation.ok).toBe(true);
      if (!derivation.ok) continue;
      expect(emit(derivation.spec)).toEqual(files);
    }
  });

  it("refuses an ${env.X} base with text ahead of it, at the base cross-check", () => {
    const derivation = derive(emit(ENV_PREFIXED_BASE_SPEC));
    expect(derivation.ok).toBe(false);
    if (!derivation.ok) {
      expect(derivation.blockers.map((b) => b.kind)).toContain("query:base-prefix-mismatch");
    }
  });

  // The passthrough cross-check, both directions. `hasQueryTool` decides the read helper's line
  // from the SET of tools, so neither recognizer can see the other's evidence on its own.

  const PASSTHROUGH_LINE =
    '  const url = path.startsWith("http") ? path : `https://api.zzqueryhand.test${path}`;\n' +
    "  const res = await fetch(url, { headers: headers() });";
  const PLAIN_FETCH_LINE =
    "  const res = await fetch(`https://api.zzqueryhand.test${path}`, { headers: headers() });";

  it("blocks a read helper carrying the passthrough line with no query tool behind it", () => {
    const files = emit({ ...HAND_SPEC, tools: [HAND_SPEC.tools[1]!] });
    expectBlockers(
      files,
      corrupt(files.get("src/tools.ts")!, PLAIN_FETCH_LINE, PASSTHROUGH_LINE),
      "fetch-helper:query-passthrough-mismatch",
    );
  });

  it("blocks a query tool whose read helper lacks the passthrough line", () => {
    const files = emit(HAND_SPEC);
    expectBlockers(
      files,
      corrupt(files.get("src/tools.ts")!, PASSTHROUGH_LINE, PLAIN_FETCH_LINE),
      "fetch-helper:query-passthrough-mismatch",
    );
  });
});
