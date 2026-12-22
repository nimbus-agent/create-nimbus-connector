import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../src/derive/ast.ts";
import { deriveSpec } from "../../src/derive/index.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import { parseSpecSansWriteSafety } from "../support/write-safety.ts";
import { MANIFEST, pick, SERVER, TOOLS } from "./index/package-sources.ts";

beforeAll(async () => {
  await initParser();
  await initFormatter();
});

describe("deriveSpec", () => {
  it("derives a whole hand-rolled connector", () => {
    const result = deriveSpec({ server: SERVER, tools: TOOLS, manifest: MANIFEST });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.spec).toMatchObject({
      name: "newrelic",
      displayName: "New Relic",
      serviceLabel: "New Relic",
      style: "hand-rolled",
      env: [{ vars: ["NEW_RELIC_API_KEY"], local: "apiKey", bindings: ["k"], required: true }],
      fetchHelper: { local: "nrGet", base: "https://api.newrelic.com" },
    });
  });

  it("blocks a connector with one unrecognized statement, naming it", () => {
    const tools = `${TOOLS}\nimport { listTools } from "./tools.ts";`;
    const result = deriveSpec({ server: SERVER, tools, manifest: MANIFEST });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["import-from:./tools.ts"]);
  });

  it("reports a parse failure as a blocker rather than throwing", () => {
    const result = deriveSpec({ server: "const = ;", manifest: MANIFEST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers[0]?.kind).toBe("parse-error");
  });

  it("reports an unreadable manifest as a blocker rather than throwing", () => {
    const result = deriveSpec({ server: SERVER, tools: TOOLS, manifest: "{not json" });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers[0]?.kind).toBe("no-manifest");
  });

  it("recovers a non-default title from the register function's name", () => {
    // Nothing else in a hand-rolled connector with no search tool carries the title, so the
    // register name is the only witness — and the recovered title must regenerate it exactly.
    const server = SERVER.replaceAll("registerNewrelicTools", "registerNewRelicTools");
    const tools = TOOLS.replaceAll("registerNewrelicTools", "registerNewRelicTools");
    const result = deriveSpec({ server, tools, manifest: MANIFEST });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.spec["title"]).toBe("NewRelic");
    const regenerated = formatAll(generate(parseSpecSansWriteSafety(result.spec)));
    // SERVER and TOOLS are joined without the trailing newline the emitter writes.
    expect(pick(regenerated, "src/server.ts")).toBe(`${server}
`);
    expect(pick(regenerated, "src/tools.ts")).toBe(`${tools}
`);
  });

  it("blocks a register function whose name no title reproduces", () => {
    for (const register of ["setupNewrelic", "registerNew_relicTools"]) {
      const server = SERVER.replaceAll("registerNewrelicTools", register);
      const tools = TOOLS.replaceAll("registerNewrelicTools", register);
      const result = deriveSpec({ server, tools, manifest: MANIFEST });
      expect(result.ok).toBe(false);
      if (result.ok) continue;
      expect(result.blockers.map((b) => b.kind)).toEqual(["unrecognized-register-name"]);
    }
  });

  it("blocks a standalone module whose frame it does not recognize", () => {
    const server = 'import { mcpJsonResult } from "@nimbus-dev/sdk/connector-kit";\n';
    const result = deriveSpec({ server, manifest: MANIFEST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["frame:no-mcp-server"]);
  });

  it("blocks a bootstrap whose entry import it does not recognize", () => {
    // "read-only-kit.ts" is not "run-read-only-mcp-connector.ts" — neither entry import matches,
    // so this is named by bootstrapFailureKind (server/bootstrap.ts) rather than a bare bucket.
    // Rewritten from the single-file "frame:no-kit-import" case: that layout is no longer read.
    const server = 'import { runReadOnlyMcpConnector } from "../../../shared/read-only-kit.ts";';
    const result = deriveSpec({ server, tools: TOOLS, manifest: MANIFEST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers[0]?.kind).toBe("bootstrap:no-entry-import");
  });

  it("blocks a frame with no fetch helper, even though totality is satisfied", () => {
    const server = SERVER.replaceAll("newrelic", "empty").replaceAll("Newrelic", "Empty");
    const tools = [
      "import {",
      "  createRegisterSimpleTool,",
      "  createZodToolRegistrar,",
      '} from "../../../shared/mcp-tool-kit.ts";',
      "",
      "export const EMPTY_TOOL_NAMES = [] as const;",
      "",
      "export function registerEmptyTools(server: { tool: (...args: never) => unknown }): void {",
      "  const reg = createZodToolRegistrar(createRegisterSimpleTool(server));",
      "}",
    ].join("\n");
    const result = deriveSpec({ server, tools, manifest: MANIFEST });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["no-fetch-helper"]);
  });

  /**
   * The same shape one recognizer further on: a frame AND a fetch helper, but not one reg() call.
   * `recognizeTools` refuses zero registrations rather than returning `{ tools: [] }` — a spec with
   * no tools passes parseSpec and validateSpec and regenerates a connector that never existed, a
   * false `emits` — and refusing claims nothing, so with no reg() statement there is nothing left
   * for the totality rule to report either. This arm is the only thing between that module and an
   * `ok: true`.
   */
  it("blocks a hand-rolled module with no reg() call at all, rather than deriving tools: []", () => {
    // Indented: the registration sits inside registerNewrelicTools.
    const registration = [
      '  reg("newrelic_application_list", "List APM applications.", z.object({}), async () =>',
      '    jsonResult(await nrGet("/v2/applications.json")),',
      "  );",
    ].join("\n");
    const tools = TOOLS.replace(registration, "");
    expect(tools).not.toBe(TOOLS);

    const result = deriveSpec({ server: SERVER, tools, manifest: MANIFEST });

    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers).toEqual([
      { kind: "unrecognized-handler", detail: "a reg() handler was not understood", line: 0 },
    ]);
  });

  it("refuses a hand-rolled connector when hitlRequired demands an effect no recognized tool can carry", () => {
    // TOOLS' only tool is a GET, so no attribution reproduces a declared "write" — the
    // shared-style path's own call into attributeEffects, exercised past every earlier check.
    const unattributable = JSON.stringify({ ...JSON.parse(MANIFEST), hitlRequired: ["write"] });
    const result = deriveSpec({ server: SERVER, tools: TOOLS, manifest: unattributable });
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.blockers.map((b) => b.kind)).toEqual(["manifest:unattributable-hitl"]);
  });

  // A real write tool IS reachable through deriveSpec() now — `recognizeWriteHelper` claims the
  // hand-rolled `<local>Send` and `recognizeOneCall` reads the rest-kit arity-5 initFn, so
  // `zzwriteonly` and `zzwriterest` both round-trip rather than blocking.
  it("attaches no $effectAmbiguity when attribution is a no-op, and the spec re-parses", () => {
    const result = deriveSpec({ server: SERVER, tools: TOOLS, manifest: MANIFEST });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect("$effectAmbiguity" in result).toBe(false);
    expect("$effectAmbiguity" in result.spec).toBe(false);
    expect(() => parseSpecSansWriteSafety(result.spec)).not.toThrow();
  });

  /**
   * The AMBIGUOUS attribution path, end-to-end at last (Task 7 follow-up). It used to need two
   * or more METHOD-carrying tools competing for one declared effect, and every write fixture so
   * far carries a single candidate per effect — no recognizer reached this before `recognizeTools`
   * could read a stub at all. A stub reaches it a different way: it carries no `method`, so it is
   * never itself the attributed tool, but `attributeEffects`'s own docstring is what actually
   * fires here — a stub is a silent SECOND candidate for whatever effect this function attributes
   * to a real tool, since `ToolSchema` lets a stub declare any effect it likes. A spec, not a
   * fixture, is enough to exercise it — see `attributeEffects`'s own direct unit coverage
   * (test/derive/effect.test.ts) for the exhaustive case table this end-to-end test does not
   * repeat.
   */
  const STUB_AMBIGUITY_SPEC = {
    name: "zzeffectstub",
    displayName: "Zz Effect Stub",
    description: "Fixture for the stub effect-ambiguity path.",
    serviceLabel: "ZzEffectStub",
    style: "hand-rolled",
    env: [{ vars: ["ZZEFFECTSTUB_TOKEN"], local: "headers", auth: "bearer", required: true }],
    fetchHelper: { local: "zzGet", base: "https://api.zzeffectstub.test", headers: "headers" },
    tools: [
      {
        name: "zzeffectstub_list",
        description: "Not yet implemented.",
        impl: "stub",
        effect: "write",
      },
      {
        name: "zzeffectstub_create",
        description: "Create an item.",
        method: "POST",
        effect: "write",
        path: "/v1/items",
        args: { title: { type: "string", min: 1 } },
      },
    ],
  };

  it("attaches $effectAmbiguity when a stub sits beside a write tool competing for the same declared effect", () => {
    const files = formatAll(generate(parseSpecSansWriteSafety(STUB_AMBIGUITY_SPEC)));
    const server = pick(files, "src/server.ts");
    const tools = pick(files, "src/tools.ts");
    const manifest = pick(files, "nimbus.extension.json");

    const result = deriveSpec({ server, tools, manifest });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.$effectAmbiguity).toEqual(["write"]);

    // Byte-safe, not wrong: emitManifest's hitlRequired is a deduplicated SET, so it reproduces
    // "write" whichever tool the derived spec attributes it to, and src/server.ts never reads
    // `effect` at all — the ambiguity is real (a human editing this spec cannot tell which tool
    // the author meant) without costing a single byte.
    const reFiles = formatAll(generate(parseSpecSansWriteSafety(result.spec)));
    expect(pick(reFiles, "src/server.ts")).toBe(server);
    expect(pick(reFiles, "src/tools.ts")).toBe(tools);
    expect(pick(reFiles, "nimbus.extension.json")).toBe(manifest);
  });
});
