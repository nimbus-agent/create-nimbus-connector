/** parseSpec's write-safety fields: writeScope, mutates, recoverable, scopeTarget and preState. */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSpec } from "../../src/spec.ts";
import { validateSpec } from "../../src/validate.ts";
import { stageCBase } from "./minimal-spec.ts";

/**
 * The write-safety fields: `writeScope` on the connector, and `mutates`, `recoverable`,
 * `scopeTarget` and `preState` on a write or delete tool. Every case asserts the error names the
 * offending field, because a message that merely rejects would also pass for an unrelated reason
 * — the failure the "rejects a body on GET" comment above records.
 */
describe("write-safety fields", () => {
  const writeTool = (o: Record<string, unknown> = {}) => ({
    name: "zz_item_create",
    description: "Create an item.",
    method: "POST",
    effect: "write",
    path: "/v1/items",
    args: { title: { type: "string" }, count: { type: "number" } },
    mutates: "item.create",
    recoverable: true,
    scopeTarget: { kind: "item", arg: "title" },
    ...o,
  });
  const readTool = { name: "zz_item_list", description: "List.", path: "/v1/items" };
  const withTools = (tools: unknown[], extra: Record<string, unknown> = {}) => ({
    ...stageCBase,
    writeScope: { kinds: ["item"] },
    ...extra,
    tools,
  });
  const omit = (o: Record<string, unknown>, key: string) => {
    const { [key]: _gone, ...rest } = o;
    return rest;
  };

  it("accepts a fully declared write tool", () => {
    const s = parseSpec(withTools([readTool, writeTool()]));
    expect(s.writeScope).toEqual({ kinds: ["item"] });
    expect(s.tools[1]).toMatchObject({
      mutates: "item.create",
      recoverable: true,
      scopeTarget: { kind: "item", arg: "title" },
    });
  });

  it.each(["mutates", "recoverable", "scopeTarget"])(
    "refuses a write tool with no %s, naming it",
    (field) => {
      expect(() => parseSpec(withTools([omit(writeTool(), field)]))).toThrow(
        new RegExp(`"${field}" is required`),
      );
    },
  );

  it("applies the same rule to a delete tool", () => {
    expect(() =>
      parseSpec(withTools([omit(writeTool({ effect: "delete", method: "DELETE" }), "mutates")])),
    ).toThrow(/"mutates" is required/);
  });

  it("refuses a mutation id that is not dotted lowercase", () => {
    for (const bad of ["Create item", "create", "item.", "Item.create", "item.create-all"]) {
      expect(() => parseSpec(withTools([writeTool({ mutates: bad })]))).toThrow(/"mutates"/);
    }
  });

  it("accepts multi-segment and underscored mutation ids", () => {
    for (const ok of ["item.create", "calendar_event.reschedule", "a.b.c"]) {
      expect(() => parseSpec(withTools([writeTool({ mutates: ok })]))).not.toThrow();
    }
  });

  it("refuses recoverable: false without a preState", () => {
    expect(() => parseSpec(withTools([writeTool({ recoverable: false })]))).toThrow(
      /"preState" is required when "recoverable" is false/,
    );
  });

  it("accepts recoverable: false with a preState", () => {
    const s = parseSpec(
      withTools([
        writeTool({
          recoverable: false,
          args: { itemId: { type: "string" } },
          scopeTarget: { kind: "item", arg: "itemId" },
          preState: { path: "/v1/items/${arg.itemId|enc}" },
        }),
      ]),
    );
    expect(s.tools[0]!.preState).toEqual({ path: "/v1/items/${arg.itemId|enc}" });
  });

  it("refuses recoverable: true with a preState", () => {
    expect(() => parseSpec(withTools([writeTool({ preState: { path: "/v1/items/x" } })]))).toThrow(
      /"preState" is not valid when "recoverable" is true/,
    );
  });

  it("refuses a preState path that is not rooted", () => {
    expect(() =>
      parseSpec(withTools([writeTool({ recoverable: false, preState: { path: "items/x" } })])),
    ).toThrow(/"preState.path" must start with/);
  });

  it("refuses a scopeTarget kind outside writeScope.kinds", () => {
    expect(() =>
      parseSpec(withTools([writeTool({ scopeTarget: { kind: "folder", arg: "title" } })])),
    ).toThrow(/"scopeTarget.kind" "folder" is not in "writeScope.kinds"/);
  });

  it("refuses a scopeTarget arg that is not declared", () => {
    expect(() =>
      parseSpec(withTools([writeTool({ scopeTarget: { kind: "item", arg: "ghost" } })])),
    ).toThrow(/"scopeTarget.arg" "ghost" is not a declared arg/);
  });

  it("refuses a scopeTarget arg that is not a string", () => {
    expect(() =>
      parseSpec(withTools([writeTool({ scopeTarget: { kind: "item", arg: "count" } })])),
    ).toThrow(/"scopeTarget.arg" "count" must be a "string" arg/);
  });

  it("refuses a scopeTarget arg that is optional with no default", () => {
    expect(() =>
      parseSpec(
        withTools([
          writeTool({
            args: { title: { type: "string", optional: true } },
          }),
        ]),
      ),
    ).toThrow(/optional with no default/);
  });

  it("accepts a scopeTarget arg that is optional with a string default", () => {
    expect(() =>
      parseSpec(
        withTools([
          writeTool({
            args: { title: { type: "string", optional: true, default: "all" } },
          }),
        ]),
      ),
    ).not.toThrow();
  });

  it("does not treat an inherited property as a declared arg", () => {
    expect(() =>
      parseSpec(withTools([writeTool({ scopeTarget: { kind: "item", arg: "toString" } })])),
    ).toThrow(/"scopeTarget.arg" "toString" is not a declared arg/);
  });

  it("refuses a write tool on a connector with no writeScope", () => {
    const { writeScope: _w, ...noScope } = withTools([writeTool()]);
    expect(() => parseSpec(noScope)).toThrow(/"writeScope" is required/);
  });

  it("refuses a writeScope on a connector with no write tool", () => {
    expect(() => parseSpec(withTools([readTool]))).toThrow(
      /"writeScope" is only valid on a connector with a write or delete tool/,
    );
  });

  it("refuses an empty writeScope.kinds and a duplicated kind", () => {
    expect(() => parseSpec(withTools([writeTool()], { writeScope: { kinds: [] } }))).toThrow(
      /must declare at least one scope kind/,
    );
    expect(() =>
      parseSpec(withTools([writeTool()], { writeScope: { kinds: ["item", "item"] } })),
    ).toThrow(/more than once/);
  });

  it("refuses a writeScope kind that is not a bare lowercase word", () => {
    expect(() =>
      parseSpec(withTools([writeTool()], { writeScope: { kinds: ["Item Kind"] } })),
    ).toThrow(/scope kind/);
  });

  it.each([
    ["mutates", "item.create"],
    ["recoverable", true],
    ["scopeTarget", { kind: "item", arg: "title" }],
    ["preState", { path: "/v1/items/x" }],
  ])("refuses %s on a read tool, naming it", (field, value) => {
    expect(() =>
      parseSpec(
        withTools([
          { ...readTool, args: { title: { type: "string" } }, [field]: value },
          writeTool(),
        ]),
      ),
    ).toThrow(new RegExp(`"${field}" is only valid on a tool with "effect" "write" or "delete"`));
  });

  it("refuses a preState path referencing an undeclared arg at validateSpec", () => {
    const spec = parseSpec(
      withTools([writeTool({ recoverable: false, preState: { path: "/v1/items/${arg.nope}" } })]),
    );
    expect(() => validateSpec(spec)).toThrow(/declares no arg named "nope"/);
  });

  it.each(["zzwrite", "zzwriteonly", "zzwriterest"])("the %s fixture parses", (name) => {
    const raw = JSON.parse(
      readFileSync(join(import.meta.dir, "..", "..", "fixtures", `${name}.spec.json`), "utf8"),
    );
    const spec = parseSpec(raw);
    expect(() => validateSpec(spec)).not.toThrow();
    expect(spec.writeScope).toEqual({ kinds: ["item"] });
    const writes = spec.tools.filter((x) => x.effect !== "read");
    expect(writes.length).toBeGreaterThan(0);
    for (const t of writes) {
      expect(t.mutates).toBeDefined();
      expect(t.recoverable).toBeDefined();
      expect(t.scopeTarget).toBeDefined();
      expect(t.preState !== undefined).toBe(t.recoverable === false);
    }
  });
});
