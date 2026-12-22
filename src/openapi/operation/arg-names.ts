/** Argument names: slugging a wire name, and claiming one name once. */

import { isReservedWord } from "../../spec.ts";
import { RESERVED_IDENTIFIERS } from "../../validate.ts";
import { type Collected, refuse } from "./collected.ts";
import type { ArgDecl } from "./scalar-schema.ts";

/** The identifier rule `ToolSchema` enforces on `args` keys, restated here to check against. */
const IDENTIFIER = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

const RESERVED = new Set(RESERVED_IDENTIFIERS);

/* ------------------------------------------------------------------------------------------ *
 * Argument names
 * ------------------------------------------------------------------------------------------ */

/**
 * An OpenAPI parameter or property name as a JS identifier, or `undefined` when no slug can be.
 *
 * `ToolSchema` constrains `args` keys with `/^[A-Za-z_$][A-Za-z0-9_$]*$/`, and `{widget-id}`,
 * `{widget.id}` and `page[size]` are all ordinary in real documents. Slugifying rather than
 * refusing is LOSSLESS, which is the whole justification: the argument name is spec-internal and
 * never reaches the wire. A path template interpolates the *value* at that segment's position, a
 * query entry carries the API's own spelling in its `name`, and a request body carries it in the
 * `body` mapping — so the request is byte-identical whichever name the spec uses, and refusing
 * would cost real reach for a name nobody observes.
 *
 * A name that is ALREADY an identifier is returned untouched rather than re-cased, so the common
 * case cannot drift. What is left after separators are removed must itself be an identifier: a
 * leading digit (`2fa`) is refused rather than decorated with a prefix, because a prefix is a
 * name the document does not contain and this is the one place where inventing one would be
 * invisible to the author.
 */
export function slugifyArgName(documentName: string): string | undefined {
  if (IDENTIFIER.test(documentName)) return documentName;
  const parts = documentName.split(/[^A-Za-z0-9]+/).filter((p) => p !== "");
  if (parts.length === 0) return undefined;
  const slug =
    parts[0] +
    parts
      .slice(1)
      .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
      .join("");
  return IDENTIFIER.test(slug) ? slug : undefined;
}

/* ------------------------------------------------------------------------------------------ *
 * Assembly
 * ------------------------------------------------------------------------------------------ */

/**
 * One argument into the tool's `args`, refusing a name that is taken or reserved.
 *
 * Both refusals exist because the alternative is silent. Two names slugifying onto one would drop
 * an argument, and the tool would then send one value where the API expects two. A slug landing
 * on a `RESERVED_IDENTIFIERS` entry produces a spec that fails this project's own `validateSpec`,
 * which is strictly worse than a refusal naming the parameter.
 *
 * A slug that is a JavaScript RESERVED WORD is the same failure a field over, and it arrives by
 * the one route `slugifyArgName` cannot see: `class`, `default`, `in`, `for` and `new` are already
 * valid identifiers by that function's regex, so they are returned untouched and never slugified.
 * Refused here on the same terms as its neighbour, and NOT auto-suffixed — the same choice, made
 * for the same reason, as the collision arm below argues for itself. A rename would be lossless
 * (the `query` entry carries the document's spelling) and it is the option to revisit if reach
 * ever justifies it; what rules it out today is that a suffix is a name the document does not
 * contain, and the refusal names the parameter the author actually wrote.
 *
 * **The collision refusal is a CHOICE, and the conservative one.** It also catches a shape that is
 * legal OpenAPI — the same name once `in: "path"` and once `in: "query"` — and that case could be
 * disambiguated instead, on the same argument that justifies slugifying at all: the argument name
 * is spec-internal, the `query` entry carries the document's own spelling, and the path template
 * carries the position, so a suffixed second name would emit a byte-identical request plus a
 * to-do note. It is refused today because a refusal that names both sources is easier to act on
 * than a renamed argument nobody asked for. Two things move with that decision if it is ever
 * revisited: `renderSpecPath`'s `slugFor` map is keyed by document name and would need the
 * `(name, in)` pair instead, and the suffixing rule would itself have to stay injective.
 */
export function claimArgument(
  args: Record<string, ArgDecl>,
  owners: Map<string, string>,
  slug: string,
  owner: string,
  arg: ArgDecl,
  c: Collected,
): void {
  if (RESERVED.has(slug)) {
    refuse(
      c,
      "reserved-argument-name",
      `${owner} maps onto the argument name "${slug}", which the emitter itself declares at ` +
        "module scope (RESERVED_IDENTIFIERS in src/validate.ts). Rename it in the document.",
    );
    return;
  }
  if (isReservedWord(slug)) {
    refuse(
      c,
      "reserved-argument-name",
      `${owner} maps onto the argument name "${slug}", which is a JavaScript reserved word and ` +
        "cannot be written in the `const` a hoisted argument declares. Rename it in the document.",
    );
    return;
  }
  const prior = owners.get(slug);
  if (prior !== undefined) {
    refuse(
      c,
      "argument-name-collision",
      `${prior} and ${owner} both map onto the argument name "${slug}". Merging them would drop ` +
        "one, and the tool would send one value where the API expects two.",
    );
    return;
  }
  owners.set(slug, owner);
  args[slug] = arg;
}
