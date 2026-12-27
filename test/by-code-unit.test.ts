import { describe, expect, it } from "bun:test";
import { byCodeUnit } from "../src/by-code-unit.ts";

describe("byCodeUnit", () => {
  it("orders by UTF-16 code unit, not by locale", () => {
    expect(["zz_a", "a", "Z", "zz-a", "a"].sort(byCodeUnit)).toEqual([
      "Z",
      "a",
      "a",
      "zz-a",
      "zz_a",
    ]);
  });
});
