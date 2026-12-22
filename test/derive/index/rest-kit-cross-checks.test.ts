/** deriveSpec's rest-kit registrar, title and fetch-helper-name cross-checks. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { deriveSpec } from "../../../src/derive/index.ts";
import { initFormatter } from "../../../src/format.ts";

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

const MANIFEST_REST = JSON.stringify({
  id: "zzrest",
  displayName: "ZZ Rest",
  version: "0.1.0",
  description: "ZZ Rest connector.",
  author: "Nimbus",
  entrypoint: "dist/server.js",
  runtime: "bun",
  permissions: { network: ["api.zzrest.test"] },
  hitlRequired: [],
  syncInterval: 300,
  minNimbusVersion: "0.2.0",
});

/** The two files this repo's emitter writes for a rest-kit connector named "zzrest" with the
 * schema-default title ("Zzrest"), on the servers target. */
const SERVER_REST = [
  'import { createConnectorServer } from "../../../shared/connector-server.ts";',
  'import { registerZzrestTools } from "./tools.ts";',
  "",
  'const { server, start } = createConnectorServer({ name: "nimbus-zzrest", version: "0.1.0" });',
  "",
  "registerZzrestTools(server);",
  "",
  "await start();",
].join("\n");

const TOOLS_REST = [
  'import { z } from "zod";',
  'import { createRegisterSimpleTool, createZodToolRegistrar } from "../../../shared/mcp-tool-kit.ts";',
  'import { makeRestToolRegistrar } from "../../../shared/rest-tool-kit.ts";',
  "",
  "async function zzFetch(",
  "  token: string,",
  "  path: string,",
  "  init?: RequestInit,",
  "): Promise<{ ok: boolean; status: number; json: unknown; text: string }> {",
  '  const url = path.startsWith("http") ? path : `https://api.zzrest.test${path}`;',
  "  const res = await fetch(url, {",
  "    ...init,",
  "    headers: {",
  "      Authorization: `Bearer ${token}`,",
  "      ...(init?.headers as Record<string, string> | undefined),",
  "    },",
  "  });",
  "  const text = await res.text();",
  "  let json: unknown;",
  "  try {",
  "    json = JSON.parse(text) as unknown;",
  "  } catch {",
  "    json = null;",
  "  }",
  "  return { ok: res.ok, status: res.status, json, text };",
  "}",
  "",
  'export const ZZREST_TOOL_NAMES = ["zzrest_item_list"] as const;',
  "",
  "export function registerZzrestTools(server: { tool: (...args: never) => unknown }): void {",
  "  const reg = createZodToolRegistrar(createRegisterSimpleTool(server));",
  "",
  "  const registerZzrestTool = makeRestToolRegistrar({",
  "    registrar: reg,",
  '    tokenEnv: "ZZREST_TOKEN",',
  '    serviceLabel: "ZZ Rest",',
  "    fetch: zzFetch,",
  "  });",
  "",
  '  registerZzrestTool("zzrest_item_list", "List items.", z.object({}), () => "/v1/items");',
  "}",
].join("\n");

describe("deriveSpec, rest-kit registrar/title and fetch-helper-name cross-checks", () => {
  it("derives a whole rest-kit connector, omitting title when the registrar is the schema default", () => {
    const result = deriveSpec({ server: SERVER_REST, tools: TOOLS_REST, manifest: MANIFEST_REST });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.spec).toMatchObject({
      name: "zzrest",
      style: "rest-kit",
      serviceLabel: "ZZ Rest",
      env: [{ vars: ["ZZREST_TOKEN"], local: "restAuthToken", auth: "bearer" }],
      fetchHelper: { local: "zzFetch", base: "https://api.zzrest.test" },
    });
    // The whole point of checking the default FIRST in recognizeRestTitle: a registrar shaped
    // exactly as the schema would emit it must not grow an unnecessary explicit "title".
    expect("title" in result.spec).toBe(false);
  });

  it("recovers a non-default title from a registrar name the schema default does not explain, verifying the round trip", () => {
    // Both files: the bootstrap's `registerZzrestTools` carries the same title fragment, so a
    // renamed title renames it too, exactly as the emitter would write it.
    const server = SERVER_REST.replaceAll("registerZzrestTool", "registerCustomNameTool");
    const tools = TOOLS_REST.replaceAll("registerZzrestTool", "registerCustomNameTool");
    const result = deriveSpec({ server, tools, manifest: MANIFEST_REST });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec.title).toBe("CustomName");
  });

  it("refuses a registrar name that does not fit register<Title>Tool at all", () => {
    // Both files: the bootstrap's `registerZzrestTools` carries the same title fragment, so a
    // renamed title renames it too, exactly as the emitter would write it.
    const server = SERVER_REST.replaceAll("registerZzrestTool", "handleZzrestTool");
    const tools = TOOLS_REST.replaceAll("registerZzrestTool", "handleZzrestTool");
    const result = deriveSpec({ server, tools, manifest: MANIFEST_REST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["unrecognized-registrar-name"]);
  });

  it("refuses a registrar name no title reproduces — an underscore sanitizes away on re-encode", () => {
    // "_custom" fits register<X>Tool's shape (a JS identifier may contain "_"), but
    // registrarNameFor strips it on re-encode: neither the recovered fragment nor the schema
    // default reproduces "register_customTool" byte-for-byte. This is the case blind trust in
    // the regex capture (rather than verifying the round trip) would have gotten wrong.
    // Both files: the bootstrap's `registerZzrestTools` carries the same title fragment, so a
    // renamed title renames it too, exactly as the emitter would write it.
    const server = SERVER_REST.replaceAll("registerZzrestTool", "register_customTool");
    const tools = TOOLS_REST.replaceAll("registerZzrestTool", "register_customTool");
    const result = deriveSpec({ server, tools, manifest: MANIFEST_REST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["unrecognized-registrar-name"]);
  });

  it("refuses when the factory's fetch: value disagrees with the recognized fetch helper's own name", () => {
    // The reviewer's own repro: naming the factory's fetch after something else recognizable
    // (here, `otherFetch`) rather than the function recognizeRestFetchHelper actually found
    // (zzFetch) — everything is individually claimed, so only a cross-check catches it. Not `fetch: fetch`: that longhand is now refused earlier, by
    // objectProps' shorthand pin, and would never reach the cross-check this test is about.
    const tools = TOOLS_REST.replace("fetch: zzFetch,", "fetch: otherFetch,");
    const result = deriveSpec({ server: SERVER_REST, tools, manifest: MANIFEST_REST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["rest-fetch-helper-name-mismatch"]);
  });

  it("blocks a rest-kit connector with one unrecognized statement, naming it", () => {
    // `deriveRestKitSpec` runs its OWN totality rule, checked before either rest recognizer's
    // `undefined` case so that an unclaimed statement reports on its own bucket rather than
    // collapsing into the generic "unrecognized-handler". Nothing else exercises that path —
    // the hand-rolled twin below is a different function, one style over.
    const tools = `${TOOLS_REST}
import { listTools } from "./tools.ts";`;
    const result = deriveSpec({ server: SERVER_REST, tools, manifest: MANIFEST_REST });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["import-from:./tools.ts"]);
  });

  /**
   * The generic arm that sits AFTER the totality rule above: every statement the module does have
   * is claimed, yet one of the three things a rest-kit spec is assembled from was never recognized.
   * Totality cannot see an ABSENT statement, only an unclaimed one, so without this arm assembly
   * would go on to read `restFetchHelper.local` off `undefined` — a TypeError out of the deriver
   * rather than a blocker, taking `reach` down with it. Both removals below leave nothing
   * unclaimed, which is what proves they reach this arm and not the one above.
   */
  it("blocks a rest-kit module whose fetch helper is absent, though everything it does contain is claimed", () => {
    const start = TOOLS_REST.indexOf("async function zzFetch(");
    const end = TOOLS_REST.indexOf("export const ZZREST_TOOL_NAMES");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const tools = TOOLS_REST.slice(0, start) + TOOLS_REST.slice(end);

    const result = deriveSpec({ server: SERVER_REST, tools, manifest: MANIFEST_REST });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers).toEqual([
      {
        kind: "unrecognized-handler",
        detail: "a rest-kit registrar, its calls, or its fetch helper were not understood",
        line: 0,
      },
    ]);
  });

  it("blocks a rest-kit module with no registrar factory and no registrations, rather than deriving one", () => {
    // From the factory to the register function's closing brace — the factory and the one
    // registration, leaving `register<X>Tools` holding only its registrar const.
    const start = TOOLS_REST.indexOf("const registerZzrestTool = makeRestToolRegistrar({");
    const end = TOOLS_REST.lastIndexOf("}");
    expect(start).toBeGreaterThan(-1);
    expect(end).toBeGreaterThan(start);
    const tools = TOOLS_REST.slice(0, start) + TOOLS_REST.slice(end);

    const result = deriveSpec({ server: SERVER_REST, tools, manifest: MANIFEST_REST });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    // The whole blocker, not just its kind: the kind alone is shared by the shared-style path's
    // own "a reg() handler was not understood", and only the detail says which arm refused.
    expect(result.blockers).toEqual([
      {
        kind: "unrecognized-handler",
        detail: "a rest-kit registrar, its calls, or its fetch helper were not understood",
        line: 0,
      },
    ]);
  });

  it("refuses a rest-kit connector when hitlRequired demands an effect no recognized tool can carry", () => {
    // Every tool TOOLS_REST declares is GET, so no attribution reproduces a declared "write" —
    // the rest-kit path's own call into attributeEffects, exercised past every earlier check.
    const unattributable = JSON.stringify({
      ...JSON.parse(MANIFEST_REST),
      hitlRequired: ["write"],
    });
    const result = deriveSpec({ server: SERVER_REST, tools: TOOLS_REST, manifest: unattributable });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["manifest:unattributable-hitl"]);
  });
});
