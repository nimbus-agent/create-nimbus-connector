/**
 * One OpenAPI operation → one connector tool.
 *
 * The reader (`./document.ts`) says what the document *contains*; this says what of it this
 * generator can *emit*. Those are different questions, and the gap between them is where every
 * refusal below lives: a header parameter, a form-encoded body and an `array` argument are all
 * perfectly valid OpenAPI that the spec language in `src/spec.ts` has no shape for.
 *
 * Three rules govern the whole file, and each has bitten this project before:
 *
 * 1. **An operation maps completely or is refused.** A partial map — a tool missing the one
 *    parameter that could not be expressed — is a connector that compiles, passes every gate and
 *    sends the wrong request. `mapOperation` therefore collects and returns EVERY refusal rather
 *    than the first, so one run names every construct standing in the way instead of turning
 *    into a sequence of one-at-a-time discoveries.
 * 2. **Refuse by name.** Every refusal carries a `kind` naming the construct, and a `detail`
 *    naming the operation, so `--from-openapi` can print something a user can act on. The kinds:
 *
 *      operation-shape             an `Operation` whose `raw` is not an object
 *      $ref-not-a-string           a `$ref` whose value is not text
 *      $ref-not-internal           a `$ref` that leaves the document
 *      $ref-circular               a `$ref` that returns to itself
 *      $ref-dangling               a `$ref` to a node the document does not contain
 *      path-not-absolute           a path that does not begin with "/"
 *      path-templating             a templating form other than OpenAPI's `{name}`
 *      undeclared-path-parameter   a `{name}` in the path that no parameter declares
 *      unused-path-parameter       an `in: "path"` parameter the template never mentions
 *      parameter-shape             a `parameters` that is not an array, or a malformed entry
 *      parameter-location          `in: "header"` or `in: "cookie"` (or anything else)
 *      schema-shape                a schema node whose modelled field carries the wrong type
 *      schema-type                 a type the spec language has no equivalent for, or none
 *      schema-composition          `oneOf` / `anyOf` / `allOf`
 *      schema-default              a `default` that is not a scalar of the argument's own type
 *      media-type                  a request body offering no `application/json` (or `+json`)
 *      request-body-shape          a request body that is not a flat object with `properties`
 *      nested-request-body         a body property that is not a scalar
 *      body-on-get                 a GET carrying a request body
 *      argument-name               a parameter name no slug can make a JS identifier
 *      argument-name-collision     two names slugifying onto one argument
 *      reserved-argument-name      a slug landing on `RESERVED_IDENTIFIERS`, or on a JavaScript
 *                                  reserved word
 * 3. **Order is bytes.** `src/emit/server/args.ts` iterates `Object.entries(args)`, and
 *    `renderBodyExpr` builds its default body from `Object.keys(tool.args)`, so the order
 *    arguments are inserted here is the field order of the emitted `z.object({ … })` and of the
 *    emitted `JSON.stringify({ … })`. Every ordering decision below is therefore stated, not
 *    incidental: parameters before body properties, path-item parameters before the operation's
 *    own, an override in the position it overrode, and document order within each group.
 *
 * **What this deliberately does not decide.** No `effect` — an OpenAPI document carries nothing
 * that answers it, and the corpus is emphatic that deriving HITL from the HTTP method is wrong
 * for a third of connectors, so a non-GET operation carries a note asking for it instead.
 * No `description` when the operation supplies no `summary`; Task 3 owns the to-do placeholder
 * for that, and `notes` is what it folds into the description it writes.
 *
 * **On `$ref` siblings.** `resolveRefs` replaces a referenced node whole, dropping any
 * `summary`/`description` sibling, and its docstring calls that acceptable *because no mapper
 * reads them*. That still holds, and the checkable form of the claim is: every schema-node field
 * this file reads is DECLARED in `OpenApiSchemaNodeSchema`, and that schema declares no
 * documentation field — no `description`, no `summary`, no `title` — at any depth. Reading the
 * one schema is therefore enough to re-verify the condition, which a list restated here would
 * only invite going stale.
 */

export type { MappedOperation, MappedTool, Refusal } from "./operation/collected.ts";
export { mapOperation } from "./operation/map-operation.ts";
