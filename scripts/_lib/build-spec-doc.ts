/**
 * `docs/SPEC.md` — every field `ConnectorSpecSchema` accepts — and the single function that
 * produces it.
 *
 * Split out of scripts/build-spec-doc.ts for the two reasons scripts/_lib/build-schema.ts's header
 * gives, and they apply here unchanged. test/spec-doc.test.ts byte-compares the checked-in page
 * against a fresh build, and that comparison is worth nothing if the test regenerates by a
 * different route than the script writes by: both import `buildSpecDoc` AND `SPEC_DOC_PATH` from
 * here, so neither the bytes nor their destination can diverge. And a driver no test imports never
 * enters the coverage report, where an inlined `import.meta.main` block would.
 *
 * ## Why it is built from `buildSchema()`'s bytes rather than from a second `z.toJSONSchema` call
 *
 * The same hazard, one level up. A page reconstructed by its own call into zod would agree with
 * `schema/connector-spec.schema.json` only for as long as the two calls were passed the same
 * options — and `{ io: "input" }` versus `{ unrepresentable: "any" }` is not a detail: the two
 * describe different documents (see build-schema.ts's header). Parsing the published bytes means
 * the page and the schema cannot describe different languages, because there is one document.
 *
 * ## What is derived, what is written, and what happens when they disagree
 *
 * Everything structural is derived: which fields exist, their types, which are required, their
 * defaults, and every constraint keyword the schema carries. The one-line gloss per field in
 * `GLOSSES` is hand-written — no zod field carries a `.describe()`, so there is nothing to derive
 * it from — and it is held to the schema in BOTH directions: a field with no gloss and a gloss
 * naming no field each fail the build, and therefore the drift test. So a new spec field cannot
 * reach `docs/SPEC.md` as a blank row, and a removed one cannot leave its prose behind.
 *
 * A gloss says what a field IS. It does not restate a refinement, and that boundary is the whole
 * reason this file does not try to be complete: see `DOC_LIMITATION` in
 * `build-spec-doc/page.ts`.
 *
 * ## Nothing is dropped silently
 *
 * `assertEveryKeywordRendered` sweeps the whole document at build time and throws on a keyword
 * neither rendered nor deliberately consumed, and `renderType` throws on a shape it does not model
 * rather than printing a placeholder. Both exist because the alternative failure is invisible: a
 * page that quietly omits the constraint zod grew last week still builds, still byte-matches its
 * own generator, and is wrong in the one direction a reader cannot detect.
 */

export { assertGlossesMatchSchema, glossGaps } from "./build-spec-doc/glosses.ts";
export { assertEveryKeywordRendered, unrenderedKeywords } from "./build-spec-doc/keywords.ts";
export { buildSpecDoc, SPEC_DOC_PATH } from "./build-spec-doc/page.ts";
export { renderType } from "./build-spec-doc/render-type.ts";
export { collectRules } from "./build-spec-doc/rules.ts";
export { anchor, childSection } from "./build-spec-doc/sections.ts";
