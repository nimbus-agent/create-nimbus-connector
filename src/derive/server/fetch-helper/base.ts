/** The base URL a fetch helper prefixes to every path, read back from its emitted form. */

import type { AstNode } from "../../ast.ts";
import {
  callArgs,
  calleeOf,
  constDecl,
  identName,
  isIdent,
  stringLit,
  templateLiteral,
} from "../../read.ts";

/**
 * Resolve an Identifier's name against a top-level `const <name> = "<literal>";` in the same
 * module — the read side of `renderBaseConst` (src/emit/server/fetch-helper.ts), which writes
 * exactly that shape when `fetchHelper.baseConst` is set. A name that resolves to anything else
 * (a `let`, an import, a computed initializer such as `someExpression()`) is refused rather than
 * partially read: resolving loosely would invent a base, and a connector requesting the wrong
 * host is a worse outcome than a visible blocker. Shared by `reconstructBase` (hand-rolled) and
 * `matchRestUrlConst` (rest-kit) below — both read the identical const shape.
 */
export function resolveConstString(
  name: string,
  statements: readonly AstNode[],
): { text: string; statement: AstNode } | undefined {
  for (const stmt of statements) {
    const decl = constDecl(stmt);
    if (decl?.name !== name) continue;
    const text = stringLit(decl.init);
    return text === undefined ? undefined : { text, statement: stmt };
  }
  return undefined;
}

/** What `reconstructBase` recovers: the base text, and — only for a hoisted base — the const's name and its own statement (for the caller to claim). */
type ReconstructedBase = {
  readonly base: string;
  readonly baseConst?: string;
  readonly constStatement?: AstNode;
};

/**
 * Reconstruct the full base URL from the template literal, handling env variable references and
 * a hoisted base const. For `` `https://${siteHost()}${path}` ``, extracts
 * "https://${env.siteHost}". For `` `${BASE}${path}` ``, resolves `BASE` against `statements`
 * and extracts the literal it holds, recording `baseConst: "BASE"`. The last expression is the
 * path variable and is excluded from the base.
 */
/** One non-final interpolation's contribution to the base — its text, and the const it resolved through when it was a hoisted base. */
type BaseSegment = {
  readonly text: string;
  readonly baseConst?: string;
  readonly constStatement?: AstNode;
};

/**
 * One non-final interpolation of the base template, resolved to the text it contributes.
 *
 * `sole` says this is the ONLY non-final expression, and it is what gates the hoisted-base
 * identifier branch — not a judgment call, but what the emitter can produce. `renderBaseConst`
 * writes exactly ONE const holding the ENTIRE base (`const ${baseConst} = ${JSON.stringify(base)};`),
 * and FetchHelperSchema's own refine (spec.ts) forbids mixing that const with a `${env.X}` accessor.
 * So `` `${BASE}${path}` `` is the only shape a hoisted base can produce; `` `${A}${B}${path}` ``
 * (two consts — unproducible, `baseConst` is a single name with nowhere to put the second) and
 * `` `${BASE}${apiVersion()}${path}` `` (a const beside an accessor — the schema refinement forbids
 * the combination) are both refused, by falling through to the zero-argument-call path below, which
 * rejects a bare Identifier outright.
 *
 * Split from `reconstructBase` because the two questions are different: that function walks the
 * template and decides which pieces are base at all, this one decides what a single piece MEANS.
 * The branch here is the only part that reads `statements`, and it reads them for one reason —
 * resolving a hoisted const — which is why the statement list is threaded no further.
 */
function baseSegmentFor(
  expr: AstNode | undefined,
  sole: boolean,
  statements: readonly AstNode[],
): BaseSegment | undefined {
  const identifier = identName(expr);
  if (sole && identifier !== undefined) {
    const resolved = resolveConstString(identifier, statements);
    if (resolved === undefined) return undefined;
    return { text: resolved.text, baseConst: identifier, constStatement: resolved.statement };
  }

  const args = callArgs(expr);
  if (args?.length !== 0) return undefined;
  const name = identName(calleeOf(expr));
  if (name === undefined) return undefined;
  return { text: `\${env.${name}}` };
}

export function reconstructBase(
  template: AstNode,
  statements: readonly AstNode[],
  pathVar: string,
): ReconstructedBase | undefined {
  const t = templateLiteral(template);
  if (t === undefined) return undefined;
  const { quasis, expressions } = t;

  // The last expression is the path variable — pinned to the one this helper actually declares
  // (`pathPart` when it normalizes a leading slash, `path` otherwise), not merely "some
  // identifier". Accepting any name recovers byte-identical fields from a helper that
  // interpolates something else entirely and re-emits a URL it never requested: a wrong claim
  // rather than a rejection. Drop it and the trailing quasi.
  if (expressions.length === 0 || quasis.length === 0) return undefined;
  if (!isIdent(expressions.at(-1), pathVar)) return undefined;

  // Reconstruct: concatenate quasis[0..n-2] and expressions[0..n-2],
  // then the first n-1 quasis' cooked values.
  const parts: string[] = [];
  const numToUse = expressions.length - 1;
  let baseConst: string | undefined;
  let constStatement: AstNode | undefined;

  for (let i = 0; i <= numToUse; i++) {
    const cooked = quasis[i];
    if (cooked === undefined) return undefined;
    parts.push(cooked);
    if (i === numToUse) continue;

    const segment = baseSegmentFor(expressions[i], numToUse === 1, statements);
    if (segment === undefined) return undefined;
    parts.push(segment.text);
    // Assigned unconditionally rather than under a guard: `baseSegmentFor` only ever reports a
    // const when `sole` is true, and `sole` means this loop body runs exactly once — so there is
    // no iteration that could overwrite a recovered name with `undefined`.
    baseConst = segment.baseConst;
    constStatement = segment.constStatement;
  }

  // The quasi trailing the path expression (quasis[numToUse + 1], i.e. the template's LAST
  // quasi) is never pushed onto `parts` above — it comes after the identifier this function
  // treats as the path, so it is not part of the base. It is only safe to drop when it is
  // empty: `` `https://api.example.com${path}` `` has "" there, but
  // `` `https://api.example.com${path}.json` `` has ".json", and dropping that unchecked
  // derives base "https://api.example.com" while silently losing the ".json" suffix — a wrong
  // claim, not a rejection. Reject instead.
  if (quasis[numToUse + 1] !== "") return undefined;

  return { base: parts.join(""), baseConst, constStatement };
}
