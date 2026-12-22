/** The one split by style: rest-kit, or the shared hand-rolled and read-only-kit path. */

import type { ClaimSet } from "../claims.ts";
import type { ManifestFields } from "../manifest.ts";
import type { Frame } from "../server/frame.ts";
import type { Derivation, ModuleSource } from "./derivation.ts";
import { deriveRestKitSpec } from "./rest-kit.ts";
import { deriveSharedStyleSpec } from "./shared-style.ts";

/** Dispatch on the frame's style; both targets end here. */
export function assemble(
  frame: Frame,
  claims: ClaimSet,
  manifest: ManifestFields,
  module: ModuleSource,
  filterSource: string | undefined,
  servers: boolean,
): Derivation {
  return frame.style === "rest-kit"
    ? deriveRestKitSpec(frame, claims, manifest, module)
    : deriveSharedStyleSpec(frame, claims, manifest, module, filterSource, servers);
}
