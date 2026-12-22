/** What the read and write helpers share, and their cross-check against the tools' methods. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { deriveSpec } from "../../../src/derive/index.ts";
import { initFormatter } from "../../../src/format.ts";
import { emitted, NEWRELIC, run } from "./sample-helpers.ts";
import { runWrite, ZZ_BOTH_READ, ZZ_BOTH_SPEC, ZZ_BOTH_WRITE } from "./sample-write-helpers.ts";

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

/**
 * The run both THROWING helpers end with — the fetch call, `const text = await res.text();`, the
 * `!res.ok` guard and exactly one closing statement — is read by one matcher for both
 * (`matchThrowingFetchTail`). Every mutation of that run is applied to the read helper AND the
 * write helper, so a walk that stopped going through the shared matcher, and with it any one of
 * these checks, fails here by name.
 */
describe("the throwing tail both fetch helpers share", () => {
  const TEXT_LINE = "  const text = await res.text();\n";
  const GUARD_RE = / {2}if \(!res\.ok\) \{\n {4}throw [^\n]*\n {2}\}\n/;

  function guardOf(source: string): string {
    const guard = GUARD_RE.exec(source)?.[0];
    if (guard === undefined) throw new Error("no !res.ok guard in the source");
    return guard;
  }

  // The first two keep the run at four statements, so each is refused by the one check it names
  // and not by the count; the rest change the count or the order.
  const MUTATIONS: ReadonlyArray<readonly [string, (source: string) => string]> = [
    [
      "reads the body with res.json() instead",
      (s) => s.replace("await res.text();", "await res.json();"),
    ],
    ["tests res.ok without negating it", (s) => s.replace("if (!res.ok) {", "if (res.ok) {")],
    ["drops the text() read", (s) => s.replace(TEXT_LINE, "")],
    ["drops the !res.ok guard", (s) => s.replace(GUARD_RE, "")],
    [
      "puts the guard ahead of the text() read",
      (s) => s.replace(guardOf(s), "").replace(TEXT_LINE, `${guardOf(s)}${TEXT_LINE}`),
    ],
    [
      "ends at the guard, with no closing statement",
      (s) => `${s.slice(0, s.indexOf(guardOf(s)) + guardOf(s).length)}}`,
    ],
    ["carries a second closing statement", (s) => s.replace(/\n\}$/, "\n  return null;\n}")],
  ];

  const HELPERS = [
    ["the read helper", NEWRELIC, (source: string) => run(source)],
    ["the write helper", ZZ_BOTH_WRITE, (source: string) => runWrite(source)],
  ] as const;

  for (const [helper, pristine, recognize] of HELPERS) {
    it(`recognizes ${helper} unmutated, so every refusal below is the mutation's`, () => {
      expect(recognize(pristine).fields).toBeDefined();
    });

    for (const [mutation, mutate] of MUTATIONS) {
      it(`refuses ${helper} when it ${mutation}`, () => {
        const corrupted = mutate(pristine);
        expect(corrupted).not.toBe(pristine);
        const { fields, claims } = recognize(corrupted);
        expect(fields).toBeUndefined();
        expect(claims.claims()).toEqual([]);
      });
    }
  }
});

/**
 * Which HELPERS a module carries is decided entirely by its tools (`renderReadHelper` /
 * `renderWriteHelper`), so each one's presence is evidence to be held against the recognized
 * tools — the same class of cross-check `fetch-helper:query-passthrough-mismatch` already applies
 * one recognizer later. Neither recognizer can see the other's evidence, so `deriveSharedStyleSpec`
 * is where both are checked.
 *
 * The check is symmetric (`h.present !== h.called`) and so are the tests: four cases, one per
 * role per direction. The PRESENT-but-uncalled pair adds a whole valid, agreeing helper to a
 * module that would not have one; the CALLED-but-absent pair removes one from the module that
 * has both. Either way every remaining helper matches, every tool recognizes, and nothing is left
 * unclaimed — so only the cross-check can reject them, which is the point of building them this
 * way rather than by corrupting a helper.
 *
 * The absent-helper direction is the one that matters most, and it is not hypothetical: nothing
 * in `fetchCall` (tools-hand.ts) checks that the function a `reg()` handler calls actually EXISTS,
 * so without this half a module with a GET tool and no read helper would derive and re-emit one.
 */
describe("the fetch helpers' presence is cross-checked against the tools' methods", () => {
  /** `source` with `helper` spliced in ahead of the wiring, where the emitter puts its helpers. */
  function withExtraHelper(source: string, helper: string): string {
    const anchor = "export const ZZBOTH_TOOL_NAMES";
    expect(source).toContain(anchor);
    return source.replace(anchor, `${helper}\n\n${anchor}`);
  }

  /** `source` with one of its helper functions deleted, the tools that call it left in place. */
  function withoutHelper(source: string, helper: string): string {
    expect(source).toContain(helper);
    return source.replace(helper, "");
  }

  function blockerKinds(spec: unknown, mutate: (tools: string) => string): string[] {
    const { server, tools, manifest } = emitted(spec);
    const derivation = deriveSpec({ server, tools: mutate(tools), manifest });
    expect(derivation.ok).toBe(false);
    return derivation.ok ? [] : derivation.blockers.map((b) => b.kind);
  }

  const WRITE_ONLY = { ...ZZ_BOTH_SPEC, tools: [ZZ_BOTH_SPEC.tools[1]] };
  const READ_ONLY = { ...ZZ_BOTH_SPEC, tools: [ZZ_BOTH_SPEC.tools[0]] };

  it("refuses a read helper no tool would call — renderReadHelper emits none for a write-only spec", () => {
    // Sanity: on its own this spec derives, and emits no read helper at all.
    expect(emitted(WRITE_ONLY).tools).not.toContain("async function zzGet(");
    expect(deriveSpec(emitted(WRITE_ONLY)).ok).toBe(true);
    expect(blockerKinds(WRITE_ONLY, (s) => withExtraHelper(s, ZZ_BOTH_READ))).toEqual([
      "fetch-helper:read-helper-mismatch",
    ]);
  });

  /**
   * A regression test for a gap Task 7 opened and closed in the same change: a stub carries no
   * `method`, and before this file's own `deriveSharedStyleSpec` fix, `toolsResult.tools.some((t)
   * => t.method === undefined)` counted that `undefined` as "a tool calls the read helper" —
   * exactly what a genuine GET tool's `undefined` method means too, so the two were
   * indistinguishable to that check. Reverting the fix (excluding `impl: "stub"` tools from the
   * "called" evidence) makes this fail with `fetch-helper:read-helper-mismatch`: the read helper
   * stays correctly ABSENT (nothing calls it — the stub throws, it never fetches), but the old
   * check would have reported it as wrongly called anyway, blocking a connector this generator
   * can regenerate byte-for-byte.
   */
  it("does not let a stub's undefined method read as read-helper evidence — the helper stays correctly absent", () => {
    const writeOnlyWithStub = {
      ...WRITE_ONLY,
      tools: [
        ...WRITE_ONLY.tools,
        { name: "zzboth_stub", description: "Not yet implemented.", impl: "stub" },
      ],
    };
    expect(emitted(writeOnlyWithStub).tools).not.toContain("async function zzGet(");
    expect(deriveSpec(emitted(writeOnlyWithStub)).ok).toBe(true);
  });

  it("refuses a write helper no tool would call — renderWriteHelper emits none for an all-GET spec", () => {
    expect(emitted(READ_ONLY).tools).not.toContain("zzGetSend");
    expect(deriveSpec(emitted(READ_ONLY)).ok).toBe(true);
    expect(blockerKinds(READ_ONLY, (s) => withExtraHelper(s, ZZ_BOTH_WRITE))).toEqual([
      "fetch-helper:write-helper-mismatch",
    ]);
  });

  it("refuses a GET tool whose read helper is missing — the half nothing else would catch", () => {
    // The module has both tools and only `zzGetSend`. `recognizeTools` takes its `helperLocal`
    // from the write helper (`zzGetSend` -> `zzGet`) and happily recognizes the GET call, because
    // no recognizer verifies the callee exists — so the derived spec would re-emit a read helper
    // this module never had. Both helpers are otherwise untouched and everything is claimed.
    expect(deriveSpec(emitted(ZZ_BOTH_SPEC)).ok).toBe(true);
    expect(blockerKinds(ZZ_BOTH_SPEC, (s) => withoutHelper(s, ZZ_BOTH_READ))).toEqual([
      "fetch-helper:read-helper-mismatch",
    ]);
  });

  it("refuses a non-GET tool whose write helper is missing", () => {
    expect(blockerKinds(ZZ_BOTH_SPEC, (s) => withoutHelper(s, ZZ_BOTH_WRITE))).toEqual([
      "fetch-helper:write-helper-mismatch",
    ]);
  });
});
