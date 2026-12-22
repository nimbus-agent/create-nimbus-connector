/**
 * Refusals and hand-off paths that a parsed spec or an emitted package never takes, reached here
 * with the inputs that do take them.
 */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { deriveManifest } from "../src/derive/manifest.ts";
import { renderCliTool } from "../src/emit/server/cli.ts";
import {
  CLI_GUARDS_TEST,
  genericNextSteps,
  planNextSteps,
  TOOL_CONTRACT_TEST,
} from "../src/next-steps.ts";
import { type ConnectorSpec, fetchHelperOf, parseSpec } from "../src/spec.ts";

const fixture = (name: string): ConnectorSpec =>
  parseSpec(
    JSON.parse(readFileSync(join(import.meta.dir, "..", "fixtures", `${name}.spec.json`), "utf8")),
  );

const unformatted = (src: string): string => src;

describe("the printed steps for a cli connector", () => {
  const spec = fixture("zzcli");
  const binary = spec.cli?.command[0];

  it("names both CLI lists when there is no checkout to read", () => {
    const steps = genericNextSteps(spec, unformatted).join("\n");
    expect(steps).toContain(
      `${TOOL_CONTRACT_TEST}: add [${JSON.stringify(spec.name)}, [${JSON.stringify(binary)}]] to CLI_BACKED.`,
    );
    expect(steps).toContain(
      `${CLI_GUARDS_TEST}: add ${JSON.stringify(spec.name)} to EXPECTED_SPAWNING`,
    );
  });

  it("prints the EXPECTED_SPAWNING step as manual when that list cannot be read", () => {
    const plan = planNextSteps(spec, () => undefined, unformatted);
    expect(plan.manual).toContain(
      `${CLI_GUARDS_TEST}: add "${spec.name}" to EXPECTED_SPAWNING in sorted position.`,
    );
    expect(plan.edits.map((e) => e.file)).not.toContain(CLI_GUARDS_TEST);
  });
});

describe("guards against a spec that skipped parseSpec", () => {
  it("fetchHelperOf names the connector that has no fetchHelper", () => {
    expect(() => fetchHelperOf({ name: "zz" })).toThrow(
      'zz: an HTTP tool needs "fetchHelper", and this spec has none',
    );
  });

  it('renderCliTool refuses a tool with no "command"', () => {
    const spec = fixture("zzcli");
    const tool = { ...spec.tools[0]!, command: undefined };
    expect(() => renderCliTool(spec, tool, true)).toThrow(
      `${tool.name}: a "cli" tool needs "command" and the connector's "cli"`,
    );
  });
});

describe("deriveManifest", () => {
  it('refuses an "id" that is not a string rather than stringifying it', () => {
    const manifest = JSON.stringify({
      id: { nested: true },
      displayName: "Zz",
      description: "d",
      permissions: { network: [] },
      hitlRequired: [],
      syncInterval: 300,
      minNimbusVersion: "0.2.0",
    });
    expect(() => deriveManifest(manifest)).toThrow(`"id" is not a string`);
  });
});
