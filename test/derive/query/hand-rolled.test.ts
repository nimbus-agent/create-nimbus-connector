/** recognizeQueryBlock's hand-rolled tail. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { recognizeQueryBlock } from "../../../src/derive/server/query.ts";
import { initFormatter } from "../../../src/format.ts";
import { corrupt, emittedServer, HAND_SPEC, queryCall, SPEC } from "./query-specs.ts";

let PRISTINE: string;
let HAND: string;

beforeAll(async () => {
  await initFormatter();
  await initParser();
  PRISTINE = emittedServer(SPEC);
  HAND = emittedServer(HAND_SPEC);
});

// ---------------------------------------------------------------------------
// The hand-rolled half: the same query block under the `"binds-path"` tail, plus the read
// helper's passthrough line, which `renderFetchHelper` emits IFF some tool declares a query
// array. Neither half is any use without the other — without the fetch-helper half the tools
// would recognize and the module would still block on its own read helper.
// ---------------------------------------------------------------------------

describe("recognizeQueryBlock, hand-rolled tail", () => {
  it("recovers the same entries the rest-kit tail does, plus the return it hands back unread", () => {
    const { body, args } = queryCall(HAND);
    const block = recognizeQueryBlock(body, args, "binds-path");
    expect(block?.path).toBe("https://api.zzqueryhand.test/v1/items");
    expect(block?.basePrefix).toEqual({
      kind: "literal",
      leadingQuasi: "https://api.zzqueryhand.test/v1/items",
    });
    expect(block?.query).toEqual([
      { name: "q", arg: "q" },
      { name: "after", arg: "after", omitWhen: "absent" },
      { name: "filter", arg: "filter", omitWhen: "empty" },
      { name: "page", arg: "page", omitWhen: "absent" },
      { name: "limit", arg: "limit" },
    ]);
    // Left unread here on purpose — only tools-hand.ts knows the fetch helper's local name to
    // check the call against. See QueryBlock.returned.
    expect(block?.returned).toBeDefined();
  });

  it("refuses each style's tail under the other style's reader", () => {
    // The two are selected by the caller, never tried in turn: a hand-rolled handler that merely
    // returns the URL returns a string where the registrar expects an MCP result, and a rest-kit
    // pathFn that binds `path` and returns a fetch call is not a shape renderTool writes for it.
    const hand = queryCall(HAND);
    expect(recognizeQueryBlock(hand.body, hand.args, "returns-url")).toBeUndefined();
    const rest = queryCall(PRISTINE);
    expect(recognizeQueryBlock(rest.body, rest.args, "binds-path")).toBeUndefined();
  });

  it("refuses a tail binding the URL to any name but `path`", () => {
    const source = corrupt(HAND, "const path = `${u}`;", "const target = `${u}`;").replace(
      "zzGet(path)",
      "zzGet(target)",
    );
    const { body, args } = queryCall(source);
    expect(recognizeQueryBlock(body, args, "binds-path")).toBeUndefined();
  });

  it("refuses the corpus's `${u.pathname}${u.search}` tail under this reader too", () => {
    const source = corrupt(
      HAND,
      "const path = `${u}`;",
      "const path = `${u.pathname}${u.search}`;",
    );
    const { body, args } = queryCall(source);
    expect(recognizeQueryBlock(body, args, "binds-path")).toBeUndefined();
  });
});
