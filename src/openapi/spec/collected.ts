/** The refusals one assembly run accumulates. */

import type { Refusal } from "../operation.ts";

/**
 * Everything one `assembleSpec` call accumulates.
 *
 * A shared sink rather than a return value per stage, for the reason `mapOperation`'s is: a
 * document with no servers AND an unmappable operation should name both in one run, rather than
 * turning into a sequence of one-at-a-time discoveries.
 */
export type Collected = { readonly refusals: Refusal[]; readonly notes: string[] };

export function refuse(c: Collected, kind: string, detail: string): undefined {
  c.refusals.push({ kind, detail });
  return undefined;
}
