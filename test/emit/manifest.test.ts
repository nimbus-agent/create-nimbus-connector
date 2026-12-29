import { describe, expect, it } from "bun:test";
import { emitManifest } from "../../src/emit/manifest.ts";
import { fixtureNames, specFixture } from "../support/fixtures.ts";
import { handRolledSpec } from "../support/hand-rolled-spec.ts";
import { parseSpecSansWriteSafety } from "../support/write-safety.ts";

const spec = parseSpecSansWriteSafety({
  name: "newrelic",
  displayName: "New Relic",
  description: "New Relic connector. Read-focused.",
  serviceLabel: "New Relic",
  style: "hand-rolled",
  network: ["api.newrelic.com", "api.eu.newrelic.com"],
  env: [{ vars: ["NEW_RELIC_API_KEY"], local: "apiKey", bindings: ["k"], required: true }],
  fetchHelper: {
    local: "nrGet",
    base: "https://api.newrelic.com",
    inlineHeaders: { "X-Api-Key": "${env.apiKey}" },
  },
});

describe("emitManifest", () => {
  it("emits the required manifest fields", () => {
    const m = JSON.parse(emitManifest(spec).content);
    expect(m.id).toBe("com.nimbus.newrelic");
    expect(m.displayName).toBe("New Relic");
    expect(m.entrypoint).toBe("dist/server.js");
    expect(m.runtime).toBe("bun");
    expect(m.author).toBe("Nimbus");
    expect(m.version).toBe("0.1.0");
  });

  it("declares the network permission surface and an empty hitlRequired", () => {
    const m = JSON.parse(emitManifest(spec).content);
    expect(m.permissions).toEqual({ network: ["api.newrelic.com", "api.eu.newrelic.com"] });
    expect(m.hitlRequired).toEqual([]);
  });
});

const hitl = (tools: unknown[]) =>
  JSON.parse(emitManifest(handRolledSpec(tools)).content).hitlRequired as string[];

describe("hitlRequired", () => {
  it("is empty for a read-only connector", () => {
    expect(hitl([{ name: "a", description: "A.", path: "/a" }])).toEqual([]);
  });

  it("collects write", () => {
    expect(
      hitl([{ name: "a", description: "A.", path: "/a", method: "POST", effect: "write" }]),
    ).toEqual(["write"]);
  });

  it("orders write before delete, matching all 23 manifests that declare both (zero declare delete first)", () => {
    expect(
      hitl([
        { name: "a", description: "A.", path: "/a", method: "POST", effect: "write" },
        { name: "b", description: "B.", path: "/b", method: "DELETE", effect: "delete" },
      ]),
    ).toEqual(["write", "delete"]);
  });

  it("uses the fixed capability order regardless of declaration order — a delete tool declared first still emits write first", () => {
    expect(
      hitl([
        { name: "a", description: "A.", path: "/a", method: "DELETE", effect: "delete" },
        { name: "b", description: "B.", path: "/b", method: "POST", effect: "write" },
      ]),
    ).toEqual(["write", "delete"]);
  });

  it("collects delete alone", () => {
    expect(
      hitl([{ name: "a", description: "A.", path: "/a", method: "DELETE", effect: "delete" }]),
    ).toEqual(["delete"]);
  });

  it("deduplicates", () => {
    expect(
      hitl([
        { name: "a", description: "A.", path: "/a", method: "POST", effect: "write" },
        { name: "b", description: "B.", path: "/b", method: "PUT", effect: "write" },
      ]),
    ).toEqual(["write"]);
  });

  it("counts a stub's declared effect — over-declaring asks for a needless approval, under-declaring lets a mutation past review", () => {
    expect(hitl([{ name: "a", description: "A.", impl: "stub", effect: "write" }])).toEqual([
      "write",
    ]);
  });
});

describe("emitManifest, permissions.filesystem", () => {
  const withFs = (filesystem: unknown) =>
    parseSpecSansWriteSafety({
      ...JSON.parse(JSON.stringify(spec)),
      filesystem,
    });

  it("omits the key entirely when the spec does not declare it", () => {
    expect(emitManifest(spec).content).not.toContain("filesystem");
    expect(JSON.parse(emitManifest(spec).content).permissions).toEqual({
      network: ["api.newrelic.com", "api.eu.newrelic.com"],
    });
  });

  it("writes a declared filesystem block on one line, after network", () => {
    const out = emitManifest(withFs({ read: [], write: [] })).content;
    expect(out).toContain('"filesystem": {"read":[],"write":[]}');
    expect(out.indexOf('"network"')).toBeLessThan(out.indexOf('"filesystem"'));
  });

  it("keeps the collapsed form parseable, with the paths intact", () => {
    const out = emitManifest(withFs({ read: ["~/.cache/x"], write: ["/tmp/x"] })).content;
    expect(JSON.parse(out).permissions.filesystem).toEqual({
      read: ["~/.cache/x"],
      write: ["/tmp/x"],
    });
  });

  // String.prototype.replace expands $&, $`, $', $$ and $n inside a replacement STRING, and
  // the replacement is built from these paths. Before the replacer function, "$&BAD" spliced
  // the entire matched block back into the middle of the array and the emitted manifest was
  // not parseable at all; "A$$B" was silently corrupted to "A$B". Both directions are pinned
  // here — a throw and a wrong-but-parseable value are different failures.
  it("does not let a $-bearing path corrupt the emitted JSON", () => {
    const filesystem = { read: ["$&BAD", "A$$B", "$`x", "$'y", "$1z"], write: ["ok"] };
    const out = emitManifest(withFs(filesystem)).content;
    expect(() => JSON.parse(out)).not.toThrow();
    expect(JSON.parse(out).permissions.filesystem).toEqual(filesystem);
  });
});

describe("contractVersions", () => {
  it("is emitted immediately before minNimbusVersion when declared", () => {
    const m = JSON.parse(emitManifest({ ...spec, contractVersions: ["1"] }).content);
    expect(m.contractVersions).toEqual(["1"]);
    const keys = Object.keys(m);
    expect(keys.indexOf("contractVersions")).toBe(keys.indexOf("minNimbusVersion") - 1);
  });

  // The parsed property, not the text: a description that mentions the field is not the field.
  it("is absent when the spec does not declare it", () => {
    expect(Object.hasOwn(JSON.parse(emitManifest(spec).content), "contractVersions")).toBe(false);
  });

  // Every fixture but the one written to declare it: a fixture that grew the field by accident
  // would silently become standalone-only, and the fixture that declares it must still emit it.
  it("is in exactly the manifest of the fixture that declares it, zzhandshake", () => {
    const names = fixtureNames();
    expect(names.length).toBeGreaterThan(0);
    const carrying = names.filter((name) => {
      const emitted = emitManifest(specFixture(name));
      return Object.hasOwn(JSON.parse(emitted.content), "contractVersions");
    });
    expect(carrying).toEqual(["zzhandshake"]);
  });
});

describe("a standalone manifest", () => {
  const withVars = (...vars: string[]) =>
    parseSpecSansWriteSafety({
      name: "acme-crm",
      displayName: "Acme",
      description: "Acme.",
      serviceLabel: "Acme",
      style: "hand-rolled",
      network: ["api.acme.com"],
      env: vars.map((v, i) => ({ vars: [v], local: `v${i}`, bindings: [`b${i}`], required: true })),
      fetchHelper: {
        local: "acmeGet",
        base: "https://api.acme.com",
        inlineHeaders: Object.fromEntries(vars.map((_, i) => [`X-${i}`, `\${env.v${i}}`])),
      },
    });
  const credentials = (...vars: string[]) =>
    JSON.parse(emitManifest(withVars(...vars), "standalone").content).credentials;

  it("declares each variable as a credential, without which Nimbus never passes it on", () => {
    expect(credentials("ACME_CRM_TOKEN", "ACME_CRM_URL")).toEqual({
      token: { env: "ACME_CRM_TOKEN" },
      url: { env: "ACME_CRM_URL" },
    });
  });

  it("gives the same manifest for another order of the variables", () => {
    expect(JSON.stringify(credentials("B_KEY", "A_KEY"))).toBe(
      JSON.stringify(credentials("A_KEY", "B_KEY")),
    );
  });

  it("uses the full names when the short ones would meet", () => {
    expect(credentials("ACME_CRM_TOKEN", "TOKEN")).toEqual({
      acme_crm_token: { env: "ACME_CRM_TOKEN" },
      token: { env: "TOKEN" },
    });
  });

  it("leaves out what Nimbus refuses: its own prefixes and the variables of the system", () => {
    expect(credentials("NIMBUS_KEY", "NODE_KEY", "PATH", "LANG")).toBeUndefined();
  });

  it("leaves the author to fill in, because the connector is not Nimbus's", () => {
    expect(JSON.parse(emitManifest(spec, "standalone").content).author).toBe("TODO: your name");
  });

  it("leaves the servers manifest without credentials", () => {
    expect(JSON.parse(emitManifest(spec).content)).not.toHaveProperty("credentials");
  });
});
