/** The synthetic documents the document-reader tests vary. */

import { ZZ_WIDGETS_YAML } from "../../support/openapi-doc.ts";

/**
 * The shared synthetic document — see `test/support/openapi-doc.ts` for what each field is for
 * and why it lives there rather than in this file.
 *
 * Nothing below adds a `$ref` or an alias to this constant. Each case builds its own variant with
 * `withRef` or a local `.replace`, so every refusal differs from the passing document by exactly
 * the construct under test — which is what makes the `not.toBe(YAML_DOC)` corruption proofs
 * meaningful.
 */
export const YAML_DOC = ZZ_WIDGETS_YAML;
