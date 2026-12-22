/** The header object an auth accessor returns. */

import type { AstNode } from "../../ast.ts";
import { isIdent, type Prop, quoteMinimalProps, stringLit, templateLiteral } from "../../read.ts";
import type { EnvEntry } from "./entry.ts";
import type { ReadLine } from "./read-lines.ts";

/**
 * The Authorization template `authProps` writes — `` `<scheme> ${<value>}` `` — reporting the
 * scheme and checking the value node. Returns the scheme WITHOUT its trailing space, or
 * undefined when the node is not that shape.
 *
 * Shared between the fused reading (classifyAuthReturn) and the split one
 * (matchSplitBearerWrapper) because the emitter writes one template for both; a second copy is
 * how the two would drift, which is `src/spec.ts`'s own IDENTIFIER_RE lesson.
 */
export function matchSchemeTemplate(
  node: AstNode,
  valueMatches: (expr: AstNode) => boolean,
): string | undefined {
  const t = templateLiteral(node);
  if (t?.expressions.length !== 1 || t.quasis[1] !== "") return undefined;
  const head = t.quasis[0];
  // `!head?.endsWith(" ")` covers both cases the long form spelled out: an absent head
  // makes the optional chain `undefined`, and `!undefined` is true, so it returns here
  // exactly as before.
  if (!head?.endsWith(" ")) return undefined;
  const scheme = head.slice(0, -1);
  // The same allowlist EnvSchema enforces. A head this rejects is bytes no spec produces, so
  // claiming it would derive a spec that re-emits differently.
  if (!/^[A-Za-z][A-Za-z0-9-]*$/.test(scheme)) return undefined;
  return valueMatches(t.expressions[0]!) ? scheme : undefined;
}

/** `"Bearer"` is the emitter's default and is recorded as an ABSENT field, never as a value. */
export function schemeField(scheme: string): Pick<EnvEntry, "authScheme"> {
  return scheme === "Bearer" ? {} : { authScheme: scheme };
}

type AuthShape =
  | ({ auth: "bearer" } & Pick<EnvEntry, "authScheme" | "extraHeaders">)
  | ({ auth: "headers"; headerNames: string[] } & Pick<EnvEntry, "extraHeaders">);

/**
 * Split a recovered property list into the leading auth properties and the trailing STATIC
 * ones, given how many auth properties the shape expects. Every trailing property must have a
 * string-literal value — that is the whole of what `extraProps` can write, and a computed value
 * in that position is a shape no spec regenerates.
 *
 * Returns undefined when a non-literal is found, rather than stopping early: a static run
 * followed by a computed property is not "a shorter static run", it is a different object.
 */
export function splitExtraHeaders(
  rest: readonly Prop[],
  authCount: number,
): { readonly auth: Prop[]; readonly extras: Record<string, string> } | undefined {
  if (rest.length < authCount) return undefined;
  const extras: Record<string, string> = {};
  const seen = new Set<string>();
  for (const prop of rest.slice(authCount)) {
    const value = stringLit(prop.value);
    if (value === undefined) return undefined;
    // A repeat would OVERWRITE, and the entry would derive to a spec re-emitting one property
    // where the module had two — the same "claimed function regenerating non-identical bytes"
    // this file closed once already at `classifyAuthReturn`, and equally invisible to every gate.
    // Case-insensitively, because `EnvSchema` refuses two `extraHeaders` keys differing only in
    // case: recovering both would hand back a spec this repo's own `parseSpec` rejects.
    const lower = prop.key.toLowerCase();
    if (seen.has(lower)) return undefined;
    seen.add(lower);
    extras[prop.key] = value;
  }
  return { auth: rest.slice(0, authCount), extras };
}

/** Omitted when empty, so an accessor with no static headers derives a minimal spec. */
export function extrasField(extras: Record<string, string>): Pick<EnvEntry, "extraHeaders"> {
  return Object.keys(extras).length === 0 ? {} : { extraHeaders: extras };
}

/**
 * The inverse of `headerObjectLines` (src/emit/server/env.ts): a returned header object's
 * properties up to, and not including, its closing `Accept: "application/json"`. That function
 * appends the `Accept` LAST, bare and verbatim, to every header object a synchronous accessor
 * returns — `returnLines`, `renderBasic` and `renderSplitAccessor`'s wrapper all write through it
 * — so anything else in that position is refused rather than guessed at, and so is an object
 * with nothing in front of it: every one of those shapes carries at least one auth property.
 *
 * One reader for the three recognizers of that one emitter function — `classifyAuthReturn`,
 * `matchSplitBearerWrapper` and `matchBasicHeaderObject` — on `isStringRecord`'s reasoning: they
 * carried this prelude verbatim, three places for the next tightening to be applied twice.
 *
 * `quoteMinimalProps` is the pin, NOT `bareKeyedProps`, and for the same reason in all three: any
 * key in front of the `Accept` can come from a spec field — `headerNames` for `auth: "headers"`,
 * and `extraHeaders` for `extraProps`' static run — and the emitter quotes such a key exactly when
 * `IDENTIFIER_RE` rejects it. So datadog's `"DD-API-KEY"` and intercom's `"Intercom-Version"` must
 * arrive quoted while the trailing `Accept` must not. Nor is `objectProps` the answer: it merges an
 * Identifier key and a same-named StringLiteral key into one resolved name, so `{ "Authorization":
 * …, "Accept": … }` classified the same as the bare form `returnLines` actually writes — a claimed
 * function regenerating non-identical bytes from an identical `EnvEntry`, which no gate can see.
 * Both mistakes are the same wrong claim, pointed opposite ways.
 */
export function headerObjectProps(arg: AstNode | undefined): Prop[] | undefined {
  const properties = quoteMinimalProps(arg);
  if (properties === undefined || properties.length < 2) return undefined;
  const last = properties.at(-1)!;
  if (last.key !== "Accept" || stringLit(last.value) !== "application/json") return undefined;
  return properties.slice(0, -1);
}

/**
 * The two auth return shapes `returnLines` writes: `auth: "bearer"`'s
 * `{ Authorization: \`Bearer ${binding}\`, Accept: "application/json" }`, and
 * `auth: "headers"`'s `{ <name>: <binding>, ..., Accept: "application/json" }` with one entry
 * per var in declaration order — each optionally followed by `extraProps`' run of static headers.
 * Both always end with the literal `Accept: "application/json"` property — anything else in that
 * position, or a property that isn't a plain key/value pair, is rejected rather than guessed at.
 */
export function classifyAuthReturn(
  arg: AstNode,
  reads: readonly ReadLine[],
): AuthShape | undefined {
  // Through `headerObjectProps`, whose docstring is why the keys are read quote-minimal and
  // nothing looser — the widening an earlier version of this comment disclosed and accepted.
  const rest = headerObjectProps(arg);
  if (rest === undefined) return undefined;

  if (reads.length === 1) {
    const split = splitExtraHeaders(rest, 1);
    const prop = split?.auth[0];
    if (split !== undefined && prop?.key === "Authorization") {
      const scheme = matchSchemeTemplate(prop.value, (expr) => isIdent(expr, reads[0]!.binding));
      if (scheme !== undefined) {
        return { auth: "bearer", ...schemeField(scheme), ...extrasField(split.extras) };
      }
    }
  }

  const headerSplit = splitExtraHeaders(rest, reads.length);
  if (headerSplit !== undefined) {
    const headerNames: string[] = [];
    for (let i = 0; i < reads.length; i++) {
      const prop = headerSplit.auth[i]!;
      if (!isIdent(prop.value, reads[i]!.binding)) return undefined;
      headerNames.push(prop.key);
    }
    return { auth: "headers", headerNames, ...extrasField(headerSplit.extras) };
  }

  return undefined;
}
