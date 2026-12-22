/** The guard on spec strings that are spliced raw into generated source. */

import { z } from "zod";

/**
 * The sequences that break out of the construct a raw-spliced spec string is emitted into.
 *
 * **The rule this list serves: every spec string an emitter splices into generated source
 * unquoted goes through `rawSplicedString`.** This docstring used to open by counting the
 * fields that do — "Two fields are spliced with no quoting or escaping" — and the count was
 * wrong when it was written. Six more carried the same splice, one of them (`env[].prefix`)
 * putting an attacker-supplied IIFE into the Authorization header of every request. A number in
 * prose is precisely the artefact that makes the next reader stop looking, so there is no number
 * here now and there must not be one again. `test/raw-splice.test.ts` DERIVES the carrier set by
 * probing the emitters with a marker no quoting scheme leaves intact, and fails when a new
 * carrier appears; that census, not this comment, is the authority on which fields are raw.
 *
 * Every sequence below is rejected in EVERY guarded field, including where the field does not
 * reach that construct today. The rule belongs to the field rather than to the splice site,
 * because splice sites are what emitter changes add: `serviceLabel`'s own comment site
 * (src/emit/wiring.ts, Stage C) arrived a day after its two template sites, and nothing about
 * that change would have prompted anyone to revisit a per-site rule.
 *
 * The backslash is not a terminator, and it is here because the omission of an ESCAPE is the
 * same hole one step sideways: it changes the meaning of the character after it rather than
 * ending anything. A `base` of `https://api.zz.test/v1\` emits
 * `` `https://api.zz.test/v1\${path}` ``, in which `\$` is an escape — so the template's value
 * is the literal text `https://api.zz.test/v1${path}`, the path is never interpolated, and the
 * connector requests that URL verbatim. Valid TypeScript, clean under Biome and under the
 * generated package's own tsc, and silent until the connector is pointed at a real API: exactly
 * the failure class `FOREIGN_PLACEHOLDER` (`path-template.ts`) exists for.
 */
const RAW_SPLICE_TERMINATORS = [
  { seq: "`", named: "a backtick", effect: "ends a template literal" },
  { seq: "*/", named: "a block comment terminator", effect: "ends a block comment" },
  {
    seq: "\\",
    named: "a backslash",
    effect:
      "escapes the character after it, so a ${…} that follows is emitted as literal text " +
      "instead of an interpolation",
  },
] as const;

/**
 * How a raw-spliced field's `${…}` is disposed of, which is the one thing the guarded fields do
 * not share.
 *
 * A `RegExp` is the shape an EMITTER rewrites before emission, stripped before the residue is
 * scanned. `undefined` means the field takes no interpolation at all. `"path-template"` means the
 * field is a path template, where `${…}` is the DSL's own and `parsePathTemplate` — not this
 * refinement — decides which spellings are legal; it already refuses every `${` it did not
 * consume, with a message naming the modes, so restating that here would produce two rejections
 * for one mistake and one of them would be the vaguer.
 */
type SpliceInterpolation = RegExp | undefined | "path-template";

/** One issue as the raw-splice refinement raises it: a message, at the field zod is checking. */
type AddSpliceIssue = (message: string) => void;

/**
 * The terminator half, factored out because `tools[].path` needs it WITHOUT the interpolation
 * half — see `SpliceInterpolation`. Splitting the two is what lets the terminator set stay one
 * list applied uniformly to every carrier, which is the whole claim `RAW_SPLICE_TERMINATORS`
 * makes about itself.
 */
function refuseTerminators(field: string, sites: string, v: string, add: AddSpliceIssue): void {
  for (const t of RAW_SPLICE_TERMINATORS) {
    if (!v.includes(t.seq)) continue;
    add(
      `"${field}" contains ${t.named} (${JSON.stringify(t.seq)}), which ${t.effect}. ` +
        `This field is spliced raw into generated source (${sites}), so the sequence stops ` +
        "being text: what follows it is emitted as something other than what was written, and " +
        "the result still compiles, lints and typechecks, so nothing downstream reports it. " +
        "Every sequence in this set is refused in every raw-spliced field, including where the " +
        "field does not reach that construct today.",
    );
  }
}

/**
 * A spec string the emitter splices RAW into generated source, refused if it can end the
 * construct it lands in, or if it opens an interpolation nothing resolves.
 *
 * This is the only place that catches either. The emitters quote nothing (proved on the emitter
 * itself by "splices `base` raw" in test/emit/server/fetch-helper.test.ts), and the resulting
 * file is VALID TypeScript — `"https://api.zz.test/v1` + String(Date.now()) + `"` as a base emits
 * a call expression between two literals, which Biome reformats and `tsc --noEmit --strict`
 * accepts. Every gate downstream of the schema therefore reports green. Rejecting at the schema
 * rather than at the splice sites is also what covers all three ways a spec is authored at once —
 * hand-written, `--from-connector`, `--from-openapi`.
 *
 * `resolves` is the one thing the guarded fields do not share, and they differ because the
 * EMITTERS do. Three dispositions, named by `SpliceInterpolation` above:
 *
 *   - `undefined` — nothing rewrites anything in the field, so every `${` it carries is live and
 *     all of them are refused. `serviceLabel`, `tools[].name`, `env[].prefix`, `env[].suffix`.
 *   - a `RegExp` — the shape an emitter resolves, stripped before the residue is scanned, so
 *     every OTHER `${` is refused. `fetchHelper.base` and `RESOLVED_ENV_REF`, because `${env.X}`
 *     there is a documented feature: it is what 7 of the 24 fixtures write, three of them the
 *     byte-locked datadog, grafana and sentry, so banning `${` outright would have failed the
 *     since-retired `diff:golden` on its first run, and its `reach --baseline` said the same of
 *     the specs the deriver reconstructed from the corpus. The residue left once the resolved
 *     shape is removed is exactly what survives into the emitted template literal.
 *   - `"path-template"` — the field is the path DSL and `parsePathTemplate` owns the question.
 *     `tools[].path`, and this is not a rare case: `${` appears in a `tools[].path` in 21 of the
 *     24 fixtures, against 7 for `fetchHelper.base` (measured 2026-08-09 over
 *     `fixtures/*.spec.json`). Every one of those is a placeholder the DSL consumes, and
 *     `assertNoUnparsedPlaceholders` already refuses every spelling it did not — which is why a
 *     second rule here would produce two rejections for one mistake.
 *
 * **An earlier version of this rule admitted `${` wherever it appeared**, on the grounds that an
 * unresolved one produces an UNDEFINED IDENTIFIER the generated package's own `tsc --noEmit`
 * reports. That is true of `${x}` and of nothing else. An interpolation whose expression is
 * self-contained — `${(() => { … })()}`, which names nothing outside itself — leaves no identifier
 * to be undefined: it compiles, lints and typechecks clean and then RUNS, in `base` on every
 * request and in `serviceLabel` on every non-2xx response. Loud-versus-silent was the wrong line
 * to draw the rule on, because it is a property of one payload rather than of the field.
 *
 * Measured across the 24 fixtures: no guarded field carries a backtick, a block-comment
 * terminator or a backslash — which this docstring cannot spell out literally, the hazard in
 * miniature.
 *
 * `emptyIsMeaningful` exists for one carrier pair. `wrapped()` (src/emit/server/env.ts)
 * substitutes `?? ""` for whichever of `prefix`/`suffix` is unset, so `""` and omitted emit
 * identical bytes — and `classifyPlainReturn` (src/derive/server/env.ts) reads both from the
 * template's cooked quasis unconditionally, which means `--from-connector` genuinely produces
 * `""` for the unused side. A `.min(1)` on those two would reject a spec this repository's own
 * deriver writes, and the since-retired `reach --baseline` is where that would have been found.
 */
export function rawSplicedString(
  field: string,
  sites: string,
  resolves: SpliceInterpolation,
  emptyIsMeaningful = false,
) {
  return (emptyIsMeaningful ? z.string() : z.string().min(1)).superRefine((v, ctx) => {
    const add: AddSpliceIssue = (message) => ctx.addIssue({ code: "custom", message });
    refuseTerminators(field, sites, v, add);

    if (resolves === "path-template") return;

    // Named for the claim it gates — an interpolation still live in the generated package —
    // rather than for the residue that reveals it.
    const hasLiveInterpolation = (resolves === undefined ? v : v.replaceAll(resolves, "")).includes(
      "${",
    );
    if (!hasLiveInterpolation) return;
    add(
      `"${field}" opens an interpolation (\${…}) that no emitter resolves. This field is ` +
        `spliced raw into generated source (${sites}), so the expression inside it is emitted ` +
        "as an expression and evaluated at runtime. A self-contained one names nothing " +
        "outside itself, so it compiles, lints and typechecks clean — nothing downstream " +
        "reports it. " +
        (resolves === undefined
          ? "This field takes no interpolation at all: no emitter rewrites a reference in it."
          : "The only interpolation this field takes is ${env.NAME}, which resolveEnvRefs " +
            "(src/emit/server/fetch-helper.ts) rewrites to an accessor call before emission."),
    );
  });
}
