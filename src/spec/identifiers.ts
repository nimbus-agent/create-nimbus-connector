/** The rule every spec field that becomes an emitted identifier is held to. */

import { z } from "zod";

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
 * `protected`, `public` and `eval` come from, five words neither of the parser's own keyword
 * tables carries because strict mode, not the tokenizer, is what reserves them (`arguments` was
 * the sixth until parser 8.1 listed it) — plus
 * twenty TypeScript type-space spellings added as controls. Each was then put through the real
 * generator in each of the ten identifier positions the spec language has, for both targets, and
 * the emitted files were handed to the real Biome. A word is here if and only if Biome refused to
 * parse the result.
 *
 * **95 candidates, 48 of them here**, measured against @babel/parser 8.0.4 and
 * @babel/helper-validator-identifier 8.0.4 — the versions are stated because the count moves with
 * them, and a count with nothing to date it is what this repository's own rule forbids. Parser
 * 8.1.9 adds `struct` and `sync`, which parse in every declaration: 97 candidates, the same 48.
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

export function identifierField(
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
