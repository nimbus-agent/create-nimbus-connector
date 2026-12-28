/** Running the recognizers over a hand-rolled or read-only-kit server file. */

import { type EnvSpec, inlinesAuthHeaders } from "../../spec.ts";
import { blocked } from "../blockers.ts";
import type { ClaimSet } from "../claims.ts";
import { importSource } from "../read.ts";
import {
  CLI_JSON_KIT,
  NIMBUS_SPAWN,
  RUN_CLI_JSON,
  recognizeAwsEnv,
  recognizeCliRunner,
} from "../server/cli.ts";
import { type EnvEntry, recognizeEnv } from "../server/env.ts";
import {
  AUTH_HEADERS_LOCAL,
  type AuthHeadersEntry,
  recognizeFetchHelper,
  recognizeJsonApiHelpers,
  recognizeWriteHelper,
} from "../server/fetch-helper.ts";
import type { Frame } from "../server/frame.ts";
import { claimSearchImports } from "../server/search.ts";
import { recognizeTools } from "../server/tools-hand.ts";
import { isSearchTool, type ModuleSource } from "./derivation.ts";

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
export function envReadersFor(env: readonly EnvEntry[]): string[] {
  const optional = env.some((e) => e.default !== undefined);
  const required = env.some(
    (e) =>
      e.default === undefined &&
      (e.auth === "basic" || ((e.required || e.auth !== undefined) && e.vars.length === 1)),
  );
  return [...(optional ? ["optionalEnv"] : []), ...(required ? ["requiredEnv"] : [])];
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
export function recognizeClientAndEnv(frame: Frame, claims: ClaimSet, servers: boolean) {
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
export function recognizeHelpersAndTools(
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

export type Found = ReturnType<typeof recognizeHelpersAndTools>;

const CLI_IMPORTS = new Set([CLI_JSON_KIT, NIMBUS_SPAWN, RUN_CLI_JSON]);
