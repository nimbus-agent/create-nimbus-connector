/** Assembling `src/server.ts` and `src/tools.ts`. */

import type { ConnectorSpec } from "../../../spec.ts";
import type { GeneratedFile } from "../../../types.ts";
import type { GenerateTarget } from "../../index.ts";
import { emitBootstrap } from "../bootstrap.ts";
import {
  helperSections,
  joinSections,
  renderRunReadOnlyGlue,
  renderSearchSchemaGlue,
  renderStandaloneTools,
  renderToolSurface,
  tail,
  wiring,
} from "./glue.ts";
import { imports } from "./imports.ts";
import { needsSearchSchemaGlue } from "./kit-names.ts";

/**
 * The servers target's `src/tools.ts`: everything the single-file server used to hold except
 * the server and its transport, which `emitBootstrap` writes into `src/server.ts`.
 */
export function emitTools(spec: ConnectorSpec): GeneratedFile {
  const sections = [
    imports(spec, "servers"),
    ...helperSections(spec, true),
    renderToolSurface(spec),
  ];
  return { path: ["src", "tools.ts"], content: joinSections(sections) };
}

/**
 * `src/server.ts` for either target: the three-statement bootstrap on the servers target (see
 * `emitBootstrap`), the whole connector in one file on standalone.
 */
export function emitServer(spec: ConnectorSpec, target: GenerateTarget): GeneratedFile {
  if (target === "servers") return emitBootstrap(spec);
  const w = wiring(spec);
  const t = tail(spec);
  const sections = [
    imports(spec, target),
    ...helperSections(spec),
    ...(w === undefined ? [] : [w]),
    ...(spec.style === "read-only-kit" ? [renderRunReadOnlyGlue(spec)] : []),
    // Before the registrations that call it, and before the runReadOnly wrapper on the styles
    // that have one.
    ...(needsSearchSchemaGlue(spec, target) ? [renderSearchSchemaGlue()] : []),
    renderStandaloneTools(spec),
    ...(t === undefined ? [] : [t]),
  ];
  return { path: ["src", "server.ts"], content: joinSections(sections) };
}
