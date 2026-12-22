/** The path template's variables: reading them, writing the spec's form, and checking them against the declared parameters. */

import { type Collected, refuse } from "./collected.ts";
import { parameterIdentity } from "./parameters.ts";

/** OpenAPI path templating, and nothing else: one `{name}` with no braces inside it. */
const PATH_VARIABLE = /\{([^{}]*)\}/g;

/**
 * What may appear between those braces. Deliberately narrow: RFC 6570 gives `{+id}`, `{#id}`,
 * `{?a,b}` and more meaning, OpenAPI gives them none, and a slug would quietly turn `{+id}` into
 * the argument `id` — dropping an operator that changes how the value is expanded.
 */
const PATH_VARIABLE_NAME = /^[A-Za-z0-9_.-]+$/;

/** Express's `/:id`, which is neither OpenAPI's form nor this generator's. */
const EXPRESS_PLACEHOLDER = /\/:[A-Za-z_]/;

/* ------------------------------------------------------------------------------------------ *
 * The path
 * ------------------------------------------------------------------------------------------ */

/**
 * The template variables in a path, in the order they appear — or `undefined` when the path could
 * not be read at all, refusing every form that is not OpenAPI's `{name}`.
 *
 * Every check here refuses rather than passing through, and the reason is the same one
 * `src/spec.ts`'s `FOREIGN_PLACEHOLDER` gives: a placeholder this generator does not interpolate
 * is emitted as literal path characters, and the connector then requests a URL containing
 * `{widgetId}`. That compiles, typechecks and passes every gate. Nothing fails until the
 * connector is pointed at a real API.
 *
 * **`undefined` is not the same as `[]`, and conflating them stated something false.** An
 * unreadable path yields no variables, and `checkPathParameterAgreement` reading that as "the
 * template names nothing" then told the user that every correctly declared `in: "path"` parameter
 * was one "the path template never names". `"widgets/{widgetId}"` reproduced it exactly:
 * `["path-not-absolute", "unused-path-parameter"]`, the second of which invites deleting a
 * parameter that is right. So an unreadable path returns `undefined` and the caller skips the
 * agreement check.
 *
 * The signal is "did THIS function refuse", measured off the shared sink rather than a flag set
 * per branch. That is deliberate: a refusal added here later cannot forget to opt in, which a
 * per-branch `return undefined` could — and did, in the partial-list branches below, where the
 * first version returned the names it had managed to collect.
 */
export function readPathVariables(path: string, c: Collected): string[] | undefined {
  const before = c.refusals.length;

  if (!path.startsWith("/")) {
    refuse(
      c,
      "path-not-absolute",
      `a path must begin with "/" — the fetch helper joins it onto the base URL with no ` +
        `separator, so "${path}" would fuse onto the host.`,
    );
    return undefined;
  }
  if (path.includes("${")) {
    refuse(
      c,
      "path-templating",
      `this path already contains "\${", which is this generator's own placeholder syntax, not ` +
        "OpenAPI's. It cannot be told apart from a template this mapper wrote.",
    );
    return undefined;
  }
  if (EXPRESS_PLACEHOLDER.test(path)) {
    refuse(
      c,
      "path-templating",
      "this path uses Express-style `/:name` segments. OpenAPI templating is `{name}`, and a " +
        "`:name` segment would be sent as literal path characters.",
    );
    return undefined;
  }

  const names: string[] = [];
  for (const match of path.matchAll(PATH_VARIABLE)) {
    const name = match[1] ?? "";
    if (!PATH_VARIABLE_NAME.test(name)) {
      refuse(
        c,
        "path-templating",
        `"${match[0]}" is not an OpenAPI template expression. Only "{name}" is, and an RFC 6570 ` +
          "operator changes how the value expands rather than naming a different parameter.",
      );
      continue;
    }
    names.push(name);
  }
  const residue = path.replaceAll(PATH_VARIABLE, "");
  if (residue.includes("{") || residue.includes("}")) {
    refuse(c, "path-templating", `"${path}" has an unbalanced brace outside any {name}.`);
  }
  return c.refusals.length === before ? names : undefined;
}

// `/widgets/{widget-id}` -> `/widgets/${arg.widgetId|enc}`.
//
// `|enc` is the default mode, and it is the one place in this file that encodes a CORPUS
// convention rather than a fact the document states: 59 of the 94 corpus connectors
// percent-encode at least one path argument, measured at tree 94fd3623. Re-measure from
// the pre-move packages/mcp-connectors tree with:
//
//     grep -l encodeURIComponent */src/server.ts | wc -l
//
// The majority is decisive, and the two failure modes are asymmetric: encoding a value that
// needed no encoding changes nothing for the identifiers these segments carry, while NOT
// encoding one that needed it produces a malformed URL for any id holding a slash or a space.
//
// Only ever called once an operation has no refusals, so every variable has a slug by here.
//
// `slugFor` is built with `new Map(parameters.map(p => [p.documentName, p.slug]))`, which assumes
// document names are UNIQUE across the operation as well as present — two parameters sharing one
// would silently keep the last. That is unreachable today only INCIDENTALLY: one document name
// slugifies to one slug, so a repeat is already an `argument-name-collision`. The assumption is
// therefore load-bearing on that refusal, not on anything local. Relaxing the collision rule (see
// claimArgument, which records that the refusal is a choice rather than a necessity) means giving
// this map a real key — the `(name, in)` pair — in the same change.
export function renderSpecPath(path: string, slugFor: ReadonlyMap<string, string>): string {
  return path.replaceAll(
    PATH_VARIABLE,
    (_whole, name: string) => `\${arg.${slugFor.get(name)}|enc}`,
  );
}

/**
 * The path template and the declared path parameters must name the same set.
 *
 * Both directions are checked, and neither is pedantry. A `{widgetId}` nothing declares would
 * force this mapper to invent a type — the exact failure `Operation.pathParameters` exists to
 * prevent — and an `in: "path"` parameter the template never mentions would become an argument
 * the generated tool declares, prompts a caller for, and never sends anywhere.
 *
 * **One cause, one refusal, in BOTH directions** — the discipline this function's first version
 * claimed while applying it only one way:
 *
 * - `declared` comes from the MERGED list rather than from the successfully mapped parameters, so
 *   a path parameter already refused for some other reason does not also earn an
 *   `undeclared-path-parameter`;
 * - and the caller does not run this at all when `readPathVariables` returned `undefined`, so a
 *   path that could not be READ does not make every parameter under it look unused.
 */
export function checkPathParameterAgreement(
  variables: readonly string[],
  merged: readonly unknown[],
  c: Collected,
): void {
  const declared = new Set<string>();
  for (const parameter of merged) {
    const identity = parameterIdentity(parameter);
    if (identity?.location === "path") declared.add(identity.name);
  }
  for (const name of new Set(variables)) {
    if (declared.has(name)) continue;
    refuse(
      c,
      "undeclared-path-parameter",
      `the path template names "{${name}}", but no parameter declares it — neither the operation ` +
        "nor its path item. Its type would have to be invented.",
    );
  }
  for (const name of declared) {
    if (variables.includes(name)) continue;
    refuse(
      c,
      "unused-path-parameter",
      `parameter "${name}" is declared in: "path", but the path template never names it. It ` +
        "would become an argument the generated tool asks for and never sends.",
    );
  }
}
