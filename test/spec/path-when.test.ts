/** parseSpec's rules for `pathWhen` guards. */

import { describe, expect, it } from "bun:test";
import { parseSpec, ToolSchema } from "../../src/spec.ts";

describe("ToolSchema pathWhen guards", () => {
  const condSpec = (over: Record<string, unknown>) =>
    parseSpec({
      name: "acme",
      displayName: "Acme",
      description: "d.",
      serviceLabel: "Acme",
      style: "hand-rolled",
      env: [{ vars: ["ACME_TOKEN"], local: "authHeaders", bindings: ["token"], auth: "bearer" }],
      fetchHelper: { local: "acmeGet", base: "https://api.acme.test", headers: "authHeaders" },
      tools: [
        {
          name: "acme_get",
          description: "Get.",
          impl: "rest",
          path: "/builds/${arg.buildId|enc}",
          args: {
            appId: { type: "string", min: 1 },
            buildId: { type: "string", min: 1, optional: true },
          },
          ...over,
        },
      ],
    });

  it("accepts a guard naming an optional arg with no default", () => {
    expect(() => condSpec({ pathWhen: [{ absent: "buildId", path: "/apps" }] })).not.toThrow();
  });

  it("rejects a guard naming an arg the tool does not declare", () => {
    expect(() => condSpec({ pathWhen: [{ absent: "nosuch", path: "/apps" }] })).toThrow(/nosuch/);
  });

  it("rejects a guard named after an inherited Object property with the undeclared-arg message", () => {
    // t.args[g.absent] would find Object.prototype's own toString instead of nothing, and
    // report the wrong reason (not "optional") for an arg the tool never declared.
    expect(() => condSpec({ pathWhen: [{ absent: "toString", path: "/apps" }] })).toThrow(
      /declares no such arg/,
    );
  });

  it("rejects a guard on a required arg, whose value can never be undefined", () => {
    // Reuses canOmitQueryValue, so this message names the same clause query's does.
    expect(() => condSpec({ pathWhen: [{ absent: "appId", path: "/apps" }] })).toThrow(
      /can never be undefined/,
    );
  });

  it("rejects two guards naming the same arg", () => {
    expect(() =>
      condSpec({
        pathWhen: [
          { absent: "buildId", path: "/apps" },
          { absent: "buildId", path: "/other" },
        ],
      }),
    ).toThrow(/more than once/);
  });

  it("rejects an empty pathWhen array", () => {
    expect(() => condSpec({ pathWhen: [] })).toThrow(/at least one/);
  });

  it("rejects a guard whose own path interpolates the arg it tests", () => {
    // Compiles in the generated package (string | undefined is legal in a template literal), so
    // the connector would send "/builds/undefined" and nothing would report it.
    expect(() =>
      condSpec({ pathWhen: [{ absent: "buildId", path: "/builds/${arg.buildId|enc}" }] }),
    ).toThrow(/interpolates .*buildId.* it tests/);
  });

  it("ALLOWS a later guard to reference an earlier guard's arg", () => {
    // The rule is positional, not global. athena_list does exactly this: reaching guard 2 means
    // guard 1's test was false, so that arg is non-undefined there. A global "no guarded arg may
    // be referenced" rule would wrongly reject the real corpus connector this feature targets.
    const s = parseSpec({
      name: "acme",
      displayName: "Acme",
      description: "d.",
      serviceLabel: "Acme",
      style: "hand-rolled",
      env: [{ vars: ["ACME_TOKEN"], local: "authHeaders", bindings: ["token"], auth: "bearer" }],
      fetchHelper: { local: "acmeGet", base: "https://api.acme.test", headers: "authHeaders" },
      tools: [
        {
          name: "acme_list",
          description: "List.",
          impl: "rest",
          path: "/c/${arg.catalog|enc}/d/${arg.database|enc}",
          args: {
            catalog: { type: "string", min: 1, optional: true },
            database: { type: "string", min: 1, optional: true },
          },
          pathWhen: [
            { absent: "catalog", path: "/catalogs" },
            { absent: "database", path: "/c/${arg.catalog|enc}/databases" },
          ],
        },
      ],
    });
    expect(s.tools[0]!.pathWhen).toHaveLength(2);
  });

  it("reports exactly one issue for a guard that is both a duplicate and self-referencing", () => {
    // The duplicate check and the self-reference check both inspect guard 1 here. The duplicate
    // check must `return` — like the two checks above it — or this one bad guard reports twice.
    let message = "";
    try {
      condSpec({
        pathWhen: [
          { absent: "buildId", path: "/apps" },
          { absent: "buildId", path: "/builds/${arg.buildId|enc}" },
        ],
      });
      expect(true).toBe(false); // Should not reach here
    } catch (e) {
      message = (e as Error).message;
    }
    // Anchored per the convention above: counts lines that name guard 1, not substring hits.
    const guard1Issues = message.match(/^ {2}tools\[0\]\.pathWhen\[1\]/gm) ?? [];
    expect(guard1Issues).toHaveLength(1);
    expect(message).toMatch(/more than once/);
    expect(message).not.toMatch(/interpolates/);
  });

  it("rejects pathWhen on a stub tool, which issues no request", () => {
    expect(() =>
      condSpec({ impl: "stub", pathWhen: [{ absent: "buildId", path: "/apps" }] }),
    ).toThrow(/"stub"/);
  });

  it("reports exactly one issue for a stub tool whose guard is also malformed", () => {
    // The per-guard loop must not run once the structural rejection has fired — a tool that
    // may not carry pathWhen at all should not also be told its guards are wrong.
    let message = "";
    try {
      condSpec({ impl: "stub", pathWhen: [{ absent: "missingArg", path: "/apps" }] });
      expect(true).toBe(false); // Should not reach here
    } catch (e) {
      message = (e as Error).message;
    }
    const issues = message.match(/^ {2}tools\[0\]\.pathWhen/gm) ?? [];
    expect(issues).toHaveLength(1);
    expect(message).toMatch(/"stub"/);
    expect(message).not.toMatch(/declares no such arg/);
  });

  it("rejects pathWhen on a search tool", () => {
    expect(() =>
      condSpec({ impl: "search", pathWhen: [{ absent: "buildId", path: "/apps" }] }),
    ).toThrow(/"search"/);
  });

  /**
   * The one refusal with no emitter behind it, and therefore the one nothing else would catch.
   * `renderTool` (src/emit/server/tools-hand.ts) emits the guard ladder; `tools-rest.ts` has no
   * ladder at all, because `makeRestToolRegistrar` takes ONE path expression per tool. Delete or
   * invert this refine and a rest-kit `pathWhen` tool parses, emits a single unguarded path, and
   * describes a request the generated package never makes — accepted then discarded, silently.
   * Measured 2026-08-09 against tree 67c7390a: zero of the twelve conditional-endpoint corpus
   * connectors use the registrar, which is why the answer is a refusal and not an emitter path.
   */
  it('rejects pathWhen on a "rest-kit" connector, which has no seam for a ladder', () => {
    const restKit = (tool: Record<string, unknown>) => () =>
      parseSpec({
        name: "acme",
        displayName: "Acme",
        description: "d.",
        serviceLabel: "Acme",
        style: "rest-kit",
        env: [{ vars: ["ACME_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" }],
        fetchHelper: { local: "acmeFetch", base: "https://api.acme.test" },
        tools: [
          {
            name: "acme_get",
            description: "Get.",
            path: "/builds/${arg.buildId|enc}",
            args: { buildId: { type: "string", min: 1, optional: true } },
            ...tool,
          },
        ],
      });

    // The paired control: the SAME spec without pathWhen parses, once its path no longer needs
    // the argument the guard was there for. Without it, a rest-kit spec that
    // became invalid for some unrelated reason would keep this test green while proving nothing.
    expect(restKit({ path: "/builds" })).not.toThrow();

    expect(restKit({ pathWhen: [{ absent: "buildId", path: "/builds" }] })).toThrow(
      /"rest-kit" cannot declare "pathWhen"/,
    );
    // The message must also say what to do instead — a refusal that names no alternative sends
    // the author to the source to find out whether the shape is unsupported or merely unspelled.
    expect(restKit({ pathWhen: [{ absent: "buildId", path: "/builds" }] })).toThrow(
      /"read-only-kit" or "hand-rolled"/,
    );
  });

  describe("pathWhen with query — each guard owns its own", () => {
    // Refused in full until bitrise_list needed both: its /me/apps branch sends only `limit`,
    // its builds branch `limit` and `status`. The tool's `query` belongs to the fallthrough.
    it("accepts a tool query beside a guard, and a query on the guard itself", () => {
      expect(() =>
        condSpec({
          pathWhen: [{ absent: "buildId", path: "/apps", query: [{ name: "app", arg: "appId" }] }],
          query: [{ name: "app", arg: "appId" }],
        }),
      ).not.toThrow();
    });

    it("refuses a guard query that sends the arg the guard tests for absence", () => {
      expect(() =>
        condSpec({
          pathWhen: [
            {
              absent: "buildId",
              path: "/apps",
              query: [{ name: "b", arg: "buildId", omitWhen: "absent" }],
            },
          ],
        }),
      ).toThrow(/the arg this guard tests for absence/);
    });

    it("holds a guard query to the tool query's own rules, pointing inside the guard", () => {
      const r = ToolSchema.safeParse({
        name: "acme_get",
        description: "Get.",
        path: "/builds/${arg.buildId|enc}",
        args: {
          appId: { type: "string", min: 1 },
          buildId: { type: "string", min: 1, optional: true },
          tag: { type: "string", optional: true },
        },
        // `tag` can be undefined and the entry has no omitWhen.
        pathWhen: [{ absent: "buildId", path: "/apps", query: [{ name: "tag", arg: "tag" }] }],
      });
      expect(r.success).toBe(false);
      expect(r.error?.issues.map((i) => i.path)).toEqual([["pathWhen", 0, "query", 0, "omitWhen"]]);
    });

    it("refuses a guard query whose path carries a ? or no leading /", () => {
      expect(() =>
        condSpec({
          pathWhen: [
            { absent: "buildId", path: "/apps?x=1", query: [{ name: "a", arg: "appId" }] },
          ],
        }),
      ).toThrow(/"\?" inside its "path"/);
      expect(() =>
        condSpec({
          pathWhen: [{ absent: "buildId", path: "apps", query: [{ name: "a", arg: "appId" }] }],
        }),
      ).toThrow(/must begin with "\/"/);
    });

    it("refuses a guard query on a non-GET tool", () => {
      expect(() =>
        condSpec({
          method: "POST",
          effect: "write",
          pathWhen: [{ absent: "buildId", path: "/apps", query: [{ name: "a", arg: "appId" }] }],
        }),
      ).toThrow(/only on a GET tool/);
    });
  });
});

describe("an argument a caller can leave out, inside a path", () => {
  type Args = Record<string, Record<string, unknown>>;
  const optional = { type: "string", optional: true };
  const messages = (tool: Record<string, unknown>, args: Args): string[] => {
    const r = ToolSchema.safeParse({ name: "acme_get", description: "Get.", args, ...tool });
    return r.success ? [] : r.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
  };

  it.each(["raw", "enc", "num"])(
    "is refused in |%s, naming the tool, the argument and the ways out",
    (mode) => {
      const type = mode === "num" ? "number" : "string";
      const found = messages({ path: `/x/\${arg.a|${mode}}` }, { a: { type, optional: true } });
      expect(found).toHaveLength(1);
      expect(found[0]).toStartWith('path: tool "acme_get" interpolates arg "a"');
      for (const way of ["make it required", '"default"', '"pathWhen"', '"absent": "a"']) {
        expect(found[0]).toContain(way);
      }
    },
  );

  it("is reported once however often one path uses it", () => {
    expect(messages({ path: "/x/${arg.a|enc}/${arg.a|enc}" }, { a: optional })).toHaveLength(1);
  });

  it.each([
    [
      "an optional boolean in |bool, rendered as false",
      "/x/${arg.a|bool}",
      { type: "boolean", optional: true },
    ],
    ["one with a default", "/x/${arg.a|enc}", { ...optional, default: "d" }],
    ["a required one", "/x/${arg.a|enc}", { type: "string" }],
  ])("allows %s", (_what, path, a) => {
    expect(messages({ path }, { a })).toEqual([]);
  });

  it("allows it after a guard that handles its absence, in a later guard and in the path", () => {
    expect(
      messages(
        {
          path: "/c/${arg.a|enc}/${arg.b|enc}",
          pathWhen: [
            { absent: "a", path: "/c" },
            { absent: "b", path: "/c/${arg.a|enc}" },
          ],
        },
        { a: optional, b: optional },
      ),
    ).toEqual([]);
  });

  it("refuses it after a guard for another argument", () => {
    const found = messages(
      { path: "/x/${arg.a|enc}", pathWhen: [{ absent: "b", path: "/x" }] },
      { a: optional, b: optional },
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toStartWith("path: ");
  });

  it("refuses it in a guard that runs before the one that tests it", () => {
    const found = messages(
      {
        path: "/c/${arg.a|enc}/${arg.b|enc}",
        pathWhen: [
          { absent: "b", path: "/c/${arg.a|enc}" },
          { absent: "a", path: "/c" },
        ],
      },
      { a: optional, b: optional },
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toStartWith("pathWhen.0.path: ");
  });

  it("reports an argument in its own guard's path once, in the guard's own words", () => {
    const found = messages(
      { path: "/x/${arg.a|enc}", pathWhen: [{ absent: "a", path: "/x/${arg.a|enc}" }] },
      { a: optional },
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toContain("the arg it tests for absence");
  });

  it("refuses it in a before-state read, where no guard can help", () => {
    const found = messages(
      {
        path: "/x",
        method: "DELETE",
        effect: "delete",
        mutates: "item.delete",
        recoverable: false,
        scopeTarget: { kind: "item", arg: "id" },
        preState: { path: "/x/${arg.a|enc}" },
      },
      { id: { type: "string" }, a: optional },
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toStartWith("preState.path: ");
    expect(found[0]).not.toContain("pathWhen");
  });
});
