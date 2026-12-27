import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { emitReadme } from "../../src/emit/readme.ts";
import { parseSpec } from "../../src/spec.ts";

const spec = parseSpec({
  name: "newrelic",
  displayName: "New Relic",
  description: "d.",
  serviceLabel: "New Relic",
  style: "hand-rolled",
  env: [{ vars: ["NEW_RELIC_API_KEY"], local: "apiKey", bindings: ["k"], required: true }],
  fetchHelper: {
    local: "nrGet",
    base: "https://api.newrelic.com",
    inlineHeaders: { "X-Api-Key": "${env.apiKey}" },
  },
});

function h2s(md: string): string[] {
  return [...md.matchAll(/^##\s+(.+)$/gm)].map((m) => m[1]!.trim().toLowerCase());
}

describe("emitReadme", () => {
  it("carries every H2 that audit:package-readmes requires for the public tier", () => {
    expect(h2s(emitReadme(spec, "servers").content)).toEqual([
      "what this is",
      "install",
      "quickstart",
      "see also",
      "license",
    ]);
  });

  it("uses the derived title in the H1 and the directory name as the auth slug", () => {
    const md = emitReadme(spec, "servers").content;
    expect(md.startsWith("# Newrelic Connector\n")).toBe(true);
    expect(md).toContain("nimbus connector auth newrelic");
  });

  it("names every variable the connector reads, in both targets", () => {
    for (const target of ["servers", "standalone"] as const) {
      expect(emitReadme(spec, target).content).toContain(
        "```bash\nexport NEW_RELIC_API_KEY=...\n```",
      );
    }
  });

  it("sorts the variables on the servers target, since a re-derived spec may hold another order", () => {
    const two = parseSpec({
      ...spec,
      env: [
        { vars: ["ZED_TOKEN"], local: "zed", bindings: ["z"], required: true },
        { vars: ["ACME_KEY"], local: "acme", bindings: ["k"], required: true },
      ],
      fetchHelper: { ...spec.fetchHelper, inlineHeaders: { "X-Api-Key": "${env.zed}" } },
    });
    expect(emitReadme(two, "servers").content).toContain(
      "```bash\nexport ACME_KEY=...\nexport ZED_TOKEN=...\n```",
    );
  });

  it("names the write scope, which no write works without outside the gateway", () => {
    const raw = JSON.parse(
      readFileSync(join(import.meta.dir, "..", "..", "fixtures", "zzwrite.spec.json"), "utf8"),
    ) as Record<string, unknown>;
    const writes = parseSpec({ ...raw, writeScope: { kinds: ["item", "board"] } });
    const md = emitReadme(writes, "servers").content;
    expect(md).toContain("export NIMBUS_MCP_ZZWRITE_WRITE_SCOPE=item:...,board:...\n```");
    expect(md).toContain("`NIMBUS_MCP_ZZWRITE_WRITE_SCOPE` lists what the write tools may change");
    expect(emitReadme(spec, "servers").content).not.toContain("WRITE_SCOPE");
  });

  it("shows no empty block for a connector that reads no variable", () => {
    const none = parseSpec({
      name: "opendata",
      displayName: "Open Data",
      description: "d.",
      serviceLabel: "Open Data",
      style: "hand-rolled",
      fetchHelper: {
        local: "odGet",
        base: "https://api.example.com",
        inlineHeaders: { Accept: "application/json" },
      },
    });
    for (const target of ["servers", "standalone"] as const) {
      const md = emitReadme(none, target).content;
      expect(md).not.toContain("export ");
      expect(md).not.toContain("variables it reads");
      expect(md).not.toContain("Set the credentials");
    }
  });
});

describe("read-only-kit caveat", () => {
  const readOnlyKitSpec = parseSpec({
    name: "mercury",
    displayName: "Mercury",
    description: "d.",
    serviceLabel: "Mercury",
    style: "read-only-kit",
    fetchHelper: {
      local: "mercuryGet",
      base: "https://api.mercury.com",
      inlineHeaders: { Accept: "application/json" },
    },
    tools: [{ name: "mercury_list", description: "List.", path: "/api/v1/accounts" }],
  });

  const handRolledSpec = parseSpec({
    name: "mercury",
    displayName: "Mercury",
    description: "d.",
    serviceLabel: "Mercury",
    style: "hand-rolled",
    fetchHelper: {
      local: "mercuryGet",
      base: "https://api.mercury.com",
      inlineHeaders: { Accept: "application/json" },
    },
    tools: [{ name: "mercury_list", description: "List.", path: "/api/v1/accounts" }],
  });

  it("explains that runReadOnly does not restrict writes, for read-only-kit only", () => {
    const withKit = emitReadme(readOnlyKitSpec, "standalone", "MIT").content;
    expect(withKit).toContain("does not restrict");
    const withoutKit = emitReadme(handRolledSpec, "standalone", "MIT").content;
    expect(withoutKit).not.toContain("does not restrict");
  });

  it("omits the caveat from the servers README even for read-only-kit", () => {
    const serversKit = emitReadme(readOnlyKitSpec, "servers").content;
    expect(serversKit).not.toContain("does not restrict");
    expect(serversKit).not.toContain("runReadOnlyMcpConnector");
  });
});

describe("standalone README", () => {
  const md = () => emitReadme(spec, "standalone").content;

  it("still carries every H2 the servers audit requires", () => {
    expect(h2s(md())).toEqual(["what this is", "install", "quickstart", "see also", "license"]);
  });

  it("gives real install instructions instead of 'bundled with Nimbus'", () => {
    expect(md()).not.toContain("Bundled with Nimbus");
    expect(md()).toContain("bun install");
  });

  it("names the credential env var the connector actually reads", () => {
    expect(md()).toContain("NEW_RELIC_API_KEY");
    expect(md()).toContain("Set the credentials this connector reads from the environment:");
    expect(md()).toContain("export NEW_RELIC_API_KEY=...");
  });

  it("omits the credential sentence and its fence when the spec reads no env vars", () => {
    // `env: []` with literal inlineHeaders passes validation, and previously produced
    // "Set the credentials this connector reads from the environment:" above an empty
    // ```bash block.
    const envless = parseSpec({
      name: "acme",
      displayName: "Acme",
      description: "d.",
      serviceLabel: "Acme",
      style: "hand-rolled",
      env: [],
      fetchHelper: {
        local: "acmeGet",
        base: "https://api.acme.test",
        inlineHeaders: { Accept: "application/json" },
      },
    });
    const out = emitReadme(envless, "standalone").content;
    expect(out).not.toContain("Set the credentials");
    expect(out).not.toContain("```bash\n```");
    expect(out).not.toMatch(/```bash\s*```/);
    expect(out).toContain("Register it with Nimbus, or run it directly over stdio:");
    // The Quickstart section still has content and the H2s are unchanged.
    expect(h2s(out)).toEqual(["what this is", "install", "quickstart", "see also", "license"]);
  });

  it("leaves the servers README unchanged", () => {
    expect(emitReadme(spec, "servers").content).toContain("Bundled with Nimbus");
  });
});
