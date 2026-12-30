/** The connector name and the identifiers derived from it. */

import { RESERVED_IDENTIFIERS } from "../../validate.ts";
import { type Collected, refuse } from "./collected.ts";

/** The env accessor's name. Fixed, matching `src/prompt-spec.ts` and the grafana fixture. */
export const ENV_LOCAL = "authHeaders";

/** The rule `identifierField()` enforces on every `local`, restated here to check against. */
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const RESERVED = new Set(RESERVED_IDENTIFIERS);

/* ------------------------------------------------------------------------------------------ *
 * The names derived from the document
 * ------------------------------------------------------------------------------------------ */

/**
 * `info.title` as a `ConnectorSpecSchema` name: lower-kebab-case, and nothing else.
 *
 * Emptiness is the ONLY way this can fail, which is why the result is tested for `""` rather than
 * against a restated copy of the schema's `/^[a-z0-9-]+$/`: every character that regex forbids is
 * either lower-cased or becomes a split point here, and a split point contributes nothing to the
 * join. A title of `"!!!"` is the case that survives all of that with nothing left.
 *
 * Split-and-join rather than the collapse-then-trim this replaced, because that trim's `/^-+|-+$/g`
 * backtracks quadratically on a long interior run of dashes — measured, 4x per doubling of the run.
 * It was not reachable: the collapse ran first, so the trim never saw two adjacent dashes. But the
 * invariant that made it safe lived in a different expression, and `info.title` comes from a
 * document the caller supplies, so the shape stops relying on it. Dropping the empty pieces is
 * exactly what trimming both ends did — a leading, trailing or repeated separator is what
 * produces one.
 */
export function slugifyConnectorName(title: string): string {
  return title
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((piece) => piece !== "")
    .join("-");
}

/**
 * An `operationId` as a tool name: `<connector>_<words>`, in the snake_case nimbus-mcp-servers
 * requires of every tool, or `undefined` when the id has no letter or digit to make a word from.
 *
 * `listWidgets`, `repos/list-for-user` and `List all widgets` are all ordinary ids. A run of
 * capitals is one word (`getAPIKey` is `get_api_key`). An id that already starts with the
 * connector's name is not given it twice.
 */
export function toolNameOf(connector: string, operationId: string): string | undefined {
  const words = operationId
    .replaceAll(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replaceAll(/([A-Z])([A-Z][a-z])/g, "$1_$2")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== "")
    .join("_");
  if (words === "") return undefined;
  const prefix = `${connector.replaceAll("-", "_")}_`;
  return words.startsWith(prefix) ? words : `${prefix}${words}`;
}

/**
 * One derived module-scope name, or `undefined` once it has been refused.
 *
 * Two conditions, one refusal, because they are one question — "can the spec language hold this
 * name". `42 Widgets` slugifies to the perfectly valid connector name `42-widgets` and then to the
 * fetch helper local `42widgetsFetch`, which is not an identifier at all; refusing it here names
 * the title, where letting it through would produce a zod issue about `fetchHelper.local` that
 * says nothing about where the value came from.
 *
 * **The reserved arm cannot be reached from any document today**, and that is a property of
 * `RESERVED_IDENTIFIERS` rather than of this derivation: the only names derived here are
 * `<name>Fetch`, its `Send` sibling and the fixed `authHeaders`, and the list contains none of
 * those shapes. It is kept because that list grows — two waves of additions to it have been missed
 * on this project already — and `test/openapi/spec/assembly.test.ts` pins the invariant so a future
 * entry ending in `Fetch` fails there rather than in a generated package.
 */
export function derivedIdentifier(
  candidate: string,
  owner: string,
  c: Collected,
): string | undefined {
  const problem = derivedIdentifierProblem(candidate);
  if (problem === undefined) return candidate;
  return refuse(
    c,
    "derived-identifier",
    `${owner} "${candidate}" ${problem}. Rename the document's info.title, or write the spec by ` +
      "hand.",
  );
}

/**
 * Which of `derivedIdentifier`'s two conditions the candidate trips, in priority order — split out
 * only to keep the caller flat, as `server.ts`'s `relativeUrlDetail` is.
 *
 * The reserved arm shares a statement with its `undefined` rather than getting an early return of
 * its own, for the reason the caller's doc comment gives: no document reaches it, and a line of its
 * own would be an uncovered line in a file that is otherwise fully covered.
 */
function derivedIdentifierProblem(candidate: string): string | undefined {
  if (!IDENTIFIER.test(candidate)) {
    return "is not a valid JS identifier, which every emitted module-scope name must be";
  }
  return RESERVED.has(candidate)
    ? "is a name the emitter itself declares at module scope (RESERVED_IDENTIFIERS in " +
        "src/validate.ts)"
    : undefined;
}
