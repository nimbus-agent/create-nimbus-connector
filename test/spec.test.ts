import { describe, expect, it } from "bun:test";
import { PARTIAL_MARKER } from "../src/derive/from-connector.ts";
import { parseSpec } from "../src/spec.ts";
import { MINIMAL } from "./spec/minimal-spec.ts";

describe("parseSpec", () => {
  it("applies derived defaults", () => {
    const s = parseSpec(MINIMAL);
    expect(s.title).toBe("Newrelic");
    expect(s.id).toBe("com.nimbus.newrelic");
    expect(s.syncInterval).toBe(300);
    expect(s.minNimbusVersion).toBe("0.2.0");
    expect(s.tools[0]?.impl).toBe("rest");
  });

  it("defaults style to rest-kit when omitted", () => {
    const { style, env, ...rest } = MINIMAL;
    const ok = {
      ...rest,
      env: [
        { vars: ["DISCORD_BOT_TOKEN"], local: "tokenHeaders", bindings: ["t"], auth: "bearer" },
      ],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
    };
    expect(parseSpec(ok).style).toBe("rest-kit");
  });

  it("rejects an unknown top-level key", () => {
    expect(() => parseSpec({ ...MINIMAL, oauth: true })).toThrow(/oauth/);
  });

  it("rejects --from-connector --partial's draft marker specifically, not a missing field", () => {
    // MINIMAL alone already parses (see "applies derived defaults" above), so every OTHER
    // required field is present here too — a throw can only be the strict-object rejection of
    // PARTIAL_MARKER itself, not some unrelated missing field masking it. That distinction is
    // the whole point of the marker being the mechanism: see src/derive/from-connector.ts.
    // toThrow(string) is substring containment, not a pattern — so the marker is matched
    // literally and needs no regex escaping. The escaped-RegExp form this replaced used
    // `.replace("$", "\\$")`, which escapes only the FIRST "$"; correct for today's one-dollar
    // marker and silently wrong the day it gains a second. CodeQL flagged it (js/incomplete-
    // sanitization) on PR #62.
    const draft = { ...MINIMAL, [PARTIAL_MARKER]: { note: "x", blockers: ["stub"] } };
    expect(() => parseSpec(draft)).toThrow(PARTIAL_MARKER);
  });

  it("accepts a non-GET method on a tool now that method/effect are in scope", () => {
    // Superseded: "method" was out-of-scope in Stage A/B; Stage C makes it (and "effect") real
    // fields. See test/spec/tool-fields.test.ts's "Stage C tool fields" describe block for the dedicated coverage.
    const ok = {
      ...MINIMAL,
      tools: [{ ...MINIMAL.tools[0], method: "POST", effect: "read" }],
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("rejects an env entry declaring both default and required", () => {
    const bad = {
      ...MINIMAL,
      env: [{ vars: ["X"], local: "x", bindings: ["x"], required: true, default: "d" }],
    };
    expect(() => parseSpec(bad)).toThrow(/both .*default.* and .*required/i);
  });

  it("accepts an env entry declaring default without required", () => {
    const ok = {
      ...MINIMAL,
      env: [{ vars: ["X"], local: "x", bindings: ["x"], default: "d" }],
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("rejects bindings whose length does not match vars", () => {
    const bad = { ...MINIMAL, env: [{ vars: ["A", "B"], local: "h", bindings: ["a"] }] };
    expect(() => parseSpec(bad)).toThrow(/bindings/);
  });

  it("accepts headerNames matching vars length when auth is headers", () => {
    const ok = {
      ...MINIMAL,
      env: [
        {
          vars: ["DD_API_KEY", "DD_APP_KEY"],
          local: "dd",
          bindings: ["ak", "app"],
          auth: "headers",
          headerNames: ["DD-API-KEY", "DD-APPLICATION-KEY"],
        },
      ],
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("rejects headerNames whose length does not match vars when auth is headers", () => {
    const bad = {
      ...MINIMAL,
      env: [
        {
          vars: ["DD_API_KEY", "DD_APP_KEY"],
          local: "dd",
          bindings: ["ak", "app"],
          auth: "headers",
          headerNames: ["DD-API-KEY"],
        },
      ],
    };
    expect(() => parseSpec(bad)).toThrow(/headerNames/);
  });

  it("rejects auth: headers with headerNames entirely absent", () => {
    const bad = {
      ...MINIMAL,
      env: [
        {
          vars: ["DD_API_KEY", "DD_APP_KEY"],
          local: "dd",
          bindings: ["ak", "app"],
          auth: "headers",
        },
      ],
    };
    expect(() => parseSpec(bad)).toThrow(/headerNames/);
  });

  it("rejects an argument name that is not a valid JS identifier (hyphenated)", () => {
    const bad = {
      ...MINIMAL,
      tools: [{ ...MINIMAL.tools[0], args: { "per-page": { type: "string" } } }],
    };
    expect(() => parseSpec(bad)).toThrow(/per-page/);
  });

  it("accepts valid argument names like camelCase and underscore prefixed", () => {
    const ok = {
      ...MINIMAL,
      tools: [
        { ...MINIMAL.tools[0], args: { perPage: { type: "string" }, _x: { type: "string" } } },
      ],
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("rejects a boolean argument with a default value", () => {
    const bad = {
      ...MINIMAL,
      tools: [{ ...MINIMAL.tools[0], args: { flag: { type: "boolean", default: true } } }],
    };
    expect(() => parseSpec(bad)).toThrow(/default/);
  });

  it("accepts a boolean argument without a default (optional only)", () => {
    const ok = {
      ...MINIMAL,
      tools: [{ ...MINIMAL.tools[0], args: { only_open: { type: "boolean", optional: true } } }],
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("rejects a boolean argument with min", () => {
    const bad = {
      ...MINIMAL,
      tools: [{ ...MINIMAL.tools[0], args: { flag: { type: "boolean", min: 1 } } }],
    };
    expect(() => parseSpec(bad)).toThrow(/"min"\/"max"/);
  });

  it("accepts string argument with min and max", () => {
    const ok = {
      ...MINIMAL,
      tools: [{ ...MINIMAL.tools[0], args: { name: { type: "string", min: 1, max: 10 } } }],
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("rejects a string argument with int flag", () => {
    const bad = {
      ...MINIMAL,
      tools: [{ ...MINIMAL.tools[0], args: { name: { type: "string", int: true } } }],
    };
    expect(() => parseSpec(bad)).toThrow(/"int"/);
  });

  it("rejects impl: get with no path (F5)", () => {
    const bad = {
      ...MINIMAL,
      tools: [{ name: "x", description: "d.", impl: "get" }],
    };
    expect(() => parseSpec(bad)).toThrow(/"path".*"impl"|"impl".*"path"/s);
  });

  it("rejects impl: stub with a path (F5)", () => {
    const bad = {
      ...MINIMAL,
      tools: [{ name: "x", description: "d.", impl: "stub", path: "/x" }],
    };
    expect(() => parseSpec(bad)).toThrow(/"path".*"impl"|"impl".*"path"/s);
  });

  it("accepts impl: stub without a path (F5)", () => {
    const ok = {
      ...MINIMAL,
      tools: [{ name: "x", description: "d.", impl: "stub" }],
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("accepts impl: get with a path (F5)", () => {
    const ok = {
      ...MINIMAL,
      tools: [{ name: "x", description: "d.", impl: "get", path: "/x" }],
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("rejects a non-optional string argument declaring default (F12)", () => {
    const bad = {
      ...MINIMAL,
      tools: [{ ...MINIMAL.tools[0], args: { name: { type: "string", default: "hi" } } }],
    };
    expect(() => parseSpec(bad)).toThrow(/optional/);
  });

  it("accepts a string argument declaring default with optional: true (F12)", () => {
    const ok = {
      ...MINIMAL,
      tools: [
        { ...MINIMAL.tools[0], args: { name: { type: "string", optional: true, default: "hi" } } },
      ],
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("rejects an env local that is not a valid JS identifier (F6)", () => {
    const bad = {
      ...MINIMAL,
      env: [{ vars: ["X"], local: "probe-fetch", bindings: ["x"], required: true }],
    };
    expect(() => parseSpec(bad)).toThrow(/env\[0\]\.local.*valid JS identifier/s);
  });

  it("rejects an arg local that is not a valid JS identifier (F6)", () => {
    const bad = {
      ...MINIMAL,
      tools: [{ ...MINIMAL.tools[0], args: { limit: { type: "string", local: "probe-fetch" } } }],
    };
    expect(() => parseSpec(bad)).toThrow(/local.*valid JS identifier/s);
  });

  it("rejects a fetchHelper local that is not a valid JS identifier (F6)", () => {
    const bad = {
      ...MINIMAL,
      fetchHelper: { local: "probe-fetch", base: "https://x", headers: "h" },
    };
    expect(() => parseSpec(bad)).toThrow(/fetchHelper\.local.*valid JS identifier/s);
  });

  it("accepts ordinary locals (F6)", () => {
    const ok = {
      ...MINIMAL,
      env: [{ vars: ["X"], local: "apiRoot2", bindings: ["x"], required: true }],
      fetchHelper: { local: "nrGet2", base: "https://api.newrelic.com", headers: "apiRoot2" },
    };
    expect(() => parseSpec(ok)).not.toThrow();
  });

  it("rejects a mixed args object and names the specific invalid key", () => {
    const bad = {
      ...MINIMAL,
      tools: [
        {
          ...MINIMAL.tools[0],
          args: {
            perPage: { type: "string" },
            _x: { type: "string" },
            "per-page": { type: "string" },
          },
        },
      ],
    };
    try {
      parseSpec(bad);
      expect(true).toBe(false); // Should not reach here
    } catch (e) {
      const msg = (e as Error).message;
      expect(msg).toContain("per-page");
    }
  });

  it("points at the JSON path with bracketed indices, so an array position is distinguishable from a key", () => {
    const bad = {
      ...MINIMAL,
      tools: [{ ...MINIMAL.tools[0], args: { limit: { type: "number", max: "ten" } } }],
    };
    // ANCHORED, and the anchor is half the assertion. `/tools\[0\]\.args\.limit/` on its own
    // matches ".tools[0].args.limit" just as happily — which is what formatIssuePath emits with
    // its first-segment branch removed, and why that mutation left the whole suite green.
    // `^ {2}` pins the two-space indent the line genuinely starts with, so a leading dot fails.
    expect(() => parseSpec(bad)).toThrow(/^ {2}tools\[0\]\.args\.limit\.max: /m);
  });

  it("reports every issue, not just the first", () => {
    // Two independent bad values in unrelated subtrees — an invalid env local and an invalid
    // arg bound — so this can only pass if parseSpec keeps collecting after the first failure.
    const bad = {
      ...MINIMAL,
      env: [{ vars: ["X"], local: "probe-fetch", bindings: ["x"], required: true }],
      tools: [{ ...MINIMAL.tools[0], args: { limit: { type: "number", max: "ten" } } }],
    };
    let message = "";
    try {
      parseSpec(bad);
      expect(true).toBe(false); // Should not reach here
    } catch (e) {
      message = (e as Error).message;
    }
    // Anchored for the same reason as the test above: an unanchored match cannot tell
    // "env[0].local" from ".env[0].local".
    expect(message).toMatch(/^ {2}env\[0\]\.local: /m);
    expect(message).toMatch(/^ {2}tools\[0\]\.args\.limit\.max: /m);
  });

  it("names the root for a top-level issue rather than printing an empty path", () => {
    // ConnectorSpecSchema's own .refine (not a per-field one) fires here — the schema's
    // "exactly one env entry" rule on a rest-kit spec with zero env entries — so its issue has
    // no path segments at all, not merely a short one.
    const bad = {
      ...MINIMAL,
      style: "rest-kit",
      env: [],
      fetchHelper: { local: "discordFetch", base: "https://discord.com/api/v10" },
    };
    expect(() => parseSpec(bad)).toThrow(/\(root\)/);
  });

  it("includes the received value, so a reader sees what was rejected and not only where", () => {
    const bad = {
      ...MINIMAL,
      tools: [{ ...MINIMAL.tools[0], args: { limit: { type: "number", max: "ten" } } }],
    };
    expect(() => parseSpec(bad)).toThrow(/\(received "ten"\)/);
  });

  it("says so in words when nothing is at the path, rather than printing a bare `undefined`", () => {
    // A missing required key is the commonest failure in a hand-written spec, and it is the one
    // value JSON.stringify cannot render: it returns `undefined` (the value, not the string), so
    // the line used to end `(received undefined)` — a bare token where every other value appears
    // as a JSON literal (`"ten"`, `null`, `42`).
    const { description: _dropped, ...bad } = MINIMAL;
    let message = "";
    try {
      parseSpec(bad);
      expect(true).toBe(false); // Should not reach here
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(
      /^ {2}description: .*\(no JSON value there — usually a missing key\)$/m,
    );
    expect(message).not.toContain("(received undefined)");
  });

  it("caps the received value, so a root-level issue does not print the whole spec back", () => {
    // A root-level issue's path is EMPTY, so the value at it is the entire spec. An unrecognized
    // top-level key — `$schema`, the one an author reaches for first — dumped all ~500 characters
    // of this spec onto one line, and a real spec is larger still
    // (fixtures/dependencytrack.spec.json is 3,169 characters once compacted).
    const bad = { ...MINIMAL, $schema: "https://example.test/connector-spec.schema.json" };
    let message = "";
    try {
      parseSpec(bad);
      expect(true).toBe(false); // Should not reach here
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/^ {2}\(root\): Unrecognized key: "\$schema" \(received \{/m);

    const received = /\(received (.*)\)$/m.exec(message)?.[1];
    // Exactly the cap plus one ellipsis. Asserting the LENGTH, not just the presence of the
    // ellipsis, is what makes a change to the cap fail in EITHER direction: lower it and this is
    // shorter, raise it past the ~500-character dump and nothing is truncated at all.
    expect(received).toHaveLength(121);
    expect(received?.endsWith("…")).toBe(true);
    // And the cap is conditional, not a blanket slice — the short-value test above still sees
    // `(received "ten")` whole.
  });

  it("keeps one line per issue, so a spec with several problems stays readable", () => {
    const bad = {
      ...MINIMAL,
      env: [{ vars: ["X"], local: "probe-fetch", bindings: ["x"], required: true }],
      tools: [
        {
          ...MINIMAL.tools[0],
          args: {
            limit: { type: "number", max: "ten" },
            limit2: { type: "number", max: "twenty" },
          },
        },
      ],
    };
    let message = "";
    try {
      parseSpec(bad);
      expect(true).toBe(false); // Should not reach here
    } catch (e) {
      message = (e as Error).message;
    }
    const lines = message.split("\n");
    // One header line ("Invalid connector spec:") plus exactly one line per issue — proves no
    // issue's own text wraps onto a second physical line, which is what "readable at ten
    // problems" actually requires.
    expect(lines).toHaveLength(4);
    // `toMatch` against a single line with `^` anchoring, not `toContain` — each of these is
    // the first segment of its path, so the leading-dot suppression is exactly what an
    // unanchored substring test cannot see.
    expect(lines[1]).toMatch(/^ {2}env\[0\]\.local: /);
    expect(lines[2]).toMatch(/^ {2}tools\[0\]\.args\.limit\.max: /);
    expect(lines[3]).toMatch(/^ {2}tools\[0\]\.args\.limit2\.max: /);
  });
});
