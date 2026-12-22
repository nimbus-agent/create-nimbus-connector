/** Names the emitters and the deriver build from a spec. */

import type { ConnectorSpec } from "./connector.ts";

/** Capitalise the first letter only: "newrelic" -> "Newrelic". Matches the README fixtures. */
export function capitalize(s: string): string {
  return s.length === 0 ? s : s.charAt(0).toUpperCase() + s.slice(1);
}

/**
 * The PascalCase identifier fragment every emitted name built from `title` is derived from —
 * `register<X>Tool`, `create<X>Syncable`, `map<X>ItemToItem`, `<X>SearchMatchOptions`.
 *
 * Exported and shared because it was restated at three call sites and TWO of them stripped.
 * `src/emit/search-filter.ts` spliced `title` in raw, so the ordinary two-word title every
 * hyphenated connector defaults to — `capitalize("google-meet")` is `"Google-meet"` — emitted
 * `export type Google-meetSearchMatchOptions`, and the generator failed with a Biome PARSE
 * error against its own output. No search fixture has a multi-word title, which is why every
 * gate stayed green; `google-meet`, `google-photos` and `github-actions` are exactly the corpus
 * connectors a future search fixture would come from.
 *
 * `validateSpec` checks the RESULT is a usable identifier — stripping cannot rescue a title
 * whose first character is a digit, and it can produce the empty string.
 */
export function titleIdentifier(title: string): string {
  return title.replaceAll(/[^A-Za-z0-9]/g, "");
}

/**
 * The env var a rest-kit connector's token is read from: the first var of its one `auth` entry.
 * Beside `registrarName` for the same reason that is here: the registrar factory
 * (src/emit/server/tools-rest.ts) and the write tools that call the rest fetch themselves
 * (src/emit/server/consent.ts) both need it, and they must not read the token from different
 * variables.
 */
export function tokenEnvVar(spec: ConnectorSpec): string {
  const authEntry = spec.env.find((e) => e.auth !== undefined);
  if (authEntry === undefined) {
    throw new Error('style "rest-kit" requires one env entry with an "auth" field.');
  }
  return authEntry.vars[0]!;
}

/** Module-scope registrar constant emitted for `style: "rest-kit"` connectors. */
export function registrarName(spec: ConnectorSpec): string {
  return `register${titleIdentifier(spec.title)}Tool`;
}

/**
 * The rest-kit write registrar a servers-target connector with a write tool declares inside
 * `register<Title>Tools`: `makeRestWriteToolRegistrar` over the consent registrar.
 */
export function restWriteRegistrarName(spec: ConnectorSpec): string {
  return `register${titleIdentifier(spec.title)}WriteTool`;
}
