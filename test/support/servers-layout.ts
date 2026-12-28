/**
 * The servers target's two-file layout, as the derive tests read it.
 *
 * On that target `src/server.ts` is only the bootstrap; every registration and helper is in
 * `src/tools.ts`, inside `register<X>Tools`. A test that used to parse the single-file server and
 * scan its top-level statements for `reg(...)` calls asks this module instead, which builds the
 * frame through the production recognizers (`recognizeBootstrap`, `recognizeServersFrame`) — so
 * the statements a test sees are exactly the ones `deriveSpec` scans, never a bespoke walk.
 */
import { type AstNode, parseModule } from "../../src/derive/ast.ts";
import { type ClaimSet, createClaimSet } from "../../src/derive/claims.ts";
import {
  recognizeBootstrap,
  recognizeServersFrame,
  type ServersFrame,
} from "../../src/derive/server/bootstrap.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll } from "../../src/format.ts";
import { displayPath } from "../../src/types.ts";
import { parseSpecSansWriteSafety } from "./write-safety.ts";

/** Every file a raw spec emits on the servers target, formatted, keyed by path. */
export function emitServers(raw: unknown): Map<string, string> {
  const files = formatAll(generate(parseSpecSansWriteSafety(raw)));
  return new Map(files.map((f) => [displayPath(f.path), f.content]));
}

/** One emitted file's text, by its path. Throws when it was not emitted. */
export function emittedFile(files: ReadonlyMap<string, string>, path: string): string {
  const content = files.get(path);
  if (content === undefined) throw new Error(`no ${path} emitted`);
  return content;
}

/** The three texts `deriveSpec` reads on the servers target, from a connector's emitted files. */
export function emittedSources(files: ReadonlyMap<string, string>): {
  server: string;
  tools: string;
  manifest: string;
} {
  return {
    server: emittedFile(files, "src/server.ts"),
    tools: emittedFile(files, "src/tools.ts"),
    manifest: emittedFile(files, "nimbus.extension.json"),
  };
}

/** The frame `deriveSpec` builds from a bootstrap and a tools module. Throws when there is none. */
export function serversFrame(
  server: string,
  tools: string,
  claims: ClaimSet = createClaimSet(),
): ServersFrame {
  const bootstrap = recognizeBootstrap(parseModule(server));
  if (bootstrap === undefined) throw new Error("no bootstrap recognized");
  const frame = recognizeServersFrame(parseModule(tools), claims, bootstrap, tools);
  if ("refused" in frame) throw new Error(`no frame recognized: ${frame.refused}`);
  return frame;
}

/**
 * The statements the tool recognizers walk for a raw spec — `tools.ts` with its register function
 * spliced into its body, as `deriveSpec` walks it.
 */
export function moduleStatements(raw: unknown): AstNode[] {
  const files = emitServers(raw);
  return [
    ...serversFrame(files.get("src/server.ts")!, files.get("src/tools.ts")!).verifyStatements,
  ];
}
