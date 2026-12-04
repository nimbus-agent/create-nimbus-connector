import { NIMBUS_GATEWAY_MARKER } from "../servers-root.ts";
import { type ResolveOptions, type RootSpec, resolveRoot } from "./resolve-root.ts";

export type { ResolveOptions };

const NIMBUS: RootSpec = {
  marker: NIMBUS_GATEWAY_MARKER,
  // "Nimbus" first: the repository's own casing. "nimbus" is probed too because a
  // case-sensitive filesystem will not find one when given the other.
  siblings: ["Nimbus", "nimbus"],
  flagName: "--nimbus-root",
  envName: "$NIMBUS_ROOT",
  subject: "the Nimbus checkout",
  checkoutOf: "Nimbus",
};

export function resolveNimbusRoot(opts: ResolveOptions): string {
  return resolveRoot(opts, NIMBUS);
}
