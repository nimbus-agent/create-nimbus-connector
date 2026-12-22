/** Return type, async and Record type arguments of an emitted accessor are pinned. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { run } from "./run-recognize-env.ts";
import { SPLIT_BEARER_READER, SPLIT_BEARER_WRAPPER } from "./split-bearer.test.ts";

beforeAll(async () => {
  await initParser();
});

/**
 * The-honest-histogram's task 1, Finding B: matchSplitBearerReader, matchSplitBearerWrapper,
 * recognizeBasicAuth and recognizeOne previously read a function's body and its name but never
 * its return-type annotation or its async-ness, so a function whose TEXT the emitter cannot write
 * still read as a match — `async function headers(): Promise<number>` read exactly like
 * `function headers(): Record<string, string>`. Each `.replace()` below is preceded by an
 * `expect(...).not.toBe(...)` guard — the same discipline test/derive/search-filter.test.ts's
 * corruption tests use — so a no-op replace (because the emitter stopped writing that text)
 * cannot silently stop testing anything.
 */
describe("recognizeEnv: return-type and async pinning (Finding B)", () => {
  it("refuses a split-bearer reader annotated something other than `: string` — renderSplitAccessor always writes `(): string`", () => {
    const corruptedReader = SPLIT_BEARER_READER.replace(
      "function apiToken(): string {",
      "function apiToken(): unknown {",
    );
    expect(corruptedReader).not.toBe(SPLIT_BEARER_READER);
    const source = [corruptedReader, "", SPLIT_BEARER_WRAPPER].join("\n\n");
    const { entries, unclaimed } = run(source);
    // Neither statement is claimed: the reader fails both matchSplitBearerReader's new
    // annotation check (inside the pairing loop) and recognizeOne's identical check (the plain-
    // accessor fallback), and the wrapper is never even offered to the pairing logic once the
    // reader itself is refused there.
    expect(entries).toEqual([]);
    expect(unclaimed).toHaveLength(2);
  });

  it("refuses an async split-bearer wrapper — renderSplitAccessor never writes `async` on either half", () => {
    const corruptedWrapper = SPLIT_BEARER_WRAPPER.replace(
      "function authHeader(): Record<string, string> {",
      "async function authHeader(): Promise<Record<string, string>> {",
    );
    expect(corruptedWrapper).not.toBe(SPLIT_BEARER_WRAPPER);
    const source = [SPLIT_BEARER_READER, "", corruptedWrapper].join("\n\n");
    const { entries, unclaimed } = run(source);
    // No tokenLocal-carrying entry forms — matchSplitBearerWrapper refuses the async half, the
    // same "no pair" outcome the hand-written cases in "recognizeEnv: split-bearer pair
    // (tokenLocal)" above cover. The untouched reader is BYTE-IDENTICAL to a plain required
    // accessor (its own docstring), so it still falls back through the plain-accessor branch
    // exactly as "falls back to a plain required entry when no wrapper follows the reader"
    // (above) already establishes; the async wrapper itself now matches neither
    // recognizeBasicAuth nor recognizeOne (both refuse async before reading anything else) and
    // stays unclaimed.
    expect(entries).toEqual([
      { vars: ["MERCURY_TOKEN"], local: "apiToken", bindings: ["t"], required: true },
    ]);
    expect(unclaimed).toHaveLength(1);
  });

  it("refuses a basic accessor annotated something other than `: Record<string, string>` — renderBasic always writes that", () => {
    const pristine = [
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
    const corrupted = pristine.replace(
      "function authHeader(): Record<string, string> {",
      "function authHeader(): unknown {",
    );
    expect(corrupted).not.toBe(pristine);
    const { entries, unclaimed } = run(corrupted);
    // recognizeBasicAuth refuses on the annotation; recognizeOne never competes for this
    // read/guard/read/guard shape at all (its own docstring), so nothing else claims it either.
    expect(entries).toEqual([]);
    expect(unclaimed).toHaveLength(1);
  });

  it("refuses a plain accessor whose annotation contradicts its auth shape — renderEnvAccessor writes `: string` for a bare read and `: Record<string, string>` for an auth one", () => {
    const pristine = [
      "function authHeaders(): Record<string, string> {",
      '  const tok = process.env["GRAFANA_API_TOKEN"]?.trim();',
      '  if (tok === undefined || tok === "") {',
      '    throw new Error("GRAFANA_API_TOKEN is not set");',
      "  }",
      '  return { Authorization: `Bearer ${tok}`, Accept: "application/json" };',
      "}",
    ].join("\n");
    const corrupted = pristine.replace(
      "function authHeaders(): Record<string, string> {",
      "function authHeaders(): string {",
    );
    expect(corrupted).not.toBe(pristine);
    const { entries, unclaimed } = run(corrupted);
    expect(entries).toEqual([]);
    expect(unclaimed).toHaveLength(1);
  });
});

/**
 * The PR-review finding on top of Finding B above, and the SEVENTH instance of this branch's
 * defining defect class: the four matchers Finding B pinned checked `typeAnnotationName(...) ===
 * "Record"`, and `typeAnnotationName` reports a type reference's HEAD NAME only (its own
 * docstring). `Record<string, number>` and `Record<unknown, unknown>` satisfied that check, while
 * `renderEnvAccessor`, `renderSplitAccessor`, `renderBasic` and `renderClientCredentials`
 * (src/emit/server/env.ts) write exactly `Record<string, string>` and no other instantiation. Such
 * a module recovers IDENTICAL `EnvEntry` fields and re-emits `Record<string, string>` — different
 * bytes, an unchanged spec, and nothing that could see it: the since-retired `diff:golden` compared
 * emitted output against the corpus, the round trip emits the annotation going in and coming out,
 * and the totality rule detects statements nobody claimed, not statements claimed wrongly.
 *
 * `hasWriteHelperSignature` (src/derive/server/fetch-helper.ts) already pinned `Promise`'s own
 * type argument for exactly this reason, through the `typeArguments` accessor added for it. One
 * module pinned; its sibling did not. `isStringRecord` is now the single guard both halves of that
 * asymmetry answer to.
 */
describe("recognizeEnv: Record's type arguments, not just its head name", () => {
  const BEARER_ACCESSOR = [
    "function authHeaders(): Record<string, string> {",
    '  const tok = process.env["GRAFANA_API_TOKEN"]?.trim();',
    '  if (tok === undefined || tok === "") {',
    '    throw new Error("GRAFANA_API_TOKEN is not set");',
    "  }",
    '  return { Authorization: `Bearer ${tok}`, Accept: "application/json" };',
    "}",
  ].join("\n");

  const BASIC_ACCESSOR = [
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
   * Three instantiations, each typechecking and each bytes no spec produces: a wrong VALUE type,
   * a wrong KEY type (which the head-name check missed on the left of the pair as readily as on
   * the right), and the bare reference with no arguments at all — the arity case, which
   * `typeArguments` reports as absent rather than as an empty list.
   */
  const WRONG_RECORDS: ReadonlyArray<readonly [string]> = [
    ["Record<string, number>"],
    ["Record<unknown, unknown>"],
    ["Record"],
  ];

  it.each(WRONG_RECORDS)(
    "refuses a plain auth accessor returning %s — renderEnvAccessor writes Record<string, string>",
    (wrong) => {
      const corrupted = BEARER_ACCESSOR.replace("Record<string, string>", wrong);
      expect(corrupted).not.toBe(BEARER_ACCESSOR);
      const { entries, unclaimed } = run(corrupted);
      expect(entries).toEqual([]);
      expect(unclaimed).toHaveLength(1);
    },
  );

  it.each(WRONG_RECORDS)(
    "refuses a basic accessor returning %s — renderBasic writes Record<string, string>",
    (wrong) => {
      const corrupted = BASIC_ACCESSOR.replace("Record<string, string>", wrong);
      expect(corrupted).not.toBe(BASIC_ACCESSOR);
      const { entries, unclaimed } = run(corrupted);
      expect(entries).toEqual([]);
      expect(unclaimed).toHaveLength(1);
    },
  );

  it.each(WRONG_RECORDS)(
    "refuses a split-bearer wrapper returning %s — renderSplitAccessor writes Record<string, string>",
    (wrong) => {
      const corruptedWrapper = SPLIT_BEARER_WRAPPER.replace("Record<string, string>", wrong);
      expect(corruptedWrapper).not.toBe(SPLIT_BEARER_WRAPPER);
      const { entries, unclaimed } = run([SPLIT_BEARER_READER, "", corruptedWrapper].join("\n\n"));
      // The same outcome the async-wrapper row above establishes, and for the same reason: the
      // untouched READER is byte-identical to a plain required accessor, so it still derives
      // through the plain-accessor branch, while the wrapper — matching neither
      // matchSplitBearerWrapper nor recognizeOne — carries no tokenLocal and stays unclaimed.
      expect(entries).toEqual([
        { vars: ["MERCURY_TOKEN"], local: "apiToken", bindings: ["t"], required: true },
      ]);
      expect(unclaimed).toHaveLength(1);
    },
  );
});
