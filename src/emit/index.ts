import { DEFAULT_STANDALONE_LICENSE, SERVERS_LICENSE } from "../license.ts";
import type { DependencyRanges } from "../servers-root.ts";
import type { ConnectorSpec } from "../spec.ts";
import type { GeneratedFile } from "../types.ts";
import { validateSpec } from "../validate.ts";
import { emitBiomeJson } from "./biome-json.ts";
import { emitHandshake } from "./handshake.ts";
import { emitManifest } from "./manifest.ts";
import { emitPackageJson } from "./package-json.ts";
import { emitReadme } from "./readme.ts";
import { emitSandboxTest } from "./sandbox-test.ts";
import { emitSearchFilter } from "./search-filter.ts";
import { emitServer, emitTools } from "./server/index.ts";
import { emitTsconfig } from "./tsconfig.ts";

export type GenerateTarget = "servers" | "standalone";
export type GenerateOptions = {
  target?: GenerateTarget;
  /** Standalone only. Omitted means DEFAULT_STANDALONE_LICENSE. Never valid for servers. */
  license?: string;
  /** Servers only: the dependency ranges of the checkout the package is written into. */
  ranges?: DependencyRanges;
};

/** Pure. Returns UNFORMATTED files — callers pass the result through formatAll(). */
export function generate(spec: ConnectorSpec, options: GenerateOptions = {}): GeneratedFile[] {
  const target = options.target ?? "servers";

  // Fail loudly rather than silently dropping the value. A servers-target connector's license
  // is not a choice: the package lives inside the AGPL nimbus-mcp-servers repo and imports AGPL
  // code through ../../../shared/*.
  if (options.license !== undefined && target !== "standalone") {
    throw new Error(
      "license is only configurable for the standalone target; a servers-target connector " +
        `is ${SERVERS_LICENSE} unconditionally.`,
    );
  }
  const license =
    target === "standalone" ? (options.license ?? DEFAULT_STANDALONE_LICENSE) : SERVERS_LICENSE;

  validateSpec(spec);
  // A `cli` tool spawns through nimbus-mcp-servers' `shared/nimbus-spawn.ts` and its argument
  // guards; `@nimbus-dev/sdk` exports neither, and copying them from that AGPL repository into a
  // standalone package is not an option. Refused by name rather than emitted with imports that
  // cannot resolve.
  if (target === "standalone" && spec.cli !== undefined) {
    throw new Error(
      `${spec.name} declares "cli", which the standalone target cannot build: a "cli" tool ` +
        "runs through nimbus-mcp-servers' shared spawn and argument-guard modules, and " +
        "@nimbus-dev/sdk has no equivalent. Generate it into a nimbus-mcp-servers checkout " +
        "(the default target) instead of with --standalone.",
    );
  }
  // The contract-version handshake is emitted by the standalone bootstrap only. The gateway
  // handshakes with installed extensions and eval packages, never with a bundled
  // nimbus-mcp-servers connector, which runs in-process under its `__nimbus-connector` role: a
  // servers connector waiting for a hello would hang there. Dropping the field silently would
  // emit a manifest promising a handshake, so it is refused by name (docs/ROADMAP.md, Known
  // limitations).
  if (target === "servers" && spec.contractVersions !== undefined) {
    throw new Error(
      `${spec.name} declares "contractVersions", which the servers target cannot emit: the ` +
        "gateway runs nimbus-mcp-servers connectors in-process and never handshakes with them, " +
        "so a declaring connector would wait for a hello that never comes. Generate with " +
        "--standalone instead of the default target.",
    );
  }
  return [
    emitServer(spec, target),
    // The servers target splits the connector: src/server.ts is the bootstrap, src/tools.ts
    // the tool surface. Standalone keeps everything in src/server.ts.
    ...(target === "servers" ? [emitTools(spec)] : []),
    // Seventh file, emitted only for a spec with a search tool — a read-only spec never
    // reaches this branch, which is what keeps the six-file fixtures byte-safe.
    ...((): GeneratedFile[] => {
      const f = emitSearchFilter(spec, target);
      return f === undefined ? [] : [f];
    })(),
    // Standalone and declaring only, so every other spec's file list is unchanged.
    ...((): GeneratedFile[] => {
      const f = emitHandshake(spec, target);
      return f === undefined ? [] : [f];
    })(),
    emitSandboxTest(),
    emitPackageJson(spec, target, license, options.ranges),
    emitManifest(spec),
    emitTsconfig(target),
    emitReadme(spec, target, license),
    // Standalone only: a servers-target connector inherits the repository root's biome.json,
    // so emitting one there would be dead weight.
    ...(target === "standalone" ? [emitBiomeJson()] : []),
  ];
}
