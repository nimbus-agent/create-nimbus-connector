/** A standalone package lints clean under the biome.json it was emitted with. */

import { afterAll, describe, expect, it } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { generate } from "../../../src/emit/index.ts";
import { emitServer } from "../../../src/emit/server/index.ts";
import { formatAll, initFormatter } from "../../../src/format.ts";
import { run } from "../../../src/golden/run.ts";
import { parseSpec } from "../../../src/spec.ts";
import { parseSpecSansWriteSafety } from "../../support/write-safety.ts";
import { BIOME_BIN, tmp } from "./compile.ts";

afterAll(tmp.cleanup);

describe("a standalone package's merged KIT import lints clean under its own biome.json", () => {
  /**
   * Combines every optional branch of the standalone-target KIT import at once: the two base
   * names, the two `type` names (read-only-kit + standalone), `encodeBasicAuthHeader`
   * (client-credentials with credentialsIn: "basic"), and both search names (matchesResult +
   * searchToolInputSchema, since the one tool has zero args of its own). This is the exact
   * combination a plain `.sort()` got wrong: Biome 2.5.6's `assist/source/organizeImports`
   * — enabled by `linter.rules.recommended: true` even with no explicit `assist` block, which
   * is what src/emit/biome-json.ts emits — reported `Found 1 error` on the `.sort()`-ordered
   * output ("type McpListResult" needs to sort before "matchesResult", despite 'a' < 'c' at
   * the second character). See task-7-report.md, "Finding A", for the full derivation.
   *
   * This asserts against a real `biome check` run under the package's own emitted biome.json,
   * not a substring — the whole point being that a hand-picked example string can happen to
   * come out sorted correctly while the general rule is still wrong.
   */
  const spec = parseSpecSansWriteSafety({
    name: "zzfindinga",
    displayName: "ZZ Finding A",
    description: "Finding A repro.",
    serviceLabel: "ZZ Finding A",
    style: "read-only-kit",
    env: [
      {
        vars: ["ZZFA_CLIENT_ID", "ZZFA_CLIENT_SECRET"],
        local: "authHeaders",
        bindings: ["id", "secret"],
        auth: "client-credentials",
        tokenUrl: "https://api.zzfindinga.test/token",
        credentialsIn: "basic",
      },
    ],
    fetchHelper: { local: "zzfaGet", base: "https://api.zzfindinga.test", headers: "authHeaders" },
    tools: [
      {
        name: "zzfindinga_search",
        description: "Search things.",
        impl: "search",
        path: "/v1/things",
        filter: { export: "filterZzfindingaThings", fields: ["id"] },
      },
    ],
  });

  it("emits the KIT import in Biome's real order", () => {
    const out = emitServer(spec, "standalone").content;
    expect(out).toContain(
      [
        "import {",
        "  createRegisterSimpleTool,",
        "  createZodToolRegistrar,",
        "  encodeBasicAuthHeader,",
        "  type McpListResult,",
        "  matchesResult,",
        // Not searchToolInputSchema: the SDK does not export it (it builds a zod schema, and
        // the SDK carries no runtime dependencies), so the standalone target defines it
        // locally and imports the type its signature returns instead.
        "  type SearchMatchOptions,",
        "  type ZodObjectSchema,",
        '} from "@nimbus-dev/sdk/connector-kit";',
      ].join("\n"),
    );
  });

  it("passes a real `biome check src/` under the emitted biome.json", async () => {
    if (!existsSync(BIOME_BIN)) {
      throw new Error(
        `${BIOME_BIN} is missing — this project's own @biomejs/biome devDependency should provide it`,
      );
    }
    const dir = tmp.make("cnc-organize-imports-tc-");
    await initFormatter();
    for (const f of formatAll(generate(spec, { target: "standalone" }))) {
      const p = join(dir, ...f.path);
      mkdirSync(join(p, ".."), { recursive: true });
      writeFileSync(p, f.content, "utf8");
    }

    const { ok, output } = run([BIOME_BIN, "check", "src/"], dir);
    expect(output).not.toContain("organizeImports");
    expect(ok).toBe(true);
  });
});

describe("a standalone package that declares contractVersions lints clean under its own biome.json", () => {
  /**
   * The only emitted file that exists for a declaring spec alone is src/handshake.ts, and the
   * only import block that exists for one is `./handshake.js` beside `./search-filter.js` in a
   * single relative group — so the spec has a search tool, or the merged block would not be
   * exercised at all. `biome check`, not `tsc`, for the reason the header gives: this repository
   * has no `@nimbus-dev/sdk` to resolve `@nimbus-dev/sdk/ipc` against. The handshake's behaviour
   * is `standalone-acceptance`'s, against an installed SDK.
   */
  const spec = parseSpec({
    name: "zzhandshake",
    displayName: "ZZ Handshake",
    description: "Handshake lint probe.",
    serviceLabel: "ZZ Handshake",
    style: "read-only-kit",
    contractVersions: ["1"],
    env: [{ vars: ["ZZHS_TOKEN"], local: "authHeaders", auth: "bearer" }],
    fetchHelper: { local: "zzhsGet", base: "https://api.zzhandshake.test", headers: "authHeaders" },
    tools: [
      {
        name: "zzhandshake_search",
        description: "Search things.",
        impl: "search",
        path: "/v1/things",
        filter: { export: "filterZzhandshakeThings", fields: ["id"] },
      },
    ],
  });

  it("passes a real `biome check src/` over src/handshake.ts and the merged relative block", async () => {
    if (!existsSync(BIOME_BIN)) {
      throw new Error(
        `${BIOME_BIN} is missing — this project's own @biomejs/biome devDependency should provide it`,
      );
    }
    const dir = tmp.make("cnc-handshake-lint-");
    await initFormatter();
    const files = formatAll(generate(spec, { target: "standalone" }));
    // Non-vacuity: the two things this case exists to lint are actually in what it lints.
    expect(files.map((f) => f.path.join("/"))).toContain("src/handshake.ts");
    expect(files.find((f) => f.path.join("/") === "src/server.ts")!.content).toContain(
      'import { openMcpInput } from "./handshake.js";\nimport { filterZzhandshakeThings } from "./search-filter.js";',
    );
    for (const f of files) {
      const p = join(dir, ...f.path);
      mkdirSync(join(p, ".."), { recursive: true });
      writeFileSync(p, f.content, "utf8");
    }

    const { ok, output } = run([BIOME_BIN, "check", "src/"], dir);
    expect(output).not.toContain("organizeImports");
    expect(ok).toBe(true);
  });
});
