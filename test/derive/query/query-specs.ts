/** Specs with query maps, and the helpers that emit them, read them and corrupt them. */

import { expect } from "bun:test";
import { type AstNode, parseModule } from "../../../src/derive/ast.ts";
import {
  arrowFn,
  blockBody,
  callArgs,
  exportedDeclaration,
  expressionOf,
  functionBody,
} from "../../../src/derive/read.ts";
import { type ArgFields, recognizeArgs } from "../../../src/derive/server/args.ts";
import { type HoistSection, splitHoists } from "../../../src/derive/server/hoists.ts";
import { generate } from "../../../src/emit/index.ts";
import { formatAll } from "../../../src/format.ts";
import { parseSpec } from "../../../src/spec.ts";
import { displayPath } from "../../../src/types.ts";

/**
 * One rest-kit connector exercising every query shape `renderQueryLines` (src/emit/server/
 * query.ts) writes: an unconditional string entry, an `omitWhen: "absent"` guard, an
 * `omitWhen: "empty"` guard, a NUMBER-typed entry (which `wrapsInString` wraps in `String(...)`)
 * and an entry whose arg is hoisted by a `??` default, so its value expression is the hoisted
 * const rather than `parsed.<arg>`.
 *
 * The input is this repository's own emitter output rather than a hand-written string — the same
 * technique test/derive/search-filter.test.ts uses — so a test asserting on bytes the emitter no
 * longer writes fails here rather than passing against a shape that has moved on.
 *
 * `limit` declares `"optional": true` beside its `"default"` because ArgSchema requires the pair
 * ("a required argument's default can never be reached"); the default is what makes the hoist
 * `const limit = parsed.limit ?? 50;` reachable at all.
 */
export const SPEC = {
  name: "zzqueryunit",
  displayName: "ZZ Query Unit",
  description: "Fixture for the query recognizer.",
  serviceLabel: "ZZ Query Unit",
  style: "rest-kit",
  network: ["api.zzqueryunit.test"],
  syncInterval: 600,
  minNimbusVersion: "0.2.0",
  env: [{ vars: ["ZZQUERYUNIT_TOKEN"], local: "restAuthToken", auth: "bearer" }],
  fetchHelper: { local: "zzGet", base: "https://api.zzqueryunit.test" },
  tools: [
    {
      name: "zzqueryunit_list",
      description: "List items.",
      path: "/v1/items",
      args: {
        q: { type: "string" },
        after: { type: "string", optional: true },
        filter: { type: "string", optional: true },
        page: { type: "number", optional: true },
        limit: { type: "number", optional: true, default: 50 },
      },
      query: [
        { name: "q", arg: "q" },
        { name: "after", arg: "after", omitWhen: "absent" },
        { name: "filter", arg: "filter", omitWhen: "empty" },
        { name: "page", arg: "page", omitWhen: "absent" },
        { name: "limit", arg: "limit" },
      ],
    },
  ],
};

/**
 * The same connector with its base hoisted to a module-scope const, so `baseExpr`'s OTHER branch
 * (`` `${BASE}` `` rather than the resolved literal) is what reaches `new URL(...)` — the form
 * discord and google-meet write.
 */
export const HOISTED_BASE_SPEC = {
  ...SPEC,
  fetchHelper: { ...SPEC.fetchHelper, baseConst: "ZZ_BASE" },
};

/**
 * The HAND-ROLLED counterpart, whose `renderTool` (src/emit/server/tools-hand.ts) ends the same
 * query block with `` const path = `${u}`; `` and a `return jsonResult(await zzGet(path));` — the
 * `"binds-path"` tail — instead of returning the URL. Its query tool reuses `SPEC`'s verbatim, so
 * the two styles are compared on the one thing that actually differs between them.
 *
 * `zzqueryhand_ping` is fully static and therefore QUOTED, the pairing that makes the
 * staticPathStyle abstention below decisive rather than merely unobserved.
 */
export const HAND_SPEC = {
  name: "zzqueryhand",
  displayName: "ZZ Query Hand",
  description: "Fixture for the hand-rolled query branch.",
  serviceLabel: "ZZ Query Hand",
  style: "hand-rolled",
  network: ["api.zzqueryhand.test"],
  syncInterval: 600,
  minNimbusVersion: "0.2.0",
  env: [{ vars: ["ZZQUERYHAND_TOKEN"], local: "headers", auth: "bearer" }],
  // `handWritten`: the passthrough-line checks below need the hand-written read helper even when the
  // spec is cut down to its one plain tool, which would otherwise fetch through the shared client.
  fetchHelper: {
    local: "zzGet",
    base: "https://api.zzqueryhand.test",
    headers: "headers",
    handWritten: true,
  },
  tools: [
    { ...SPEC.tools[0]!, name: "zzqueryhand_list" },
    { name: "zzqueryhand_ping", description: "Ping.", path: "/v1/ping" },
  ],
};

export function emit(spec: unknown): Map<string, string> {
  const files = formatAll(generate(parseSpec(spec)));
  return new Map(files.map((f) => [displayPath(f.path), f.content]));
}

/** `src/tools.ts` — on the servers target, the module every registration is emitted into. */
export function emittedServer(spec: unknown): string {
  const tools = emit(spec).get("src/tools.ts");
  if (tools === undefined) throw new Error("no src/tools.ts emitted");
  return tools;
}

/**
 * The module's statements with `register<X>Tools` replaced by its body — the splice deriveSpec
 * applies — so a registration inside the register function is found where it used to sit at
 * module scope.
 */
export function registrationStatements(source: string): AstNode[] {
  return parseModule(source).flatMap((s) => functionBody(exportedDeclaration(s)) ?? [s]);
}

/** The module's first block-bodied `pathFn`, plus the args of the same registrar call's schema. */
export function queryCall(source: string): { body: AstNode; args: Record<string, ArgFields> } {
  for (const statement of registrationStatements(source)) {
    const args = callArgs(expressionOf(statement));
    if (args?.length !== 4) continue;
    const arrow = arrowFn(args[3]);
    if (arrow === undefined || !arrow.isBlock) continue;
    const schema = recognizeArgs(args[2]!);
    if (schema === undefined) throw new Error("the call's z.object schema was not recognized");
    return { body: arrow.body, args: schema.args };
  }
  throw new Error("the emitted module has no block-bodied pathFn");
}

/** A targeted mutation, guarded so a pattern that matched nothing fails loudly rather than silently asserting on pristine bytes. */
export function corrupt(source: string, from: string | RegExp, to: string): string {
  const out = source.replace(from, to);
  expect(out).not.toBe(source);
  return out;
}

export function sectionOf(source: string): HoistSection {
  const { body } = queryCall(source);
  const statements = blockBody(body);
  if (statements === undefined) throw new Error("the pathFn body is not a block");
  return splitHoists(statements);
}

/** The statements between the `new URL` const and the `` return `${u}`; `` tail. */
export function queryLinesOf(source: string): AstNode[] {
  return sectionOf(source).rest.slice(1, -1);
}
