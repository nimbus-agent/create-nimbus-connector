import { z } from "zod";

/**
 * Tool keys rejected with a targeted message rather than Zod's generic "unrecognized key".
 * Detected before Zod so the error explains the boundary and names the alternative.
 *
 * The message used to read "is not supported in Stage A (… a later Stage C task)". Stage C
 * happened, and it did not add `hitl` — the manifest's `hitlRequired` array is computed from
 * each tool's `effect` instead, deliberately: `hitlRequired` is a manifest-level capability
 * array in all 94 corpus connectors, never per-tool, so a per-tool key would have no shape to
 * emit into. The message now says what is true and what to write instead, and does not
 * promise a stage.
 */
const OUT_OF_SCOPE_TOOL_KEYS: Record<string, string> = {
  hitl: 'HITL is not declared per tool; use "effect": "write" | "delete", which is what the manifest\'s hitlRequired array is computed from',
};

/**
 * Every `local` field becomes an emitted identifier (a function name, a hoisted
 * const name), so it is held to the same rule as tool argument keys — a valid
 * JS identifier, not just a non-empty string.
 */
const IDENTIFIER_RE = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

/**
 * The words `IDENTIFIER_RE` matches that a declaration position will not take.
 *
 * `bindings: ["class"]` emitted `const class = process.env["ZZ_V"]?.trim();` — a PARSE error
 * against the generator's own output, which surfaces as `formatAll` failing in Biome rather
 * than as a named spec error. Same failure mode as `rows: "data-items"`, one field over, and
 * the regex above matched every reserved word there is.
 *
 * **Derived by generating, not written from memory.** The candidate universe was extracted from
 * two installed packages rather than typed out: every `createKeyword("…")` and
 * `createKeywordLike("…")` in `@babel/parser`'s lib, plus the `keyword`/`strict`/`strictBind`
 * tables in `@babel/helper-validator-identifier` — which is where `package`, `private`,
 * `protected`, `public`, `eval` and `arguments` come from, six words neither of the parser's own
 * keyword tables carries because strict mode, not the tokenizer, is what reserves them — plus
 * twenty TypeScript type-space spellings added as controls. Each was then put through the real
 * generator in each of the ten identifier positions the spec language has, for both targets, and
 * the emitted files were handed to the real Biome. A word is here if and only if Biome refused to
 * parse the result.
 *
 * **95 candidates, 48 of them here**, measured against @babel/parser 8.0.4 and
 * @babel/helper-validator-identifier 8.0.4 — the versions are stated because the count moves with
 * them, and a count with nothing to date it is what this repository's own rule forbids.
 * test/reserved-words.test.ts re-derives the answer on every run and asserts floors rather than
 * these numbers, so a version that adds a contextual keyword updates the rule instead of
 * failing it.
 *
 * The 48 below broke in NINE of the ten positions — every declaration position there is — and
 * the tenth (a tool argument key) is discussed at its own call site. The other 47 emitted clean
 * and are deliberately absent: `type`, `as`, `any`, `namespace`, `declare`, `readonly`,
 * `satisfies`, `keyof`, `infer`, `is`, `out`, `override`, `accessor`, `using`, `async`, `of`,
 * `from`, `get`, `set`, `global`, `module`, `require`, `assert`, `unique` and the rest are
 * contextual in TypeScript and are ordinary identifiers in a declaration. Refusing them would
 * reject specs that work, which is a real cost and not a safe default.
 *
 * `undefined`, `NaN` and `Infinity` are not here either — they parse. They are GLOBALS the
 * emitted code reads, which is `RESERVED_IDENTIFIERS`' business (src/validate.ts), not this
 * regex's.
 */
const RESERVED_WORDS: ReadonlySet<string> = new Set([
  "arguments",
  "await",
  "break",
  "case",
  "catch",
  "class",
  "const",
  "continue",
  "debugger",
  "default",
  "delete",
  "do",
  "else",
  "enum",
  "eval",
  "export",
  "extends",
  "false",
  "finally",
  "for",
  "function",
  "if",
  "implements",
  "import",
  "in",
  "instanceof",
  "interface",
  "let",
  "new",
  "null",
  "package",
  "private",
  "protected",
  "public",
  "return",
  "static",
  "super",
  "switch",
  "this",
  "throw",
  "true",
  "try",
  "typeof",
  "var",
  "void",
  "while",
  "with",
  "yield",
]);

/**
 * What every emitted identifier has to satisfy: the shape, and then the word.
 *
 * `regexMessage` is the only thing that varies. Tool argument keys said "argument name must be a
 * valid JS identifier" through a second copy of `IDENTIFIER_RE` written inline in `ToolSchema`,
 * and a second copy is how the reserved-word hole stayed open in that field after being closed
 * everywhere else. There is one rule now, and one place to change it.
 *
 * `hint` closes the message with what to do instead, which differs by field: an emitted
 * identifier is internal and can simply be renamed, while an argument key an author chose to
 * match an API's own parameter name has a wire spelling to preserve.
 */
const RENAME_HINT =
  "Rename it — an emitted identifier is internal to the generated package and appears nowhere " +
  "on the wire.";

/**
 * Whether a name is one of the words above — exported for the ONE caller that has to ask before
 * a spec exists.
 *
 * `src/openapi/operation.ts` builds argument names out of a document and refuses the bad ones
 * where the document names them, so `--from-openapi` reports the parameter the user wrote rather
 * than a path into an assembled spec they never saw. It cannot call `parseSpec` to find out — by
 * then the position is lost. A fourth private copy of the word list is exactly the mistake the
 * arg-key rule already made with the regex, so the list stays here and the question is exported.
 */
export function isReservedWord(name: string): boolean {
  return RESERVED_WORDS.has(name);
}

function identifierField(
  regexMessage = "must be a valid JS identifier",
  hint: string = RENAME_HINT,
) {
  return z
    .string()
    .regex(IDENTIFIER_RE, regexMessage)
    .superRefine((v, ctx) => {
      if (!RESERVED_WORDS.has(v)) return;
      ctx.addIssue({
        code: "custom",
        message:
          `${JSON.stringify(v)} is a JavaScript reserved word. Every identifier field is ` +
          "spliced into a declaration position in the generated source — `const <name> = …`, " +
          "`function <name>(…)`, `export function <name>(…)` — where a reserved word does not " +
          "parse, so the generator fails inside its own formatter instead of reporting a spec " +
          `error. ${hint}`,
      });
    });
}

/* ------------------------------------------------------------------------------------------ *
 * The path-template DSL: `${env.X}`, `${arg.X}`, `${arg.X|enc|num|bool|raw}`
 *
 * This is the PARSER, and it lives here — beside `resolveKeyedShape` and `needsExtractor` —
 * because `tool.path` is a field of the SPEC, so what its placeholders mean is the spec
 * language's question, not the emitter's. Three layers need the answer and none of them owns
 * it: `src/validate.ts` reads the segments to check that every `${arg.X}` names a declared
 * argument, `src/emit/server/path-template.ts` renders them, and `src/derive/server/body.ts`
 * reconstructs the default write body from the same set of path-referenced args the emitter
 * excluded.
 *
 * That deriver import is the reason this is a parser and not a copy. A private copy that
 * UNDER-parses leaves an arg in the default body set and emits a spurious explicit `body` that
 * is byte-identical to the correct output — invisible to the since-retired `diff:golden`, to the
 * round trip and to every other gate — while one that over-parses throws. Sharing removes the only
 * direction nothing can see.
 *
 * The boundary that makes that safe: `src/derive/` may share the spec language's **parser**,
 * never the emitter's **renderer**. `renderPath` stays in `src/emit/server/path-template.ts`,
 * because comparing rendered text against observed source would let a renderer bug agree with
 * itself and disappear.
 * ------------------------------------------------------------------------------------------ */

export type ArgMode = "raw" | "enc" | "num" | "bool";

export type PathSegment =
  | { kind: "literal"; text: string }
  | { kind: "env"; name: string }
  | { kind: "arg"; name: string; mode: ArgMode };

const MODES = new Set<string>(["raw", "enc", "num", "bool"]);
const PLACEHOLDER = /\$\{([a-z]+)\.(\w+)(?:\|([a-z]+))?\}/g;

/**
 * The two placeholder conventions a user is most likely to reach for by habit — OpenAPI's
 * `{id}` and Express's `/:id` — neither of which this generator interpolates.
 *
 * They are caught rather than passed through because passing them through is silent and
 * wrong: `"/items/{id}"` emits `vcGet("/items/{id}")`, which compiles, typechecks, passes
 * every gate, and requests a URL containing the literal characters `{id}`. Nothing fails
 * until the connector is pointed at a real API.
 *
 * The Express arm requires the colon to follow a slash. A bare `:name` would false-positive
 * on query values that legitimately contain one — sentry's fixture path carries
 * `?query=is:unresolved`, and `is:unresolved` is not a placeholder.
 */
const FOREIGN_PLACEHOLDER = /\{([A-Za-z_]\w*)\}|\/:([A-Za-z_]\w*)/;

/** One matched `${ns.name|mode}` placeholder, as the segment it denotes. */
function toPlaceholderSegment(
  whole: string,
  ns: string | undefined,
  name: string,
  mode: string | undefined,
): PathSegment {
  if (ns === "env") {
    if (mode !== undefined) throw new Error(`env placeholder "${whole}" cannot take a mode`);
    return { kind: "env", name };
  }
  if (ns !== "arg") {
    throw new Error(`Unknown placeholder namespace "${ns}" in "${whole}"`);
  }
  const m2 = mode ?? "raw";
  if (!MODES.has(m2)) throw new Error(`Unknown placeholder mode "${m2}" in "${whole}"`);
  return { kind: "arg", name, mode: m2 as ArgMode };
}

/**
 * Reject anything left in a literal segment that only *looks* like a placeholder: a `${`
 * this parser did not consume (wrong case, wrong shape), or one of the two foreign
 * conventions FOREIGN_PLACEHOLDER describes.
 */
function assertNoUnparsedPlaceholders(segments: readonly PathSegment[]): void {
  for (const seg of segments) {
    if (seg.kind !== "literal") continue;
    if (seg.text.includes("${")) {
      throw new Error(
        `Malformed placeholder in path template: ${JSON.stringify(seg.text)}. ` +
          "Expected ${env.NAME} or ${arg.NAME} with an optional |raw, |enc, |num or |bool mode; " +
          "namespace and mode must be lowercase.",
      );
    }
    const foreign = FOREIGN_PLACEHOLDER.exec(seg.text);
    if (foreign !== null) {
      throw new Error(
        `Path template uses ${foreign[0]}, which this generator does not interpolate: ` +
          `${JSON.stringify(seg.text)}. It would be emitted as a literal path segment, and ` +
          `the connector would request the characters "${foreign[0]}" instead of a value. ` +
          `Use \${arg.${foreign[1] ?? foreign[2]}|enc} instead.`,
      );
    }
  }
}

export function parsePathTemplate(tpl: string): PathSegment[] {
  const out: PathSegment[] = [];
  let last = 0;
  for (const m of tpl.matchAll(PLACEHOLDER)) {
    const [whole, ns, name, mode] = m;
    const at = m.index;
    if (at > last) out.push({ kind: "literal", text: tpl.slice(last, at) });
    out.push(toPlaceholderSegment(whole, ns, name!, mode));
    last = at + whole.length;
  }
  if (last < tpl.length) out.push({ kind: "literal", text: tpl.slice(last) });

  assertNoUnparsedPlaceholders(out);

  return out;
}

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
 * the failure class `FOREIGN_PLACEHOLDER` above exists for.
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
 * The one `${…}` shape an emitter RESOLVES, so that it stops being interpolation before it
 * reaches generated source.
 *
 * This mirrors `resolveEnvRefs` (src/emit/server/fetch-helper.ts) — the function that performs
 * the rewrite, and therefore the authority on which references are not live. `baseExpr` is the
 * exported entry point that runs it, and "accepts %j exactly when the emitter resolves every
 * interpolation in it" in test/spec.test.ts holds this rule against that function's real output
 * rather than against a second copy of this pattern, so a `resolveEnvRefs` that widens or narrows
 * fails there instead of quietly disagreeing with this file.
 *
 * Note what is NOT reused: `headerOption` (same file) tests an inline header value with an
 * ANCHORED `/^\$\{env\.\w+\}$/`, because a header value either is one reference or is a plain
 * string. A base is a template — `https://${env.siteHost}/api` is the shape every fixture that
 * uses one actually writes — so the question here is per-occurrence, "is every `${` in this
 * string one of these", not "is this string one of these".
 */
const RESOLVED_ENV_REF = /\$\{env\.(\w+)\}/g;

/**
 * The env-accessor names a base or inline-header template references, in occurrence order.
 *
 * Exported so `validateSpec` can ask *which* accessors a template names without restating the
 * pattern. `isEnvRefHeaderValue`'s docstring gives the reason at length: a second copy of this
 * pattern is how the mixed-header bug stayed open, and there are already two copies in the tree
 * (here and `resolveEnvRefs`, pinned against each other by "accepts %j exactly when the emitter
 * resolves every interpolation in it" in test/spec.test.ts). A third, in the validator, would be
 * the same mistake a layer down.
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
 * not restated beside it. That is what makes `FetchHelperSchema`'s refusal below and the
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
function rawSplicedString(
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
export const ArgSchema = z
  .strictObject({
    type: z.enum(["string", "number", "boolean"]),
    optional: z.boolean().default(false),
    default: z.union([z.string(), z.number(), z.boolean()]).optional(),
    /** Hoisted const name. Cosmetic; defaults to the arg's own key. */
    local: identifierField().optional(),
    min: z.number().optional(),
    max: z.number().optional(),
    int: z.boolean().default(false),
    /**
     * The closed set of values a `string` argument accepts, emitted as `z.enum([...])` in place
     * of `z.string()`. Order is the author's and is kept: it is the order the schema lists them
     * in. A `query` entry may translate each one through a `map` (`bitrise`'s build `status`,
     * sent as a number the API defines).
     */
    values: z.array(z.string().min(1, "an enum value cannot be empty")).min(1).optional(),
  })
  .refine((a) => a.values === undefined || a.type === "string", {
    message: '"values" is only valid on a "string" argument — it emits z.enum([...])',
  })
  .refine((a) => a.values === undefined || (a.min === undefined && a.max === undefined), {
    message: '"min"/"max" cannot combine with "values" — z.enum([...]) has no length bounds',
  })
  .refine((a) => a.values === undefined || new Set(a.values).size === a.values.length, {
    message: '"values" lists a value twice',
  })
  .refine(
    (a) =>
      a.values === undefined || a.default === undefined || a.values.includes(String(a.default)),
    {
      message:
        'a "default" must be one of "values" — z.enum([...]) would reject it, and the hoist ' +
        "would send a value the schema never accepts",
    },
  )
  .refine((a) => !(a.type === "boolean" && a.default !== undefined), {
    message: 'a boolean argument cannot declare "default" — the generated hoist ignores it',
  })
  .refine((a) => a.type !== "boolean" || (a.min === undefined && a.max === undefined), {
    message: '"min"/"max" are not valid on a boolean argument',
  })
  .refine((a) => a.type === "number" || !a.int, {
    message: '"int" is only valid on a number argument',
  })
  .refine((a) => a.default === undefined || a.optional, {
    message:
      'an argument declaring "default" must also declare "optional": true — a required ' +
      "argument's default can never be reached, since the schema demands a value",
  });

/**
 * One searchable field. A plain string is a top-level key; `path` reads a nested one via the
 * shared `nestedString`; `tags` selects one of the two shared tag helpers.
 *
 * The union is untagged because the required-key sets are disjoint — an entry is a string, or
 * has `path`, or has `tags`. A `"type"` discriminator was declined in review: it is paid on
 * every entry an author writes, and a future kind is either a new disjoint shape or an optional
 * key on an existing one.
 */
const PathEntrySchema = z.strictObject({
  path: z.array(z.string().min(1, "a path segment cannot be empty")),
});

const TagsEntrySchema = z.strictObject({
  /** "text" -> tagText (a string[] under `tags`); "objects" -> tagNamesFromObjects ({name}[]). */
  tags: z.enum(["text", "objects"]),
});

/**
 * The custom error is not decoration. Verified against zod 4.4.2: a failing untagged union
 * reports a single issue whose default message is "Invalid input" — it names neither what was
 * given nor what was expected. (It does *not* dump one failure per branch; that is zod 3
 * behaviour.) This message is the only thing that makes a malformed entry actionable.
 */
const FieldEntrySchema = z.union([z.string().min(1), PathEntrySchema, TagsEntrySchema], {
  error:
    'a field entry must be a key string, { "path": [...] } with two or more segments, or ' +
    '{ "tags": "text" | "objects" }',
});

export type FieldEntry = z.infer<typeof FieldEntrySchema>;

export function isPathEntry(e: FieldEntry): e is z.infer<typeof PathEntrySchema> {
  return typeof e === "object" && "path" in e;
}

function isTagsEntry(e: FieldEntry): e is z.infer<typeof TagsEntrySchema> {
  return typeof e === "object" && "tags" in e;
}

/**
 * The fieldsFromKeys-compatible shape for a filter's entries, or undefined when at least one
 * entry needs the bespoke `fieldsOf` extractor instead — a `path` entry, a `{"tags":"objects"}`
 * entry, or a `{"tags":...}` entry anywhere but last.
 *
 * `fieldsFromKeys` appends `tagText(row)` *after* the keyed fields when `opts.tags` is set, so
 * a trailing `{ tags: "text" }` is byte-identical to legacy `tags: true` and converges onto
 * this shape — an author who prefers the newer spelling does not silently lose a byte-match.
 * Trailing is load-bearing: that helper can only append, so a tag entry in any other position
 * changes field order and cannot converge. `{ tags: "objects" }` has no equivalent —
 * fieldsFromKeys hardcodes tagText.
 *
 * This is the single source of truth for "does this filter take the extractor branch": the
 * schema's own superRefine (below), `validateSpec`'s at-most-one-extractor rule, and the
 * emitter's `keyedShape` all derive from it rather than restating the rule.
 */
export function resolveKeyedShape(
  fields: readonly FieldEntry[],
): { keys: readonly string[]; trailingTagText: boolean } | undefined {
  const last = fields.at(-1);
  const trailingTagText = last !== undefined && isTagsEntry(last) && last.tags === "text";
  const body = trailingTagText ? fields.slice(0, -1) : fields;
  if (!body.every((e): e is string => typeof e === "string")) return undefined;
  return { keys: body, trailingTagText };
}

/**
 * Whether a filter's fields require the bespoke `fieldsOf` extractor rather than
 * `fieldsFromKeys`. `fields` omitted is the throwing-stub branch, not the extractor — this is
 * `false` for it.
 */
export function needsExtractor(filter: { fields?: readonly FieldEntry[] }): boolean {
  return filter.fields !== undefined && resolveKeyedShape(filter.fields) === undefined;
}

/**
 * The per-connector search filter. `fields` omitted means the emitter cannot express the
 * extraction and emits a throwing stub instead — of the 40 corpus filter files that hand-write
 * an extractor, 26 can be expressed with these entry kinds and 14 cannot, the latter needing a
 * join over a non-`tags` array, a numeric coercion, an alternate tag shape, or a conditional
 * search. Defining a local helper does NOT by itself put a file out of reach: a helper that
 * walks a nested path is exactly a `path` entry, which is why an earlier count said 9. See
 * ROADMAP's "Measuring reach" for the method.
 */
export const SearchFilterSchema = z
  .strictObject({
    export: identifierField(),
    fields: z.array(FieldEntrySchema).min(1, "a filter must name at least one field").optional(),
    tags: z.boolean().default(false),
  })
  .superRefine((f, ctx) => {
    if (f.fields === undefined) return;

    for (const [i, e] of f.fields.entries()) {
      // A one-segment path and a plain key emit identical output. Accepting both spellings for
      // one emission is an ambiguity, and normalising it silently would hide a likely typo.
      if (isPathEntry(e) && e.path.length < 2) {
        const only = e.path[0];
        ctx.addIssue({
          code: "custom",
          path: ["fields", i, "path"],
          message:
            `"path": ${JSON.stringify(e.path)} has fewer than two segments. A single-segment ` +
            `path emits the same call as the plain key ${JSON.stringify(only ?? "")} — write ` +
            "the plain string form instead.",
        });
      }
    }

    // A precedence rule here would be invisible in the emitted file, so both spellings at once
    // is an error rather than one winning.
    if (f.tags && f.fields.some(isTagsEntry)) {
      ctx.addIssue({
        code: "custom",
        path: ["tags"],
        message:
          'a filter sets legacy "tags": true and also lists a { "tags": ... } entry in ' +
          '"fields". Use one: the entry form if you need "objects", otherwise "tags": true.',
      });
    }

    // extractorFilter (src/emit/search-filter.ts) reads only "fields" — it never consults
    // "tags" — so a legacy "tags": true on a filter that takes the extractor branch is
    // silently dropped: the connector compiles and passes every gate while failing to match
    // on tags. The .some(isTagsEntry) case above already rejects the overlapping case (a tags
    // entry anywhere alongside "tags": true), so this only needs to catch the entry-free
    // cause — a "path" entry forcing the extractor branch with no { "tags": ... } in sight.
    if (f.tags && !f.fields.some(isTagsEntry) && needsExtractor(f)) {
      ctx.addIssue({
        code: "custom",
        path: ["tags"],
        message:
          'a filter sets legacy "tags": true, but its "fields" need a bespoke extractor (a ' +
          '"path" entry forces this) — the extractor never reads "tags", so it would be ' +
          'silently dropped. Add { "tags": "text" } as the last entry in "fields" instead.',
      });
    }
  });

/**
 * Whether a query entry's value can genuinely be `undefined` at the point
 * `renderQueryLines` (src/emit/server/query.ts) reads it — i.e. whether `omitWhen`'s guard
 * has anything to omit. Requires all three: `"optional": true` (a required arg's value
 * always exists by the time the handler runs), no `"default"` (the hoist emits
 * `p.x ?? <default>`, never `undefined`), and not type `"boolean"` (`isHoisted` in
 * `src/emit/server/args.ts` hoists every boolean regardless of `default`, and
 * `renderHoists` emits `p.x === true ? "true" : "false"`, also never `undefined`).
 *
 * One predicate governs both directions of "does `omitWhen` make sense on this entry", so
 * they cannot independently drift: `omitWhen` SET on an arg this returns `false` for is a
 * dead guard (can never omit); `omitWhen` ABSENT on an arg this returns `true` for is a
 * missing guard — `searchParams.set` receives a value that can be `undefined`, which is
 * `TS2345` for a string arg (the wrapped-in-`String()` cases compile, but send the literal
 * query value `"undefined"` on the wire, since `String(undefined) === "undefined"`).
 *
 * **Exported for a third consumer**, on the same reasoning `parsePathTemplate` and
 * `resolveKeyedShape` are: `src/openapi/operation.ts` decides whether a query parameter it maps
 * gets an `omitWhen`, and it must reach exactly this answer or emit a spec these very refines
 * reject. A private copy there would be a restatement that can drift, and the direction that
 * drifts silently is the one where the copy is too permissive.
 *
 * The parameter is structural rather than `z.infer<typeof ArgSchema>` so a caller holding a
 * partially-built argument can ask. `optional` is compared to `true` rather than used for its
 * truthiness, which is identical for the schema's own output (where `.default(false)` makes it a
 * boolean) and correct for a caller whose field is absent.
 */
export function canOmitQueryValue(arg: {
  readonly optional?: boolean;
  readonly default?: string | number | boolean;
  readonly type: "string" | "number" | "boolean";
}): boolean {
  return arg.optional === true && arg.default === undefined && arg.type !== "boolean";
}

/**
 * One query-string parameter. `name` is the key as the API spells it and is deliberately not
 * an identifier check — `page[size]` is a real corpus key.
 *
 * `omitWhen` is an enum rather than a boolean because the guard it selects is one of two
 * specific predicates, not a yes/no: `"absent"` tests only `!== undefined` (circleci's
 * `pageToken`, github-actions's `branch`/`event`/`status`, github's `page`), `"empty"` adds
 * `&& !== ""` (discord/google-meet/google-photos's `after`/`pageToken`/`filter`). Both are
 * genuine author variance in the corpus — three connectors each way — not one canonical form
 * with an optional second clause, so a guarded entry must say which predicate it means; there
 * is no default between them. `omitWhen` itself stays optional — undefined means the entry is
 * set unconditionally, which is the third real shape (`limit`).
 */
export const QueryParamSchema = z.strictObject({
  name: z.string().min(1),
  arg: z.string().min(1),
  omitWhen: z.enum(["absent", "empty"]).optional(),
  /**
   * Translates the argument's value before it is sent: each of the argument's `values` to what
   * the API expects in its place. Emitted as a lookup on an object literal,
   * `String({ "not-finished": 0, … }[p.status])`, so it declares no name. Its keys must be
   * exactly the argument's `values` — a missing key sends `"undefined"`, an extra one is dead.
   */
  map: z.record(z.string(), z.union([z.string(), z.number()])).optional(),
});

export type QueryParam = z.infer<typeof QueryParamSchema>;

/**
 * One rung of a conditional-endpoint ladder: the path to use when `absent` names an argument
 * that is `undefined`.
 *
 * `absent` reuses the word `QueryParamSchema.omitWhen` already uses for the identical test. A
 * second spelling for "this argument was not supplied" is the drift this repo removes.
 *
 * Deliberately NOT a general condition object. Every one of the twelve corpus connectors that
 * branches on an optional argument tests `=== undefined` and nothing else, and the single
 * compound guard (`semgrep`) means something a ladder cannot say — see docs/ROADMAP.md.
 */
export const PathWhenSchema = z.strictObject({
  absent: z.string().min(1),
  /**
   * Note the missing fourth argument, and that it is deliberate. `tools[].path` passes
   * `emptyIsMeaningful = true` because an empty `path` is already rejected by the checks that
   * read it, so adding a `.min(1)` there would move where an existing rejection comes from. No
   * such downstream check exists for a guard's path: `{ "absent": "x", "path": "" }` would emit a
   * guard returning the base URL alone. Defaulting to `false` gives it the `.min(1)`.
   */
  path: rawSplicedString(
    "tools[].pathWhen[].path",
    "the fetch helper's path argument template literal",
    "path-template",
  ),
  /**
   * This guard's own query string, with the same rules as the tool's `query`. The tool's `query`
   * belongs to the fallthrough `path` alone and is never added to a guard: `bitrise_list` sends
   * `status` to the builds endpoint and not to `/me/apps`, and a shared query would send it to
   * both. GET tools only — a write's default body excludes query args, and which ones would then
   * depend on the branch taken.
   */
  query: z
    .array(QueryParamSchema)
    .min(1, "a guard's query must declare at least one parameter")
    .optional(),
});

export type PathWhen = z.infer<typeof PathWhenSchema>;

/**
 * A `"custom"` issue as the query checks below raise it: where it points, and what it says.
 * Those checks are module-level functions rather than blocks inside the superRefine, so they
 * take a sink instead of zod's refinement context — the `code: "custom"` is supplied by the
 * single call site that owns the context, and nothing else here names a zod issue type.
 */
type QueryIssue = { path: (string | number)[]; message: string };
type AddQueryIssue = (issue: QueryIssue) => void;

/**
 * Which array a query-shaped entry sits in, for the messages: a REST tool's `query`, or a `cli`
 * tool's `flags`, which takes the same entries — `name` is then the flag — under the same rules.
 */
type QueryField = "query" | "flags";

/**
 * The structural rejections for `pathWhen`, checked ahead of the per-guard loop in the
 * tool `superRefine`: a tool that may not carry `pathWhen` at all should not ALSO be
 * told its individual guards are malformed — the guards are meaningless in a shape that
 * cannot have them, so the caller skips the loop entirely once this returns `true`. Same
 * one-mistake-one-rejection convention the duplicate/self-reference checks follow.
 *
 * Lifted out of `superRefine` to bring that refinement back under the
 * cognitive-complexity gate (Sonar `S3776`). Typed structurally rather than against the
 * inferred zod output so it does not have to name a type zod builds; every field it
 * reads is listed.
 */
function checkPathWhenShape(t: { pathWhen?: unknown; impl: string }, add: AddQueryIssue): boolean {
  if (t.pathWhen === undefined) return false;
  let invalid = false;
  if (t.impl === "stub" || t.impl === "search") {
    invalid = true;
    add({
      path: ["pathWhen"],
      message:
        t.impl === "stub"
          ? '"pathWhen" is not valid on a "stub" tool — a stub issues no request to select a path for'
          : '"pathWhen" is not valid on a "search" tool — its path is the endpoint its rows come from',
    });
  }
  return invalid;
}

/**
 * renderPath (src/emit/server/path-template.ts) threads the query branch's prefix
 * (the fetch helper's base) straight into the template with no separator — it never
 * applies the leading-slash normalization renderFetchHelper's own `pathPart` guard
 * applies (src/emit/server/fetch-helper.ts). A path that already starts with "/" joins
 * cleanly; a path that does not silently fuses onto the base with nothing between them
 * (`https://x.testitems` instead of `https://x.test/items`) and the malformed URL is
 * only visible once the connector makes a request. Rejecting here, rather than teaching
 * renderPath the same normalization, keeps that guard in the one place
 * (fetch-helper.ts) that owns it.
 *
 * Guarded on t.path !== undefined: a "stub" tool has no "path" by construction (the
 * impl/path pairing refine above), and this check evaluated `""` as that stub's path
 * would fire alongside the "stub" + "query" rejection a few refines up — two issues for
 * one mistake, with the correct one buried under noise. The stub case is already
 * rejected there; this check has nothing to add for it.
 */
function checkQueryPathPrefix(name: string, path: string | undefined, add: AddQueryIssue): void {
  if (path !== undefined && !path.startsWith("/")) {
    add({
      path: ["path"],
      message:
        `tool ${JSON.stringify(name)} declares "query", so "path" must begin with "/" ` +
        `— got ${JSON.stringify(path)}`,
    });
  }
}

/** Which of canOmitQueryValue's three clauses an arg fails, phrased for the message below. */
function omitWhenViolations(arg: z.infer<typeof ArgSchema>): string[] {
  const violations: string[] = [];
  if (!arg.optional) violations.push('is not declared "optional": true');
  if (arg.default !== undefined) violations.push('declares a "default"');
  if (arg.type === "boolean") violations.push('is type "boolean"');
  return violations;
}

/**
 * The rules that read one query entry against the arg it names. `at` is where the entry sits —
 * `["query", i]` for the tool's own query, `["pathWhen", g, "query", i]` for a guard's — so one
 * set of rules serves both and every issue points at the entry it is about.
 */
function checkQueryEntryArg(
  q: QueryParam,
  arg: z.infer<typeof ArgSchema>,
  at: readonly (string | number)[],
  add: AddQueryIssue,
  field: QueryField = "query",
): void {
  checkQueryMap(q, arg, at, add, field);
  // Comparing a number or boolean to "" is TS2367 in the generated package, and passing
  // that comparison's operand to `set` is TS2345 — compiled to confirm, not assumed. The same
  // TS2367 holds for an enum whose `values` do not include "": the comparison has no overlap.
  if (q.omitWhen === "empty" && (arg.type !== "string" || arg.values !== undefined)) {
    add({
      path: [...at, "omitWhen"],
      message:
        `"${field}" entry ${JSON.stringify(q.name)} sets omitWhen: "empty", but arg ` +
        (arg.values === undefined
          ? `${JSON.stringify(q.arg)} declares type ${JSON.stringify(arg.type)} — comparing ` +
            `a ${arg.type} to "" does not typecheck`
          : `${JSON.stringify(q.arg)} declares "values", none of which is "" — the comparison ` +
            'does not typecheck. Use omitWhen: "absent"'),
    });
  }

  // omitWhen's guard only omits anything if the value it tests can genuinely be
  // undefined — canOmitQueryValue's exact predicate. Both directions of that question
  // are checked here, off the one predicate, so they cannot drift apart: no corpus
  // connector combines omitWhen with a dead guard (github writes
  // `String(parsed.perPage ?? 30)` unconditionally and guards `page`, which is optional
  // with no default and type number).
  if (q.omitWhen === undefined) {
    // A value that CAN be undefined and has no guard reaches searchParams.set
    // unconditionally: TS2345 for a string arg (set(key, value) rejects `string |
    // undefined`), and a literal "?<name>=undefined" on the wire for anything else,
    // since the non-string branch wraps in String(...) and String(undefined) ===
    // "undefined". Neither is visible to a spec author until the generated package is
    // built or the request is inspected — this rejection is what makes it visible here.
    if (canOmitQueryValue(arg)) {
      add({
        path: [...at, "omitWhen"],
        message:
          `"${field}" entry ${JSON.stringify(q.name)} names arg ${JSON.stringify(q.arg)}, ` +
          'which can be undefined ("optional": true, no "default", not type "boolean") ' +
          'but declares no "omitWhen" — set "omitWhen" to "absent" or "empty", or the ' +
          'parameter is sent as an unconditional (and possibly literal-"undefined") value',
      });
    }
  } else if (!canOmitQueryValue(arg)) {
    const violations = omitWhenViolations(arg).join(" and ");
    add({
      path: [...at, "omitWhen"],
      message:
        `"${field}" entry ${JSON.stringify(q.name)} sets omitWhen, but arg ` +
        `${JSON.stringify(q.arg)} ${violations} — its value can never be ` +
        "undefined, so the guard can never omit the parameter",
    });
  }
}

/**
 * A `map` translates exactly the argument's `values`: a key the argument cannot take is dead, and
 * a value with no key would index the literal to `undefined` and send `"undefined"` — which
 * compiles, since the lookup's type is the literal's.
 */
function checkQueryMap(
  q: QueryParam,
  arg: z.infer<typeof ArgSchema>,
  at: readonly (string | number)[],
  add: AddQueryIssue,
  field: QueryField = "query",
): void {
  if (q.map === undefined) return;
  if (arg.values === undefined) {
    add({
      path: [...at, "map"],
      message:
        `"${field}" entry ${JSON.stringify(q.name)} declares "map", but arg ${JSON.stringify(q.arg)} ` +
        'declares no "values" — a map translates a closed set, so the arg must declare it',
    });
    return;
  }
  const keys = Object.keys(q.map);
  const missing = arg.values.filter((v) => !Object.hasOwn(q.map!, v));
  const extra = keys.filter((k) => !arg.values!.includes(k));
  if (missing.length === 0 && extra.length === 0) return;
  const parts = [
    ...(missing.length === 0
      ? []
      : [`has no key for ${missing.map((v) => JSON.stringify(v)).join(", ")}`]),
    ...(extra.length === 0
      ? []
      : [`has keys the arg cannot take: ${extra.map((k) => JSON.stringify(k)).join(", ")}`]),
  ];
  add({
    path: [...at, "map"],
    message:
      `"${field}" entry ${JSON.stringify(q.name)}'s "map" ${parts.join(" and ")} — its keys must be ` +
      `exactly arg ${JSON.stringify(q.arg)}'s "values"`,
  });
}

/**
 * Every rule a `query` array is held to, wherever it sits. `at` is the array's own location;
 * `absent` is set for a guard's query, whose own tested argument is `undefined` in that branch by
 * construction and so cannot be sent.
 */
function checkQueryEntries(
  query: readonly QueryParam[],
  args: Readonly<Record<string, z.infer<typeof ArgSchema>>>,
  at: readonly (string | number)[],
  add: AddQueryIssue,
  absent?: string,
  field: QueryField = "query",
): void {
  const seen = new Set<string>();
  for (const [i, q] of query.entries()) {
    // `q.arg in args` reaches inherited properties (`"toString"` would pass with an empty
    // `args: {}`), and the renderer would then emit a reference to `Object.prototype`'s
    // method instead of failing loudly. `Object.hasOwn` checks only args's own keys.
    const declared = Object.hasOwn(args, q.arg);
    if (!declared) {
      add({
        path: [...at, i, "arg"],
        message: `"${field}" entry ${JSON.stringify(q.name)} names arg ${JSON.stringify(q.arg)}, which the tool does not declare`,
      });
    }
    if (seen.has(q.name)) {
      add({
        path: [...at, i, "name"],
        message: `"${field}" declares ${JSON.stringify(q.name)} twice — the second would silently win`,
      });
    }
    seen.add(q.name);
    if (q.arg === absent) {
      add({
        path: [...at, i, "arg"],
        message:
          `"${field}" entry ${JSON.stringify(q.name)} sends ${JSON.stringify(q.arg)}, the arg this ` +
          "guard tests for absence — it is undefined on every request this guard makes",
      });
      continue;
    }

    // The checks in checkQueryEntryArg are skipped when the arg itself is undeclared — the
    // "does not declare" issue above already covers that case, and `arg.type`/`arg.default`
    // would have nothing real to report on.
    if (!declared) continue;
    checkQueryEntryArg(q, args[q.arg]!, [...at, i], add, field);
  }
}

/**
 * A guard's own `query`: the rules the tool's `query` is held to, plus the two its `path` must
 * meet for any query (no `"?"`, a leading `"/"`), and GET only.
 */
function checkGuardQuery(
  t: { method: string; args: Readonly<Record<string, z.infer<typeof ArgSchema>>> },
  g: PathWhen,
  i: number,
  add: AddQueryIssue,
): void {
  if (g.query === undefined) return;
  if (t.method !== "GET") {
    add({
      path: ["pathWhen", i, "query"],
      message:
        'a "pathWhen" guard may declare "query" only on a GET tool — a write\'s default body ' +
        "leaves out its query args, and which ones would then depend on the branch taken",
    });
    return;
  }
  if (g.path.includes("?")) {
    add({
      path: ["pathWhen", i, "path"],
      message:
        `"pathWhen" guard ${String(i)} declares "query" and a "?" inside its "path" — both write ` +
        'the query string; move the whole query string into its "query"',
    });
  }
  if (!g.path.startsWith("/")) {
    add({
      path: ["pathWhen", i, "path"],
      message:
        `"pathWhen" guard ${String(i)} declares "query", so its "path" must begin with "/" ` +
        `— got ${JSON.stringify(g.path)}`,
    });
  }
  checkQueryEntries(g.query, t.args, ["pathWhen", i, "query"], add, g.absent);
}

/** The four per-tool write-safety field names; `writeScope` is the connector's. */
export const WRITE_SAFETY_TOOL_FIELDS = [
  "mutates",
  "recoverable",
  "scopeTarget",
  "preState",
] as const;

/**
 * What a spec draft cannot state about a write, as the placeholders it carries: `--from-openapi`
 * (an OpenAPI document never says) and `--from-connector` on a standalone package (which never
 * emits them) both print these.
 *
 * **Every one of these fails `parseSpec`, and that is the point.** Neither source says what a
 * request mutates, whether it can be undone, or which scope it touches, so the author has to say.
 * A placeholder that PARSED would let a draft be generated and shipped with a made-up mutation
 * id; these cannot. `mutates` fails its dotted-id pattern, `recoverable` is a string where a
 * boolean is required, `scopeTarget.kind` is in no `writeScope.kinds`, `scopeTarget.arg` is no
 * declared arg, and the `writeScope` kind fails the kind pattern.
 * `test/openapi/spec.test.ts` pins each of those by parsing the printed spec with its `effect`
 * set, so a loosened schema field cannot quietly make a placeholder valid.
 *
 * `preState` is present on every one, including a write the author will mark `recoverable: true`,
 * which refuses it — so the note says to delete it then. Omitting it instead would let an author
 * who sets `recoverable: false` get a different error than the one naming the missing read.
 */
export const WRITE_SAFETY_PLACEHOLDER = {
  mutates: "TODO: name the mutation as <kind>.<verb>, e.g. item.create",
  recoverable: "TODO: true if the change can be undone, false if not",
  scopeKind: "TODO: a kind listed in writeScope.kinds",
  scopeArg: "TODO: the string argument that names the scope this write touches",
  preStatePath: "TODO: a GET path that reads the state this write changes",
  writeScopeKind: "TODO: name the kind of thing this connector writes, e.g. item",
} as const;

/** `item.create`: a kind, a dot, a verb — the gateway's mutation-id shape. */
const MUTATION_ID = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
/** A scope kind is one bare lowercase word-ish segment: `item`, `calendar_event`. */
const SCOPE_KIND = /^[a-z][a-z0-9_]*$/;
const SCOPE_KIND_MESSAGE =
  "a scope kind must start with a lowercase letter and use only a-z, 0-9 and _";

/** One tool as {@link checkWriteSafety} reads it. */
type WriteSafetyTool = {
  name: string;
  effect: "read" | "write" | "delete";
  args: Record<string, { type: string; optional?: boolean; default?: unknown }>;
  mutates?: string;
  recoverable?: boolean;
  scopeTarget?: { kind: string; arg: string };
  preState?: { path?: string; command?: string[] };
};

type AddWriteSafetyIssue = (path: (string | number)[], message: string) => void;

/**
 * The write-safety rules for ONE tool. A write tool (`effect` other than "read") declares what it
 * mutates, whether that is recoverable, and which argument names the scope it touches; a read
 * tool declares none of it. Both directions are enforced because a field a tool cannot use is one
 * an author will set and then believe — the same stance the `rows`/`maxLimit` check takes.
 *
 * The cross-tool half (kind membership in `writeScope`) lives on the connector schema, which is
 * the only place that sees both. The checks run in this order, each phase a step below.
 */
function checkWriteSafety(t: WriteSafetyTool, ctx: z.RefinementCtx): void {
  const add: AddWriteSafetyIssue = (path, message) =>
    ctx.addIssue({ code: "custom", path, message });

  if (t.effect === "read") {
    refuseWriteFieldsOnRead(t, add);
    return;
  }
  requireWriteFields(t, add);
  checkPreStateAgainstRecoverable(t, add);
  if (t.scopeTarget !== undefined) checkScopeTargetArg(t, t.scopeTarget.arg, add);
  if (t.preState?.path !== undefined && !t.preState.path.startsWith("/")) {
    add(["preState", "path"], '"preState.path" must start with "/"');
  }
}

/** A read tool mutates nothing, so it may carry none of the write-safety fields. */
function refuseWriteFieldsOnRead(t: WriteSafetyTool, add: AddWriteSafetyIssue): void {
  for (const field of WRITE_SAFETY_TOOL_FIELDS) {
    if (t[field] !== undefined) {
      add(
        [field],
        `"${field}" is only valid on a tool with "effect" "write" or "delete" — "${t.name}" ` +
          'is "read", so it mutates nothing for the field to describe',
      );
    }
  }
}

/** A write tool must declare its mutation id, its recoverability and its scope. */
function requireWriteFields(t: WriteSafetyTool, add: AddWriteSafetyIssue): void {
  for (const field of ["mutates", "recoverable", "scopeTarget"] as const) {
    if (t[field] === undefined) {
      add(
        [field],
        `"${field}" is required on a tool with "effect" "${t.effect}" — every write registers ` +
          "through a consent registrar that needs a mutation id, recoverability and a scope",
      );
    }
  }
}

/** `preState` is required exactly when the write is not recoverable. */
function checkPreStateAgainstRecoverable(t: WriteSafetyTool, add: AddWriteSafetyIssue): void {
  if (t.recoverable === false && t.preState === undefined) {
    add(
      ["preState"],
      '"preState" is required when "recoverable" is false — an unrecoverable write must say ' +
        "how its prior state is read",
    );
  }
  if (t.recoverable === true && t.preState !== undefined) {
    add(
      ["preState"],
      '"preState" is not valid when "recoverable" is true — a recoverable write needs no ' +
        "before-state read",
    );
  }
}

/**
 * `scopeTarget.arg` must be a declared string arg the caller cannot omit: required, or optional
 * with a default.
 */
function checkScopeTargetArg(t: WriteSafetyTool, arg: string, add: AddWriteSafetyIssue): void {
  const declared = Object.hasOwn(t.args, arg) ? t.args[arg] : undefined;
  if (declared === undefined) {
    add(
      ["scopeTarget", "arg"],
      `"scopeTarget.arg" ${JSON.stringify(arg)} is not a declared arg of "${t.name}"`,
    );
  } else if (declared.type !== "string") {
    add(
      ["scopeTarget", "arg"],
      `"scopeTarget.arg" ${JSON.stringify(arg)} must be a "string" arg, not ` +
        `"${declared.type}" — it names the scope the write touches`,
    );
  } else if (declared.optional === true && declared.default === undefined) {
    add(
      ["scopeTarget", "arg"],
      `"scopeTarget.arg" ${JSON.stringify(arg)} is optional with no default, so a ` +
        "caller could omit the very argument the scope check judges — make it required, or give " +
        "it a string default",
    );
  }
}

/**
 * One element of a `cli` tool's `command` (or a `cli` preState's): a literal argv word, or exactly
 * `${arg.X}` — the whole element, never part of one — which passes that argument as its own argv
 * word. The emitter writes a literal through `JSON.stringify` and a reference as a parameter
 * read, so neither reaches the generated source raw; the shape is held here because a partial
 * reference (`--name=${arg.x}`) would otherwise be a literal containing `${`, sent verbatim.
 */
const CLI_ARG_REF = /^\$\{arg\.([A-Za-z_$][A-Za-z0-9_$]*)\}$/;

/** The arg a command element references, or undefined for a literal word. */
export function cliArgRef(element: string): string | undefined {
  return CLI_ARG_REF.exec(element)?.[1];
}

const CliCommandSchema = z.array(z.string().min(1, "a command element cannot be empty")).min(1);

/** The tool fields a `cli` tool may not carry, each because it describes an HTTP request. */
const NON_CLI_TOOL_FIELDS = ["path", "query", "pathWhen", "body", "rows", "filter"] as const;

/**
 * The rules a `cli` tool is held to that a REST tool is not, and the converse: `command` and
 * `flags` belong to `cli` alone.
 */
type CliCheckedTool = {
  name: string;
  impl: string;
  method: string;
  command?: string[];
  flags?: QueryParam[];
  preState?: { path?: string; command?: string[] };
  scopeTarget?: { kind: string; arg: string };
  args: Readonly<Record<string, z.infer<typeof ArgSchema>>>;
} & Partial<Record<(typeof NON_CLI_TOOL_FIELDS)[number], unknown>>;

/** What a tool that is NOT `cli` may not carry: the fields that belong to `cli` alone. */
function checkNonCliTool(t: CliCheckedTool, add: AddQueryIssue): void {
  for (const field of ["command", "flags"] as const) {
    if (t[field] !== undefined) {
      add({ path: [field], message: `"${field}" is only valid on a tool with "impl": "cli"` });
    }
  }
  if (t.preState?.command !== undefined) {
    add({
      path: ["preState", "command"],
      message: '"preState.command" is only valid on a "cli" tool — this tool reads through "path"',
    });
  }
}

function checkCliTool(t: CliCheckedTool, add: AddQueryIssue): void {
  if (t.impl !== "cli") {
    checkNonCliTool(t, add);
    return;
  }
  for (const field of NON_CLI_TOOL_FIELDS) {
    if (t[field] !== undefined) {
      add({
        path: [field],
        message: `"${field}" describes an HTTP request, and a "cli" tool runs a command instead`,
      });
    }
  }
  if (t.method !== "GET") {
    add({
      path: ["method"],
      message:
        '"method" describes an HTTP request — a "cli" tool declares what it does through "effect"',
    });
  }
  if (t.command === undefined) {
    add({ path: ["command"], message: 'a "cli" tool must declare "command"' });
  } else {
    checkCommand(t.command, t.args, ["command"], add);
  }
  checkCliPreState(t, add);
  for (const [name, arg] of Object.entries(t.args)) checkCliArg(name, arg, add);
  if (t.scopeTarget !== undefined) checkCliScope(t, t.scopeTarget.arg, add);
  if (t.flags !== undefined) checkCliFlags(t.flags, t.args, add);
}

/** Every flag must be an option, and no mapped value may read as one either. */
function checkCliFlags(
  flags: QueryParam[],
  args: CliCheckedTool["args"],
  add: AddQueryIssue,
): void {
  checkQueryEntries(flags, args, ["flags"], add, undefined, "flags");
  for (const [i, f] of flags.entries()) {
    if (!f.name.startsWith("-")) {
      add({
        path: ["flags", i, "name"],
        message: `flag ${JSON.stringify(f.name)} must begin with "-" — it is passed as an option`,
      });
    }
    for (const v of Object.values(f.map ?? {})) {
      // The argv form, `String(v)`, for a number too: `-1` is as much an option as `"-x"`.
      if (String(v).startsWith("-")) {
        add({
          path: ["flags", i, "map"],
          message:
            `flag ${JSON.stringify(f.name)}'s "map" sends ${JSON.stringify(v)}, which begins ` +
            'with "-" and would be read as an option rather than as the value',
        });
      }
    }
  }
}

/** A `cli` tool's before-state is a command, never a path. */
function checkCliPreState(t: CliCheckedTool, add: AddQueryIssue): void {
  if (t.preState?.path !== undefined) {
    add({
      path: ["preState", "path"],
      message: 'a "cli" tool reads its before-state with "preState.command", not "path"',
    });
  } else if (t.preState?.command !== undefined) {
    checkCommand(t.preState.command, t.args, ["preState", "command"], add);
  }
}

/**
 * A `cli` write's scope target must be the value its command line acts on. The consent registrar
 * approves `scopeTarget.arg`; a command that never receives it acts on whatever the CLI is
 * configured for, so the approved scope and the changed resource can differ. The arg reaches the
 * argv as a whole `${arg.X}` word of `command`, or as a flag sent unconditionally, and — when the
 * write reads a before-state — as a word of `preState.command` too, which has no flags.
 */
function checkCliScope(
  t: { command?: string[]; flags?: QueryParam[]; preState?: { command?: string[] } },
  arg: string,
  add: AddQueryIssue,
): void {
  const names = (words: readonly string[] | undefined): boolean =>
    (words ?? []).some((w) => cliArgRef(w) === arg);
  const sent = names(t.command) || (t.flags ?? []).some((f) => f.arg === arg && !f.omitWhen);
  // A map sends a different value from the one `scopeTargetOf` approves.
  for (const [i, f] of (t.flags ?? []).entries()) {
    if (f.arg === arg && f.map !== undefined) {
      add({
        path: ["flags", i, "map"],
        message:
          `flag ${JSON.stringify(f.name)} maps "scopeTarget.arg" ${JSON.stringify(arg)}, so the ` +
          "command would act on a different value from the one the consent check approved",
      });
    }
  }
  if (!sent) {
    add({
      path: ["scopeTarget", "arg"],
      message:
        `"scopeTarget.arg" ${JSON.stringify(arg)} never reaches the command line, so the write ` +
        "would act on whatever the CLI is configured for rather than on the scope the consent " +
        `check approved — pass it as a "\${arg.${arg}}" word of "command", or as a flag with no "omitWhen"`,
    });
  }
  if (t.preState?.command !== undefined && !names(t.preState.command)) {
    add({
      path: ["preState", "command"],
      message:
        `"preState.command" must read the scope it captures: pass "scopeTarget.arg" ` +
        `${JSON.stringify(arg)} as a "\${arg.${arg}}" word`,
    });
  }
}

/**
 * A command's `${arg.X}` elements: each names a declared arg that is always present — a
 * positional word cannot be omitted the way a flag can — of a type with a string form.
 */
function checkCommand(
  command: readonly string[],
  args: Readonly<Record<string, z.infer<typeof ArgSchema>>>,
  at: readonly (string | number)[],
  add: AddQueryIssue,
): void {
  for (const [i, element] of command.entries()) checkCommandElement(element, [...at, i], args, add);
}

/** One command element: a literal word, or a `${arg.X}` reference held to the rules above. */
function checkCommandElement(
  element: string,
  path: (string | number)[],
  args: Readonly<Record<string, z.infer<typeof ArgSchema>>>,
  add: AddQueryIssue,
): void {
  const ref = cliArgRef(element);
  if (ref === undefined) {
    if (element.includes("${")) {
      add({
        path,
        message:
          `command element ${JSON.stringify(element)} opens an interpolation that is not a ` +
          "whole element — an arg is passed as its own argv word, `${arg.X}` and nothing else",
      });
    }
    return;
  }
  const arg = Object.hasOwn(args, ref) ? args[ref] : undefined;
  if (arg === undefined) {
    add({
      path,
      message: `command element ${JSON.stringify(element)} names an arg the tool does not declare`,
    });
  } else if (canOmitQueryValue(arg)) {
    add({
      path,
      message:
        `command element ${JSON.stringify(element)} names an arg that can be undefined — a ` +
        'positional word cannot be left out; make it required, give it a "default", or pass ' +
        'it through "flags" with an "omitWhen"',
    });
  } else if (arg.type === "boolean") {
    add({
      path,
      message: `command element ${JSON.stringify(element)} names a "boolean" arg, which has no argv word`,
    });
  }
}

/** A string default a `cli` arg may declare: one every CLI's argument guard accepts. */
const PLAIN_CLI_WORD = /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/;

/**
 * The argument rules of a `cli` tool. Every string argument is emitted through the connector's
 * `argGuard` schema, which refuses a leading `-`; these close the two ways around it a spec
 * could otherwise write: an enum member (emitted as `z.enum`, so the guard does not see it) and
 * a number (whose string form `-1` is a flag to most CLIs).
 */
function checkCliArg(name: string, arg: z.infer<typeof ArgSchema>, add: AddQueryIssue): void {
  checkCliStringDefault(name, arg, add);
  checkCliNumberDefault(name, arg, add);
  checkCliEnumValues(name, arg, add);
  checkCliNumberMin(name, arg, add);
}

/**
 * A string default reaches the command without the guard seeing it.
 *
 * A default is substituted after the schema has run, so the guard never sees it: it is held
 * here to what the guard and the bounds would have demanded of a caller's value.
 *
 * A plain string's guard is a nimbus-mcp-servers schema whose rules differ by CLI (`file://` for
 * aws, a leading `@` for az, control characters for all), and they live there. So a string
 * default is held to a plain-word alphabet every guard accepts by construction — letters,
 * digits, `.`, `_` and a `-` that does not lead — and to its own length bounds. An enum default
 * is already one of `values`, each checked by `checkCliEnumValues`.
 */
function checkCliStringDefault(
  name: string,
  arg: z.infer<typeof ArgSchema>,
  add: AddQueryIssue,
): void {
  if (typeof arg.default === "string" && arg.values === undefined) {
    const d = arg.default;
    const outOfBounds =
      (arg.min !== undefined && d.length < arg.min) ||
      (arg.max !== undefined && d.length > arg.max);
    if (!PLAIN_CLI_WORD.test(d) || outOfBounds) {
      add({
        path: ["args", name, "default"],
        message:
          `arg ${JSON.stringify(name)}'s default ${JSON.stringify(d)} reaches the command without ` +
          'passing the argument guard, so it must be a plain word (letters, digits, ".", "_" ' +
          'and a "-" that does not lead) within its "min"/"max" length',
      });
    }
  }
}

/** A number default is held to `min`, `max` and `int`, and may not begin with `-`. */
function checkCliNumberDefault(
  name: string,
  arg: z.infer<typeof ArgSchema>,
  add: AddQueryIssue,
): void {
  if (typeof arg.default === "number") {
    const d = arg.default;
    const outOfBounds =
      (arg.min !== undefined && d < arg.min) ||
      (arg.max !== undefined && d > arg.max) ||
      (arg.int === true && !Number.isInteger(d));
    if (String(d).startsWith("-") || outOfBounds) {
      add({
        path: ["args", name, "default"],
        message:
          `arg ${JSON.stringify(name)}'s default ${d} reaches the command without passing its ` +
          'schema — it must satisfy "min", "max" and "int" as a caller\'s value would',
      });
    }
  }
}

/** An enum member that begins with `-` would be read as an option. */
function checkCliEnumValues(
  name: string,
  arg: z.infer<typeof ArgSchema>,
  add: AddQueryIssue,
): void {
  for (const v of arg.values ?? []) {
    if (v.startsWith("-")) {
      add({
        path: ["args", name, "values"],
        message:
          `arg ${JSON.stringify(name)} lists ${JSON.stringify(v)}, which begins with "-" — ` +
          "passed to a command, it would be read as an option",
      });
    }
  }
}

/** A number arg needs a `min` of 0 or more, so its string form never begins with `-`. */
function checkCliNumberMin(name: string, arg: z.infer<typeof ArgSchema>, add: AddQueryIssue): void {
  if (arg.type === "number" && (arg.min === undefined || arg.min < 0)) {
    add({
      path: ["args", name, "min"],
      message:
        `number arg ${JSON.stringify(name)} on a "cli" tool must declare a "min" of 0 or more — ` +
        'a negative value\'s string form begins with "-" and would be read as an option',
    });
  }
}

export const ToolSchema = z
  .strictObject({
    /**
     * Quoted almost everywhere it is emitted — and raw in one place, which is the whole reason
     * it is guarded: `renderMapping` (src/emit/wiring.ts) writes it into the `/** … *\/`
     * docstring of the generated `<name>-mapping.ts`, where a name ending in `_list` and
     * containing a block-comment terminator closes the docstring early and everything after it
     * is emitted as statements.
     */
    name: rawSplicedString(
      "tools[].name",
      "the Gateway wiring mapping stub's block comment",
      undefined,
    ),
    description: z.string().min(1),
    /**
     * An argument key reaches a declaration position only when the argument is HOISTED —
     * `claimHoistedArgs` (src/validate.ts) resolves the hoisted name as `arg.local ?? argName`,
     * so a key with a `default` or of type `"boolean"` becomes `const <key> = …`. Measured:
     * `{ "class": { "type": "string" } }` emits clean, `{ "class": { "type": "boolean" } }` is a
     * Biome parse error.
     *
     * The rule is applied FLAT anyway, which over-rejects the non-hoisted case on purpose. A
     * conditional rule would mean adding `"default": 1` to an argument that already validated
     * flips the whole spec to invalid — the argument `RESERVED_IDENTIFIERS` (src/validate.ts)
     * makes for itself three separate times, and it is stronger here, because the field that
     * would decide validity sits inside the same object as the name being judged.
     */
    args: z
      .record(
        identifierField(
          "argument name must be a valid JS identifier",
          "Rename the argument. Where the API spells the parameter this way, the wire spelling " +
            'is carried separately — by a "query" entry\'s "name", or by "body", which maps an ' +
            "argument key to the field name the request actually sends.",
        ),
        ArgSchema,
      )
      .default({}),
    /**
     * `renderPath` (src/emit/server/path-template.ts) splices every literal segment into a
     * template literal, escaping a backslash and a backtick as it goes — so those two are
     * neutralised at the splice site and this guard is the second line rather than the only
     * one. It is applied anyway, on `RAW_SPLICE_TERMINATORS`'s stated rule: the terminator set
     * belongs to the field, and the block-comment terminator is neutralised nowhere. A path is
     * the one carrier whose `${…}` is a documented DSL, so `parsePathTemplate` keeps that half
     * — see `SpliceInterpolation`.
     *
     * No `.min(1)` here, deliberately: `path` was `z.string().optional()` and an empty path is
     * already rejected by the checks that read it (a query tool's leading-`/` rule), so adding
     * one would move where an existing rejection comes from without changing what is accepted.
     */
    path: rawSplicedString(
      "tools[].path",
      "the fetch helper's path argument template literal",
      "path-template",
      true,
    ).optional(),
    query: z
      .array(QueryParamSchema)
      .min(1, "a query must declare at least one parameter")
      .optional(),
    /**
     * Guards evaluated in order before `path`, each selecting a different endpoint when its
     * named argument is absent. `path` remains the final unguarded return, so a spec without
     * `pathWhen` is unchanged in meaning and in emitted bytes.
     */
    pathWhen: z
      .array(PathWhenSchema)
      .min(1, "a pathWhen must declare at least one guard")
      .optional(),
    // "get" is the Stage A spelling. It became wrong the moment `method` existed, but
    // 0.2.2 is published, so it is normalised rather than rejected.
    impl: z
      .enum(["rest", "get", "stub", "search", "cli"])
      .default("rest")
      .transform((v) => (v === "get" ? "rest" : v)),
    method: z.enum(["GET", "POST", "PUT", "PATCH", "DELETE"]).default("GET"),
    /**
     * The author's declaration of intent, deliberately NOT derived from `method`.
     * Measured against the 94 connectors, method-derived HITL matches only 62 — dagster
     * POSTs GraphQL queries, ramp and wiz POST to exchange tokens.
     */
    effect: z.enum(["read", "write", "delete"]).default("read"),
    /**
     * The mutation this tool performs, as a dotted `<kind>.<verb>` id (`item.create`). Required
     * on a write or delete tool and refused on a read tool — see `checkWriteSafety`. The pattern
     * is the one the Nimbus gateway's write rows use for their mutation ids, so an id written
     * here needs no translation when the connector is registered.
     */
    mutates: z
      .string()
      .regex(
        MUTATION_ID,
        '"mutates" must be a dotted lowercase id such as "item.create" — at least two ' +
          "segments, each starting with a letter and using only a-z, 0-9 and _",
      )
      .optional(),
    /**
     * Whether the mutation can be undone from a captured before-state. `false` means it cannot,
     * and then `preState` is required: an unrecoverable write must say how its prior state is
     * read, or the owner is asked to approve a change nothing can restore.
     */
    recoverable: z.boolean().optional(),
    /** Which declared scope kind the write touches, and the string argument that names it. */
    scopeTarget: z
      .strictObject({
        kind: z.string().regex(SCOPE_KIND, SCOPE_KIND_MESSAGE),
        arg: z.string().min(1),
      })
      .optional(),
    /**
     * How the tool's prior state is read before it runs: a GET path, in the same template
     * language as `path`. Required when `recoverable` is `false`, refused when it is `true` —
     * a recoverable write has no use for one, and an accepted field nothing reads is the
     * "accepted then discarded" failure this schema refuses elsewhere.
     */
    preState: z
      .strictObject({
        path: rawSplicedString(
          "tools[].preState.path",
          "the before-state read's path template literal",
          "path-template",
        ).optional(),
        /**
         * A `cli` tool's before-state read: a command run through the connector's JSON runner,
         * in the same element language as `command`. Exactly one of `path` and `command`.
         */
        command: CliCommandSchema.optional(),
      })
      .refine((p) => (p.path === undefined) !== (p.command === undefined), {
        message: '"preState" declares exactly one of "path" (a GET) and "command" (a "cli" read)',
      })
      .optional(),
    /**
     * A `cli` tool's argv after the connector's `cli.command`: literal words, and whole
     * `${arg.X}` elements for positional arguments. See `cliArgRef`.
     */
    command: CliCommandSchema.optional(),
    /**
     * A `cli` tool's optional arguments, each passed as `<name> <value>` — the entry shape and
     * every rule of `query`, with the flag as `name`.
     */
    flags: z.array(QueryParamSchema).min(1, "flags must declare at least one entry").optional(),
    /** arg name -> API field name. Omitted means "the args object is the body". */
    body: z.record(z.string().min(1), z.string().min(1)).optional(),
    /**
     * Property plucked from the response envelope. Omitted means the response IS the array.
     *
     * An identifier, not a free string, because `renderSearchTool` (src/emit/server/search.ts)
     * splices it into three code positions in one line — `const <rows> = (root as { <rows>?:
     * unknown[] } | null)?.<rows>;`. An ordinary envelope key like `data-items` emits
     * `const data-items = …`, which fails as a Biome PARSE error against the generator's own
     * output rather than as a named spec error. `validateSpec` then checks it against every
     * claimed name — see `checkRowsIdentifier` there for why it is checked and not claimed.
     */
    rows: identifierField().optional(),
    /** Per-connector result cap. Corpus: 100 ×24, 200 ×12, 2000 ×2, 50 ×1. */
    maxLimit: z.number().int().positive().default(100),
    filter: SearchFilterSchema.optional(),
  })
  .refine((t) => t.impl === "cli" || (t.impl === "stub") === (t.path === undefined), {
    message:
      '"path" is required when "impl" is not "stub", and must be omitted when "impl" is "stub" ' +
      '— "impl" and "path" disagree',
  })
  .refine((t) => !(t.impl === "stub" && (t.method !== "GET" || t.body !== undefined)), {
    message: 'a "stub" tool issues no request, so "method" and "body" have nothing to describe',
  })
  .refine(
    (t) => !(t.method === "GET" && t.effect !== "read" && t.impl !== "stub" && t.impl !== "cli"),
    {
      message:
        'a GET tool cannot have effect "write" or "delete" — a REST GET that mutates is a bug, ' +
        "not a design. Set the method the API actually requires.",
    },
  )
  .refine((t) => !(t.body !== undefined && t.method === "GET"), {
    message: '"body" requires a non-GET "method"',
  })
  // superRefine only, deliberately: a parallel .refine asserting the same condition would
  // fire alongside this one with a vaguer message, and the test asserts the offending key
  // name appears in the error. One check, one message, naming the key that is wrong.
  .superRefine((t, ctx) => {
    if (t.body === undefined) return;
    for (const k of Object.keys(t.body)) {
      if (!(k in t.args)) {
        ctx.addIssue({ code: "custom", message: `"body" key "${k}" is not a declared arg` });
      }
    }
  })
  .superRefine(checkWriteSafety)
  .refine((t) => (t.impl === "search") === (t.filter !== undefined), {
    message:
      '"filter" is required when "impl" is "search", and is not valid on any other tool kind',
  })
  .refine((t) => !(t.impl === "search" && (t.method !== "GET" || t.body !== undefined)), {
    message: 'a "search" tool issues a GET, so "method" and "body" have nothing to describe',
  })
  .refine((t) => !(t.impl === "search" && t.effect !== "read"), {
    message:
      'a "search" tool cannot mutate — "effect" must be "read". Unlike a stub, it stands in ' +
      "for nothing that will later write.",
  })
  .refine((t) => t.impl === "search" || (t.rows === undefined && t.maxLimit === 100), {
    message: '"rows" and "maxLimit" are only valid on a tool with "impl": "search"',
  })
  .refine((t) => !(t.impl === "stub" && t.query !== undefined), {
    message: 'a "stub" tool issues no request, so "query" has nothing to describe',
  })
  // renderSearchTool (src/emit/server/tools-hand.ts) returns early for impl === "search" and
  // never reads t.query — accepted at parse time and then silently discarded at emit time,
  // the exact "accepted then discarded" failure this project has already fixed once (see
  // the omitWhen/needsExtractor checks above). rest-kit tools cannot be impl: "search" at
  // all (the schema's own rest-kit refine above rejects it), so this only ever fires for
  // hand-rolled or read-only-kit.
  .refine((t) => !(t.impl === "search" && t.query !== undefined), {
    message:
      'a "search" tool builds its query string from "filter", so "query" has nothing to describe',
  })
  .refine((t) => !(t.query !== undefined && (t.path ?? "").includes("?")), {
    message:
      '"query" and a "?" inside "path" both write the query string — use one. A tool that ' +
      'needs "query" moves its whole query string there.',
  })
  .superRefine((t, ctx) => {
    const add: AddQueryIssue = ({ path, message }) =>
      ctx.addIssue({ code: "custom", path, message });

    checkCliTool(t, add);
    const pathWhenInvalid = checkPathWhenShape(t, add);

    const guarded = new Set<string>();
    (pathWhenInvalid ? [] : (t.pathWhen ?? [])).forEach((g, i) => {
      // `t.args[g.absent]` reaches inherited properties (`"toString"` would find
      // Object.prototype's method rather than nothing), the same hazard the query loop below
      // guards with the same fix — Object.hasOwn checks only t.args's own keys.
      const arg = Object.hasOwn(t.args, g.absent) ? t.args[g.absent] : undefined;
      if (arg === undefined) {
        add({
          path: ["pathWhen", i, "absent"],
          message:
            `"pathWhen" guard ${String(i)} names arg ${JSON.stringify(g.absent)}, but the tool ` +
            "declares no such arg",
        });
        return;
      }
      // The same predicate query's omitWhen uses, called rather than restated: a guard on a value
      // that can never be undefined is dead code, and the two rules must not drift apart.
      if (!canOmitQueryValue(arg)) {
        add({
          path: ["pathWhen", i, "absent"],
          message:
            `"pathWhen" guard ${String(i)} tests arg ${JSON.stringify(g.absent)}, but that arg ` +
            `${omitWhenViolations(arg).join(" and ")} — its value can never be undefined, so the ` +
            "guard can never select its path",
        });
        return;
      }
      if (guarded.has(g.absent)) {
        add({
          path: ["pathWhen", i, "absent"],
          message:
            `"pathWhen" tests arg ${JSON.stringify(g.absent)} more than once — the second guard ` +
            "is unreachable, since the first returns whenever it is absent",
        });
        // One mistake, one issue — mirrors the two checks above, which also return after
        // adding. Without this, a guard that is both a duplicate and self-referencing (below)
        // would report twice for a single bad guard.
        return;
      }
      guarded.add(g.absent);
      checkGuardQuery(t, g, i, add);

      // POSITIONAL, not global. Guard i may reference any arg EXCEPT the one it tests: reaching
      // guard i means every earlier guard's test was false, so those args are non-undefined here.
      // The naive version — collect every guarded arg and reject any reference to any of them —
      // rejects athena_list, the shape this feature exists to reach.
      for (const seg of parsePathTemplate(g.path)) {
        if (seg.kind === "arg" && seg.name === g.absent) {
          add({
            path: ["pathWhen", i, "path"],
            message:
              `"pathWhen" guard ${String(i)}'s path interpolates ${JSON.stringify(g.absent)}, ` +
              'the arg it tests for absence — it would render "undefined" into the URL. A ' +
              "template literal accepts `string | undefined`, so the generated package compiles " +
              "and the wrong request is sent silently.",
          });
        }
      }
    });

    if (t.query === undefined) return;

    checkQueryPathPrefix(t.name, t.path, add);
    checkQueryEntries(t.query, t.args, ["query"], add);
  });

export const EnvSchema = z
  .strictObject({
    vars: z.array(z.string().min(1)).min(1),
    /** Accessor function name. */
    local: identifierField(),
    /**
     * Internal variable name per var. Cosmetic; defaults to camelCase(var).
     *
     * An identifier for the same reason `local` is, and it was not one: `readLines`
     * (src/emit/server/env.ts) emits `const <binding> = process.env[…]?.trim();`, so a binding
     * of `t = ((): string => { … })(); const junk` emits a second declaration whose initializer
     * runs on every call to the accessor.
     */
    bindings: z.array(identifierField()).optional(),
    required: z.boolean().default(false),
    default: z.string().optional(),
    /**
     * How a trailing slash is stripped from a user-supplied base URL. The corpus splits 13
     * to 3 in favour of the helper — `"trimTrailingSlashFn"` emits the shared
     * `function trimTrailingSlash(s: string): string` once and calls it (airflow, argocd,
     * databricks, dbt, zendesk and 8 more), `"stripTrailingSlash"` inlines
     * `.replace(/\/$/, "")` (fastmail, grafana, sentry). Both are kept because the minority
     * form is byte-locked by the grafana and sentry fixtures, not because the split is
     * close. Byte-identical helper text in all 13, so it is a constant here rather than a
     * template.
     */
    transform: z.enum(["stripTrailingSlash", "trimTrailingSlashFn"]).optional(),
    /**
     * Text placed either side of the accessor's value, spliced RAW into `wrapped()`'s template
     * literal (src/emit/server/env.ts) — and, for `auth: "basic"`, into the username ARGUMENT
     * of `encodeBasicAuthHeader`, which is an expression position with no `return` in front of
     * it. Reproduced before this guard existed: a `prefix` of
     * `${(() => { globalThis.__PWNED__ = "yes"; return ""; })()}` on zendesk's basic entry
     * emitted that IIFE into the Authorization header built for every request. Both fields take
     * no interpolation of their own — no emitter rewrites a reference in either.
     */
    prefix: rawSplicedString(
      "env[].prefix",
      "the env accessor's value template, and the username argument to encodeBasicAuthHeader",
      undefined,
      true,
    ).optional(),
    suffix: rawSplicedString(
      "env[].suffix",
      "the env accessor's value template, and the username argument to encodeBasicAuthHeader",
      undefined,
      true,
    ).optional(),
    auth: z.enum(["bearer", "basic", "headers", "client-credentials"]).optional(),
    /** Header name per var, required when auth === "headers". */
    headerNames: z.array(z.string().min(1)).optional(),
    /**
     * Split a single-var auth accessor in two: a `(): string` accessor named by this field,
     * which reads and guards the variable, and `local`, reduced to a wrapper built from
     * whichever `auth` mode the entry declares — `function apiToken(): string` plus, for
     * `auth: "bearer"`, `function authHeader(): Record<string, string>` returning
     * `` `Bearer ${apiToken()}` ``. Omitted keeps the single fused accessor, which is what
     * newrelic/datadog/grafana/sentry emit. Requires exactly one "vars" entry and an "auth"
     * mode — see the refine below.
     *
     * **12** corpus connectors are byte-reproducible by this field's `auth: "bearer"` form.
     * The membership rule is narrower than "splits the accessor in two", and the difference
     * matters — see renderSplitAccessor in src/emit/server/env.ts, which states the criterion
     * and lists them. That count predates this field reaching `auth: "basic"` (one var, a
     * literal `""` password — lever, greenhouse) and `auth: "headers"`; it does not cover
     * those two, and recounting against them is a separate exercise from this change.
     */
    tokenLocal: identifierField().optional(),
    /**
     * The Authorization scheme word, replacing the literal `Bearer`. Omitted means `Bearer`.
     *
     * The separating space is the EMITTER's, not part of this value: every corpus alternate is
     * one word plus one space — `Token ` (dbt, flagsmith, readwise), `token ` (snyk), `Bot `
     * (discord) — so a field carrying the space could express a spacing nothing writes, and the
     * deriver would have an open string to invert instead of one quasi shape.
     *
     * The character class is the security guard, and it is deliberately an ALLOWLIST rather
     * than `rawSplicedString`'s denylist. This value is spliced into a template literal, which
     * is exactly where `env[].prefix` admitted an executable IIFE into the Authorization header
     * of every request. A denylist enumerates the sequences that are known to be dangerous; this
     * makes every one of them unrepresentable. `test/raw-splice.test.ts` probes through
     * `parseSpec`, so a field guarded this way is correctly absent from its census — see that
     * file's own docstring on identifier-guarded fields.
     */
    authScheme: z
      .string()
      .regex(
        /^[A-Za-z][A-Za-z0-9-]*$/,
        'must be a single scheme word — letters, digits and hyphens, starting with a letter. The separating space is the emitter\'s, so write "Token", not "Token "',
      )
      .optional(),
    /**
     * Token endpoint, required when auth === "client-credentials".
     *
     * `z.url()` rather than the deprecated `z.string().url()`: in zod 4 the string-method
     * form is a deprecated alias for exactly this, same acceptance set and same
     * `invalid_format`/`format: "url"` issue, so the swap is a rename only.
     */
    tokenUrl: z.url().optional(),
    scope: z.string().min(1).optional(),
    /** ramp sends Basic; powerbi, looker and teams put client_secret in the body. */
    credentialsIn: z.enum(["basic", "body"]).optional(),
    /**
     * Static, literal-valued headers emitted between the auth entry and the trailing `Accept`,
     * which is where all three corpus instances put them: intercom's `"Intercom-Version"`,
     * snowflake's `"Content-Type"`, zotero's `"Zotero-API-Version"`.
     *
     * The key rule buys two things, both silent if skipped. A key colliding case-insensitively
     * with another header is not a duplicate object key — `{ accept, Accept }` compiles, lints
     * and passes every byte gate; the damage is that `fetch` builds a `Headers` from it, which
     * normalizes field names, and the two combine into one header carrying both values. And a
     * leading letter is required because JS hoists INTEGER-LIKE keys to the front of an object
     * in numeric order, so a key of "1" would emit ahead of Authorization wherever the spec put
     * it. Values reach the emitter through JSON.stringify and are not a raw splice.
     */
    extraHeaders: z
      .record(
        z
          .string()
          .regex(
            /^[A-Za-z][A-Za-z0-9-]*$/,
            "a header name must start with a letter and contain only letters, digits and hyphens",
          ),
        z.string(),
      )
      .optional(),
  })
  .refine((e) => !(e.required && e.default !== undefined), {
    message:
      'env entry cannot declare both "default" and "required" — a defaulted value is never empty',
  })
  /*
   * The one entry shape with no way to emit correct code: no `auth`, no `default`, and
   * `required` left at its schema default of `false`. `guardLines` (src/emit/server/env.ts)
   * emits nothing for it, so the accessor returns `process.env[…]?.trim()` — `string |
   * undefined` — out of a function `renderEnvAccessor` declares as `(): string`. It is the
   * shape an author gets by omitting fields, and no fixture has it, so no gate saw it.
   *
   * REFUSED rather than emitted differently, and that is the measured choice. All six shapes
   * that reach this branch were compiled under Nimbus's own compilerOptions, and each of the two
   * emitter fixes closes some of them and leaves the rest:
   *
   *   bare                   TS2322   return type `string`, expression `string | undefined`
   *   transform: strip…      TS18048  `zzUrl.replace(…)` on a possibly-undefined binding
   *   transform: trim…Fn     TS2345   `trimTrailingSlash(zzUrl)`
   *   prefix / suffix / both CLEAN, and wrong at runtime — the value lands in a template
   *                          literal, so the accessor returns the LITERAL TEXT "undefined" and
   *                          the fetch helper requests `https://undefined/…`
   *
   * Widening the return type to `string | undefined` fixes only the first row: the two
   * `transform` rows fail INSIDE the body, where the return type is not what is being checked,
   * and it turns the three clean rows into `string | undefined` at every `${env.X}` call site,
   * which is the same silent interpolation one level out. Coalescing the body (`?? ""`) does
   * typecheck all six, at the price of converting three loud failures into an empty URL
   * authority. Refusing costs no emitted byte at all — this rule touches no emitter — and it is
   * the only option that leaves nothing behind that compiles and is wrong.
   *
   * An optional variable is still expressible, and the message names the two spellings: give it
   * a `default`, which suppresses the guard and makes the binding `string`.
   */
  .refine((e) => e.auth !== undefined || e.default !== undefined || e.required, {
    message:
      'an env entry with no "auth" and no "default" must set "required": true — with no guard ' +
      "to narrow it, its accessor returns process.env[…]?.trim() unchanged, which is " +
      "`string | undefined`, from a function the emitter declares as `(): string`. The " +
      "generated package then fails its own typecheck (TS2322, or TS18048/TS2345 when " +
      '"transform" is set) — or, with "prefix"/"suffix", where the value is spliced into a ' +
      'template literal, it typechecks and returns the text "undefined" at runtime. Set ' +
      '"required": true, or give the variable a "default".',
  })
  .refine((e) => e.bindings === undefined || e.bindings.length === e.vars.length, {
    message: '"bindings" must have exactly one entry per "vars" entry',
  })
  // Within ONE entry, not across entries: `readLines` emits `const <binding> = …` once per var
  // into a single accessor body, so two vars sharing a binding emit two `const`s of that name in
  // one block — the generator failing against its own output instead of with a named spec error.
  // Two DIFFERENT entries may share a binding freely; each is a separate function scope, and
  // several fixtures do (bindings: ["t"] appears in twelve of them).
  .refine((e) => e.bindings === undefined || new Set(e.bindings).size === e.bindings.length, {
    message:
      '"bindings" repeats a name — each var in one entry is read into its own const in the ' +
      "same accessor body, so two vars cannot share one",
  })
  .refine((e) => e.auth !== "headers" || e.headerNames?.length === e.vars.length, {
    message: '"headerNames" must have one entry per "vars" entry when auth is "headers"',
  })
  // "basic" is the exception, and only for prefix/suffix: those decorate the USERNAME
  // passed to encodeBasicAuthHeader (zendesk's `${email}/token`), a position the wrapper
  // does not replace. `transform` has no such position and stays rejected for every mode.
  .refine(
    (e) =>
      e.auth === undefined ||
      (e.transform === undefined &&
        (e.auth === "basic" || (e.prefix === undefined && e.suffix === undefined))),
    {
      message:
        'an entry with "auth" cannot also declare "transform", "prefix" or "suffix" — the auth wrapper replaces the returned value (auth: "basic" may declare "prefix"/"suffix", which decorate the username)',
    },
  )
  .refine(
    (e) =>
      e.vars.length === 1 ||
      e.auth === "basic" ||
      e.auth === "headers" ||
      e.auth === "client-credentials",
    {
      message:
        'only an entry with auth: "basic", auth: "headers" or auth: "client-credentials" may declare multiple "vars"',
    },
  )
  .refine((e) => e.auth !== "basic" || e.vars.length === 1 || e.vars.length === 2, {
    message:
      'auth: "basic" takes one or two "vars" — two are a username and a password; one is a ' +
      'credential passed as the username with a literal "" password, which is what lever and ' +
      "greenhouse write",
  })
  .refine((e) => e.auth !== "client-credentials" || e.vars.length === 2, {
    message: 'auth: "client-credentials" requires exactly two "vars" — a client id and a secret',
  })
  .refine((e) => e.auth !== "client-credentials" || e.tokenUrl !== undefined, {
    message: '"tokenUrl" is required when auth is "client-credentials"',
  })
  .refine((e) => e.auth !== "client-credentials" || e.credentialsIn !== undefined, {
    message: '"credentialsIn" is required when auth is "client-credentials"',
  })
  .refine((e) => e.tokenUrl === undefined || e.auth === "client-credentials", {
    message: '"tokenUrl" is only valid when auth is "client-credentials"',
  })
  .refine((e) => e.scope === undefined || e.auth === "client-credentials", {
    message: '"scope" is only valid when auth is "client-credentials"',
  })
  .refine((e) => e.credentialsIn === undefined || e.auth === "client-credentials", {
    message: '"credentialsIn" is only valid when auth is "client-credentials"',
  })
  // One sentence with no exceptions: tokenLocal splits the READ into its own accessor, and the
  // wrapper is then built from whatever auth mode the entry declares. Two-var basic and
  // client-credentials are excluded by the var count rather than by a named list, so a future
  // mode needs no edit here. `required` alone is not enough — without an auth mode there is no
  // wrapper for the reader to feed, and `local` would be emitted as a plain `(): string`.
  .refine((e) => e.tokenLocal === undefined || (e.vars.length === 1 && e.auth !== undefined), {
    message:
      '"tokenLocal" requires a single "vars" entry and an "auth" mode — it names the reader the ' +
      "header wrapper calls, and an entry with no auth emits no wrapper",
  })
  .refine((e) => e.tokenLocal === undefined || e.tokenLocal !== e.local, {
    message:
      '"tokenLocal" must differ from "local" — the two name two functions declared in the ' +
      "same module",
  })
  // `auth: "basic"` is the one mode whose prefix/suffix refine above stays enabled with
  // `tokenLocal` set (that refine's exception is unconditional on `auth === "basic"`, with no
  // check against `tokenLocal`) — so without this rule, a spec could ask the split wrapper to
  // pass `encodeBasicAuthHeader` a DECORATED call: `` encodeBasicAuthHeader(`${prefix}${apiKey()}`, "") ``.
  // No recognizer reads a decorated call — `matchSplitWrapperShape`'s basic arm only ever
  // matches a BARE call to the reader, the one shape `authProps`/`wrapped()` produce when no
  // affix is set — so accepting this would emit a package the deriver silently misreads: the
  // reader recovers as a plain accessor, the wrapper stays unclaimed, and `tokenLocal`/`auth`/
  // `prefix` all vanish rather than round-tripping. Refused instead, at zero cost: no corpus
  // connector needs the decorated split form (lever/greenhouse write the bare call; zendesk's
  // decorated username is fused two-var, never split), so there is no shape here to preserve.
  .refine((e) => e.tokenLocal === undefined || (e.prefix === undefined && e.suffix === undefined), {
    message:
      '"tokenLocal" cannot be combined with "prefix" or "suffix" — decorate the credential in ' +
      'a fused accessor (drop "tokenLocal") instead, since no recognizer reads a decorated ' +
      "split reader call back out of the emitted wrapper",
  })
  .refine((e) => e.authScheme === undefined || e.auth === "bearer", {
    message:
      '"authScheme" is only valid when auth is "bearer" — it names the scheme word in the ' +
      "Authorization value, and no other auth mode emits one",
  })
  // A second spelling of the omitted form is the defect the ROADMAP's `tags: true` note
  // records: two inputs, one output, and the shorter one gets trusted without being checked.
  // It also keeps the deriver total — recovering "Bearer " omits the field, and no other legal
  // input produces those bytes.
  .refine((e) => e.authScheme !== "Bearer", {
    message:
      '"authScheme": "Bearer" is the default — omit it. Two spellings of one emitted value is ' +
      "what this rule exists to prevent",
  })
  .refine((e) => e.extraHeaders === undefined || e.auth !== "client-credentials", {
    message:
      '"extraHeaders" is not valid with auth: "client-credentials" — its wrapper is a separate ' +
      "async function with no corpus variance in its header object",
  })
  // A POSITIVE allowlist, not merely "not client-credentials": the client-credentials refine
  // above catches that one auth mode by name (a message worth keeping distinct — it explains
  // WHY, via the token wrapper being a separate function), but it says nothing about `auth`
  // being ABSENT. With no `auth`, `renderEnvAccessor` (src/emit/server/env.ts) dispatches to the
  // plain `(): string` branch, whose `returnLines` never calls `extraProps` — so an entry with
  // `extraHeaders` set and no `auth` validated here and then had the field silently vanish at
  // emission, the exact "accepted at parse time, discarded at emit time" class this repo keeps
  // removing (see `isEnvRefHeaderValue`'s own docstring for a prior instance of it). The
  // allowlist form is what cannot go stale as a new `auth` value is added later: a denylist would
  // need a new clause for each one, an allowlist needs none.
  .refine(
    (e) =>
      e.extraHeaders === undefined ||
      e.auth === "bearer" ||
      e.auth === "basic" ||
      e.auth === "headers",
    {
      message:
        '"extraHeaders" requires "auth" to be "bearer", "basic" or "headers" — with no auth ' +
        "wrapper there is no returned header object for a static entry to join, so it would be " +
        "silently dropped at emission",
    },
  )
  .superRefine((e, ctx) => {
    // Two collision sources, worded differently on purpose: a clash with the always-emitted
    // Accept/Authorization names the header itself, while a clash with a "headerNames" entry
    // says so explicitly — an author fixing the latter has to go edit a DIFFERENT field, and a
    // message that only repeated the header name back would leave them guessing where it came
    // from.
    const reserved = new Map<string, string>([
      ["accept", "Accept"],
      ["authorization", "Authorization"],
    ]);
    const fromHeaderNames = new Set<string>();
    for (const name of e.headerNames ?? []) {
      reserved.set(name.toLowerCase(), name);
      fromHeaderNames.add(name.toLowerCase());
    }
    for (const key of Object.keys(e.extraHeaders ?? {})) {
      const lower = key.toLowerCase();
      const clash = reserved.get(lower);
      if (clash === undefined) {
        // Each accepted key joins `reserved`, so the NEXT one is checked against it too. Without
        // this line the rule only caught collisions with headers emitted from somewhere else, and
        // `{ "X-Api": "1", "x-api": "2" }` — two keys of this same record — validated. The emitted
        // defect is identical either way: `extraProps` writes both properties and fetch's Headers
        // merges them into one header carrying both values.
        reserved.set(lower, key);
        continue;
      }
      const named = fromHeaderNames.has(lower)
        ? `the "headerNames" entry ${JSON.stringify(clash)}`
        : JSON.stringify(clash);
      ctx.addIssue({
        code: "custom",
        path: ["extraHeaders", key],
        message:
          `collides with ${named}, which this accessor already emits. HTTP field names are ` +
          "case-insensitive, so fetch's Headers would merge the two into one header carrying " +
          "both values",
      });
    }
  });

export const FetchHelperSchema = z
  .strictObject({
    local: identifierField(),
    /** Template over ${env.X}, e.g. "https://api.newrelic.com" or "https://${env.siteHost}". */
    base: rawSplicedString(
      "fetchHelper.base",
      "the fetch helper's URL template literal",
      RESOLVED_ENV_REF,
    ),
    /**
     * Hoist `base` to a module-scope `const <name> = "<base>";` and reference that const
     * from the emitted helper(s) instead of inlining the literal. mercury spells it `BASE`,
     * bitrise `BITRISE_API`. Omitted inlines the literal, which is what
     * newrelic/datadog/grafana/sentry do.
     */
    baseConst: identifierField().optional(),
    /**
     * Name of an env accessor returning the header record.
     *
     * An identifier, because `headerOption` (src/emit/server/fetch-helper.ts) emits it as a CALL
     * — `headers: <name>()` — with nothing between the spec string and the emitted expression.
     * A value of `((): Record<string, string> => { globalThis.__PWNED__ = "x"; return headers();
     * })` emitted an IIFE the fetch helper invokes on every request, and it typechecked.
     */
    headers: identifierField().optional(),
    /** Literal header object, values may reference ${env.X}. Mutually exclusive with `headers`. */
    inlineHeaders: z.record(z.string(), z.string()).optional(),
    normalizeLeadingSlash: z.boolean().default(false),
    jsonFallbackRaw: z.boolean().default(false),
    /**
     * Keep the hand-written `fetch` helpers on the servers target, where a spec otherwise fetches
     * through nimbus-mcp-servers' shared JSON client (`usesJsonApiKit`). The way to keep the
     * bytes a connector generated before 0.17.0 had; the standalone target always writes them.
     */
    handWritten: z.boolean().default(false),
    /**
     * How a fully-static path renders in a fetch-helper call. A per-connector convention:
     * 17 corpus connectors quote it, 8 use a backtick template literal, none mix.
     */
    staticPathStyle: z.enum(["quoted", "template"]).default("quoted"),
  })
  // A `${env.X}` reference resolves to an accessor CALL, and the const is initialised at
  // module scope, before the process env has been guarded — hoisting it would move the
  // accessor's throw from the first request to import time, and freeze a value the
  // accessor is written to recompute. Only a fully static base may be hoisted.
  .refine((f) => f.baseConst === undefined || !/\$\{env\./.test(f.base), {
    message:
      '"baseConst" requires a fully static "base" — a base naming ${env.X} resolves to an ' +
      "accessor call, which must not run at module-initialisation time",
  })
  // The "accepted then discarded" class, on the one field where the discarded thing is a
  // CREDENTIAL — see isEnvRefHeaderValue, which is the emitter's own predicate rather than a
  // copy of it. An anchored value keeps working; a value with no ${ at all is a plain header
  // and is untouched; only the mixed form is refused, and it is refused because there is no
  // spelling of it the emitter honours.
  .superRefine((f, ctx) => {
    for (const [name, value] of Object.entries(f.inlineHeaders ?? {})) {
      if (!value.includes("${") || isEnvRefHeaderValue(value)) continue;
      ctx.addIssue({
        code: "custom",
        path: ["inlineHeaders", name],
        message:
          `inline header ${JSON.stringify(name)} mixes text with an interpolation ` +
          `(${JSON.stringify(value)}). The emitter resolves a value that is exactly ` +
          '"${env.NAME}" and JSON-quotes everything else, so this one is emitted as those ' +
          "literal characters and sent on the wire verbatim — for an Authorization header, " +
          "the credential is never read. Move the surrounding text into the env accessor " +
          '(env[].prefix / env[].suffix) and leave "${env.NAME}" alone here.',
      });
    }
  });

/**
 * How a connector reaches its service through a command-line tool: the runner every `cli` tool
 * reads through, and the argv, environment and argument guard they share. Emitted as a
 * `createCliJsonRunner` const over the target's `nimbusSpawn` — the one place a connector in
 * nimbus-mcp-servers may start a process — so it has no standalone form (the SDK has no CLI kit).
 */
export const CliSchema = z.strictObject({
  /** The JSON runner's const name. */
  local: identifierField(),
  /** The binary and any fixed leading words: `["aws", "logs"]`. */
  command: CliCommandSchema.refine((c) => c.every((e) => !e.includes("${")), {
    message:
      '"cli.command" is the same for every tool and is passed literally, so it cannot contain "${"',
  }),
  /** Words appended after every tool's own: an output-format flag, `["--output", "json"]`. */
  suffix: z
    .array(z.string().min(1))
    .refine((c) => c.every((e) => !e.includes("${")), {
      message:
        '"cli.suffix" is the same for every tool and is passed literally, so it cannot contain "${"',
    })
    .default([]),
  /** What empty stdout means: `{}` (aws) or `[]` (gcloud) — what each CLI omits when empty. */
  empty: z.enum(["object", "array"]).default("object"),
  /**
   * Which shared schema every string argument of a `cli` tool goes through. `generic` refuses a
   * leading `-` and control characters; `aws` and `az` also refuse what makes that CLI load a
   * value from a file or a URL. There is no way to turn it off.
   */
  argGuard: z.enum(["generic", "aws", "az"]).default("generic"),
  /**
   * The spawn's environment, merged over the process's by `nimbusSpawn`. `process` adds
   * nothing; `aws` re-sets the four AWS credential variables to their trimmed values; `gcloud`
   * is the shared `gcloudEnv()`.
   */
  env: z.enum(["process", "aws", "gcloud"]).default("process"),
  /** `"gcloud"` appends the shared `gcloudProjectArgs()` — `--project` when one is set. */
  projectArgs: z.enum(["gcloud"]).optional(),
});

export type CliSpec = z.infer<typeof CliSchema>;

/**
 * The two styles that emit their own fetch helper and env accessors. `read-only-kit`
 * differs from `hand-rolled` only in the server file's prologue and epilogue — its import
 * group, and the `runReadOnlyMcpConnector` wrapper the registrations sit inside instead of
 * the McpServer/StdioServerTransport wiring. Neither touches how arguments, env, headers or
 * the fetch helper are declared, so every schema rule keyed to "hand-rolled" applies to it
 * unchanged.
 */
function isHandStyle(style: string): boolean {
  return style === "hand-rolled" || style === "read-only-kit";
}

export const ConnectorSpecSchema = z
  .strictObject({
    name: z.string().regex(/^[a-z0-9-]+$/, "name must be lower-kebab-case"),
    title: z.string().min(1).optional(),
    displayName: z.string().min(1),
    id: z.string().min(1).optional(),
    description: z.string().min(1),
    serviceLabel: rawSplicedString(
      "serviceLabel",
      "an emitted error message's template literal and a block comment in the Gateway wiring",
      undefined,
    ),
    style: z.enum(["rest-kit", "hand-rolled", "read-only-kit"]).default("rest-kit"),
    /**
     * How a REST tool's handler is written. `"concise"` is an expression-bodied arrow
     * (`async () => jsonResult(await nrGet(...))`), the form newrelic/datadog/grafana/
     * sentry use; `"block"` is a statement body with an explicit `return`, which 57 of the
     * 60 corpus connectors built on `runReadOnlyMcpConnector` use. A per-connector
     * convention like `fetchHelper.staticPathStyle`, and it never mixes within a connector.
     * A stub or search handler always has a block body and is unaffected.
     */
    handlerStyle: z.enum(["concise", "block"]).default("concise"),
    /**
     * How a tool's `z.object({...})` argument schema is printed: on one line, or one field
     * per line. Biome preserves whichever the emitter produces, so it is the emitter's
     * choice rather than the formatter's. `z.object({})` is always one line — an empty
     * object has nothing to break onto.
     */
    argsSchemaStyle: z.enum(["inline", "expanded"]).default("inline"),
    network: z.array(z.string()).default([]),
    /**
     * The manifest's `permissions.filesystem`, emitted after `network` when declared. 29 of
     * the 94 corpus manifests carry it — most, like zendesk, as a pair of empty arrays
     * stating explicitly that the connector touches no files. Omitted leaves the key out
     * entirely, which is what the other 65 do, so the existing fixtures cannot move.
     */
    filesystem: z
      .strictObject({
        read: z.array(z.string()).default([]),
        write: z.array(z.string()).default([]),
      })
      .optional(),
    syncInterval: z.number().int().positive().default(300),
    /**
     * The contract versions this connector speaks, emitted into the manifest immediately before
     * `minNimbusVersion`. A contract version is a positive integer without leading zeros
     * (nimbus-sdk section 3), so the pattern is ASCII-only: `"0"`, `"01"`, `""` and non-ASCII
     * digits are all invalid. Omitted leaves the key out, so existing manifests cannot move.
     */
    contractVersions: z
      .array(
        z.string().regex(/^[1-9]\d*$/, 'a contract version is a positive integer, such as "1"'),
      )
      .nonempty()
      .refine((v) => new Set(v).size === v.length, "contractVersions must not repeat a version")
      .optional(),
    minNimbusVersion: z.string().default("0.2.0"),
    env: z.array(EnvSchema).default([]),
    /**
     * Required unless the connector declares `cli`; with `cli`, required only while a REST or
     * search tool needs it — see the refinement below.
     */
    fetchHelper: FetchHelperSchema.optional(),
    cli: CliSchema.optional(),
    tools: z.array(ToolSchema).default([]),
    /**
     * The scope kinds this connector's writes may target (`item`, `calendar_event`). Declared
     * once so a tool's `scopeTarget.kind` is checked against a closed set rather than free text,
     * and valid only on a connector that has a write tool — see the refinement below.
     */
    writeScope: z
      .strictObject({
        kinds: z
          .array(z.string().regex(SCOPE_KIND, SCOPE_KIND_MESSAGE))
          .min(1, '"writeScope.kinds" must declare at least one scope kind'),
      })
      .optional(),
  })
  .superRefine((s, ctx) => {
    const writes = s.tools.filter((t) => t.effect !== "read");
    if (writes.length > 0 && s.writeScope === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["writeScope"],
        message:
          `"writeScope" is required when any tool has "effect" "write" or "delete" ` +
          `(${writes.map((t) => t.name).join(", ")})`,
      });
    }
    if (writes.length === 0 && s.writeScope !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["writeScope"],
        message: '"writeScope" is only valid on a connector with a write or delete tool',
      });
    }
    if (s.writeScope === undefined) return;
    const kinds = new Set<string>();
    for (const [i, k] of s.writeScope.kinds.entries()) {
      if (kinds.has(k)) {
        ctx.addIssue({
          code: "custom",
          path: ["writeScope", "kinds", i],
          message: `"writeScope.kinds" lists ${JSON.stringify(k)} more than once`,
        });
      }
      kinds.add(k);
    }
    for (const [i, t] of s.tools.entries()) {
      if (t.scopeTarget !== undefined && !kinds.has(t.scopeTarget.kind)) {
        ctx.addIssue({
          code: "custom",
          path: ["tools", i, "scopeTarget", "kind"],
          message:
            `"scopeTarget.kind" ${JSON.stringify(t.scopeTarget.kind)} is not in ` +
            `"writeScope.kinds" (${[...kinds].join(", ")})`,
        });
      }
    }
  })
  .superRefine((s, ctx) => {
    const cliTools = s.tools.filter((t) => t.impl === "cli");
    // A REST or search tool fetches, and so does any tool's HTTP before-state read — a stub's too.
    const httpTools = s.tools.filter(
      (t) => t.impl === "rest" || t.impl === "search" || t.preState?.path !== undefined,
    );
    if (cliTools.length > 0 && s.cli === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["cli"],
        message: `"cli" is required when any tool has "impl": "cli" (${cliTools.map((t) => t.name).join(", ")})`,
      });
    }
    if (s.cli !== undefined && cliTools.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["cli"],
        message: '"cli" is only valid on a connector with an "impl": "cli" tool',
      });
    }
    if (s.fetchHelper === undefined && (s.cli === undefined || httpTools.length > 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["fetchHelper"],
        message:
          s.cli === undefined
            ? '"fetchHelper" is required'
            : `"fetchHelper" is required while a tool fetches over HTTP (${httpTools.map((t) => t.name).join(", ")})`,
      });
    }
    // `gcloudProjectArgs()` appends the CONFIGURED project to every argv, a write's included, so a
    // write would act on that project whatever scope its consent check approved (`checkCliScope`).
    const cliWrites = cliTools.filter((t) => t.effect !== "read");
    if (s.cli?.projectArgs !== undefined && cliWrites.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["cli", "projectArgs"],
        message:
          '"cli.projectArgs" appends the configured project to every command, writes included, so it ' +
          `cannot sit beside a "cli" write (${cliWrites.map((t) => t.name).join(", ")}): pass the ` +
          'project the write is scoped to through its own "command" or "flags" instead',
      });
    }
    if (s.cli !== undefined && s.style === "rest-kit") {
      ctx.addIssue({
        code: "custom",
        path: ["cli"],
        message:
          'style "rest-kit" cannot declare "cli": makeRestToolRegistrar performs an HTTP request ' +
          'for every tool. Use style "read-only-kit" or "hand-rolled".',
      });
    }
  })
  .refine(
    (s) =>
      !isHandStyle(s.style) ||
      s.fetchHelper === undefined ||
      (s.fetchHelper.headers === undefined) !== (s.fetchHelper.inlineHeaders === undefined),
    {
      message:
        "a hand-rolled connector must declare exactly one of fetchHelper.headers or fetchHelper.inlineHeaders",
    },
  )
  .refine(
    (s) =>
      s.style !== "rest-kit" ||
      s.fetchHelper === undefined ||
      (s.fetchHelper.headers === undefined &&
        s.fetchHelper.normalizeLeadingSlash === false &&
        s.fetchHelper.jsonFallbackRaw === false &&
        s.fetchHelper.handWritten === false),
    {
      message:
        'fetchHelper.headers, .normalizeLeadingSlash, .jsonFallbackRaw and .handWritten apply only to style "hand-rolled" — the rest-kit helper ignores them',
    },
  )
  .refine(
    (s) =>
      s.style !== "rest-kit" ||
      (s.env.length === 1 && s.env[0]?.auth === "bearer" && s.env[0]?.vars.length === 1),
    {
      message:
        'a rest-kit connector must declare exactly one env entry, with auth: "bearer" and a single var — makeRestToolRegistrar resolves the token itself and no env accessors are emitted',
    },
  )
  // The same rule as the fetchHelper one above, for the env half: a field only `renderEnvAccessor`
  // reads is dead on a style that emits no accessor, and validating it would let it vanish between
  // spec and output with nothing on screen. `makeRestToolRegistrar` resolves the credential itself
  // and writes its own `Authorization`; rest-kit's header seam is `fetchHelper.inlineHeaders`,
  // which is where a static extra header goes on this style.
  //
  // These three and no others, which the refine above is what makes exhaustive: it already pins a
  // rest-kit entry to one var with `auth: "bearer"`, and that shape leaves `prefix`/`suffix`/
  // `transform` (refused beside any `auth`), `headerNames` (needs `auth: "headers"`) and
  // `tokenUrl` (needs client-credentials) unreachable already. `local` is required by EnvSchema
  // and every rest-kit spec sets it, so it is structural rather than droppable.
  .refine(
    (s) =>
      s.style !== "rest-kit" ||
      s.env.every(
        (e) =>
          e.authScheme === undefined && e.extraHeaders === undefined && e.tokenLocal === undefined,
      ),
    {
      message:
        '"authScheme", "extraHeaders" and "tokenLocal" apply only to a style that emits an env ' +
        "accessor — a rest-kit connector emits none, so each would be silently dropped at " +
        "emission. makeRestToolRegistrar writes the Authorization header itself; a static extra " +
        "header goes in fetchHelper.inlineHeaders",
    },
  )
  // Not a validate.ts identifier claim, because the colliding names are not spec-authored:
  // renderTokenFunction emits `cachedToken` and `token` at module scope, hard-coded, once per
  // client-credentials entry. Two entries emit each name twice. Nothing in the corpus has two
  // token exchanges, and supporting them would mean parameterising those names — a change to
  // emitted shape for a case no connector has, so this is rejected instead.
  .refine((s) => s.env.filter((e) => e.auth === "client-credentials").length <= 1, {
    message:
      'a connector may declare at most one env entry with auth: "client-credentials" — the ' +
      "emitted token exchange declares `token` and `cachedToken` at module scope, so a second " +
      "entry would redeclare both",
  })
  .refine((s) => s.style !== "rest-kit" || !s.env.some((e) => e.auth === "client-credentials"), {
    message:
      'style "rest-kit" cannot use client-credentials: makeRestToolRegistrar resolves a single ' +
      'bearer credential itself and has no seam for a token exchange. Use style "hand-rolled".',
  })
  .refine(
    (s) =>
      s.style !== "rest-kit" ||
      s.fetchHelper === undefined ||
      (!/\$\{env\./.test(s.fetchHelper.base) &&
        Object.values(s.fetchHelper.inlineHeaders ?? {}).every((v) => !/\$\{env\./.test(v))),
    {
      message:
        "a rest-kit connector cannot reference ${env.X} in fetchHelper.base or fetchHelper.inlineHeaders — rest-kit emits no env accessors, so the call would be undefined",
    },
  )
  // Measured: the intersection of the 10 rest-tool-kit users and the 45 mcp-search-tool
  // users in the corpus is empty, and the code explains why — makeRestToolRegistrar
  // performs the fetch AND wraps the result, so there is no callback between the response
  // and the MCP result for the filter to run in. Same shape as the client-credentials
  // exclusion above.
  .refine((s) => s.style !== "rest-kit" || !s.tools.some((t) => t.impl === "search"), {
    message:
      'style "rest-kit" cannot declare an "impl": "search" tool: makeRestToolRegistrar ' +
      "performs the request and wraps the result itself, so it has no seam for the filter. " +
      'Use style "read-only-kit" or "hand-rolled".',
  })
  // Measured 2026-08-09 against the pre-move packages/mcp-connectors tree 67c7390a: zero of the
  // twelve conditional-endpoint corpus connectors use makeRestToolRegistrar. Without this, a
  // rest-kit tool with pathWhen would silently emit a single path expression — tools-rest.ts has no
  // ladder callback, only the one-hoist-or-none shape the registrar's path argument accepts — so
  // the spec would describe a request the emitted package does not make.
  .refine((s) => s.style !== "rest-kit" || !s.tools.some((t) => t.pathWhen !== undefined), {
    message:
      'style "rest-kit" cannot declare "pathWhen": makeRestToolRegistrar takes one path ' +
      'expression per tool and has no seam for a guard ladder. Use style "read-only-kit" or ' +
      '"hand-rolled".',
  })
  // One emitted `export const` per filter, all in one src/search-filter.ts. Two tools
  // naming the same export would emit a duplicate declaration. No corpus connector reuses
  // one filter across two search tools (raindrop's two are distinct exports).
  .superRefine((s, ctx) => {
    const seen = new Set<string>();
    for (const t of s.tools) {
      const name = t.filter?.export;
      if (name === undefined) continue;
      if (seen.has(name)) {
        ctx.addIssue({
          code: "custom",
          message:
            `two tools declare "filter.export": "${name}" — each search tool emits its own ` +
            "export into src/search-filter.ts, so the names must differ",
        });
      }
      seen.add(name);
    }
  });

export type EnvSpec = z.infer<typeof EnvSchema>;
export type ToolSpec = z.infer<typeof ToolSchema>;
export type ArgSpec = z.infer<typeof ArgSchema>;
export type FetchHelperSpec = z.infer<typeof FetchHelperSchema>;

/**
 * `fetchHelper.staticPathStyle`'s two values, derived from the schema rather than restated — it
 * appeared as an inline `"quoted" | "template"` at eleven sites across src/emit and src/derive
 * when this alias was introduced (measured 2026-08-06), which was eleven places for the schema to
 * be widened and one of them to be missed.
 *
 * That eleven is a HISTORICAL count and no command reproduces it — the change that motivated the
 * alias is what removed the sites. The figure that stays checkable is the current one, and it only
 * grows: `grep -rn "StaticPathStyle" src/` reports 27 lines as of 2026-08-07 (20 use sites, six
 * imports, and this declaration). The field carries `.default("quoted")`, so `z.infer`'s output is
 * already the non-optional union — `NonNullable` would be noise (verified: both forms compile
 * identically).
 */
export type StaticPathStyle = z.infer<typeof FetchHelperSchema>["staticPathStyle"];

export type ConnectorSpec = z.infer<typeof ConnectorSpecSchema> & {
  readonly title: string;
  readonly id: string;
};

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
 * The tools the servers target registers through the consent registrar: every write or delete
 * tool of a spec that declares `writeScope`.
 *
 * For a spec `parseSpec` accepted that is simply every non-read tool, because the schema requires
 * `writeScope` whenever one exists. The `writeScope` test is what keeps a spec assembled AROUND
 * `parseSpec` — the tests' `parseSpecSansWriteSafety`, which strips the declarations to test a
 * body or a hoist — on the plain registrar: such a tool has no mutation id or scope to register
 * with. One predicate, here beside the fields it reads, because the emitter asks it in four
 * modules (the imports, the read helper, both registration styles) and two copies of it could
 * disagree about which tools are gated.
 */
export function consentWriteTools(spec: Pick<ConnectorSpec, "writeScope" | "tools">): ToolSpec[] {
  return spec.writeScope === undefined ? [] : spec.tools.filter((t) => t.effect !== "read");
}

/** Whether any write tool reads a before-state — a caller of the read helper no GET tool is. */
export function readsPreState(spec: Pick<ConnectorSpec, "writeScope" | "tools">): boolean {
  return consentWriteTools(spec).some((t) => t.preState?.path !== undefined);
}

/**
 * The fetch helper, for code reached only by an HTTP tool — `rest` or `search` — or by a
 * `preState.path`. `ConnectorSpecSchema` requires `fetchHelper` whenever such a tool exists, so
 * reaching here without one means a spec that did not come through `parseSpec`.
 */
export function fetchHelperOf(spec: Pick<ConnectorSpec, "fetchHelper" | "name">): FetchHelperSpec {
  if (spec.fetchHelper === undefined) {
    throw new Error(`${spec.name}: an HTTP tool needs "fetchHelper", and this spec has none`);
  }
  return spec.fetchHelper;
}

/** Whether a tool issues an HTTP request through the fetch helper. */
export function isHttpTool(t: Pick<ToolSpec, "impl">): boolean {
  return t.impl === "rest" || t.impl === "search";
}

/**
 * Whether the connector emits a read fetch helper — the one question both the emitter
 * (src/emit/server/fetch-helper.ts's renderReadHelper) and the validator (which counts the
 * helper's header and base references as callers only when it exists) ask. Here, in the spec
 * language, so src/validate.ts reads it without importing an emitter and the two cannot disagree.
 *
 * rest-kit always has one. Otherwise a non-stub GET tool calls it, and so — on the servers target
 * (`consent`) — does a write tool's before-state read: an unrecoverable write reads its prior state
 * through this helper, so a write-only connector needs it the moment one write is unrecoverable.
 * Standalone registers no before-state read.
 */
export function emitsReadHelper(spec: ConnectorSpec, consent = false): boolean {
  if (spec.style === "rest-kit") return true;
  return (
    spec.tools.some((t) => t.method === "GET" && isHttpTool(t)) || (consent && readsPreState(spec))
  );
}

/**
 * Whether the connector emits a write fetch helper: it has a non-GET tool and is not rest-kit,
 * whose registrar's buildInit carries the write instead.
 */
export function emitsWriteHelper(spec: ConnectorSpec): boolean {
  return spec.style !== "rest-kit" && spec.tools.some((t) => t.method !== "GET");
}

/** A tool's own path and every `pathWhen` guard's, whichever exist. */
function toolPaths(t: ToolSpec): string[] {
  return [...(t.path === undefined ? [] : [t.path]), ...(t.pathWhen ?? []).map((g) => g.path)];
}

/**
 * Whether a query path can carry the shared client's query string as a plain suffix
 * (`searchSuffix`, src/emit/server/query.ts) and send what the `new URL` run sends. Not when it
 * holds a `#` — the suffix would land in the fragment, which `fetch` drops, where `searchParams`
 * puts the query ahead of it — nor a value rendered unencoded (a raw arg or an env accessor),
 * which may carry its own `?` or `#` at runtime: `new URL` parses those apart and then sets the
 * entries, while a suffix would run them into the value.
 */
function suffixableQueryPath(path: string): boolean {
  return parsePathTemplate(path).every((s) =>
    s.kind === "literal" ? !s.text.includes("#") : s.kind === "arg" && s.mode !== "raw",
  );
}

/**
 * Whether the servers target's fetch helpers are the target's shared JSON client —
 * `createJsonGetter` / `createJsonSender` from nimbus-mcp-servers' `shared/env-json-api.ts`, the
 * module its own connectors fetch through — rather than the hand-written `fetch` helpers this
 * generator used to write, which are the very shape that module replaced. The standalone target
 * never does: the SDK ships no such module.
 *
 * The shared client takes the base, a service label and a synchronous header factory, prepends the
 * base to every path and throws on a non-2xx. So a spec keeps the hand-written helpers when it asks
 * for something that contract cannot carry:
 * - `normalizeLeadingSlash` or `jsonFallbackRaw`, which change the helper's own body;
 * - a `client-credentials` header accessor, which is `async` and so is not a header factory;
 * - an absolute tool or guard path (`http…`), which the shared client would prefix with its base
 *   where the hand-written helpers pass it through (they carry that line beside a query tool);
 * - a query path the query string cannot simply be appended to (`suffixableQueryPath`).
 *
 * And `handWritten`, which asks for the hand-written helpers outright.
 *
 * A `query` tool is NOT on that list: under the shared client it builds a relative path with the
 * query string on the end (`renderSearchRun`, src/emit/server/query.ts) rather than the absolute
 * `new URL` the hand-written helpers pass through, which the client would prefix a second time.
 *
 * In `src/spec.ts` rather than the emitter so the deriver can hold a recognized helper to the same
 * question without importing an emitter.
 */
export function usesJsonApiKit(spec: ConnectorSpec): boolean {
  const fh = spec.fetchHelper;
  if (fh === undefined || spec.style === "rest-kit" || fh.handWritten === true) return false;
  if (fh.normalizeLeadingSlash === true || fh.jsonFallbackRaw === true) return false;
  if (spec.tools.some((t) => toolPaths(t).some((p) => p.startsWith("http")))) return false;
  const queryPaths = spec.tools.flatMap((t) => [
    ...(t.query === undefined || t.path === undefined ? [] : [t.path]),
    ...(t.pathWhen ?? []).flatMap((g) => (g.query === undefined ? [] : [g.path])),
  ]);
  if (queryPaths.some((p) => !suffixableQueryPath(p))) return false;
  const headers = spec.env.find((e) => e.local === fh.headers);
  return headers?.auth !== "client-credentials";
}

/**
 * Whether an env entry is exactly what `shared/env-json-api.ts`'s `envAuthHeaders` builds, so a
 * shared-client config can call that in place of the accessor: one required token, read through
 * `requiredEnv`, sent as `<scheme> <token>` in `Authorization` (`auth: "bearer"`, `authScheme` the
 * scheme) or bare in one named header (`auth: "headers"`, the call's `scheme: ""`), then `Accept`
 * and any `extraHeaders`. The header SET is the accessor's; only the object's key order moves,
 * since the shared helper spreads its `extra` after `Accept` (and `EnvSchema` refuses an extra
 * header named `Accept`, so nothing it adds can override that one).
 *
 * Not a defaulted read (the helper throws where `optionalEnv` would fall back), not a `tokenLocal`
 * split (its reader is a second function the helper has no seat for), and one var only. 30 of the
 * 36 live `envAuthHeaders` calls in nimbus-mcp-servers are this inline form (measured 2026-12-08
 * at 24ae1f0 by grepping its connectors' sources for `headers: envAuthHeaders`).
 *
 * In `src/spec.ts` for the reason `usesJsonApiKit` is: the deriver must refuse an accessor the
 * emitter would have inlined, without importing the emitter.
 */
export function inlinesAuthHeaders(e: EnvSpec): boolean {
  if (e.auth !== "bearer" && e.auth !== "headers") return false;
  return e.vars.length === 1 && e.default === undefined && e.tokenLocal === undefined;
}

/**
 * The env entry a shared-client module passes to `envAuthHeaders` instead of emitting as an
 * accessor: the one `fetchHelper.headers` names, when `inlinesAuthHeaders` holds. `jsonApi` is
 * whether the module fetches through that client at all — the servers target and `usesJsonApiKit`.
 */
export function authHeadersEntry(spec: ConnectorSpec, jsonApi: boolean): EnvSpec | undefined {
  if (!jsonApi) return undefined;
  const entry = spec.env.find((e) => e.local === spec.fetchHelper?.headers);
  return entry !== undefined && inlinesAuthHeaders(entry) ? entry : undefined;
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

function preflightOutOfScope(input: unknown): void {
  if (typeof input !== "object" || input === null) return;
  const tools = (input as { tools?: unknown }).tools;
  if (!Array.isArray(tools)) return;
  for (const t of tools) {
    if (typeof t !== "object" || t === null) continue;
    for (const [key, why] of Object.entries(OUT_OF_SCOPE_TOOL_KEYS)) {
      if (key in t) {
        throw new Error(`"${key}" is not a supported tool field: ${why}.`);
      }
    }
  }
}

/**
 * Render an issue's path the way a human editing spec JSON by hand reads it: dotted keys,
 * bracketed array indices — `tools[0].args.limit`, never `tools.0.args.limit`, in which the `0`
 * could be an array position or an object key literally named `"0"`. JSON Pointer (`/tools/0/…`)
 * makes the same distinction unambiguous for a machine; this string is for the person who wrote
 * the JSON, so brackets read closer to how they typed the array index than a slash would.
 *
 * The first segment gets NO leading dot, and that arm needs an ANCHORED assertion to be tested
 * at all: dropping it yields `.tools[0].args.limit.max`, which still CONTAINS
 * `tools[0].args.limit.max`, so every unanchored `toContain`/`toMatch` in test/spec.test.ts
 * stayed green when it was mutated out. The assertions that guard it match `/^ {2}…/` against a
 * line, pinning the indent the line actually starts with.
 *
 * Module-private: `parseSpec` below is its only caller. An export is a contract, and this one
 * has no second consumer.
 */
function formatIssuePath(path: readonly PropertyKey[]): string {
  if (path.length === 0) return "(root)";
  let out = "";
  for (const seg of path) {
    if (typeof seg === "number") {
      out += `[${seg}]`;
    } else {
      out += out.length === 0 ? String(seg) : `.${String(seg)}`;
    }
  }
  return out;
}

/**
 * Walk the RAW input (before Zod applies defaults or transforms) by an issue's own path, so the
 * error line can show what was actually rejected there rather than only where. This reads the
 * caller's input directly instead of Zod's own per-issue `input` (available via `{ reportInput:
 * true }`) because that field reports the value at the schema level the issue's check RAN at —
 * for a `superRefine` on `ToolSchema` that adds an issue at a relative path like
 * `["query", 0, "arg"]`, Zod's `input` is the whole tool object, not the query entry's `arg`
 * string. Re-resolving the issue's full (already-absolute) `path` against the original input
 * lands on the same specific value for every issue kind, built-in or custom — verified against
 * both in a scratch script before writing this.
 */
function valueAtPath(input: unknown, path: readonly PropertyKey[]): unknown {
  let cur = input;
  for (const seg of path) {
    if (typeof cur !== "object" || cur === null) return undefined;
    cur = (cur as Record<PropertyKey, unknown>)[seg];
  }
  return cur;
}

/**
 * How much of a rejected value an error line shows.
 *
 * A root-level issue has an EMPTY path, so the value at it is the whole spec: an unrecognized
 * top-level key printed the entire file back on one line — 387 characters for the smallest spec
 * this repo's tests use, 3,169 for `fixtures/dependencytrack.spec.json`, and unbounded for a
 * spec a user wrote. The received value is here to identify what was rejected, not to reproduce
 * it, and 120 characters is well past every scalar a spec writes (a `name`, a `local`, a `base`)
 * while cutting an object dump down to something that still reads as one line.
 */
const RECEIVED_MAX_CHARS = 120;

/**
 * The `(…)` half of an error line: what was at the issue's path, rendered as JSON.
 *
 * The `undefined` branch is not a defensive shrug. `JSON.stringify` returns `undefined` — the
 * value, not the string — for everything JSON cannot represent, and a MISSING REQUIRED KEY is
 * exactly that case, and the commonest failure in a hand-written spec. Interpolated, it printed
 * the bare token `undefined`: the one rendering on these lines that is not a JSON literal,
 * sitting where `"ten"`, `null` and `42` all appear as themselves. It says so in words instead.
 */
function formatReceived(input: unknown, path: readonly PropertyKey[]): string {
  const json = JSON.stringify(valueAtPath(input, path));
  if (json === undefined) return "no JSON value there — usually a missing key";
  const shown = json.length > RECEIVED_MAX_CHARS ? `${json.slice(0, RECEIVED_MAX_CHARS)}…` : json;
  return `received ${shown}`;
}

/**
 * The message an issue carries — or, for a record KEY rejection, the messages of the checks the
 * key actually failed.
 *
 * zod 4 wraps a key-schema failure in an `invalid_key` issue whose own message is the generic
 * "Invalid key in record", with the real ones nested in its `issues` array. Only one field has a
 * key schema (`tools[].args`), and everything that field's rule has to say was landing in that
 * nested array and going nowhere: `{ "data-items": … }` reported "Invalid key in record" and not
 * "argument name must be a valid JS identifier", which pre-dates the reserved-word rule by every
 * release this schema has had. Unwrapped here rather than at the key schema, because the
 * flattening is Zod's and one line at the formatter is the whole of it.
 */
function issueMessage(issue: z.core.$ZodIssue): string {
  if (issue.code !== "invalid_key" || issue.issues.length === 0) return issue.message;
  return issue.issues.map((nested) => nested.message).join("; ");
}

export function parseSpec(input: unknown): ConnectorSpec {
  preflightOutOfScope(input);
  const parsed = ConnectorSpecSchema.safeParse(input);
  if (!parsed.success) {
    const lines = parsed.error.issues.map(
      (i) => `  ${formatIssuePath(i.path)}: ${issueMessage(i)} (${formatReceived(input, i.path)})`,
    );
    throw new Error(`Invalid connector spec:\n${lines.join("\n")}`);
  }
  const s = parsed.data;
  return { ...s, title: s.title ?? capitalize(s.name), id: s.id ?? `com.nimbus.${s.name}` };
}
