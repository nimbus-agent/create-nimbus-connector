import { describe, expect, it } from "bun:test";
import { freeLocal } from "../../src/derive/index.ts";
import type { EnvEntry } from "../../src/derive/server/env.ts";

const entry = (local: string, tokenLocal?: string): EnvEntry => ({
  vars: ["X"],
  local,
  bindings: [],
  required: true,
  ...(tokenLocal === undefined ? {} : { tokenLocal }),
});

describe("freeLocal", () => {
  it("returns the base when no accessor already has that name", () => {
    expect(freeLocal("authHeaders", [])).toBe("authHeaders");
    expect(freeLocal("authHeaders", [entry("token")])).toBe("authHeaders");
  });

  it("numbers from 2 past every taken name, counting a token reader's name too", () => {
    expect(freeLocal("authHeaders", [entry("authHeaders")])).toBe("authHeaders2");
    expect(freeLocal("authHeaders", [entry("authHeaders"), entry("a", "authHeaders2")])).toBe(
      "authHeaders3",
    );
    expect(freeLocal("t", [entry("t"), entry("t2"), entry("t3"), entry("other", "t4")])).toBe("t5");
  });

  it("does not skip a free number between taken ones", () => {
    expect(freeLocal("t", [entry("t"), entry("t3")])).toBe("t2");
  });
});
