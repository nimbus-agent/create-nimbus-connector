/** deriveSpec's client-credentials and search-filter cross-checks between the files of one package. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { deriveSpec } from "../../../src/derive/index.ts";
import { generate } from "../../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../../src/format.ts";
import { parseSpecSansWriteSafety } from "../../support/write-safety.ts";
import { pick } from "./package-sources.ts";

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

/**
 * A minimal read-only-kit connector with one search tool and a non-default `title`
 * (`capitalize("zztitle")` is `"Zztitle"`, not `"ZZTitle"`) — built by this repo's own emitter,
 * shared by the three search-assembly tests below: the two blocker paths that sit BETWEEN
 * `recognizeTools` succeeding and the final spec assembly (missing filter file; a filter file
 * present but declaring the wrong export), and the title round trip neither of those exercises.
 */
const ZZTITLE_SPEC = {
  name: "zztitle",
  title: "ZZTitle",
  displayName: "ZZ Title",
  description: "Fixture for search-filter assembly checks.",
  serviceLabel: "ZZ Title",
  style: "read-only-kit",
  network: ["api.zztitle.test"],
  syncInterval: 600,
  minNimbusVersion: "0.2.0",
  env: [{ vars: ["ZZTITLE_TOKEN"], local: "headers", auth: "bearer", required: true }],
  fetchHelper: { local: "zzGet", base: "https://api.zztitle.test", headers: "headers" },
  tools: [
    {
      name: "zztitle_search",
      description: "Search.",
      impl: "search",
      path: "/v1/items",
      filter: { export: "filterZztitleItems", fields: ["a", "b"] },
    },
  ],
};

/**
 * The two facts `matchClientCredentials` (server/env.ts) and the fetch-helper recognizers recover
 * INDEPENDENTLY and that only this module can hold against each other — the same class of guard
 * as `rest-fetch-helper-name-mismatch` below, and both newly reachable as of task 8.
 *
 * A GET and a POST, so both helpers are emitted and each has to agree separately.
 */
const CC_SPEC = {
  name: "zzcc",
  displayName: "ZZ CC",
  description: "Fixture for the client-credentials cross-checks.",
  serviceLabel: "ZZ CC",
  style: "hand-rolled",
  network: ["api.zzcc.test"],
  syncInterval: 300,
  minNimbusVersion: "0.2.0",
  env: [
    {
      vars: ["ZZCC_CLIENT_ID", "ZZCC_CLIENT_SECRET"],
      local: "authHeaders",
      bindings: ["id", "secret"],
      auth: "client-credentials",
      tokenUrl: "https://api.zzcc.test/oauth/token",
      credentialsIn: "basic",
    },
  ],
  fetchHelper: { local: "zzGet", base: "https://api.zzcc.test", headers: "authHeaders" },
  tools: [
    { name: "zzcc_item_list", description: "List items.", path: "/v1/items", args: {} },
    {
      name: "zzcc_item_create",
      description: "Create an item.",
      method: "POST",
      effect: "write",
      args: { title: { type: "string", min: 1 } },
      path: "/v1/items",
    },
  ],
};

/** A bearer connector, identical in shape but for the auth mode — its accessor is synchronous. */
const BEARER_SPEC = {
  ...CC_SPEC,
  name: "zzbearer",
  displayName: "ZZ Bearer",
  serviceLabel: "ZZ Bearer",
  network: ["api.zzbearer.test"],
  env: [{ vars: ["ZZBEARER_TOKEN"], local: "authHeaders", auth: "bearer" }],
  fetchHelper: {
    local: "zzGet",
    base: "https://api.zzbearer.test",
    headers: "authHeaders",
    // The hand-written helpers, whose `await` this file's cross-checks corrupt.
    handWritten: true,
  },
};

/** The bootstrap, `src/tools.ts` (the module every corruption below edits) and the manifest. */
function emitPair(spec: unknown): { server: string; tools: string; manifest: string } {
  const files = formatAll(generate(parseSpecSansWriteSafety(spec)));
  return {
    server: pick(files, "src/server.ts"),
    tools: pick(files, "src/tools.ts"),
    manifest: pick(files, "nimbus.extension.json"),
  };
}

describe("deriveSpec, client-credentials cross-checks", () => {
  it("derives the pristine module, so every corruption below is one edit from a producible shape", () => {
    const result = deriveSpec(emitPair(CC_SPEC));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec).toMatchObject({
      env: [
        {
          vars: ["ZZCC_CLIENT_ID", "ZZCC_CLIENT_SECRET"],
          local: "authHeaders",
          auth: "client-credentials",
          tokenUrl: "https://api.zzcc.test/oauth/token",
          credentialsIn: "basic",
        },
      ],
      fetchHelper: { local: "zzGet", headers: "authHeaders" },
    });
  });

  it("leaves the wrapper UNCLAIMED when the token exchange is malformed — the plain-accessor pass must not pick it up as an env entry the module never declared", () => {
    // The hazard is not a confusing message: it is Pass B claiming `authHeaders` as a standalone
    // accessor after Pass A' refused the group, which derives a spec carrying a bogus plain env
    // entry. What stops it is `recognizeOne`'s async/return-type pin (task 1) — an interaction
    // between two tasks, which is exactly the kind of thing that survives until someone reorders
    // them, so it is proved here rather than assumed.
    const { server, tools, manifest } = emitPair(CC_SPEC);
    const corrupted = tools.replace("let tokenExpiresAt = 0;", "let tokenExpiresAt = 1;");
    expect(corrupted).not.toBe(tools);

    const result = deriveSpec({ server, tools: corrupted, manifest });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    // Reported as unclaimed, NOT silently absorbed into an env entry.
    expect(result.blockers.some((b) => b.kind === "function:authHeaders")).toBe(true);
    expect(result.blockers.some((b) => b.kind === "function:token")).toBe(true);
  });

  it("blocks a module whose emitted comment was stripped (the round trip cannot see it)", () => {
    // `renderTokenFunction` writes three `//` lines above `const ttl`, and it is the only emitter
    // in src/emit/ that puts a comment into src/server.ts at all. A claim is a byte range, so an
    // unpinned comment is claimed with the statements around it and vanishes on re-emission —
    // `ok: true` for a module the derived spec provably cannot regenerate. Neither byte gate can
    // catch it: both emit the comment going in and coming out, so the input and the re-emission
    // agree with each other while disagreeing with the module actually read.
    const { server, tools, manifest } = emitPair(CC_SPEC);
    const corrupted = tools
      .split("\n")
      .filter((line) => !line.trim().startsWith("// Renew a little early"))
      .join("\n");
    expect(corrupted).not.toBe(tools);
    // The defect it stands in for, stated as the assertion it is: before the pin, this derived.
    expect(deriveSpec({ server, tools: corrupted, manifest }).ok).toBe(false);

    // And the group is reported statement by statement rather than half-claimed.
    const result = deriveSpec({ server, tools: corrupted, manifest });
    if (result.ok) return;
    expect(result.blockers.some((b) => b.kind === "function:token")).toBe(true);
    expect(result.blockers.some((b) => b.kind === "function:authHeaders")).toBe(true);
  });

  it("blocks a token exchange naming a different service than the fetch helper does", () => {
    // One `spec.serviceLabel` writes the token function's two error messages AND the fetch
    // helper's — recovered by two recognizers that never see each other.
    const { server, tools, manifest } = emitPair(CC_SPEC);
    const corrupted = tools
      .replace("ZZ CC token exchange", "Other Service token exchange")
      .replace("ZZ CC token response missing", "Other Service token response missing");
    expect(corrupted).not.toBe(tools);

    const result = deriveSpec({ server, tools: corrupted, manifest });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["env:token-service-label-mismatch"]);
  });

  it("blocks a client-credentials module whose read helper does NOT await its headers accessor", () => {
    const { server, tools, manifest } = emitPair(CC_SPEC);
    const corrupted = tools.replace(
      "{ headers: await authHeaders() }",
      "{ headers: authHeaders() }",
    );
    expect(corrupted).not.toBe(tools);

    const result = deriveSpec({ server, tools: corrupted, manifest });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["fetch-helper:headers-await-mismatch"]);
  });

  it("blocks a client-credentials module whose WRITE helper does not await, though its read helper does", () => {
    // Each helper is checked against the env separately, which is why `agreesWithReadHelper`
    // does not compare the flag: two helpers disagreeing means at least one disagrees with the
    // env, and it is named here rather than as a vaguer helper-vs-helper mismatch.
    const { server, tools, manifest } = emitPair(CC_SPEC);
    const corrupted = tools.replace(
      'headers: { ...(await authHeaders()), "Content-Type": "application/json" }',
      'headers: { ...authHeaders(), "Content-Type": "application/json" }',
    );
    expect(corrupted).not.toBe(tools);

    const result = deriveSpec({ server, tools: corrupted, manifest });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["fetch-helper:headers-await-mismatch"]);
  });

  it("blocks a BEARER module that awaits its headers accessor — the direction the widened accessor branch newly makes reachable", () => {
    // `headerOption` writes `await` only for the client-credentials accessor, so this module
    // re-emits WITHOUT the await: a claimed statement it does not reproduce, and one no byte
    // diff could see, since the recovered `fetchHelper` fields are identical either way.
    const { server, tools, manifest } = emitPair(BEARER_SPEC);
    const corrupted = tools
      .replace("{ headers: authHeaders() }", "{ headers: await authHeaders() }")
      .replace("...authHeaders()", "...(await authHeaders())");
    expect(corrupted).not.toBe(tools);

    const result = deriveSpec({ server, tools: corrupted, manifest });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["fetch-helper:headers-await-mismatch"]);
  });
});

describe("deriveSpec, search-filter assembly checks (Trap 6 and its neighbours)", () => {
  it("blocks a recognized search tool when no filter file was supplied, rather than deriving a spec that regenerates a different filter", () => {
    const files = formatAll(generate(parseSpecSansWriteSafety(ZZTITLE_SPEC)));
    const server = pick(files, "src/server.ts");
    const tools = pick(files, "src/tools.ts");
    const manifest = pick(files, "nimbus.extension.json");
    // filter deliberately omitted — this is the case an absent src/search-filter.ts alongside a
    // recognized search tool must refuse, not silently pass through.
    const result = deriveSpec({ server, tools, manifest });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["missing-file:src/search-filter.ts"]);
  });

  it("blocks a filter file that declares a different export than the one the search tool references", () => {
    const files = formatAll(generate(parseSpecSansWriteSafety(ZZTITLE_SPEC)));
    const server = pick(files, "src/server.ts");
    const tools = pick(files, "src/tools.ts");
    const manifest = pick(files, "nimbus.extension.json");
    // The tool's reg() call still names "filterZztitleItems" — only the filter FILE's own
    // export is renamed, so the two sides disagree the way a hand-edited or corrupted directory
    // could.
    const filter = pick(files, "src/search-filter.ts").replaceAll(
      "filterZztitleItems",
      "filterSomethingElse",
    );
    const result = deriveSpec({ server, tools, manifest, filter });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["search-filter:mismatch"]);
  });

  it("recovers a non-default title from the search-filter type alias, verifying the full round trip — spec.title's two real consumers (src/search-filter.ts's type alias and README.md), plus src/server.ts and nimbus.extension.json asserted as general round-trip coverage even though neither reads spec.title at all", () => {
    const files = formatAll(generate(parseSpecSansWriteSafety(ZZTITLE_SPEC)));
    const server = pick(files, "src/server.ts");
    const tools = pick(files, "src/tools.ts");
    const manifest = pick(files, "nimbus.extension.json");
    const filter = pick(files, "src/search-filter.ts");

    const result = deriveSpec({ server, tools, manifest, filter });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.title).toBe("ZZTitle");

    const reFiles = formatAll(generate(parseSpecSansWriteSafety(result.spec)));
    for (const path of [
      "src/server.ts",
      "src/tools.ts",
      "src/search-filter.ts",
      "nimbus.extension.json",
      "README.md",
    ]) {
      expect(pick(reFiles, path)).toBe(pick(files, path));
    }
  });
});
