/** recognizeTools reading hoisted boolean and default-value locals. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { initFormatter } from "../../../src/format.ts";
import { run } from "./run-recognize-tools.ts";

beforeAll(async () => {
  await initFormatter();
  await initParser();
});

describe("recognizeTools", () => {
  it("refuses a conditional that is not the boolean hoist, rather than claiming it wrongly", () => {
    const source = [
      "reg(",
      '  "t",',
      '  "d",',
      "  z.object({ limit: z.number().optional() }),",
      "  async (p) => {",
      '    const mode = p.limit === 0 ? "a" : "b";',
      "    return jsonResult(await nrGet(`/x?m=${mode}`));",
      "  },",
      ");",
    ].join("\n");
    expect(run(source).result).toBeUndefined();
  });

  it("recognizes a hoisted default-value local (bool: false) through the path, recovering the default literal (Gap B)", () => {
    const source = [
      "reg(",
      '  "zzwrite_item_create",',
      '  "Create item.",',
      "  z.object({ scope: z.string().optional() }),",
      "  async (p) => {",
      '    const scope = p.scope ?? "all";',
      '    return jsonResult(await writeSend(`/v1/items?scope=${scope}`, "POST", undefined));',
      "  },",
      ");",
    ].join("\n");
    const { result } = run(source, "write");
    // The hoist's own const name is "scope", same as the arg's key, so no `local` is fed
    // back (Gap A only applies when the two differ) — but the `??` right-hand side "all" is
    // otherwise unrecoverable (renderZodSchema never encodes it), so `default` always is.
    expect(result).toEqual({
      tools: [
        {
          name: "zzwrite_item_create",
          description: "Create item.",
          args: { scope: { type: "string", optional: true, default: "all" } },
          path: "/v1/items?scope=${arg.scope}",
          method: "POST",
        },
      ],
      staticPathStyles: [undefined],
      schemaShapes: [{ propertyCount: 1, oneLine: true }],
      basePrefixes: [undefined],
      // The hand-written write helper's argument order — see `SendForm`.
      sendForms: ["legacy"],
    });
  });

  it("recognizes a numeric default literal (the real datadog_incident_list / sentry_issue_list shape)", () => {
    const source = [
      "reg(",
      '  "datadog_incident_list",',
      '  "List incidents.",',
      "  z.object({ limit: z.number().int().min(1).max(50).optional() }),",
      "  async (p) => {",
      "    const lim = p.limit ?? 10;",
      "    return jsonResult(await ddGet(`/api/v2/incidents?page[size]=${String(lim)}`));",
      "  },",
      ");",
    ].join("\n");
    const { result } = run(source, "ddGet");
    expect(result).toEqual({
      tools: [
        {
          name: "datadog_incident_list",
          description: "List incidents.",
          args: {
            limit: {
              type: "number",
              int: true,
              min: 1,
              max: 50,
              optional: true,
              default: 10,
              local: "lim",
            },
          },
          path: "/api/v2/incidents?page[size]=${arg.limit|num}",
        },
      ],
      staticPathStyles: [undefined],
      schemaShapes: [{ propertyCount: 1, oneLine: true }],
      basePrefixes: [undefined],
    });
  });

  it("recognizes a negative numeric default (?? -1), via numericValue rather than a bare NumericLiteral read", () => {
    // Babel parses `-1` as a UnaryExpression wrapping a NumericLiteral, not a NumericLiteral
    // itself. ArgSchema constrains sign on neither `min`, `max` nor `default`, so `?? -1` is a
    // shape renderHoists can legitimately write — this is one of this retrofit's two sanctioned
    // widenings (args.ts's `.min(-5)`/`.max(-5)` is the other), and no corpus connector reaches
    // this recognizer with a negative literal today, so it does not move the reach histogram.
    const source = [
      "reg(",
      '  "t",',
      '  "d",',
      "  z.object({ offset: z.number().optional() }),",
      "  async (p) => {",
      "    const offset = p.offset ?? -1;",
      "    return jsonResult(await nrGet(`/x?o=${String(offset)}`));",
      "  },",
      ");",
    ].join("\n");
    const { result } = run(source);
    expect(result).toEqual({
      tools: [
        {
          name: "t",
          description: "d",
          args: { offset: { type: "number", optional: true, default: -1 } },
          path: "/x?o=${arg.offset|num}",
        },
      ],
      staticPathStyles: [undefined],
      schemaShapes: [{ propertyCount: 1, oneLine: true }],
      basePrefixes: [undefined],
    });
  });

  it("refuses a hoist whose right-hand side of === is not literal true, rather than mis-reading it as the boolean form", () => {
    const source = [
      "reg(",
      '  "t",',
      '  "d",',
      "  z.object({ only_open: z.boolean().optional() }),",
      "  async (p) => {",
      '    const only = p.only_open === false ? "true" : "false";',
      "    return jsonResult(await nrGet(`/x?o=${only}`));",
      "  },",
      ");",
    ].join("\n");
    expect(run(source).result).toBeUndefined();
  });

  it("refuses a hoist using || instead of the exact ?? default form", () => {
    const source = [
      "reg(",
      '  "t",',
      '  "d",',
      "  z.object({ scope: z.string().optional() }),",
      "  async (p) => {",
      '    const scope = p.scope || "all";',
      "    return jsonResult(await nrGet(`/x?s=${scope}`));",
      "  },",
      ");",
    ].join("\n");
    expect(run(source).result).toBeUndefined();
  });
});
