import { describe, expect, it } from "bun:test";
import { parseSpecSansWriteSafety } from "./write-safety.ts";

const base = {
  name: "zz",
  displayName: "Zz",
  description: "d.",
  serviceLabel: "Zz",
  style: "hand-rolled",
  fetchHelper: { local: "zzGet", base: "https://api.zz.test", inlineHeaders: {} },
};
const writeTool = { name: "zz_a", description: "A.", path: "/a", method: "POST", effect: "write" };

describe("parseSpecSansWriteSafety", () => {
  it("returns a write tool with no write-safety fields and no synthetic arg", () => {
    const spec = parseSpecSansWriteSafety({ ...base, tools: [writeTool] });
    expect(spec.tools[0]).not.toHaveProperty("mutates");
    expect(spec.tools[0]!.args).toEqual({});
    expect(spec).not.toHaveProperty("writeScope");
  });

  it.each(["mutates", "recoverable", "scopeTarget", "preState"])(
    "throws when a tool already carries %s",
    (field) => {
      expect(() =>
        parseSpecSansWriteSafety({ ...base, tools: [{ ...writeTool, [field]: "x" }] }),
      ).toThrow(new RegExp(field));
    },
  );

  it("throws when the connector already carries writeScope", () => {
    expect(() =>
      parseSpecSansWriteSafety({ ...base, writeScope: { kinds: ["a"] }, tools: [writeTool] }),
    ).toThrow(/writeScope/);
  });

  it.each([null, "zz_a", 7])(
    "reports a tool entry that is not an object (%p) by index",
    (entry) => {
      expect(() => parseSpecSansWriteSafety({ ...base, tools: [writeTool, entry] })).toThrow(
        /tools\[1\] is not an object/,
      );
    },
  );
});
