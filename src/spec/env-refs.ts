/** `${env.X}` references inside spec strings. */

/**
 * The one `${…}` shape an emitter RESOLVES, so that it stops being interpolation before it
 * reaches generated source.
 *
 * This mirrors `resolveEnvRefs` (src/emit/server/fetch-helper.ts) — the function that performs
 * the rewrite, and therefore the authority on which references are not live. `baseExpr` is the
 * exported entry point that runs it, and "accepts %j exactly when the emitter resolves every
 * interpolation in it" in test/spec/raw-splice-rules.test.ts holds this rule against that function's
 * real output rather than against a second copy of this pattern, so a `resolveEnvRefs` that widens or
 * narrows fails there instead of quietly disagreeing with this file.
 *
 * Note what is NOT reused: `headerOption` (same file) tests an inline header value with an
 * ANCHORED `/^\$\{env\.\w+\}$/`, because a header value either is one reference or is a plain
 * string. A base is a template — `https://${env.siteHost}/api` is the shape every fixture that
 * uses one actually writes — so the question here is per-occurrence, "is every `${` in this
 * string one of these", not "is this string one of these".
 */
export const RESOLVED_ENV_REF = /\$\{env\.(\w+)\}/g;

/**
 * The env-accessor names a base or inline-header template references, in occurrence order.
 *
 * Exported so `validateSpec` can ask *which* accessors a template names without restating the
 * pattern. `isEnvRefHeaderValue`'s docstring gives the reason at length: a second copy of this
 * pattern is how the mixed-header bug stayed open, and there are already two copies in the tree
 * (here and `resolveEnvRefs`, pinned against each other by "accepts %j exactly when the emitter
 * resolves every interpolation in it" in test/spec/raw-splice-rules.test.ts). A third, in the
 * validator, would be the same mistake a layer down.
 *
 * **The group is why `RESOLVED_ENV_REF` captures at all**, and it costs its own consumer nothing:
 * the only other use is `v.replaceAll(RESOLVED_ENV_REF, "")` in `rawSplicedString`, where a string
 * replacement ignores captures. Reading the name out of the shared pattern rather than rebuilding
 * a capturing copy of it keeps this to one regex — an earlier revision derived the capturing form
 * with `.source.replace("\\w+", "(\\w+)")`, which was two patterns wearing a trench coat and put
 * the shape in a string literal where no regex-aware tool could see it.
 *
 * Nothing here judges whether the name resolves — `validateSpec` owns that, because it is the
 * only layer that can see `spec.env` and the fetch helper at once.
 */
export function envRefNames(tpl: string): string[] {
  return [...tpl.matchAll(RESOLVED_ENV_REF)].map(([, name]) => name!);
}

/**
 * Whether an inline header VALUE is the one shape `headerOption` (src/emit/server/fetch-helper.ts)
 * resolves: a reference and nothing else.
 *
 * **Exported and CALLED by `headerOption` itself**, on the precedent `canOmitQueryValue` set —
 * not restated beside it. That is what makes `FetchHelperSchema`'s refusal (`fetch-helper.ts`) and the
 * emitter's branch the same test rather than two that agree today. Restating it is how the bug
 * this closes stayed open: `headerOption` falls through to `JSON.stringify(v)` for anything this
 * returns `false` for, so `"Bearer ${env.apiKey}"` — a value that plainly means to reference the
 * credential — emitted `Authorization: "Bearer ${env.apiKey}"` and put those literal characters
 * on the wire. Accepted at parse time, discarded at emit time; the connector compiles, lints,
 * typechecks and authenticates against nothing.
 *
 * Anchored, unlike `RESOLVED_ENV_REF`'s per-occurrence sweep, and the difference is the two
 * fields': a header value either IS one reference or is a plain string, while a base is a
 * template with references embedded in surrounding text.
 */
export function isEnvRefHeaderValue(v: string): boolean {
  return /^\$\{env\.\w+\}$/.test(v);
}
