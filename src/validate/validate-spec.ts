/** The whole-spec identifier check, in order. */

import { registerToolsFn, toolNamesConst } from "../emit/server/bootstrap.ts";
import {
  type ConnectorSpec,
  registrarName,
  restWriteRegistrarName,
  titleIdentifier,
} from "../spec.ts";
import { claim, claimEnvIdentifiers } from "./claims.ts";
import {
  checkEnvBindings,
  validateEnvAccessorsUsed,
  validateFetchHelperEnvRefs,
} from "./env-checks.ts";
import { RESERVED_IDENTIFIERS } from "./reserved-identifiers.ts";
import { validateSingleExtractor, validateTools } from "./tool-checks.ts";

/**
 * Four emitted names are built from `titleIdentifier(spec.title)` — `register<X>Tool`
 * (`registrarName`), `create<X>Syncable` and `map<X>ItemToItem` (src/emit/wiring.ts), and
 * `<X>SearchMatchOptions` (src/emit/search-filter.ts) — and exactly ONE of them puts the stripped
 * title at the START of an identifier. That one position is where the requirement comes from.
 *
 * **The reason stated here before was false for three of the four.** A digit is illegal only as an
 * identifier's FIRST character, so `register1PasswordTool`, `create1PasswordSyncable` and
 * `map1PasswordItemToItem` all compile — checked under `tsc --strict`, not reasoned about.
 * `export type 1PasswordSearchMatchOptions` is the one that does not: TS2457, *Type alias name
 * cannot be '1'*, with three parse errors around it. The empty string breaks the same position and
 * only that one, differently — `export type SearchMatchOptions = SearchMatchOptions` is a circular
 * alias, TS2456, while `registerTool`, `createSyncable` and `mapItemToItem` are ordinary names.
 *
 * The rule stays FLAT: `title` needs a leading letter whether or not the spec declares a search
 * tool. That is the argument `RESERVED_IDENTIFIERS` (`reserved-identifiers.ts`) makes explicitly for itself — a value
 * that validates or fails depending on a field elsewhere in the file is worse than a rule that is
 * slightly wide — and it carries further here, because the alternative is a `title` that becomes
 * invalid the moment a search tool is added to a connector that already shipped.
 *
 * Checked here rather than on `title` in the schema because the field is OPTIONAL: `parseSpec`
 * fills it from `capitalize(spec.name)`, so a schema-level refine would leave the defaulted
 * value unchecked, which is the half a user never writes and therefore never suspects.
 *
 * Stripping rescues "Google Meet" and "Google-meet". No corpus connector directory name begins
 * with a digit, so this rejects nothing `--from-connector` can produce.
 */
function validateTitleIdentifier(spec: ConnectorSpec): void {
  const id = titleIdentifier(spec.title);
  if (/^[A-Za-z][A-Za-z0-9]*$/.test(id)) return;
  throw new Error(
    `"title" ${JSON.stringify(spec.title)} yields ${JSON.stringify(id)} once non-alphanumeric ` +
      'characters are stripped, and the generator emits "<X>SearchMatchOptions" as a type-alias ' +
      "NAME — which puts that value at the start of an identifier, where it must begin with a " +
      'letter and cannot be empty. The other three names built from it ("register<X>Tool", ' +
      '"create<X>Syncable", "map<X>ItemToItem") embed it, and a leading digit is legal there; ' +
      "the rule is applied to every spec so that adding a search tool cannot change whether " +
      '"title" is valid. Give "title" a value starting with a letter.',
  );
}

export function validateSpec(spec: ConnectorSpec): void {
  const seen = new Map<string, string>();

  for (const r of RESERVED_IDENTIFIERS) {
    seen.set(r, "a reserved emitter identifier");
  }

  validateTitleIdentifier(spec);

  if (spec.style === "rest-kit") {
    claim(seen, registrarName(spec), "the rest-kit tool registrar");
    // The write twin, declared on the servers target when a write tool exists. Claimed whether or
    // not one does, for the reason the two exports below are.
    claim(seen, restWriteRegistrarName(spec), "the rest-kit write tool registrar");
  }
  // src/tools.ts's two exports (servers target). Claimed unconditionally, as the reserved list is:
  // whether a spec validates must not depend on the target it is later generated for.
  claim(seen, registerToolsFn(spec), "the register function src/tools.ts exports");
  claim(seen, toolNamesConst(spec), "the tool-names const src/tools.ts exports");

  claimEnvIdentifiers(seen, spec);
  // After the claims, before anything else: a binding collides with names inside ONE accessor,
  // which the shared `seen` map cannot express — see accessorReferences.
  checkEnvBindings(spec);

  if (spec.fetchHelper !== undefined) {
    // Module-scope `const <baseConst> = "<base>";`, claimed for the same reason.
    if (spec.fetchHelper.baseConst !== undefined) {
      claim(seen, spec.fetchHelper.baseConst, "the fetch helper's base const");
    }
    claim(seen, spec.fetchHelper.local, "the fetch helper");
    // Claimed unconditionally, not only when a non-GET tool exists: the name is derived from
    // fetchHelper.local, so whether it collides is a property of the spec's identifiers, and a
    // spec that validates today must not start failing the moment a write tool is added to it.
    claim(seen, `${spec.fetchHelper.local}Send`, "the write helper");
  }
  // The `cli` runner's module-scope const.
  if (spec.cli !== undefined) claim(seen, spec.cli.local, "the cli runner");

  validateTools(seen, spec);
  validateSingleExtractor(spec);
  validateFetchHelperEnvRefs(spec);
  validateEnvAccessorsUsed(spec);
}
