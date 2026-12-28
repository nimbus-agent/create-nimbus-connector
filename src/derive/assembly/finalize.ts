/** The last pass over derived tools: effects, style votes and the final parse. */

import type { StaticPathStyle } from "../../spec.ts";
import { blocked } from "../blockers.ts";
import type { SchemaShape } from "../server/args.ts";
import type { Derivation } from "./derivation.ts";

/**
 * `effect` is NOT uniquely recoverable, and this function does not pretend otherwise.
 *
 * src/emit/manifest.ts computes hitlRequired as the deduplicated SET of non-read effects, and
 * src/server.ts does not depend on `effect` at all — so every attribution producing the observed
 * set emits identical bytes, and the byte-compare cannot tell a right one from a wrong one. The
 * corpus proves the ambiguity is real rather than theoretical: `dagster` POSTs GraphQL queries
 * and `ramp` POSTs to exchange an OAuth token, neither of which is a write.
 *
 * So: attribute the effect the method suggests, ONLY to tools that can carry it, and refuse when
 * the observed set cannot be reproduced. --from-connector reports the attribution as unverified,
 * because for its purposes — a spec a human will edit — semantically wrong is a real cost even
 * when byte-identical.
 *
 * A recognized STUB is a second, silent candidate for every effect attributed below, and is
 * treated as one (Task 7 follow-up): `ToolSchema`'s refine that pins a GET tool to
 * `effect: "read"` explicitly excludes `impl: "stub"`, so a stub may declare "write" or "delete"
 * freely, with no `method` for this function to ever notice — it can only ever fall through to
 * the unattributed branch below. A single non-stub candidate is therefore no longer "the only
 * attribution reproducing the observed set" the moment a stub is also in the tool list: the
 * author could have written the effect on the stub instead, and `emitManifest`'s deduplicated-SET
 * `hitlRequired` cannot tell the difference either way.
 */
export type EffectAttribution = {
  tools: Record<string, unknown>[];
  /**
   * Effects not forced by the evidence — assigned to MORE THAN ONE tool, OR assigned to any tool
   * at all while a stub sits in the list (see this function's own docstring for why a stub is a
   * candidate too, despite never appearing in `counts` itself). With neither condition, a single
   * candidate is the only attribution reproducing the observed set, so it is correct.
   */
  ambiguous: string[];
};

export function attributeEffects(
  tools: readonly Record<string, unknown>[],
  hitlRequired: readonly string[],
): EffectAttribution | undefined {
  const wanted = new Set(hitlRequired);
  // A module that registers writes through the consent registrar has already said WHICH tools are
  // writes: exactly the ones carrying a config (`mutates`), since `consentWriteTools` routes every
  // non-read tool there and nothing else. So only those are candidates — a POST registered through
  // `reg` is a read, the `dagster` case above — and each of them must end up with an effect.
  const consent = tools.some((t) => t.mutates !== undefined);
  const out = tools.map((t): Record<string, unknown> => {
    if (consent && t.mutates === undefined) return { ...t };
    const method = t.method;
    if (method === "DELETE" && wanted.has("delete")) return { ...t, effect: "delete" };
    if (typeof method === "string" && method !== "GET" && wanted.has("write")) {
      return { ...t, effect: "write" };
    }
    // A consent stub or `cli` write carries no method to suggest one, so it takes whichever
    // effect is wanted — flagged ambiguous below, as every effect is beside a stub.
    if (consent && (t.impl === "stub" || t.impl === "cli")) {
      if (wanted.has("write")) return { ...t, effect: "write" };
      if (wanted.has("delete")) return { ...t, effect: "delete" };
    }
    return { ...t };
  });
  // Every methodless candidate took "write" when both were wanted, so "delete" may be unclaimed.
  // The LAST methodless one takes it — any choice reproduces the same set, and the result is
  // reported as ambiguous below — provided "write" survives on some other tool: a second
  // methodless one, or a tool whose method said "write" (a REST POST beside a cli delete).
  if (consent && wanted.has("delete") && !out.some((t) => t.effect === "delete")) {
    const methodless = out.filter(
      (t) => t.mutates !== undefined && (t.impl === "stub" || t.impl === "cli"),
    );
    const last = methodless.at(-1);
    if (last !== undefined && out.some((t) => t !== last && t.effect === "write")) {
      last.effect = "delete";
    }
  }
  if (consent && out.some((t) => t.mutates !== undefined && t.effect === undefined)) {
    return undefined;
  }
  // The set the emitter would now compute must equal the one observed, in both directions.
  const counts = new Map<string, number>();
  for (const t of out) {
    const e = t.effect;
    if (typeof e === "string") counts.set(e, (counts.get(e) ?? 0) + 1);
  }
  if (counts.size !== wanted.size) return undefined;
  for (const e of wanted) {
    if (!counts.has(e)) return undefined;
  }
  // See this function's own docstring: a stub is a free extra candidate for every effect
  // attributed above, so `n > 1` alone (which a stub never contributes to, having no `method`)
  // understates the ambiguity whenever one is present.
  const hasStub = tools.some((t) => t.impl === "stub" || (consent && t.impl === "cli"));
  return {
    tools: out,
    ambiguous: [...counts].filter(([, n]) => n > 1 || hasStub).map(([e]) => e),
  };
}

/**
 * `staticPathStyle` from the SET of tools whose path is fully static — the only ones that carry
 * evidence at all.
 *
 * A static path renders `"…"` under `quoted` and `` `…` `` under `template`, and Biome never
 * rewrites one into the other (unlike `argsSchemaStyle` below, there is no reformatting hazard
 * here), so every tool that recognizePath reports a `staticStyle` for is unambiguous evidence of
 * the connector's own convention. A tool with a dynamic path abstains — `recognizePath` leaves
 * `staticStyle` unset for one (src/emit/server/path-template.ts's `RenderContext.staticStyle`:
 * it "has no effect on a path with any dynamic segment", so the emitter's choice is invisible on
 * that tool) — and abstaining tools neither vote nor block.
 *
 * Two DECISIVE tools disagreeing is a module this emitter cannot have written — it writes one
 * value per connector, never per tool — so that case reports `ok: false` rather than picking a
 * winner; the caller turns it into `blocked("style:mixed-static-path", …)`.
 */
export function voteStaticPathStyle(
  styles: readonly (StaticPathStyle | undefined)[],
): { ok: true; value: StaticPathStyle | undefined } | { ok: false } {
  const decisive = styles.filter((s): s is StaticPathStyle => s !== undefined);
  if (new Set(decisive).size > 1) return { ok: false };
  return { ok: true, value: decisive[0] };
}

/**
 * `argsSchemaStyle` from the SET of emitted arg schemas. Asymmetric on purpose — an earlier
 * draft of this recognizer voted symmetrically (multi-line -> "expanded" the same way a
 * one-liner -> "inline") and that was wrong, measured against the fixtures, not merely
 * suspected.
 *
 * A one-line non-empty `z.object({ … })` is decisive: `renderZodSchema`'s expanded branch
 * (src/emit/server/args.ts) always writes one field per line, so it can NEVER produce a
 * one-liner for a non-empty object — seeing one proves "inline" outright.
 *
 * Multi-line is NOT the mirror of that. Biome (`lineWidth: 100`) re-wraps an over-long inline
 * schema into bytes byte-identical to the expanded form, so "every schema this connector emits
 * is multi-line" is consistent with either "expanded", or "inline" where every schema happened
 * to be too long to stay on one line. Voting "expanded" in that case is nonetheless byte-safe —
 * measured, not assumed: `test/derive/style-recovery.test.ts`'s Step 6b check forces this vote's
 * output back onto every fixture in `fixtures/` — the list is read from the directory, so no
 * count is restated here — and requires byte-identical re-emission. Forcing
 * `argsSchemaStyle: "expanded"` on an inline connector whose schemas are all wrapped (zzsearch,
 * zzwriterest) reproduces the original bytes; discord and google-meet carry a short schema that
 * stayed a one-liner, so the decisive rule above catches those before the multi-line fallback
 * would ever run.
 *
 * `propertyCount === 0` (an empty `z.object({})`, identical under both styles) is excluded from
 * `nonEmpty` and never votes either way. Unlike `voteStaticPathStyle`, this never blocks: a
 * single one-liner settles the question outright, so there is no disagreement case to refuse.
 */
export function voteArgsSchemaStyle(
  schemas: readonly SchemaShape[],
): "inline" | "expanded" | undefined {
  const nonEmpty = schemas.filter((s) => s.propertyCount > 0);
  if (nonEmpty.some((s) => s.oneLine)) return "inline";
  if (nonEmpty.length > 0) return "expanded";
  return undefined;
}

/**
 * The three steps both assemblies end with, and the two refusals they can raise — the connector-wide
 * style votes, then the effect attribution.
 *
 * `deriveRestKitSpec` and `deriveSharedStyleSpec` carried a byte-identical copy of this, comments
 * included, which is the reason it is one function rather than a shape repeated twice. It runs last
 * in both for the reason the attribution comment gives: every earlier check says "this shape was
 * not recognized", and this one says "the shape WAS recognized, but no attribution of it reproduces
 * what the manifest declares".
 *
 * `staticPathStyle` comes back already reduced to what the spec should carry — `undefined` when the
 * vote was undecided OR landed on `FetchHelperSchema`'s own `"quoted"` default, so a connector
 * using the default stays byte-comparable with the hand-written fixtures. Both callers spread the
 * result rather than re-deciding it, which is what stops the two from drifting on the default.
 */
export function finalizeTools(
  shapes: {
    readonly staticPathStyles: readonly (StaticPathStyle | undefined)[];
    readonly schemaShapes: readonly SchemaShape[];
  },
  tools: readonly Record<string, unknown>[],
  hitlRequired: readonly string[],
):
  | Derivation
  | {
      readonly staticPathStyle: StaticPathStyle | undefined;
      readonly argsSchemaStyle: "inline" | "expanded" | undefined;
      readonly attribution: EffectAttribution;
    } {
  // Tools disagreeing on a connector-wide convention their own emitter can only have written
  // one value for — see voteStaticPathStyle's own docstring for why this is a refusal rather
  // than a pick.
  const staticVote = voteStaticPathStyle(shapes.staticPathStyles);
  if (!staticVote.ok) {
    return blocked(
      "style:mixed-static-path",
      "tools disagree on whether a fully static path renders quoted or as a template literal",
    );
  }

  const argsStyle = voteArgsSchemaStyle(shapes.schemaShapes);
  const attribution = attributeEffects(tools, hitlRequired);
  if (attribution === undefined) {
    return blocked(
      "manifest:unattributable-hitl",
      `hitlRequired ${JSON.stringify(hitlRequired)} is not reproduced by any ` +
        "attribution of this connector's tool methods",
    );
  }

  return {
    staticPathStyle: staticVote.value === "quoted" ? undefined : staticVote.value,
    // Reduced here for the same reason and in the same place as `staticPathStyle` above: both
    // callers spread it through `optional`, which omits on `undefined` alone, so the "is this the
    // schema default" question is answered once instead of at each of the two call sites.
    argsSchemaStyle: argsStyle === "inline" ? undefined : argsStyle,
    attribution,
  };
}
