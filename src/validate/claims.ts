/** Claiming an identifier once per spec. */

import type { ConnectorSpec } from "../spec.ts";

export function claim(seen: Map<string, string>, name: string, owner: string): void {
  const prior = seen.get(name);
  if (prior !== undefined) {
    throw new Error(
      `Identifier collision: "${name}" is used by both ${prior} and ${owner}. ` +
        `Rename one via its "local" field.`,
    );
  }
  seen.set(name, owner);
}

/** Every env accessor is a module-scope function, so every one of their names is claimed. */
export function claimEnvIdentifiers(seen: Map<string, string>, spec: ConnectorSpec): void {
  for (const e of spec.env) {
    claim(seen, e.local, `env accessor for ${e.vars.join(", ")}`);
    // The split-bearer form declares a second function beside `local`; both are module
    // scope, so both have to be claimed or the collision surfaces only at tsc.
    if (e.tokenLocal !== undefined) {
      claim(seen, e.tokenLocal, `the raw-token accessor for ${e.vars.join(", ")}`);
    }
  }
}
