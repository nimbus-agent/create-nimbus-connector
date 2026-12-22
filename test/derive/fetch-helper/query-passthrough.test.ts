/** The const a query tool passes its parameters through. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { initFormatter } from "../../../src/format.ts";
import { GRAFANA, NEWRELIC, run } from "./sample-helpers.ts";

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

describe("recognizeFetchHelper", () => {
  // --- The absolute-URL passthrough, emitted IFF the spec declares a query tool (hasQueryTool,
  // src/emit/server/fetch-helper.ts). Recovered as EVIDENCE about the tools, not as a
  // `fetchHelper` field: `deriveSharedStyleSpec` cross-checks it against the recognized tools,
  // and test/derive/query/derive-spec.test.ts drives both directions of that check end to end.

  describe("the query-tool passthrough const", () => {
    /** The zzquery-shaped read helper: no normalizeLeadingSlash, so the passthrough reads `path`. */
    const PASSTHROUGH = [
      "async function zzGet(path: string): Promise<unknown> {",
      '  const url = path.startsWith("http") ? path : `https://api.zzquery.test${path}`;',
      "  const res = await fetch(url, { headers: headers() });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`ZZ Query ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n");

    /**
     * The same helper with `normalizeLeadingSlash` as well — the only combination in which the
     * passthrough reads `pathPart` rather than `path`, and the only one in which the leading-slash
     * guard is widened. `renderFetchHelper` orders the two so the absolute-URL test runs BEFORE
     * the leading-slash rule; a URL forced through `` `/${path}` `` would emit "/https://…".
     */
    const NORMALIZED_PASSTHROUGH = [
      "async function zzGet(path: string): Promise<unknown> {",
      '  const pathPart = path.startsWith("http") || path.startsWith("/") ? path : `/${path}`;',
      '  const url = pathPart.startsWith("http") ? pathPart : `${baseUrl()}${pathPart}`;',
      "  const res = await fetch(url, {",
      "    headers: authHeaders(),",
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`ZZ Query ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n");

    it("recovers the base from the passthrough const, not from the fetch call's own argument", () => {
      // The fetch call now receives the bare identifier `url`, so a recognizer still reading its
      // first argument as the base template would refuse the helper outright.
      const { fields, passthrough, claims, statements } = run(PASSTHROUGH);
      expect(fields).toEqual({
        local: "zzGet",
        base: "https://api.zzquery.test",
        serviceLabel: "ZZ Query",
        headers: "headers",
      });
      expect(passthrough).toBe(true);
      expect(claims.unclaimed(statements)).toEqual([]);
    });

    it("reads the passthrough over `pathPart` when normalizeLeadingSlash also asked for that const", () => {
      const { fields, passthrough } = run(NORMALIZED_PASSTHROUGH);
      expect(fields).toEqual({
        local: "zzGet",
        base: "${env.baseUrl}",
        serviceLabel: "ZZ Query",
        headers: "authHeaders",
        normalizeLeadingSlash: true,
      });
      expect(passthrough).toBe(true);
    });

    it("reports passthrough: false for a helper with no query tool behind it", () => {
      // NEWRELIC is byte-locked and declares no query tool, so this is the negative half of the
      // cross-check's input, taken from a shape that could not drift without failing the
      // since-retired diff:golden.
      expect(run(NEWRELIC).passthrough).toBe(false);
    });

    it("refuses the widened leading-slash guard without the passthrough const it comes with", () => {
      // Both are written from the same `hasQueryTool(spec)` call, so one alone is a shape
      // renderFetchHelper cannot produce — GRAFANA's own guard, widened and nothing else.
      const src = GRAFANA.replace(
        'path.startsWith("/") ? path',
        'path.startsWith("http") || path.startsWith("/") ? path',
      );
      expect(src).not.toBe(GRAFANA);
      const { fields, claims } = run(src);
      expect(fields).toBeUndefined();
      expect(claims.claims()).toEqual([]);
    });

    it("refuses the passthrough const beside an un-widened leading-slash guard", () => {
      // The mirror: the passthrough is present, but the guard ahead of it was never widened, so
      // an absolute URL would already have been mangled into "/https://…" one statement earlier.
      const src = NORMALIZED_PASSTHROUGH.replace(
        'path.startsWith("http") || path.startsWith("/") ? path',
        'path.startsWith("/") ? path',
      );
      expect(src).not.toBe(NORMALIZED_PASSTHROUGH);
      const { fields, claims } = run(src);
      expect(fields).toBeUndefined();
      expect(claims.claims()).toEqual([]);
    });

    it("refuses a passthrough const guarding `path` where the helper normalized it into `pathPart`", () => {
      // Both halves of the ternary are rewritten, so they still AGREE with each other — the fault
      // is that they name the wrong variable, one the leading-slash rule above has already
      // superseded. Caught by the httpArm/passthrough cross-check: the widened guard is still
      // there, but no passthrough const over `pathPart` is found beside it.
      const src = NORMALIZED_PASSTHROUGH.replace(
        'const url = pathPart.startsWith("http") ? pathPart',
        'const url = path.startsWith("http") ? path',
      );
      expect(src).not.toBe(NORMALIZED_PASSTHROUGH);
      expect(run(src).fields).toBeUndefined();
    });

    it("refuses a passthrough template interpolating a variable other than the one it guards", () => {
      // The wrong-claim hole this closes: the ternary's test and consequent agree on `pathPart`,
      // but the base template interpolates the UN-NORMALIZED `path`, so every field recovers
      // byte-identically and the derived spec re-emits a helper that fetches a different URL —
      // accepted, not rejected, until `passthroughUrlTemplate` pinned the template's own
      // interpolation too. Two checks now refuse it: that pin, and `reconstructBase`'s own, which
      // stopped accepting any identifier in the same fix round. Kept as a pair on purpose — this
      // test names the shape, and either side losing its pin should still fail something.
      const src = NORMALIZED_PASSTHROUGH.replace(
        "`${baseUrl()}${pathPart}`",
        "`${baseUrl()}${path}`",
      );
      expect(src).not.toBe(NORMALIZED_PASSTHROUGH);
      const { fields, claims } = run(src);
      expect(fields).toBeUndefined();
      expect(claims.claims()).toEqual([]);
    });

    it("refuses a passthrough template interpolating a variable that is not a path at all", () => {
      const src = NORMALIZED_PASSTHROUGH.replace(
        "`${baseUrl()}${pathPart}`",
        "`${baseUrl()}${bogusVar}`",
      );
      expect(src).not.toBe(NORMALIZED_PASSTHROUGH);
      expect(run(src).fields).toBeUndefined();
    });

    it("refuses a helper that declares the passthrough const and then fetches something else", () => {
      const src = PASSTHROUGH.replace("await fetch(url,", "await fetch(`https://elsewhere.test`,");
      expect(src).not.toBe(PASSTHROUGH);
      expect(run(src).fields).toBeUndefined();
    });
  });
});
