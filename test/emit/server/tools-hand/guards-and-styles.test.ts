/** pathWhen guards, the block handler style and the head both styles share. */

import { describe, expect, it } from "bun:test";
import {
  registrationHead,
  renderHandRolledTools,
  renderStubTool,
} from "../../../../src/emit/server/tools-hand.ts";
import { renderRestKitTools } from "../../../../src/emit/server/tools-rest.ts";
import { registrarName } from "../../../../src/spec.ts";
import { parseSpecSansWriteSafety } from "../../../support/write-safety.ts";
import { make } from "./render-tools.ts";

describe("hand-rolled pathWhen guards", () => {
  const spec = (tools: unknown[]) =>
    parseSpecSansWriteSafety({
      name: "acme",
      title: "Acme",
      displayName: "Acme",
      description: "d.",
      serviceLabel: "Acme",
      style: "hand-rolled",
      fetchHelper: { local: "acmeGet", base: "https://api.acme.test", inlineHeaders: {} },
      tools,
    });

  it("emits one guard per pathWhen entry, in order, before the fallthrough return", () => {
    const src = renderHandRolledTools(
      spec([
        {
          name: "acme_build_get",
          description: "Get a build.",
          args: {
            buildId: { type: "string", min: 1, optional: true },
            catalog: { type: "string", min: 1, optional: true },
            database: { type: "string", min: 1, optional: true },
          },
          path: "/builds/${arg.buildId|enc}",
          pathWhen: [
            { absent: "catalog", path: "/catalogs" },
            { absent: "database", path: "/databases" },
            { absent: "buildId", path: "/builds" },
          ],
        },
      ]),
    );
    expect(src).toContain("if (p.buildId === undefined) {");
    expect(src).toContain('return jsonResult(await acmeGet("/builds"));');
    // The fallthrough is the ordinary return, unchanged.
    expect(src).toContain(
      "return jsonResult(await acmeGet(`/builds/${encodeURIComponent(p.buildId)}`));",
    );
    // Order is the spec's, not sorted.
    expect(src.indexOf("p.catalog === undefined")).toBeLessThan(
      src.indexOf("p.database === undefined"),
    );
    // …and every guard precedes the fallthrough, which is what makes it a fallthrough.
    expect(src.indexOf("p.buildId === undefined")).toBeLessThan(src.indexOf("encodeURIComponent"));
  });

  it("takes the block form even when the tool has no hoisted arg", () => {
    // The trap: the concise/block decision keys on `used.size`, i.e. HOISTS. A pathWhen tool
    // with no default-bearing arg would otherwise take the concise form and emit none of the
    // ladder — silently, visible only in a byte-diff.
    const src = renderHandRolledTools(
      spec([
        {
          name: "acme_item_get",
          description: "Get one item.",
          args: { itemId: { type: "string", min: 1, optional: true } },
          path: "/v1/items/${arg.itemId|enc}",
          pathWhen: [{ absent: "itemId", path: "/v1/items/default" }],
        },
      ]),
    );
    expect(src).toContain("async (p) => {");
    expect(src).not.toMatch(/async \(p\) =>\s*jsonResult/);
    expect(src).toContain('return jsonResult(await acmeGet("/v1/items/default"));');
  });

  it("takes the parameter for a guard even when the fallthrough path names no arg", () => {
    // Nothing but the guard's own test reads `p` here, so without pathWhen in `needsParam` this
    // emits `async () => {` around a body referencing `p` — a generated package that does not
    // compile.
    const src = renderHandRolledTools(
      spec([
        {
          name: "acme_list",
          description: "List items.",
          args: { scope: { type: "string", min: 1, optional: true } },
          path: "/v1/items",
          pathWhen: [{ absent: "scope", path: "/v1/items/all" }],
        },
      ]),
    );
    expect(src).toContain("async (p) => {");
    expect(src).not.toContain("async () =>");
  });

  it("emits the hoist a guard's own path reads, which the fallthrough never names", () => {
    const src = renderHandRolledTools(
      spec([
        {
          name: "acme_build_get",
          description: "Get a build.",
          args: {
            buildId: { type: "string", min: 1, optional: true },
            region: { type: "string", optional: true, default: "us", local: "reg_" },
          },
          path: "/builds/${arg.buildId|enc}",
          pathWhen: [{ absent: "buildId", path: "/regions/${arg.region}/builds" }],
        },
      ]),
    );
    expect(src).toContain('const reg_ = p.region ?? "us";');
    expect(src).toContain("return jsonResult(await acmeGet(`/regions/${reg_}/builds`));");
  });

  it("builds a guard's call through the write helper on a non-GET tool", () => {
    // callFor, not a hand-copied ternary: a guard that rebuilt the call would keep routing
    // through the READ helper here, and both forms compile.
    const src = renderHandRolledTools(
      spec([
        {
          name: "acme_item_delete",
          description: "Delete an item.",
          method: "DELETE",
          effect: "delete",
          args: { itemId: { type: "string", min: 1, optional: true } },
          path: "/v1/items/${arg.itemId|enc}",
          pathWhen: [{ absent: "itemId", path: "/v1/items/all" }],
        },
      ]),
    );
    expect(src).toContain(
      'return jsonResult(await acmeGetSend("/v1/items/all", "DELETE", undefined));',
    );
  });
});

describe('renderHandRolledTools, handlerStyle "block"', () => {
  function blockSpec(tools: unknown[]) {
    return parseSpecSansWriteSafety({
      name: "mercury",
      displayName: "Mercury",
      description: "d.",
      serviceLabel: "Mercury",
      style: "read-only-kit",
      handlerStyle: "block",
      argsSchemaStyle: "expanded",
      fetchHelper: {
        local: "mercuryGet",
        base: "https://api.mercury.com",
        inlineHeaders: {},
        staticPathStyle: "template",
      },
      tools,
    });
  }

  it("gives a no-arg tool a statement body and no parameter", () => {
    const out = renderHandRolledTools(
      blockSpec([
        { name: "mercury_list", description: "List accounts.", path: "/api/v1/accounts" },
      ]),
    );
    expect(out).toBe(
      'reg(\n  "mercury_list",\n  "List accounts.",\n  z.object({}),\n  async () => {\n' +
        "    return jsonResult(await mercuryGet(`/api/v1/accounts`));\n  },\n);",
    );
  });

  it("gives an arg tool a statement body taking p, with the schema expanded", () => {
    const out = renderHandRolledTools(
      blockSpec([
        {
          name: "mercury_get",
          description: "Fetch one account.",
          args: { id: { type: "string", min: 1 } },
          path: "/api/v1/account/${arg.id|enc}",
        },
      ]),
    );
    expect(out).toBe(
      'reg(\n  "mercury_get",\n  "Fetch one account.",\n  z.object({\n  id: z.string().min(1),\n}),\n' +
        "  async (p) => {\n" +
        "    return jsonResult(await mercuryGet(`/api/v1/account/${encodeURIComponent(p.id)}`));\n" +
        "  },\n);",
    );
  });
});

/**
 * The opening and the stub both registration styles write through tools-hand.ts — `reg(` here,
 * the registrar's own name in tools-rest.ts, and an `async` stub handler here against a plain one
 * there. Asserted byte for byte, then held against what each style's emitter actually writes for
 * a stub tool, so a style that stopped going through the shared pair fails here by name.
 */
describe("the registration head and stub both styles share", () => {
  const tool = { name: "zz_write", description: 'Write "it".' };

  it("registrationHead opens the call with its callee, then name, description and schema", () => {
    expect(registrationHead("reg", tool, "z.object({})")).toEqual([
      "reg(",
      '  "zz_write",',
      '  "Write \\"it\\".",',
      "  z.object({}),",
    ]);
  });

  it("renderStubTool's handler is async or not on request, and only throws", () => {
    const head = registrationHead("reg", tool, "z.object({})");
    const tail = ['    throw new Error("zz_write is not implemented");', "  },", ");"];
    expect(renderStubTool(head, tool, true)).toBe([...head, "  async () => {", ...tail].join("\n"));
    expect(renderStubTool(head, tool, false)).toBe([...head, "  () => {", ...tail].join("\n"));
  });

  it("is exactly what the hand-rolled emitter writes for a stub — async", () => {
    const out = renderHandRolledTools(make([{ ...tool, impl: "stub" }]));
    expect(out).toBe(renderStubTool(registrationHead("reg", tool, "z.object({})"), tool, true));
  });

  it("is exactly what the rest-kit emitter writes for a stub — not async", () => {
    const spec = parseSpecSansWriteSafety({
      name: "zzrest",
      displayName: "ZZ Rest",
      description: "d.",
      serviceLabel: "ZZ Rest",
      style: "rest-kit",
      env: [{ vars: ["ZZREST_TOKEN"], local: "token", auth: "bearer" }],
      fetchHelper: { local: "zzFetch", base: "https://api.zzrest.test" },
      tools: [{ ...tool, impl: "stub" }],
    });
    const head = registrationHead(registrarName(spec), tool, "z.object({})");
    expect(renderRestKitTools(spec).endsWith(`\n\n${renderStubTool(head, tool, false)}`)).toBe(
      true,
    );
  });
});
