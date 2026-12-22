/** recognizeRestTools reading the write initFn and the stub handler. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser, parseModule } from "../../../src/derive/ast.ts";
import { createClaimSet } from "../../../src/derive/claims.ts";
import { recognizeRestTools } from "../../../src/derive/server/tools-rest.ts";

beforeAll(async () => {
  await initParser();
});

/** A `makeRestToolRegistrar(...)` factory plus whatever `<registrar>(...)` calls the caller supplies. */
function restModule(calls: string): string {
  return [
    "const registerZzTool = makeRestToolRegistrar({",
    "  registrar: reg,",
    '  tokenEnv: "ZZ_TOKEN",',
    '  serviceLabel: "Zz",',
    "  fetch: zzFetch,",
    "});",
    "",
    calls,
  ].join("\n");
}

// The bodyless DELETE: arity 5, a zero-param init callback, `{ method: "DELETE" }` — no `body`
// key at all, which is what `renderTool` writes when the tool's default body is empty (every arg
// is carried by the path).
const DELETE_CALL = [
  "registerZzTool(",
  '  "zz_item_delete",',
  '  "Delete an item.",',
  "  z.object({ itemId: z.string().min(1) }),",
  "  (parsed) => `/things/${encodeURIComponent(parsed.itemId)}`,",
  '  () => ({ method: "DELETE" }),',
  ");",
].join("\n");

// The PATCH-with-body: arity 5, a one-param init callback, `{ method: "PATCH", body: … }`. Its
// `mode` arg is hoisted (with a default) in the PATH callback but referenced INLINE in the INIT
// callback — the same arg, two different expressions — which is what pins `hoistsInScope: false`
// at this call site rather than merely asserting it at the recognizeBodyExpr unit level (already
// covered by test/derive/body.test.ts's "contract for the rest-kit caller" tests). Its observed
// body (`title`, `mode`) differs from the DEFAULT (`title` alone — `mode` is in the path) by one
// key, so it also exercises the explicit-mapping path, not just the omit-when-default one.
const PATCH_CALL = [
  "registerZzTool(",
  '  "zz_item_update",',
  '  "Update an item.",',
  "  z.object({ itemId: z.string().min(1), title: z.string().min(1), mode: z.string().optional() }),",
  "  (parsed) => {",
  '    const mode = parsed.mode ?? "merge";',
  "    return `/things/${encodeURIComponent(parsed.itemId)}?mode=${mode}`;",
  "  },",
  "  (parsed) => ({",
  '    method: "PATCH",',
  '    body: JSON.stringify({ title: parsed.title, mode: parsed.mode ?? "merge" }),',
  "  }),",
  ");",
].join("\n");

const REST_WRITE = restModule([DELETE_CALL, "", PATCH_CALL].join("\n\n"));

describe("recognizeRestTools reads the arity-5 initFn", () => {
  it("recovers method and body from a bodyless DELETE and a PATCH with an explicit body", () => {
    const statements = parseModule(REST_WRITE);
    const claims = createClaimSet();
    const tools = recognizeRestTools(statements, claims, "registerZzTool");
    expect(tools?.tools.map((t) => ({ name: t.name, method: t.method, body: t.body }))).toEqual([
      { name: "zz_item_delete", method: "DELETE", body: undefined },
      { name: "zz_item_update", method: "PATCH", body: { title: "title", mode: "mode" } },
    ]);
    // Both calls claimed, same as any other successful recognizeRestTools result — the factory
    // (statement 0) is a different recognizer's concern, so it is deliberately excluded.
    expect(claims.covers(statements[1]!)).toBe(true);
    expect(claims.covers(statements[2]!)).toBe(true);
  });

  /**
   * Every shape `recognizeInitFn` must refuse, as a mutation of a module the emitter actually
   * writes — so each row is provably one edit away from a producible shape, and each asserts it
   * changed something before asserting the refusal (a corruption that silently no-ops proves
   * nothing).
   */
  const REFUSED_INIT_FNS: ReadonlyArray<readonly [string, string, string]> = [
    [
      "a fifth argument that is not an arrow",
      '  () => ({ method: "DELETE" }),',
      "  someBespokeInitFn,",
    ],
    [
      // Two keys, not three: the object already has one (`method`), and this adds a second whose
      // NAME is wrong (`extra`, not `body`) — the genuine three-key case is already refused by
      // `props.length`'s own gate and needs no separate row. This is what actually forces
      // `bodyProp.key !== "body"` to fire.
      "a second key that is not `body`",
      '() => ({ method: "DELETE" }),',
      '() => ({ method: "DELETE", extra: 1 }),',
    ],
    [
      // `renderTool` always writes `method` first — `objectProps` preserves source order, so a
      // `body`-before-`method` object is a shape the emitter cannot write. Load-bearing on
      // `methodProp.key !== "method"` seeing "body" in that slot instead, not merely on the key
      // being present somewhere in the object.
      "a `body` key before `method` — renderTool always writes `method` first",
      '    method: "PATCH",\n    body: JSON.stringify({ title: parsed.title, mode: parsed.mode ?? "merge" }),',
      '    body: JSON.stringify({ title: parsed.title, mode: parsed.mode ?? "merge" }),\n    method: "PATCH",',
    ],
    [
      // `renderTool`'s `initArg` never writes `async` here — the same pin `read.ts`'s `isAsync`
      // documents elsewhere, and the ONE guard in `recognizeInitFn`'s four-disjunct check that
      // nothing downstream re-catches: `arrow.isBlock` is redundant with `objectProps` refusing a
      // block body, and a params mismatch is re-caught by the `props.length` branches below, but
      // an async arrow's params and body shape are otherwise identical to the non-async form.
      "an async init arrow — renderTool never writes async here",
      '() => ({ method: "DELETE" }),',
      'async () => ({ method: "DELETE" }),',
    ],
    [
      "a parameter with no body — renderTool's initParam is `()` when there is nothing to reference",
      '() => ({ method: "DELETE" }),',
      '(parsed) => ({ method: "DELETE" }),',
    ],
    [
      "a body with no parameter — renderTool's initParam is `(parsed)` whenever body references it",
      "  (parsed) => ({",
      "  () => ({",
    ],
    [
      // `renderTool`'s `initArg` interpolates the METHOD through JSON.stringify and writes the
      // KEY as a bare identifier — `{ method: ${JSON.stringify(tool.method)}… }`. `objectProps`
      // resolves a key through `identName(keyNode) ?? stringLit(keyNode)`, so the quoted spelling
      // recovered the identical `method` and re-emitted the bare form: different bytes, an
      // unchanged spec, and nothing that could see it. Biome does not normalize the quotes away,
      // so the difference survives `formatAll` all the way to the byte comparison.
      "a quoted `method` key — renderTool writes it bare",
      '() => ({ method: "DELETE" }),',
      '() => ({ "method": "DELETE" }),',
    ],
    [
      "a quoted `body` key — the same hole on the other key renderTool writes",
      '    body: JSON.stringify({ title: parsed.title, mode: parsed.mode ?? "merge" }),',
      '    "body": JSON.stringify({ title: parsed.title, mode: parsed.mode ?? "merge" }),',
    ],
  ];

  it.each(REFUSED_INIT_FNS)("refuses %s", (_name, from, to) => {
    const pristine = REST_WRITE;
    const corrupted = pristine.replace(from, to);
    expect(corrupted).not.toBe(pristine);

    const claims = createClaimSet();
    expect(recognizeRestTools(parseModule(corrupted), claims, "registerZzTool")).toBeUndefined();
    // All-or-nothing: the OTHER call (PATCH, still well-formed) stays unclaimed too.
    expect(claims.claims()).toEqual([]);
  });
});

// The block `renderTool`'s rest-kit stub branch writes — never `async`, unlike tools-hand.ts's
// own reg() stub (the `impl === "stub"` branch of `renderTool` in src/emit/server/tools-rest.ts
// and src/emit/server/tools-hand.ts respectively). Always arity 4: a
// stub issues no request, so ToolSchema's refine forbids the 5th `initFn` argument entirely.
const STUB_CALL = [
  "registerZzTool(",
  '  "zz_stub_tool",',
  '  "Not yet implemented.",',
  "  z.object({}),",
  "  () => {",
  '    throw new Error("zz_stub_tool is not implemented");',
  "  },",
  ");",
].join("\n");

const REAL_CALL = [
  "registerZzTool(",
  '  "zz_item_get",',
  '  "Get an item.",',
  "  z.object({}),",
  '  () => "/things",',
  ");",
].join("\n");

describe("recognizeRestTools reads the stub tool handler", () => {
  it("recovers a stub as { name, description, args, impl: 'stub' } — no path, no method", () => {
    const source = restModule(STUB_CALL);
    const tools = recognizeRestTools(parseModule(source), createClaimSet(), "registerZzTool");
    expect(tools?.tools).toEqual([
      { name: "zz_stub_tool", description: "Not yet implemented.", args: {}, impl: "stub" },
    ]);
  });

  it("recovers a stub beside a real tool, claiming both calls", () => {
    const source = restModule([STUB_CALL, "", REAL_CALL].join("\n\n"));
    const statements = parseModule(source);
    const claims = createClaimSet();
    const tools = recognizeRestTools(statements, claims, "registerZzTool");
    expect(tools?.tools.map((t) => t.name)).toEqual(["zz_stub_tool", "zz_item_get"]);
    expect(claims.covers(statements[1]!)).toBe(true);
    expect(claims.covers(statements[2]!)).toBe(true);
  });

  it("refuses a throw-shaped pathFn paired with an initFn (arity 5) — a stub never carries one", () => {
    // Without the `initFnNode === undefined` gate, this would match as a stub and silently
    // discard the initFn's "DELETE" method — a shape renderTool never actually writes (a stub
    // is always arity 4), so refusing it is correct, not merely conservative.
    const source = restModule(
      [
        "registerZzTool(",
        '  "zz_stub_tool",',
        '  "Not yet implemented.",',
        "  z.object({}),",
        "  () => {",
        '    throw new Error("zz_stub_tool is not implemented");',
        "  },",
        '  () => ({ method: "DELETE" }),',
        ");",
      ].join("\n"),
    );
    const claims = createClaimSet();
    expect(recognizeRestTools(parseModule(source), claims, "registerZzTool")).toBeUndefined();
    expect(claims.claims()).toEqual([]);
  });

  /**
   * Every shape `recognizeStubHandler` must refuse here, as a mutation of a module the emitter
   * actually writes — same discipline as `REFUSED_INIT_FNS` above. The async row is the one that
   * matters most: without `requireAsync: false` at this call site, an async stub arrow would read
   * identically to tools-hand.ts's OWN stub, silently accepting a shape src/emit/server/
   * tools-rest.ts never writes.
   */
  const REFUSED_STUBS: ReadonlyArray<readonly [string, string, string]> = [
    [
      "a throw message that does not match `${name} is not implemented` exactly",
      'throw new Error("zz_stub_tool is not implemented");',
      'throw new Error("something else went wrong");',
    ],
    [
      "a thrown value that is not new Error(...)",
      'throw new Error("zz_stub_tool is not implemented");',
      'throw "zz_stub_tool is not implemented";',
    ],
    [
      "a block with a statement before the throw",
      '  () => {\n    throw new Error("zz_stub_tool is not implemented");',
      '  () => {\n    const x = 1;\n    throw new Error("zz_stub_tool is not implemented");',
    ],
    ["a parameter on the stub arrow — renderTool writes () always", "  () => {", "  (parsed) => {"],
    ["an async stub arrow — renderTool never writes async here", "  () => {", "  async () => {"],
  ];

  it.each(REFUSED_STUBS)("refuses %s", (_name, from, to) => {
    const pristine = restModule(STUB_CALL);
    const corrupted = pristine.replace(from, to);
    expect(corrupted).not.toBe(pristine);

    const claims = createClaimSet();
    expect(recognizeRestTools(parseModule(corrupted), claims, "registerZzTool")).toBeUndefined();
    expect(claims.claims()).toEqual([]);
  });
});
