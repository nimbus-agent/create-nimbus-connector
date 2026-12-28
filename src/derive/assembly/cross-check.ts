/** Holding the recognizers' answers against each other. */

import { blocked } from "../blockers.ts";
import type { EnvEntry } from "../server/env.ts";
import type {
  FetchHelperFields,
  RecognizedFetchHelper,
  RecognizedWriteHelper,
} from "../server/fetch-helper.ts";
import type { SearchToolFields } from "../server/search.ts";
import type { ToolFields } from "../server/tools-hand.ts";
import type { Derivation } from "./derivation.ts";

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
export function crossCheckRecognizers(facts: {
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
