import {
  type ConnectorSpec,
  capitalize,
  type EnvSpec,
  inlinesAuthHeaders,
  type StaticPathStyle,
  titleIdentifier,
  usesJsonApiKit,
} from "../spec.ts";
import { type AstNode, parseModule } from "./ast.ts";
import { type Blocker, blockerFor } from "./blockers.ts";
import { type ClaimSet, createClaimSet } from "./claims.ts";
import { deriveManifest, type ManifestFields, MissingManifestKey } from "./manifest.ts";
import { importSource } from "./read.ts";
import { recognizeSearchFilter } from "./search-filter.ts";
import type { SchemaShape } from "./server/args.ts";
import {
  type Bootstrap,
  bootstrapFailureKind,
  recognizeBootstrap,
  recognizeServersFrame,
} from "./server/bootstrap.ts";
import {
  assembleCliBlock,
  CLI_JSON_KIT,
  type CliRunner,
  NIMBUS_SPAWN,
  RUN_CLI_JSON,
  recognizeAwsEnv,
  recognizeCliRunner,
} from "./server/cli.ts";
import { type EnvEntry, recognizeEnv } from "./server/env.ts";
import {
  AUTH_HEADERS_LOCAL,
  type AuthHeadersEntry,
  type FetchHelperFields,
  type RecognizedFetchHelper,
  type RecognizedWriteHelper,
  recognizeFetchHelper,
  recognizeJsonApiHelpers,
  recognizeRestFetchHelper,
  recognizeWriteHelper,
} from "./server/fetch-helper.ts";
import type { Frame } from "./server/frame.ts";
import { frameFailureKind, isStandaloneKitImport, recognizeFrame } from "./server/index.ts";
import { kitImportMismatch } from "./server/kit-imports.ts";
import type { BasePrefix } from "./server/query.ts";
import { claimSearchImports, type SearchToolFields } from "./server/search.ts";
import { recognizeTools, type ToolFields } from "./server/tools-hand.ts";
import {
  recognizeRestRegistrar,
  recognizeRestTools,
  recognizeRestWriteRegistrar,
} from "./server/tools-rest.ts";

/**
 * `filter` is `src/search-filter.ts`'s text, supplied whenever the directory being read has one
 * — `undefined` for a connector that never declares a search tool. An absent filter file
 * alongside a RECOGNIZED search tool is a blocker (see `deriveSharedStyleSpec`), not a silent
 * omission: a search tool whose filter cannot be read must not derive a spec that regenerates a
 * connector with a different filter.
 */
export type SourceFiles = {
  server: string;
  manifest: string;
  filter?: string;
  /**
   * `src/tools.ts`. Required for a servers-target connector, whose `server.ts` is only the
   * bootstrap — every tool, helper and import the recognizers read lives here. Optional in the
   * type because a standalone connector is one file and has none; its absence on the servers
   * target is a `missing-file:src/tools.ts` blocker, the same one `deriveFromDirectory` reports.
   */
  tools?: string;
  /**
   * `server` already parsed, for a caller that parsed it to decide the target
   * (`deriveFromDirectory`) and would otherwise make `deriveSpec` parse the same text again.
   * It must be the parse of exactly `server`; nothing checks that, because the one caller that
   * sets it holds both from the same read.
   */
  serverStatements?: AstNode[];
  /**
   * `README.md`, read for one thing: the `# <title> Connector` heading `emitReadme` writes, which
   * is the only place `title` reaches the output verbatim — see `withReadmeTitle`. Optional, and
   * never a blocker when absent: no recognizer depends on it.
   */
  readme?: string;
};

/**
 * The module the recognizers read, with the text it was parsed from and, when it is not
 * `src/server.ts`, the file name its blockers carry (see `Blocker.file`). On the servers target
 * that module is `src/tools.ts`; on standalone it is the single `src/server.ts`.
 */
type ModuleSource = { readonly source: string; readonly file?: string };

function moduleBlocker(node: AstNode, module: ModuleSource): Blocker {
  return blockerFor(node, module.source, module.file);
}

/** A shape recognized by `recognizeSearchTool` rather than `recognizeOne` — see `SearchToolFields`'s own docstring for why `impl` is the discriminant. */
function isSearchTool(t: ToolFields | SearchToolFields): t is SearchToolFields {
  return (t as SearchToolFields).impl === "search";
}

export type Derivation =
  | {
      ok: true;
      spec: Record<string, unknown>;
      $effectAmbiguity?: string[];
      /**
       * The title the spec resolves to, when nothing verbatim confirmed it — see
       * `withReadmeTitle`. A sibling of `spec`, never inside it, for `$effectAmbiguity`'s reason:
       * `ConnectorSpecSchema` is strict, and the round trip parses `spec` unconditionally.
       */
      $titleUnconfirmed?: string;
    }
  | { ok: false; blockers: Blocker[] };

function blocked(kind: string, detail: string): Derivation {
  return { ok: false, blockers: [{ kind, detail, line: 0 }] };
}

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
 * `{ <key>: <value> }` when the value is set, and nothing at all when it is not.
 *
 * The derived spec OMITS every field sitting at its schema default, so a connector whose author
 * never set one stays byte-comparable with the hand-written fixtures — writing the default back
 * explicitly would re-emit a spec that regenerates different bytes. That rule was spelled
 * `...(x === undefined ? {} : { x })` thirteen times in this file; naming it says what the spread
 * is FOR, which the punctuation never did.
 *
 * `undefined` is the only omission signal, so a field whose default is a VALUE rather than absence
 * — `argsSchemaStyle`'s `"inline"`, `staticPathStyle`'s `"quoted"` — is reduced to `undefined` by
 * `finalizeTools` before it gets here, in one place rather than at each call site.
 */
function optional<T>(key: string, value: T | undefined): Record<string, T> {
  return value === undefined ? {} : { [key]: value };
}

/**
 * `registrarName`'s sanitizing formula (src/spec.ts), mirrored rather than called: that function
 * takes a full `ConnectorSpec`, and constructing one here for a single-field read would need a
 * cast this module's accessors are built specifically to avoid (see read.ts's own header).
 * `capitalize` (src/spec.ts) IS imported rather than mirrored, deliberately — it is not a full
 * title-case (it upper-cases only the first character, e.g. capitalize("google-meet") ->
 * "Google-meet", hyphen and all), a shape non-obvious enough that reimplementing it here would
 * risk exactly the class of drift this task already found twice.
 *
 * Both are cited by SYMBOL, not by line: this docstring carried `src/spec.ts:745-746` and
 * `740-741` for them, and both had drifted (to 779-781 and 774-776) by the time anyone checked.
 * A line number is a citation that goes stale silently, which is the one thing a citation must
 * not do.
 */
function registrarNameFor(title: string): string {
  return `register${title.replaceAll(/[^A-Za-z0-9]/g, "")}Tool`;
}

/**
 * `register<X>Tool` -> the spec `title` that reproduces it exactly, or `undefined` (refuse) when
 * none does.
 *
 * The registrar's own name is a spec-derived identifier (`registrarName`, computed from
 * `spec.title` — not a `local` field a spec sets directly), and `deriveSpec` used to recover it
 * and then discard it, deriving `ok: true` for any rest-kit module regardless of whether the
 * name it actually carries is reproducible at all: a review demonstrated that renaming
 * `zzstandalone`'s registrar to `registerZzTool` in its own emitted `server.ts` still derived
 * successfully, and re-emitting wrote `registerZzstandaloneTool` back — a different file, from a
 * `deriveSpec` whose contract is "a derived spec or a named blocker," never a spec for a module
 * it provably cannot regenerate.
 *
 * Inverting is strictly better than refusing outright on sight of a non-default name — three
 * corpus connectors this task newly frames (`registerCciTool`, `registerGhaTool`,
 * `registerPdTool`) use exactly this idiom, and Task 6 makes their registrar axis live — but the
 * inversion is VERIFIED here, not trusted from the regex capture alone: a greedy `.+` is not
 * provably a perfect inverse for every input (an underscore or `$` inside the captured group,
 * legal in a JS identifier, sanitizes away when `registrarNameFor` re-encodes it, so the round
 * trip silently fails for exactly the inputs where blind trust would have been wrong). Checked
 * in two steps, either of which can succeed:
 *
 *   1. The schema's own default (`capitalize(name)`) already reproduces the observed name — the
 *      common case (`zzstandalone`, and any spec whose author never set a custom `title`) — so
 *      `{ title: undefined }` lets the derived spec omit `title` and stay minimal. This is
 *      checked FIRST specifically so a default-shaped registrar can never be second-guessed into
 *      an unnecessary explicit `title`.
 *   2. The literal recovered fragment reproduces it -> `{ title: <recovered> }`.
 *
 * Neither reproducing it exactly is a refusal (`undefined`), not a partial derivation.
 */
function recognizeRestTitle(
  observedRegistrar: string,
  name: string,
  suffix = "Tool",
): { title: string | undefined } | undefined {
  const match = new RegExp(`^register(.+)${suffix}$`).exec(observedRegistrar);
  if (match === null) return undefined;
  const recovered = match[1]!;
  const encode = (title: string): string => registrarNameFor(title).replace(/Tool$/, suffix);

  if (encode(capitalize(name)) === observedRegistrar) return { title: undefined };
  if (encode(recovered) === observedRegistrar) return { title: recovered };
  return undefined;
}

/**
 * The title both rest factories must reproduce: read off the read factory's `register<X>Tool` when
 * there is one, and off the write factory's `register<X>WriteTool` (`restWriteRegistrarName`,
 * src/spec.ts) when it is the only one. With both, the write factory's name must be the one that
 * title writes — two names recovered separately are two chances to disagree.
 */
function restTitle(
  read: string | undefined,
  write: string | undefined,
  name: string,
): { title: string | undefined } | undefined {
  if (read === undefined) {
    return write === undefined ? undefined : recognizeRestTitle(write, name, "WriteTool");
  }
  const recovered = recognizeRestTitle(read, name);
  if (recovered === undefined || write === undefined) return recovered;
  const expected = registrarNameFor(recovered.title ?? capitalize(name)).replace(
    /Tool$/,
    "WriteTool",
  );
  return expected === write ? recovered : undefined;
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
 * Every query tool's `new URL(...)` was rendered with `baseExpr(spec)` (src/emit/server/
 * fetch-helper.ts) spliced in as a prefix, so each one must agree with the fetch helper this same
 * module declares — and, for the literal form, the base has to come back OFF the recovered path
 * before it can be a spec `path` again.
 *
 * Both happen HERE rather than inside `recognizeQueryBlock`, and not only because the tool
 * recognizers run before `recognizeRestFetchHelper` and take no helper metadata. Two recognizers
 * producing the base independently is how they drift; comparing them in the caller is the same
 * guard `rest-fetch-helper-name-mismatch` below applies, for the same reason. And the literal
 * split is not merely inconvenient to do earlier — it is not DECIDABLE earlier: `renderPath`
 * fuses the base onto the path's first literal segment with nothing between them, a base may
 * itself carry a path component, and a query tool's path must start with "/" — so several splits
 * of that quasi are byte-identical and only the fetch helper's own `base` says which is right.
 * See `BasePrefix`.
 *
 * `helper.base` is already in `baseExpr`'s own terms for a rest-kit connector: the schema's
 * rest-kit refine (src/spec.ts) rejects any `${env.X}` in `fetchHelper.base`, so `resolveEnvRefs`
 * is the identity on it and no second normalizer is needed there.
 *
 * The HAND-ROLLED caller has no such refine — `${env.X}` in `base` is legal for it — and this
 * function is what REFUSES that combination rather than mis-splitting it. `baseExpr` resolves the
 * reference, so `base: "https://${env.HOST}/api"` reaches `new URL` as
 * `` `https://${HOST()}/api/v1/items` ``, whose leading quasi is "https://" — and `base` still
 * spells the accessor as `${env.HOST}`, which an UNESCAPED reference can never leave in a rendered
 * quasi: `resolveEnvRefs` consumes the base's own, and a path's is rejected by
 * `parsePathTemplate`'s `assertNoUnparsedPlaceholders`. `startsWith` is therefore false for every
 * such base with text ahead of the accessor, and one with none (`base: "${env.HOST}"`) never
 * reaches here at all: `prefixedPath` refuses an empty leading quasi whose first expression is a
 * call rather than a base const. Both halves are deliberate — see `prefixedPath`'s own comment —
 * because a base that is decided per REQUEST is not one this recognizer can split off a template
 * statically.
 *
 * "Unescaped" is load-bearing and the exception is NOT closed here. A base that escapes the
 * sequence (`base: "https://a\\${env.X}"`) is not a reference `resolveEnvRefs`' own pattern
 * consumes, and `renderPath` splices the prefix in raw — `assertNoUnparsedPlaceholders` inspects
 * only the PATH's segments, never the base — so those characters do survive into a quasi,
 * `startsWith` succeeds, and the module derives `ok: true` while re-emitting different bytes. That
 * is a wrong claim, and it is a pre-existing one: it reproduces on a plain `grafana`-shaped
 * connector with no query tool at all, because it is `reconstructBase`'s laxity about what the
 * base template may contain rather than anything this function decides. Recorded rather than
 * fixed, so the refusal above is not read as covering more than it does.
 */
/** `base`, or `base2`, `base3`… — the first no accessor in `env` is already named. */
export function freeLocal(base: string, env: readonly EnvEntry[]): string {
  const taken = new Set(
    env.flatMap((e) => [e.local, ...(e.tokenLocal === undefined ? [] : [e.tokenLocal])]),
  );
  let name = base;
  let n = 2;
  while (taken.has(name)) {
    name = `${base}${n}`;
    n++;
  }
  return name;
}

/**
 * The env entry an `envAuthHeaders(...)` config stands for, in the shape `recognizeEnv` gives every
 * other one. Its binding is never emitted (the shared helper reads the var itself), so it is the
 * one-letter `t` a dozen fixtures already use rather than a name derived from the var, which could
 * land on a reserved word.
 */
function authHeadersEnvEntry(entry: AuthHeadersEntry, local: string): EnvEntry {
  return {
    vars: [...entry.vars],
    local,
    bindings: ["t"],
    required: false,
    auth: entry.auth,
    ...(entry.authScheme === undefined ? {} : { authScheme: entry.authScheme }),
    ...(entry.headerNames === undefined ? {} : { headerNames: [...entry.headerNames] }),
    ...(entry.extraHeaders === undefined ? {} : { extraHeaders: { ...entry.extraHeaders } }),
  };
}

/**
 * The env readers the accessors of a shared-client module call, in the import's order — the
 * deriver's own reading of src/emit/server/env.ts's `kitReads`, which it may not import: a
 * defaulted entry reads through `optionalEnv`, and a guarded one-var entry, or any `basic` one
 * (each credential guarded on its own), through `requiredEnv`.
 */
function envReadersFor(env: readonly EnvEntry[]): string[] {
  const optional = env.some((e) => e.default !== undefined);
  const required = env.some(
    (e) =>
      e.default === undefined &&
      (e.auth === "basic" || ((e.required || e.auth !== undefined) && e.vars.length === 1)),
  );
  return [...(optional ? ["optionalEnv"] : []), ...(required ? ["requiredEnv"] : [])];
}

function rebaseQueryTools<
  T extends { readonly path?: string; readonly pathWhen?: readonly { readonly path: string }[] },
>(
  tools: readonly T[],
  prefixes: readonly (BasePrefix | undefined)[],
  helper: { readonly base: string; readonly baseConst?: string },
  guardPrefixes: readonly ((BasePrefix | undefined)[] | undefined)[] = [],
): T[] | undefined {
  const out: T[] = [];
  for (const [i, unguarded] of tools.entries()) {
    // A guard with its own query carries the same prefix its fallthrough's query would, and is
    // taken off the same way — the guard's path first, so `tool` below is already rebased there.
    const rebasedGuards = rebaseGuards(unguarded.pathWhen, guardPrefixes[i], helper);
    if (rebasedGuards === null) return undefined;
    const tool =
      rebasedGuards === undefined ? unguarded : { ...unguarded, pathWhen: rebasedGuards };
    const prefix = prefixes[i];
    if (prefix === undefined) {
      out.push(tool);
      continue;
    }
    // `tool.path === undefined` is unreachable for any tool this ever actually fires on — a
    // `prefix` exists only for a query tool (see `basePrefixes`' own docstring), and a stub can
    // never be one (ToolSchema's refine rejects `impl: "stub"` beside `query`) — but `path` is
    // optional on the SHARED `T` bound (Task 7 widened it so a stub's fields could flow through
    // this same array), so the type no longer proves that on its own; this is what keeps
    // `tool.path.slice(...)` below from a possibly-undefined access.
    if (tool.path === undefined) return undefined;
    const path = rebasePath(tool.path, prefix, helper);
    if (path === undefined) return undefined;
    out.push({ ...tool, path });
  }
  return out;
}

/**
 * One prefixed path with its base taken off, or undefined when the prefix is not this helper's
 * base. A `const` prefix was already dropped from the path by the recognizer, so it only has to
 * name the helper's const. A `literal` one must lie wholly inside the leading quasi — it cannot
 * span a `${…}`. Testing the quasi rather than the recovered path is what keeps a base longer
 * than that quasi from matching by running on into a placeholder's rendered text.
 */
function rebasePath(
  path: string,
  prefix: BasePrefix,
  helper: { readonly base: string; readonly baseConst?: string },
): string | undefined {
  if (prefix.kind === "const") return prefix.name === helper.baseConst ? path : undefined;
  if (helper.baseConst !== undefined || !prefix.leadingQuasi.startsWith(helper.base)) {
    return undefined;
  }
  return path.slice(helper.base.length);
}

/**
 * A tool's guards with every query-bearing guard's base prefix taken off, `undefined` when there
 * is nothing to rebase, or `null` when a prefix is not this helper's base (the caller blocks).
 */
function rebaseGuards<G extends { readonly path: string }>(
  guards: readonly G[] | undefined,
  prefixes: readonly (BasePrefix | undefined)[] | undefined,
  helper: { readonly base: string; readonly baseConst?: string },
): G[] | undefined | null {
  if (guards === undefined || prefixes === undefined) return undefined;
  const out: G[] = [];
  for (const [g, guard] of guards.entries()) {
    const prefix = prefixes[g];
    if (prefix === undefined) {
      out.push(guard);
      continue;
    }
    const path = rebasePath(guard.path, prefix, helper);
    if (path === undefined) return null;
    out.push({ ...guard, path });
  }
  return out;
}

/**
 * The rest-kit assembly.
 *
 * rest-kit's tool registrar and fetch helper are both a different shape from hand-rolled/
 * read-only-kit's (recognizeRestRegistrar+recognizeRestTools vs recognizeTools,
 * recognizeRestFetchHelper vs recognizeFetchHelper — see their own docstrings) and it emits
 * no env accessors at all (emitServer gates renderEnvAccessors on isHandStyle), so the two
 * styles are assembled in separate functions rather than threading a style check through
 * recognizeEnv/recognizeFetchHelper/recognizeTools's shared call sites. `deriveSpec` dispatches
 * on `frame.style` and does nothing else with either result.
 */
function deriveRestKitSpec(
  frame: Frame,
  claims: ClaimSet,
  manifest: ManifestFields,
  module: ModuleSource,
): Derivation {
  const readRegistrar = recognizeRestRegistrar(frame.toolStatements, claims);
  // The write factory only beside the consent registrar it is built over; without one, a
  // `makeRestWriteToolRegistrar` const stays unclaimed and blocks by name.
  const writeRegistrar =
    frame.writeScope === undefined
      ? undefined
      : recognizeRestWriteRegistrar(frame.toolStatements, claims);
  // The read factory carries the connector's fields when there is one; a connector whose every
  // tool is a write builds only the write factory, which carries the same three.
  const registrar = readRegistrar ?? writeRegistrar;
  // The write registrar and the reader its before-state reads go through, when there is one.
  const writeTools =
    writeRegistrar === undefined
      ? undefined
      : {
          registrar: writeRegistrar.registrar,
          reader: {
            kind: "rest" as const,
            fetch: writeRegistrar.fetchLocal,
            tokenEnv: writeRegistrar.tokenEnv,
            serviceLabel: writeRegistrar.serviceLabel,
          },
        };
  // recognizeRestTools needs the registrars' own names to know which calls are its
  // registrations — nothing to search for without one, so tools stays undefined rather than
  // scanning for a name that was never recognized.
  const tools =
    registrar === undefined
      ? undefined
      : recognizeRestTools(frame.toolStatements, claims, readRegistrar?.registrar, writeTools);
  const restFetchHelper = recognizeRestFetchHelper(frame.verifyStatements, claims);

  // Same totality rule as the shared path in deriveSharedStyleSpec, checked before either
  // recognizer's own "undefined" case: an unclaimed statement (a bespoke `reg()` call, a helper
  // function neither recognizer models, a query-branch tool) blocks the module on its own bucket
  // rather than falling through to the generic "unrecognized-handler" blocked() below.
  const unclaimed = claims.unclaimed(frame.verifyStatements);
  if (unclaimed.length > 0) {
    return { ok: false, blockers: unclaimed.map((n) => moduleBlocker(n, module)) };
  }
  if (registrar === undefined || tools === undefined || restFetchHelper === undefined) {
    return blocked(
      "unrecognized-handler",
      "a rest-kit registrar, its calls, or its fetch helper were not understood",
    );
  }

  // The factory's `fetch:` property (registrar.fetchLocal) and the recognized fetch-helper
  // function's own name (restFetchHelper.local) are recovered by two separate recognizers
  // that never cross-check each other's output — a module naming a DIFFERENT function in the
  // factory than the one actually recognized (e.g. `fetch: fetch`, the global) would
  // otherwise derive `ok: true` for a spec whose emitted factory calls a name the derived
  // `fetchHelper.local` does not match, same "claimed but not reproducible" defect class as
  // the registrar name below.
  // The two factories, when both exist, are written from the same three spec fields — the token
  // var, the label and the fetch helper — so a module whose two disagree is one no spec emits.
  if (
    readRegistrar !== undefined &&
    writeRegistrar !== undefined &&
    (readRegistrar.tokenEnv !== writeRegistrar.tokenEnv ||
      readRegistrar.serviceLabel !== writeRegistrar.serviceLabel ||
      readRegistrar.fetchLocal !== writeRegistrar.fetchLocal)
  ) {
    return blocked(
      "rest-write-factory-mismatch",
      "the write factory's tokenEnv, serviceLabel or fetch is not the read factory's",
    );
  }

  if (registrar.fetchLocal !== restFetchHelper.local) {
    return blocked(
      "rest-fetch-helper-name-mismatch",
      `the factory names fetch helper "${registrar.fetchLocal}", but the recognized fetch ` +
        `helper function is named "${restFetchHelper.local}"`,
    );
  }

  // The same class of guard as the name mismatch above, one recognizer further along: the query
  // tools' base prefixes and the fetch helper's own base are recovered independently and have to
  // agree. See `rebaseQueryTools`, which also finishes a literal prefix's path.
  const rebasedTools = rebaseQueryTools(tools.tools, tools.basePrefixes, restFetchHelper);
  if (rebasedTools === undefined) {
    return blocked(
      "query:base-prefix-mismatch",
      "a query tool's new URL(...) prefix is not the base this module's fetch helper declares",
    );
  }

  const titleRecovery = restTitle(readRegistrar?.registrar, writeRegistrar?.registrar, frame.name);
  if (titleRecovery === undefined) {
    return blocked(
      "unrecognized-registrar-name",
      `"${registrar.registrar}" does not correspond to any title that reproduces it — ` +
        "registrarName() would emit a different const name than the module's own",
    );
  }

  const finalized = finalizeTools(tools, rebasedTools, manifest.hitlRequired);
  if ("ok" in finalized) return finalized;
  const { staticPathStyle, argsSchemaStyle, attribution } = finalized;

  return {
    ok: true,
    spec: {
      name: frame.name,
      ...optional("title", titleRecovery.title),
      displayName: manifest.displayName,
      description: manifest.description,
      serviceLabel: registrar.serviceLabel,
      style: frame.style,
      // Emitted only when it differs from ConnectorSpecSchema's "inline" default, so a
      // connector using the default stays byte-comparable with the hand-written fixtures.
      ...optional("argsSchemaStyle", argsSchemaStyle),
      network: manifest.network,
      ...optional("id", manifest.id),
      ...optional("filesystem", manifest.filesystem),
      syncInterval: manifest.syncInterval,
      ...optional("contractVersions", manifest.contractVersions),
      minNimbusVersion: manifest.minNimbusVersion,
      // The single entry ConnectorSpecSchema's rest-kit refine requires: one var, auth
      // "bearer". `local` names nothing the emitted source calls — rest-kit's
      // makeRestToolRegistrar resolves the credential itself via requireProcessEnv(tokenEnv)
      // — so its value is unobservable in the emitted bytes; any valid identifier round-trips
      // identically, and this one is chosen only to read as what it is.
      env: [{ vars: [registrar.tokenEnv], local: "restAuthToken", auth: "bearer" }],
      fetchHelper: {
        local: restFetchHelper.local,
        base: restFetchHelper.base,
        ...optional("baseConst", restFetchHelper.baseConst),
        ...optional("inlineHeaders", restFetchHelper.inlineHeaders),
        // Emitted only when it differs from FetchHelperSchema's "quoted" default — same
        // reasoning as argsSchemaStyle above.
        ...optional("staticPathStyle", staticPathStyle),
      },
      tools: attribution.tools,
    },
    ...(attribution.ambiguous.length > 0 ? { $effectAmbiguity: attribution.ambiguous } : {}),
  };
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
function finalizeTools(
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

/** The `*-helper-mismatch` message. A function only so its two ternaries read at the top level rather than nested inside the guard that raises them. */
function helperMismatchDetail(h: {
  readonly role: string;
  readonly wanted: string;
  readonly present: boolean;
  readonly called: boolean;
}): string {
  const declares = h.present ? "a" : "no";
  const calls = h.called ? "a tool is" : "no tool is";
  return `this module declares ${declares} ${h.role} helper, but ${calls} ${h.wanted}`;
}

/**
 * The four cross-recognizer agreement checks, in the order they were written, returning the first
 * blocker or `undefined` when every pair agrees.
 *
 * They are one thing, not four: each holds a fact recovered by one recognizer against a fact
 * recovered by another that could not see it, and each exists because the disagreement is the
 * WRONG-CLAIM class — a statement claimed as understood whose derived spec regenerates something
 * else. The totality rule cannot catch that, because the statement *was* claimed. The per-check
 * comments below say which two recognizers are being held against each other and why neither can
 * do it alone; that reasoning is unchanged and stays with each check.
 *
 * Split out of `deriveSharedStyleSpec` because it reads none of that function's other state — no
 * frame, no claims, no manifest, no filter source — and returns a blocker or nothing. **Their
 * relative order is preserved exactly**, because it decides which blocker a module tripping more
 * than one of them reports, and the fixtures pin those strings.
 */
function crossCheckRecognizers(facts: {
  readonly env: readonly EnvEntry[];
  readonly fetchHelper: FetchHelperFields;
  readonly readHelper: RecognizedFetchHelper | undefined;
  readonly writeHelper: RecognizedWriteHelper | undefined;
  readonly tokenServiceLabels: readonly string[];
  readonly tools: readonly (ToolFields | SearchToolFields)[];
  /** The module fetches through the shared JSON client, which has no passthrough line at all. */
  readonly sharedClient: boolean;
}): Derivation | undefined {
  const { env, fetchHelper, readHelper, writeHelper, tokenServiceLabels, tools, sharedClient } =
    facts;
  // Both helpers, in the order their blockers name them — the shape the AWAIT and PASSTHROUGH
  // checks iterate, two of the four below. The presence check builds its own rows, carrying
  // `wanted` and `called` instead, because it asks about the tools rather than about a flag the
  // helper carries.
  //
  // Annotated rather than asserted per element: both recognized types are already assignable to
  // the union, so the `as` this replaces bought nothing — and would have gone on silently
  // succeeding if the two ever diverged, which is the one moment the compiler should speak up.
  const helpers: readonly {
    readonly role: string;
    readonly helper: RecognizedFetchHelper | RecognizedWriteHelper | undefined;
  }[] = [
    { role: "read", helper: readHelper },
    { role: "write", helper: writeHelper },
  ];

  // Which HELPERS the emitter writes is decided entirely by the tools, so each one's presence is
  // evidence to be cross-checked rather than a fact to be recorded — the same class of guard as
  // the passthrough below, one recognizer earlier. `renderReadHelper` emits the read helper iff
  // some tool is a non-stub GET; `renderWriteHelper` emits the write helper iff some tool is
  // non-GET (src/emit/server/fetch-helper.ts). A module carrying a helper no tool would call
  // re-emits without it, and one missing a helper its tools DO call re-emits with it — neither
  // reproduces, and neither recognizer can see the other's evidence on its own. `method` is
  // omitted from `ToolFields` for GET, so its presence is the non-GET test.
  //
  // A stub calls NEITHER helper — it never issues a request at all — so it must not count as
  // "read called" evidence even though its own `method` is also undefined (ToolSchema pins one
  // to GET, but `renderTool`'s stub branch returns before ever reaching the read helper). Without
  // this exclusion a connector whose every non-stub, non-search tool is a WRITE, plus a stub,
  // would derive `read called: true` from the stub alone while `recognizedHelper` is correctly
  // undefined (no tool actually calls it) — a false `fetch-helper:read-helper-mismatch` block on
  // a connector this generator can regenerate. `bitrise`'s own read helper is called by its
  // SEARCH tool, not either stub, so this exclusion does not change what bitrise derives to.
  // A `cli` tool issues no HTTP request either: it spawns a process (server/cli.ts).
  const nonStubTools = tools.filter((t) => t.impl !== "stub" && t.impl !== "cli");
  const helperMismatch = [
    {
      role: "read",
      wanted: "GET",
      present: readHelper !== undefined,
      // A before-state read goes through the read helper too — a stub's included, since its
      // config can carry one — which is why `renderReadHelper` emits it for a connector whose only
      // GET is that read.
      called:
        nonStubTools.some((t) => t.method === undefined) ||
        tools.some((t) => t.preState !== undefined && "path" in t.preState),
    },
    {
      role: "write",
      wanted: "non-GET",
      present: writeHelper !== undefined,
      called: nonStubTools.some((t) => t.method !== undefined),
    },
  ].find((h) => h.present !== h.called);
  if (helperMismatch !== undefined) {
    return blocked(
      `fetch-helper:${helperMismatch.role}-helper-mismatch`,
      helperMismatchDetail(helperMismatch),
    );
  }

  // One `spec.serviceLabel` writes BOTH the fetch helper's `${res.status}` error and the
  // client-credentials token function's two — `renderEnvAccessors` passes it through to
  // `renderTokenFunction` — and the two recognizers recover it independently, which is how they
  // drift. Same class of guard as `rest-fetch-helper-name-mismatch`, and the same reason it lives
  // outside `recognizeEnv`: that recognizer never sees the fetch helper.
  const wrongLabel = tokenServiceLabels.find((label) => label !== fetchHelper.serviceLabel);
  if (wrongLabel !== undefined) {
    return blocked(
      "env:token-service-label-mismatch",
      `the client-credentials token exchange names service "${wrongLabel}", but this module's ` +
        `fetch helper names "${fetchHelper.serviceLabel}"`,
    );
  }

  // `headerOption` (src/emit/server/fetch-helper.ts) writes `await <accessor>()` exactly when the
  // env entry that accessor names carries `auth: "client-credentials"` — the one accessor
  // `renderEnvAccessor` emits `async` — and a bare `<accessor>()` for every other mode. So which
  // form a helper carries is evidence about the ENV, recovered by a recognizer that cannot see
  // the env, and held against it here. Without this, an awaited call to a synchronous accessor
  // (or an un-awaited call to the async one) derives a spec that regenerates the OTHER form: a
  // claimed statement the module does not reproduce, which the totality rule cannot see.
  //
  // This also covers the two helpers disagreeing with each other, which is why
  // `agreesWithReadHelper` does not compare the flag: each is checked against the env separately,
  // so a disagreement means at least one of them fails here.
  const awaitsHeaders = env.some(
    (e) => e.local === fetchHelper.headers && e.auth === "client-credentials",
  );
  // Both words picked before the guard rather than inside its message, so the two ternaries read
  // at the top level. They depend only on `awaitsHeaders`, which is already known here.
  const awaitVerb = awaitsHeaders ? "does not await" : "awaits";
  const awaitArticle = awaitsHeaders ? "the" : "no";
  const awaitMismatch = helpers.find(
    (h) => h.helper !== undefined && h.helper.awaitedHeaders !== awaitsHeaders,
  );
  if (awaitMismatch !== undefined) {
    return blocked(
      "fetch-helper:headers-await-mismatch",
      `the ${awaitMismatch.role} helper ${awaitVerb} its ` +
        `headers accessor, but ${awaitArticle} env entry named ` +
        `"${String(fetchHelper.headers)}" declares auth: "client-credentials"`,
    );
  }

  // `hasQueryTool` (src/emit/server/fetch-helper.ts) decides BOTH helpers' passthrough line
  // from the SET of tools, so each recognized helper must agree with it in both directions. A
  // helper with the line and no query tool regenerates a helper without it; a query tool with no
  // line regenerates one with it. Either way the derived spec would not reproduce this module —
  // the wrong-claim class, caught here because neither recognizer can see the tools' evidence.
  // The shared JSON client is exempt: it has no passthrough line, and its query tools hand it a
  // relative path instead (`renderSearchRun`), so there is nothing for the tools to agree with.
  //
  // `query` is read off the union without narrowing on purpose: `SearchToolFields` is built
  // from `ToolFields` (`Omit<ToolFields, "impl" | "path"> & {...}`), so the field is there for
  // both, and a search tool never carries one anyway (ToolSchema rejects `impl: "search"` beside
  // `query`). Guarding it would state the opposite.
  const anyQuery = tools.some((t) => t.query !== undefined);
  // Same reason as the pair above.
  const queryVerb = anyQuery ? "lacks" : "carries";
  const queryClause = anyQuery ? "a tool declares" : "no tool declares";
  const passthroughMismatch = sharedClient
    ? undefined
    : helpers.find((h) => h.helper !== undefined && h.helper.passthrough !== anyQuery);
  if (passthroughMismatch !== undefined) {
    return blocked(
      "fetch-helper:query-passthrough-mismatch",
      `the ${passthroughMismatch.role} helper ${queryVerb} the absolute-URL ` +
        `passthrough line, but ${queryClause} a query array`,
    );
  }

  return undefined;
}

/**
 * The search half of the shared-style assembly: the filter file resolved against the search tools
 * that were recognized, folded back into the tool list, plus `spec.title`.
 *
 * Returns a `Derivation` when it refuses — the caller returns it unchanged — and `{ tools, title }`
 * otherwise. Split out because it is the one part of `deriveSharedStyleSpec` that reads a SECOND
 * FILE: `filterSource` reaches nothing else in that function, and none of the env, helper or claim
 * state reaches this. A connector with no search tool never enters it.
 *
 * A search tool whose filter file cannot be read must not derive a spec that regenerates a
 * connector with a different filter — an absent file alongside a recognized search tool is a
 * blocker, not a silent omission. `title` is folded in here too: the type alias
 * (`export type <Title>SearchMatchOptions = SearchMatchOptions;`) is the only place this style's
 * `spec.title` is recoverable at all (rest-kit recovers it from the registrar name instead, in
 * `deriveRestKitSpec` below) — so it stays unset for every connector with no search tool.
 */
function resolveSearchFilter(
  searchTools: readonly SearchToolFields[],
  rebasedTools: (ToolFields | SearchToolFields)[],
  filterSource: string | undefined,
  connectorName: string,
): Derivation | { readonly tools: (ToolFields | SearchToolFields)[]; readonly title?: string } {
  if (filterSource === undefined) {
    return blocked(
      "missing-file:src/search-filter.ts",
      "a search tool was recognized but no filter file was supplied",
    );
  }
  const filterDerivation = recognizeSearchFilter(filterSource);
  if (!filterDerivation.ok) return { ok: false, blockers: filterDerivation.blockers };

  const wanted = new Set(searchTools.map((t) => t.filter.export));
  const available = new Set(filterDerivation.result.filters.map((f) => f.export));
  const sameSet = wanted.size === available.size && [...wanted].every((e) => available.has(e));
  if (!sameSet) {
    return blocked(
      "search-filter:mismatch",
      `search tools declare filter exports ${JSON.stringify([...wanted])}, but ` +
        `src/search-filter.ts declares ${JSON.stringify([...available])}`,
    );
  }

  const filterByExport = new Map(filterDerivation.result.filters.map((f) => [f.export, f]));
  const tools = rebasedTools.map((t) => {
    if (!isSearchTool(t)) return t;
    const recovered = filterByExport.get(t.filter.export);
    return {
      ...t,
      filter: {
        export: t.filter.export,
        ...optional("fields", recovered?.fields),
      },
    };
  });

  // Omitted when it reproduces ConnectorSpecSchema's own default (`capitalize(name)`), so a
  // connector whose author never set a custom `title` stays byte-comparable with the
  // hand-written fixtures — same reasoning as recognizeRestTitle's Step 1 below.
  const defaultTitle = capitalize(connectorName);
  const fragment = filterDerivation.result.titleFragment;
  return { tools, ...(fragment === defaultTitle ? {} : { title: fragment }) };
}

/**
 * The hand-rolled and read-only-kit assembly — one path, because the two styles differ only in
 * the frame that got them here (see `Frame`'s two statement lists), not in the env accessors,
 * fetch helper or `reg()` handlers those recognizers then read.
 */
function deriveSharedStyleSpec(
  frame: Frame,
  claims: ClaimSet,
  manifest: ManifestFields,
  module: ModuleSource,
  filterSource: string | undefined,
  servers: boolean,
): Derivation {
  // Phases, in the order the checks must run: the first blocker found names the module.
  const client = recognizeClientAndEnv(frame, claims, servers);
  if ("ok" in client) return client;

  const found = recognizeHelpersAndTools(frame, claims, module, client);

  // The totality rule walks frame.verifyStatements, NOT the module's own statement list. For
  // read-only-kit those differ by exactly one statement, whichever of the style's two entry
  // shapes the module writes: the inline wrapper, replaced by its callback body, or the exported
  // `register<X>Tools` declaration, replaced by its own body (server/index.ts's
  // `namedRegistrarBody`). Either way the container is spliced out rather than claimed, which is
  // what stops the registrations inside it from inheriting coverage from a claim on it.
  const unclaimed = claims.unclaimed(frame.verifyStatements);
  if (unclaimed.length > 0) {
    return { ok: false, blockers: unclaimed.map((n) => moduleBlocker(n, module)) };
  }

  const present = requireHelperAndTools(found);
  if ("ok" in present) return present;
  const { toolsResult } = present;

  const cliPart = assembleCliPart(found, toolsResult);
  if ("ok" in cliPart) return cliPart;
  const { cliRunner, fetchHelper } = found;
  if (fetchHelper === undefined) {
    return finishCliOnly(frame, manifest, toolsResult, cliRunner, cliPart.cli ?? {});
  }

  const reconciled = reconcileRecognizers(found, client, toolsResult, fetchHelper);
  if ("ok" in reconciled) return reconciled;
  const { rebasedTools } = reconciled;

  let tools: (ToolFields | SearchToolFields)[] = rebasedTools;
  let title: string | undefined;
  if (found.searchTools.length > 0) {
    const resolved = resolveSearchFilter(found.searchTools, rebasedTools, filterSource, frame.name);
    if ("ok" in resolved) return resolved;
    tools = resolved.tools;
    title = resolved.title;
  }

  const finalized = finalizeTools(toolsResult, tools, manifest.hitlRequired);
  if ("ok" in finalized) return finalized;
  return buildSharedSpec({
    frame,
    manifest,
    toolsResult,
    fetchHelper,
    env: client.env,
    cli: cliPart.cli,
    title,
    finalized,
    jsonApiRecognized: client.jsonApi !== undefined,
    servers,
  });
}

/**
 * The servers target's shared JSON client and the env it reads through.
 *
 * The client first (`usesJsonApiKit`); the hand-written helpers otherwise. A json-api module is
 * handed to the checks below as a read and a write helper with no passthrough and no awaited
 * headers — which is what the shared client is — so the presence check holds its getter and
 * sender to the tools exactly as it holds the hand-written pair. Servers only: the SDK has no
 * shared JSON client, so standalone output never imports it, and a standalone module that does is
 * left unclaimed to block by name.
 */
function recognizeClientAndEnv(frame: Frame, claims: ClaimSet, servers: boolean) {
  const jsonApi = servers ? recognizeJsonApiHelpers(frame.verifyStatements, claims) : undefined;
  // After the client, because it decides how the accessors read: through the shared module's own
  // `requiredEnv` / `optionalEnv` on that client, inline otherwise (src/emit/server/env.ts's
  // `kitReads`).
  const { entries: accessorEnv, tokenServiceLabels } = recognizeEnv(
    frame.verifyStatements,
    claims,
    jsonApi !== undefined,
  );
  // The entry an `envAuthHeaders(...)` config stands for joins the env the accessors gave, under a
  // name no accessor took (the module spells none — see AUTH_HEADERS_LOCAL). Last, since the
  // emitter writes it nowhere among the accessors, so its place in the list moves no byte.
  const authHeaders = jsonApi?.authHeaders;
  const authLocal =
    authHeaders === undefined ? undefined : freeLocal(AUTH_HEADERS_LOCAL, accessorEnv);
  const env: EnvEntry[] =
    authHeaders === undefined || authLocal === undefined
      ? accessorEnv
      : [...accessorEnv, authHeadersEnvEntry(authHeaders, authLocal)];
  // The other direction: an accessor the config names by reference that the emitter would have
  // written as `envAuthHeaders(...)` instead is not its output.
  const named = env.find((e) => e.local === jsonApi?.fields.headers);
  if (
    jsonApi !== undefined &&
    authHeaders === undefined &&
    named !== undefined &&
    inlinesAuthHeaders(named as EnvSpec)
  ) {
    return blocked(
      "env:auth-headers-accessor",
      `the shared client's config calls the accessor "${named.local}", which its spec would ` +
        "regenerate as an envAuthHeaders(...) call",
    );
  }
  return { jsonApi, accessorEnv, tokenServiceLabels, authLocal, env };
}

/** The fetch helpers, the `cli` runner and every tool, recognized and claimed in that order. */
function recognizeHelpersAndTools(
  frame: Frame,
  claims: ClaimSet,
  module: ModuleSource,
  client: Exclude<ReturnType<typeof recognizeClientAndEnv>, { ok: boolean }>,
) {
  const { jsonApi, authLocal } = client;
  const asHelper = (present: boolean) =>
    present && jsonApi !== undefined
      ? { fields: jsonApi.fields, passthrough: false, awaitedHeaders: false }
      : undefined;
  const recognizedHelper =
    jsonApi === undefined
      ? recognizeFetchHelper(frame.verifyStatements, claims)
      : asHelper(jsonApi.read);
  // The write helper, held against the read helper when there is one — see `agreesWithReadHelper`
  // (server/fetch-helper.ts) for why the read helper is the authority rather than a second source.
  const writeHelper =
    jsonApi === undefined
      ? recognizeWriteHelper(frame.verifyStatements, claims, recognizedHelper?.fields)
      : asHelper(jsonApi.write);
  // The read helper first, and the write helper only as a fallback: `renderReadHelper` emits
  // nothing for a connector whose every tool is a write (zzwriteonly), and for THAT module the
  // write helper is the only place `local`, `base`, `serviceLabel` and the headers appear at all.
  // Where both exist they have already been checked equal, so which one is spread into the spec
  // below cannot matter — but taking the read helper's keeps `normalizeLeadingSlash` and
  // `jsonFallbackRaw`, which only it can carry.
  const fetchHelper =
    (jsonApi === undefined
      ? undefined
      : { ...jsonApi.fields, ...(authLocal === undefined ? {} : { headers: authLocal }) }) ??
    recognizedHelper?.fields ??
    writeHelper?.fields;
  // A `cli` connector's runner and AWS env builder, both module-scope and both optional; the
  // imports of the three CLI kits say whether the module is one at all, since a connector of
  // recoverable `cli` writes has neither.
  const cliRunner = recognizeCliRunner(frame.verifyStatements, claims);
  const awsEnv = recognizeAwsEnv(frame.verifyStatements, claims, module.source);
  const cliImports = frame.verifyStatements.filter((s) => CLI_IMPORTS.has(importSource(s) ?? ""));
  // fetchHelper?.local, not a non-null assertion: recognizeTools must be able to run
  // (and refuse) even when neither helper was recognized. Checked below, AFTER the
  // totality rule — see deriveSharedStyleSpec's own comment on that ordering — rather than
  // short-circuited here, so an unrecognized fetch helper still surfaces as a named,
  // per-statement blocker instead of the coarse "no-fetch-helper" case.
  const toolsResult = recognizeTools(
    frame.toolStatements,
    claims,
    fetchHelper?.local,
    frame.writeScope !== undefined,
    cliRunner?.local,
    cliImports.length > 0,
    // Which query run a query tool writes (`queryTail`), and the call order when a write call's
    // path is itself a method name (`fetchCall`).
    jsonApi === undefined ? "legacy" : "json-api",
  );
  const cliTools = (toolsResult?.tools ?? []).filter((t) => t.impl === "cli");
  // Claimed by source once a `cli` tool is recognized; their names are held to the derived spec
  // by `checkKitImports`, as the shared tool kit's are.
  if (cliTools.length > 0) claims.claim(cliImports, "cli-imports");

  // Claim the two search-specific imports only once a search tool is positively recognized —
  // the same scoping recognizeReadOnlyFrame uses for its own frame imports (server/index.ts).
  // Unconditional claiming would let a non-search module have an unrelated import claimed; an
  // import this cannot then match stays unclaimed and is reported by the totality rule, exactly
  // like any other unrecognized statement.
  const searchTools = (toolsResult?.tools ?? []).filter(isSearchTool);
  if (searchTools.length > 0) {
    claimSearchImports(frame.verifyStatements, claims, searchTools);
  }
  return {
    recognizedHelper,
    writeHelper,
    fetchHelper,
    cliRunner,
    awsEnv,
    cliImports,
    toolsResult,
    cliTools,
    searchTools,
  };
}

type Found = ReturnType<typeof recognizeHelpersAndTools>;

/**
 * The presence checks that follow the totality rule. A connector of `cli` tools (and stubs) issues
 * no request, and may have no fetch helper; one that imports no CLI kit cannot be one.
 */
function requireHelperAndTools(found: Found) {
  const { fetchHelper, cliImports, toolsResult, cliTools } = found;
  const noHelper = (): Derivation =>
    blocked("no-fetch-helper", "neither a read nor a write helper was recognized");
  if (fetchHelper === undefined && cliImports.length === 0) return noHelper();
  if (toolsResult === undefined) {
    return blocked("unrecognized-handler", "a reg() handler was not understood");
  }
  const needsHelper = toolsResult.tools.some((t) => t.impl !== "cli" && t.impl !== "stub");
  if (fetchHelper === undefined && (needsHelper || cliTools.length === 0)) return noHelper();
  return { toolsResult };
}

/** The connector's `cli` block, held against the runner and the fetch helper's service label. */
function assembleCliPart(found: Found, toolsResult: NonNullable<Found["toolsResult"]>) {
  const { cliRunner, awsEnv, cliTools, fetchHelper } = found;
  let cli: Record<string, unknown> | undefined;
  if (cliTools.length > 0) {
    const block = assembleCliBlock({
      runner: cliRunner,
      awsEnv,
      evidence: toolsResult.cliEvidence ?? [],
      preStateReads: cliTools.some((t) => t.preState !== undefined && "command" in t.preState),
    });
    if ("refused" in block) return blocked(block.refused, block.detail);
    cli = block.cli;
  } else if (cliRunner !== undefined || awsEnv) {
    return blocked("cli:runner-mismatch", "this module declares a cli runner no tool reads");
  }
  // One `spec.serviceLabel` names the fetch helper's errors and the runner's both.
  if (cliRunner !== undefined && fetchHelper !== undefined) {
    if (cliRunner.label !== fetchHelper.serviceLabel) {
      return blocked(
        "cli:label-mismatch",
        `the cli runner's label "${cliRunner.label}" is not the fetch helper's service label`,
      );
    }
  }
  return { cli };
}

/**
 * The cross-recognizer checks, in order: the send form every write call used, the recognizers
 * agreeing with one another, the shared client's env readers, and the query tools' base prefix.
 */
function reconcileRecognizers(
  found: Found,
  client: Exclude<ReturnType<typeof recognizeClientAndEnv>, { ok: boolean }>,
  toolsResult: NonNullable<Found["toolsResult"]>,
  fetchHelper: NonNullable<Found["fetchHelper"]>,
) {
  const { jsonApi } = client;
  // Every write call in the argument order its helper takes — see `SendForm`.
  const sendForm = jsonApi === undefined ? "legacy" : "json-api";
  if ((toolsResult.sendForms ?? []).some((f) => f !== sendForm)) {
    return blocked(
      "fetch-helper:send-form-mismatch",
      `a write call's arguments are not in the order this module's ${sendForm} write helper takes`,
    );
  }

  const disagreement = crossCheckRecognizers({
    env: client.env,
    fetchHelper,
    readHelper: found.recognizedHelper,
    writeHelper: found.writeHelper,
    tokenServiceLabels: client.tokenServiceLabels,
    tools: toolsResult.tools,
    sharedClient: jsonApi !== undefined,
  });
  if (disagreement !== undefined) return disagreement;

  // The env readers the shared client's import names are evidence about the accessors, which that
  // recognizer never sees: the import names one exactly when an accessor calls it, so one named and
  // unused, or used and not named, is a module no spec regenerates.
  if (jsonApi !== undefined) {
    const wanted = envReadersFor(client.accessorEnv);
    if (wanted.join() !== jsonApi.envReaders.join()) {
      return blocked(
        "env:reader-import-mismatch",
        `the shared client's import names [${jsonApi.envReaders.join(", ")}], but the env ` +
          `accessors call [${wanted.join(", ")}]`,
      );
    }
  }

  // The same class of guard, one recognizer further along: the query tools' base prefixes and the
  // fetch helper's own base are recovered independently and have to agree. See `rebaseQueryTools`,
  // which also finishes a literal prefix's path — and which is where an `${env.X}` base, legal for
  // this style but not for rest-kit, is refused rather than mis-split.
  const rebasedTools = rebaseQueryTools(
    toolsResult.tools,
    toolsResult.basePrefixes,
    fetchHelper,
    toolsResult.guardPrefixes,
  );
  if (rebasedTools === undefined) {
    return blocked(
      "query:base-prefix-mismatch",
      "a query tool's new URL(...) prefix is not the base this module's fetch helper declares",
    );
  }
  return { rebasedTools };
}

/** The spec the shared-style assembly ends in, and the helper-form decision made on it. */
function buildSharedSpec(parts: {
  frame: Frame;
  manifest: ManifestFields;
  toolsResult: NonNullable<Found["toolsResult"]>;
  fetchHelper: NonNullable<Found["fetchHelper"]>;
  env: EnvEntry[];
  cli: Record<string, unknown> | undefined;
  title: string | undefined;
  finalized: Exclude<ReturnType<typeof finalizeTools>, { ok: boolean }>;
  jsonApiRecognized: boolean;
  servers: boolean;
}): Derivation {
  const { frame, manifest, toolsResult, env, cli, title, finalized } = parts;
  const { staticPathStyle, argsSchemaStyle, attribution } = finalized;
  const { serviceLabel, ...helper } = parts.fetchHelper;
  const spec = {
    name: frame.name,
    ...optional("title", title),
    displayName: manifest.displayName,
    description: manifest.description,
    serviceLabel,
    style: frame.style,
    // handlerStyle is top-level (ConnectorSpecSchema), not per-tool — recognizeTools
    // recovers it from the SET of recognized tools; see its docstring for the rule.
    // Omitted lets the schema's `.default("concise")` apply.
    ...optional("handlerStyle", toolsResult.handlerStyle),
    // Emitted only when it differs from ConnectorSpecSchema's "inline" default, so a
    // connector using the default stays byte-comparable with the hand-written fixtures.
    ...optional("argsSchemaStyle", argsSchemaStyle),
    network: manifest.network,
    ...optional("id", manifest.id),
    ...optional("filesystem", manifest.filesystem),
    syncInterval: manifest.syncInterval,
    ...optional("contractVersions", manifest.contractVersions),
    minNimbusVersion: manifest.minNimbusVersion,
    env,
    fetchHelper: {
      ...helper,
      // Emitted only when it differs from FetchHelperSchema's "quoted" default — same
      // reasoning as argsSchemaStyle above.
      ...optional("staticPathStyle", staticPathStyle),
    },
    ...optional("cli", cli),
    tools: attribution.tools,
  };
  // The helper form is the spec's to decide, not the module's. A json-api module whose spec would
  // re-emit the hand-written helpers (a client-credentials accessor, `normalizeLeadingSlash`) is not this
  // generator's output. A servers module with hand-written helpers whose spec would otherwise
  // select the shared client is `fetchHelper.handWritten` — recorded, so it regenerates as written
  // (0.16.0 and earlier wrote every servers connector that way). Standalone has only the one form.
  const selects = usesJsonApiKit(spec as unknown as ConnectorSpec);
  if (parts.jsonApiRecognized && !selects) {
    return blocked(
      "fetch-helper:json-api-mismatch",
      "this module fetches through the shared JSON client, but its spec selects the hand-written helpers",
    );
  }
  if (!parts.jsonApiRecognized && parts.servers && selects) {
    spec.fetchHelper = { ...spec.fetchHelper, handWritten: true as const };
  }
  return {
    ok: true,
    spec,
    ...(attribution.ambiguous.length > 0 ? { $effectAmbiguity: attribution.ambiguous } : {}),
  };
}

const CLI_IMPORTS = new Set([CLI_JSON_KIT, NIMBUS_SPAWN, RUN_CLI_JSON]);

/**
 * The shared-style assembly's tail for a connector with no fetch helper: every tool a `cli` tool
 * or a stub. Nothing here has a base, a path style or a query prefix to recover, so only the
 * fields both tails share remain. `serviceLabel` is the runner's label; a connector with no runner
 * prints it nowhere, and the manifest's display name stands in.
 */
function finishCliOnly(
  frame: Frame,
  manifest: ManifestFields,
  toolsResult: NonNullable<ReturnType<typeof recognizeTools>>,
  cliRunner: CliRunner | undefined,
  cli: Record<string, unknown>,
): Derivation {
  const finalized = finalizeTools(toolsResult, toolsResult.tools, manifest.hitlRequired);
  if ("ok" in finalized) return finalized;
  const { argsSchemaStyle, attribution } = finalized;
  return {
    ok: true,
    spec: {
      name: frame.name,
      displayName: manifest.displayName,
      description: manifest.description,
      serviceLabel: cliRunner?.label ?? manifest.displayName,
      style: frame.style,
      ...optional("handlerStyle", toolsResult.handlerStyle),
      ...optional("argsSchemaStyle", argsSchemaStyle),
      network: manifest.network,
      ...optional("id", manifest.id),
      ...optional("filesystem", manifest.filesystem),
      syncInterval: manifest.syncInterval,
      minNimbusVersion: manifest.minNimbusVersion,
      env: [],
      cli,
      tools: attribution.tools,
    },
    ...(attribution.ambiguous.length > 0 ? { $effectAmbiguity: attribution.ambiguous } : {}),
  };
}

/** Dispatch on the frame's style; both targets end here. */
function assemble(
  frame: Frame,
  claims: ClaimSet,
  manifest: ManifestFields,
  module: ModuleSource,
  filterSource: string | undefined,
  servers: boolean,
): Derivation {
  return frame.style === "rest-kit"
    ? deriveRestKitSpec(frame, claims, manifest, module)
    : deriveSharedStyleSpec(frame, claims, manifest, module, filterSource, servers);
}

/** `register<X>Tools`, as `registerToolsFn` (src/emit/server/bootstrap.ts) builds it. */
function registerToolsFor(title: string): string {
  return `register${titleIdentifier(title)}Tools`;
}

/**
 * The two names the servers layout carries beyond what the single-file recognizers read, held
 * against the derived spec: `<ID>_TOOL_NAMES` must list exactly the recognized tools in order,
 * and the bootstrap's `register<X>Tools` must be what the derived `title` reproduces.
 *
 * The title is recovered here only when nothing else recovered one — the same two steps
 * `recognizeRestTitle` takes for rest-kit's `register<X>Tool`: the schema default first, so a
 * default-shaped name never grows an explicit `title`, then the literal fragment. A title some
 * other recognizer DID recover (rest-kit's registrar, the search filter's type alias) is checked
 * rather than overridden; a disagreement is a module this generator cannot have written.
 */
function checkServersNames(
  derivation: Derivation,
  bootstrap: Bootstrap,
  toolNames: readonly string[],
): Derivation {
  if (!derivation.ok) return derivation;
  const spec = derivation.spec;
  const tools = (spec["tools"] as readonly { name?: unknown }[] | undefined) ?? [];
  const recognized = tools.map((t) => t.name);
  const sameNames =
    recognized.length === toolNames.length && recognized.every((n, i) => n === toolNames[i]);
  if (!sameNames) {
    return blocked(
      "frame:tool-names-mismatch",
      `the exported tool names ${JSON.stringify(toolNames)} are not the registered tools ` +
        JSON.stringify(recognized),
    );
  }

  const name = spec["name"] as string;
  const title = spec["title"] as string | undefined;
  if (registerToolsFor(title ?? capitalize(name)) === bootstrap.register) return derivation;
  const fragment = /^register(.+)Tools$/.exec(bootstrap.register)?.[1];
  if (
    title === undefined &&
    fragment !== undefined &&
    registerToolsFor(fragment) === bootstrap.register
  ) {
    const { name: _name, ...rest } = spec;
    return { ...derivation, spec: { name, title: fragment, ...rest } };
  }
  return blocked(
    "unrecognized-register-name",
    `"${bootstrap.register}" does not correspond to any title that reproduces it`,
  );
}

/**
 * The consent registrar and the plain one, held against the tools that were recognized, and
 * `writeScope` added to the spec.
 *
 * The emitter builds each registrar from the tool list (src/emit/server/consent.ts): the consent
 * registrar exactly when a write tool exists, the plain one exactly when some other tool does, or
 * when there are no tools at all (`needsReadRegistrar`). Both registrars are claimed by the frame
 * before any tool is read, so neither recognizer can see the other's evidence — a module with a
 * registrar nothing uses, or a write without the registrar, would otherwise derive a spec that
 * re-emits without it, or with it.
 */
function checkConsent(derivation: Derivation, frame: Frame): Derivation {
  if (!derivation.ok) return derivation;
  const { tools, ...spec } = derivation.spec as { tools: readonly { mutates?: unknown }[] };
  const configured = tools.filter((t) => t.mutates !== undefined).length;
  const needsRead = tools.length === 0 || configured < tools.length;
  if (frame.readRegistrar !== needsRead) {
    return blocked(
      "consent:read-registrar-mismatch",
      `this module ${frame.readRegistrar === true ? "builds" : "does not build"} the plain ` +
        `registrar, but ${needsRead ? "a tool other than a consent write needs it" : "every tool is a consent write"}`,
    );
  }
  if ((frame.writeScope !== undefined) !== configured > 0) {
    return blocked(
      "consent:write-registrar-mismatch",
      `this module ${frame.writeScope === undefined ? "builds no" : "builds a"} consent ` +
        `registrar, but ${configured > 0 ? "a tool registers" : "no tool registers"} through one`,
    );
  }
  return {
    ...derivation,
    spec: {
      ...spec,
      ...optional("writeScope", frame.writeScope && { kinds: [...frame.writeScope.kinds] }),
      tools,
    },
  };
}

/**
 * The servers target: `src/server.ts` is the bootstrap (read whole, see server/bootstrap.ts) and
 * every recognizer reads `src/tools.ts`, whose blockers carry that file name.
 */
function deriveServersSpec(
  serverStatements: readonly AstNode[],
  files: SourceFiles,
  manifest: ManifestFields,
): Derivation {
  const bootstrap = recognizeBootstrap(serverStatements);
  if (bootstrap === undefined) {
    return blocked(
      bootstrapFailureKind(serverStatements),
      "src/server.ts is not a recognized bootstrap",
    );
  }
  if (files.tools === undefined) {
    return blocked(
      "missing-file:src/tools.ts",
      "src/server.ts registers every tool from ./tools.ts, which was not supplied",
    );
  }

  let statements: AstNode[];
  try {
    statements = parseModule(files.tools);
  } catch (err) {
    return blocked("parse-error:src/tools.ts", err instanceof Error ? err.message : String(err));
  }

  const claims = createClaimSet();
  const frame = recognizeServersFrame(statements, claims, bootstrap, files.tools);
  if ("refused" in frame) {
    return blocked(frame.refused, `src/tools.ts was read and refused: ${frame.refused}`);
  }
  const module = { source: files.tools, file: "src/tools.ts" };
  const derivation = assemble(frame, claims, manifest, module, files.filter, true);
  const checked = checkKitImports(checkConsent(derivation, frame), statements);
  return checkServersNames(checked, bootstrap, frame.toolNames);
}

/**
 * The shared kits' import lists, held to the spec just derived: the frame claimed them by source
 * alone, and the names in them are chosen by the spec (`expectedKitImports`).
 */
function checkKitImports(derivation: Derivation, statements: readonly AstNode[]): Derivation {
  if (!derivation.ok) return derivation;
  const source = kitImportMismatch(
    statements,
    derivation.spec as Parameters<typeof kitImportMismatch>[1],
  );
  if (source === undefined) return derivation;
  return blocked(
    "kit-import-mismatch",
    `src/tools.ts imports names from ${source} other than the ones its tools call for`,
  );
}

/**
 * Which target a parsed `src/server.ts` was generated for — the one decision both `deriveSpec`'s
 * routing and `deriveFromDirectory`'s reported target read. An IMPORT of the SDK's connector kit,
 * never the text: a comment naming it is not one.
 */
export function targetOf(statements: readonly AstNode[]): "servers" | "standalone" {
  return statements.some(isStandaloneKitImport) ? "standalone" : "servers";
}

/**
 * Derive a spec object from one connector's source, or report what stopped it.
 *
 * The totality rule is the last step and it has no exceptions: every top-level statement must be
 * covered by some recognizer's claim. There is no "ignore the rest" path, because a scrape that
 * ignores what it does not recognize reports silence as absence — the method that produced three
 * consecutive wrong reach numbers. It is enforced inside each style's assembly, on that style's
 * own `frame.verifyStatements`, before any recognizer's "undefined" case is reported.
 *
 * The returned spec is RAW, not parsed. parseSpec and validateSpec are the `emits` tier
 * boundary and run in the reporting layer, so a derived spec that trips RESERVED_IDENTIFIERS is
 * counted rather than thrown.
 */
export function deriveSpec(files: SourceFiles): Derivation {
  return withReadmeTitle(deriveFromSources(files), files.readme);
}

/** The `# <title> Connector` heading both of `emitReadme`'s templates open with. */
const README_HEADING = /^# (.+) Connector\r?\n/;

/**
 * Every title recognizer recovers `title` from an IDENTIFIER — `register<X>Tool`,
 * `register<X>Tools`, `<X>SearchMatchOptions` — and every one of those is `titleIdentifier(title)`,
 * which strips everything but `[A-Za-z0-9]`. That is many-to-one: "Google Meet" and "GoogleMeet"
 * write the same identifiers. Its one consumer that writes `title` verbatim is `README.md`, so a
 * recovered title can reproduce every identifier and still regenerate a different README — what
 * kept `google-meet` out of the full round trip.
 *
 * So the README's heading is read, and adopted only when it is the same title up to exactly that
 * stripping: then every identifier is unchanged by construction, and the README is reproduced.
 * Anything else — no README, a hand-written heading, one whose identifier differs — leaves the
 * derived title alone and reports it as unconfirmed, the `$effectAmbiguity` precedent: a value
 * that may regenerate the wrong bytes in a file the deriver otherwise never reads is worth a note,
 * not a blocker.
 */
function withReadmeTitle(derivation: Derivation, readme: string | undefined): Derivation {
  if (!derivation.ok) return derivation;
  const spec = derivation.spec;
  const name = spec["name"] as string;
  const derived = spec["title"] as string | undefined;
  const current = derived ?? capitalize(name);
  const heading = readme === undefined ? undefined : README_HEADING.exec(readme)?.[1];
  if (heading === current) return derivation;
  if (heading === undefined || titleIdentifier(heading) !== titleIdentifier(current)) {
    return { ...derivation, $titleUnconfirmed: current };
  }
  // The heading is the title: in place when the spec already states one, otherwise right after
  // `name`, where a hand-written spec puts it — the printed spec's key order is what a reader sees.
  const entries = Object.entries(spec).filter(([k]) => k !== "title");
  const at =
    derived === undefined
      ? entries.findIndex(([k]) => k === "name") + 1
      : Object.keys(spec).indexOf("title");
  entries.splice(at, 0, ["title", heading]);
  return { ...derivation, spec: Object.fromEntries(entries) };
}

function deriveFromSources(files: SourceFiles): Derivation {
  let manifest: ManifestFields;
  try {
    manifest = deriveManifest(files.manifest);
  } catch (err) {
    // A well-formed manifest missing one key the emitter always writes (iac: no syncInterval)
    // is a different failure from a file that is absent or unparseable — see
    // MissingManifestKey's own docstring. Anything else (JSON.parse throwing, reqString's
    // wrong-type TypeError) stays the coarse no-manifest bucket.
    if (err instanceof MissingManifestKey) {
      return blocked(`manifest:missing-${err.key}`, err.message);
    }
    return blocked("no-manifest", err instanceof Error ? err.message : String(err));
  }

  let statements: AstNode[];
  try {
    statements = files.serverStatements ?? parseModule(files.server);
  } catch (err) {
    return blocked("parse-error", err instanceof Error ? err.message : String(err));
  }

  // The target is read off the module (`targetOf`, which deriveFromDirectory reports too): only a
  // standalone server imports the SDK's connector kit, and only a standalone server is one file.
  if (targetOf(statements) === "standalone") {
    const claims = createClaimSet();
    const frame = recognizeFrame(statements, claims);
    if (frame === undefined) {
      return blocked(frameFailureKind(statements), "src/server.ts is not a recognized frame");
    }
    return (
      handshakeMismatch(frame.handshake === true, manifest) ??
      assemble(frame, claims, manifest, { source: files.server }, files.filter, false)
    );
  }
  return handshakeMismatch(false, manifest) ?? deriveServersSpec(statements, files, manifest);
}

/**
 * `src/server.ts` and `nimbus.extension.json` disagreeing about the handshake, as a blocker naming
 * both, or undefined when they agree. The emitter writes both from one field (`contractVersions`),
 * and the frame that reads the connect site never sees the manifest, so this is the one place the
 * two meet. The servers bootstrap cannot handshake at all (generate() refuses the field there), so
 * on that target a declaring manifest is the disagreement.
 */
function handshakeMismatch(handshake: boolean, manifest: ManifestFields): Derivation | undefined {
  const declared = manifest.contractVersions !== undefined;
  if (handshake === declared) return undefined;
  return blocked(
    "handshake:manifest-mismatch",
    `src/server.ts ${handshake ? "connects through ./handshake.js" : "connects without a handshake"}, ` +
      `but nimbus.extension.json ${declared ? "declares" : "declares no"} contractVersions`,
  );
}
