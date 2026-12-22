/** parseSpec's rules for a tool's method, effect, body and enum arguments. */

import { describe, expect, it } from "bun:test";
import { ArgSchema, parseSpec, ToolSchema } from "../../src/spec.ts";

export const stageCBase = {
  name: "zz",
  title: "Zz",
  displayName: "Zz",
  description: "d.",
  serviceLabel: "Zz",
  style: "hand-rolled",
  network: ["api.zz.test"],
  syncInterval: 300,
  minNimbusVersion: "0.2.0",
  env: [{ vars: ["ZZ_TOKEN"], local: "headers", bindings: ["t"], auth: "bearer" }],
  fetchHelper: { local: "zzGet", base: "https://api.zz.test", headers: "headers" },
};
export const stageCTool = (o: Record<string, unknown>) => ({
  ...stageCBase,
  tools: [{ name: "zz_a", description: "A.", ...o }],
});

describe("Stage C tool fields", () => {
  it("defaults method to GET and effect to read", () => {
    const s = parseSpec(stageCTool({ path: "/a" }));
    expect(s.tools[0]!.method).toBe("GET");
    expect(s.tools[0]!.effect).toBe("read");
  });

  it("accepts impl 'get' as a deprecated alias for 'rest'", () => {
    // 0.2.2 is published; specs already written must keep working.
    expect(parseSpec(stageCTool({ path: "/a", impl: "get" })).tools[0]!.impl).toBe("rest");
  });

  it("allows POST with effect read — a GraphQL query is not a write", () => {
    const s = parseSpec(stageCTool({ path: "/g", method: "POST", effect: "read" }));
    expect(s.tools[0]!.effect).toBe("read");
  });

  it("rejects a mutating GET", () => {
    expect(() => parseSpec(stageCTool({ path: "/a", effect: "write" }))).toThrow(/GET/);
  });

  it("rejects a body on GET", () => {
    // `x` IS declared, so the undeclared-arg rule cannot fire — the GET+body rule is the
    // only one left that can reject this. The previous version (`body: { x: "x" }` with no
    // declared args, asserting the bare word "body") passed for the wrong reason: the
    // undeclared-arg rule fired instead and its message merely contains "body" too. Mutation
    // testing (deleting the GET+body refine) proved the old test could not fail.
    expect(() =>
      parseSpec(stageCTool({ path: "/a", args: { x: { type: "string" } }, body: { x: "api_x" } })),
    ).toThrow(/non-GET/);
  });

  it("rejects method or body on a stub", () => {
    expect(() => parseSpec(stageCTool({ impl: "stub", method: "POST" }))).toThrow(/stub/i);
    expect(() => parseSpec(stageCTool({ impl: "stub", body: { x: "x" } }))).toThrow(/stub/i);
  });

  it("rejects a body key naming an undeclared arg", () => {
    // NOTE: the task brief's literal example here was `body: { api_title: "nope" }` —
    // that can never satisfy /nope/, because the schema's own docstring ("arg name ->
    // API field name") and the brief's own superRefine (which iterates Object.keys(body))
    // both check the KEY against declared args, not the value. "nope" only appears in the
    // error if it is the key. Swapped key/value here so the test matches the implementation
    // both the docstring and the superRefine agree on; see task-1-report.md for detail.
    expect(() =>
      parseSpec(
        stageCTool({
          path: "/a",
          method: "POST",
          args: { title: { type: "string" } },
          body: { nope: "api_title" },
        }),
      ),
    ).toThrow(/nope/);
  });

  it("allows DELETE with effect write", () => {
    // Deleting a webhook subscription is not destructive to user data.
    const spec = {
      ...stageCTool({
        path: "/a/${arg.id|enc}",
        method: "DELETE",
        effect: "write",
        args: { id: { type: "string" } },
        mutates: "webhook.delete",
        recoverable: true,
        scopeTarget: { kind: "webhook", arg: "id" },
      }),
      writeScope: { kinds: ["webhook"] },
    };
    expect(parseSpec(spec).tools[0]!.effect).toBe("write");
  });
});

describe("enum arguments — values, and a query map over them", () => {
  const arg = (over: Record<string, unknown>) => ArgSchema.safeParse({ type: "string", ...over });

  it("accepts values on a string arg, with a default among them", () => {
    expect(arg({ values: ["a", "b"], optional: true, default: "b" }).success).toBe(true);
  });

  it.each([
    ["a non-string arg", { type: "number", values: ["1"] }, /only valid on a "string"/],
    ["min beside values", { values: ["a"], min: 1 }, /cannot combine with "values"/],
    ["a repeated value", { values: ["a", "a"] }, /lists a value twice/],
    ["a default outside values", { values: ["a"], optional: true, default: "z" }, /must be one of/],
    ["an empty value", { values: [""] }, /cannot be empty/],
  ])("refuses %s", (_label, over, message) => {
    const r = arg(over);
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message).join("\n")).toMatch(message);
  });

  const tool = (query: Record<string, unknown>[], status: Record<string, unknown> = {}) =>
    ToolSchema.safeParse({
      name: "acme_list",
      description: "List.",
      path: "/builds",
      args: { status: { type: "string", optional: true, values: ["open", "done"], ...status } },
      query,
    });

  it("accepts a map whose keys are exactly the arg's values", () => {
    const r = tool([{ name: "s", arg: "status", omitWhen: "absent", map: { open: 0, done: 1 } }]);
    expect(r.success).toBe(true);
  });

  it("refuses a map with a missing or an extra key, naming each", () => {
    const r = tool([{ name: "s", arg: "status", omitWhen: "absent", map: { open: 0, gone: 2 } }]);
    expect(r.success).toBe(false);
    const message = r.error?.issues.map((i) => i.message).join("\n") ?? "";
    expect(message).toContain('has no key for "done"');
    expect(message).toContain('has keys the arg cannot take: "gone"');
  });

  it("refuses a map on an arg with no values", () => {
    const r = tool([{ name: "s", arg: "status", omitWhen: "absent", map: { open: 0 } }], {
      values: undefined,
    });
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message).join("\n")).toMatch(/declares no "values"/);
  });

  it('refuses omitWhen: "empty" on an enum arg, whose values never include ""', () => {
    const r = tool([{ name: "s", arg: "status", omitWhen: "empty" }]);
    expect(r.success).toBe(false);
    expect(r.error?.issues.map((i) => i.message).join("\n")).toMatch(/none of which is ""/);
  });
});
