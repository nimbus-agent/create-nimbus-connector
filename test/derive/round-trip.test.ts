import { beforeAll, describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { initParser } from "../../src/derive/ast.ts";
import { deriveSpec } from "../../src/derive/index.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import { parseSpec, WRITE_SAFETY_TOOL_FIELDS } from "../../src/spec.ts";
import { displayPath } from "../../src/types.ts";

/**
 * ## What this file does NOT cover
 *
 * **Two-file shapes the emitter does not write.** The servers target's own pair — the
 * `src/server.ts` bootstrap and `src/tools.ts` — IS round-tripped here: every fixture below
 * emits both, and both are re-emitted byte-identical. What this file cannot reach is a
 * `tools.ts` in a shape the emitter never writes (an arrow-bound register function, a second
 * export, a hoisted helper); `test/derive/bootstrap.test.ts` covers those refusals with
 * hand-written pairs instead — weaker evidence, named as such.
 *
 * Fixtures whose emitted src/server.ts + src/tools.ts + nimbus.extension.json (+
 * src/search-filter.ts, for the search fixtures) this plan's recognizers derive, and which then
 * re-emit byte-identical output for every file the fixture produces. Confirmed by running the full
 * parseSpec -> generate -> deriveSpec -> parseSpec -> generate pipeline against every fixture in
 * fixtures/, and the "accounts for every fixture in fixtures/" test below re-confirms it on every
 * run rather than trusting a count recorded here that would go stale silently as fixtures are
 * added. newrelic/datadog/grafana/sentry are the byte-locked corpus fixtures (all "hand-rolled"
 * style); zzscratch and zzstandalonehand are synthetic "hand-rolled" fixtures that exercise the
 * same frame from the opposite direction; zzreadonly is a synthetic "read-only-kit" fixture with no
 * search tool, proving that frame end-to-end. zzstandalone is the "rest-kit" analogue: two GET
 * tools, a literal (non-baseConst) fetch-helper base, and no inline headers — recognizeRestTools
 * and recognizeRestFetchHelper's simplest in-scope shape, proving the rest-kit frame end-to-end the
 * same way zzreadonly does for read-only-kit.
 *
 * zzextract/zzsearch/zzsearchstub are the three synthetic search fixtures Task 3 unblocks —
 * search.ts's/search-filter.ts's own docstrings name the shapes each proves: zzsearch a search
 * tool with `rows` (item), one without (build, which also declares its own arg and takes the
 * inlined merged `z.object` schema form) and the keyed filter's `{ tags: true }` option;
 * zzsearchstub the same `rows` shape plus the throwing-stub filter and its extra
 * `type SearchFilter` import; zzextract one bespoke-extractor filter (all four shared
 * primitives) alongside one keyed filter in the same file, proving the import list is computed
 * per FILE, not per filter.
 *
 * discord is the rest-kit fixture the query recognizer unblocks — server/query.ts reads
 * `renderTool`'s query branch (`const u = new URL(<base><path>)`, the `searchParams.set` lines,
 * and the `` return `${u}`; `` tail). It sets `fetchHelper.baseConst` (`DISCORD_API`), so it
 * exercises `BasePrefix`'s hoisted form and `deriveRestKitSpec`'s cross-check of it against the
 * base `recognizeRestFetchHelper` recovered independently; and it pins the staticPathStyle
 * abstention, since its `discord_guild_list` path is fully static and votes "quoted" — a query
 * tool voting "template" beside it would make `voteStaticPathStyle` block a connector this
 * generator emits correctly. `google-meet` is the same unblocking, and the one fixture whose
 * `title` ("Google Meet") does not survive into any identifier — it closes the round trip only
 * because deriveSpec reads README.md's heading (`withReadmeTitle`). `BasePrefix`'s LITERAL form has no fixture — both of these
 * hoist their base — and is proved instead by test/derive/query.test.ts, against this
 * repository's own emitter output.
 *
 * zzquery is the HAND-ROLLED half of that same branch, and the only fixture that exercises it:
 * the sweep found the hand-rolled tail `` const path = `${u}` `` zero times across the 94 corpus
 * connectors (measured 2026-08-06), so this fixture is the only thing that will ever run it. It
 * pairs a query tool with the read helper's `path.startsWith("http")` passthrough line, which
 * `renderFetchHelper` emits IFF some tool declares a `query` array — the two halves are useless
 * apart, since without the helper half the tools would recognize and the module would still
 * block on the helper. Its `zzquery_health` tool is fully static and votes "quoted", so a query
 * tool voting "template" beside it would make `voteStaticPathStyle` block a connector this
 * generator emits correctly.
 *
 * zzwriteonly is the write-body fixture, and it is the only one that exercises a connector with
 * NO read helper: its single tool is a POST, so `renderReadHelper` emits nothing (a read helper
 * nothing calls is a TS6133 in the generated package) and `<local>Send` is the only place
 * `fetchHelper.local`, `base`, `serviceLabel` and the headers appear at all — see
 * `recognizeWriteHelper`'s own section header. Its POST's body is the DEFAULT, which is what
 * makes it a check on server/body.ts's omit-when-it-is-the-default rule and not merely on the
 * mapping reader: an explicit `body` derived here would re-emit the identical bytes and still be
 * wrong, so the round trip alone cannot catch it — test/derive/body.test.ts compares the derived
 * `body` against each fixture author's own.
 *
 * zzwriterest is the rest-kit half of the write-body fixture pair — zzwriteonly's GET-less
 * connector is the hand-rolled half, above. Its single write tool (`zzwriterest_item_update`, a
 * PATCH) is the arity-5 `<registrar>(...)` call `recognizeInitFn` now reads (Task 6): the
 * bodyless `zzwriterest_item_list` stays arity 4 (a GET), so this fixture also proves the two
 * arities coexist in one module. The PATCH's `mode` arg is hoisted (with a default) in the PATH
 * callback but referenced inline (`parsed.mode ?? "merge"`) in the INIT callback — the same arg,
 * two different expressions, because the init callback is a separate arrow with nothing the path
 * callback declared in scope — which is what pins `recognizeInitFn`'s `hoistsInScope: false` at
 * this call site rather than merely asserting it as a `recognizeBodyExpr` unit-level contract
 * (test/derive/body.test.ts's own "contract for the rest-kit caller" tests). Its `body` mapping
 * (`title`, `mode`, `notify`) also differs from the DEFAULT (`title`, `notify` — `mode` rides the
 * path) by one key, so this fixture is the only round-trip proof that the explicit-mapping path,
 * not just the omit-when-default one, survives a real emit -> derive -> re-emit cycle for the
 * rest-kit `initFn`.
 *
 * mercury/netlify/zendesk/dependencytrack are Task 4's env-recognizer fixtures, unblocked by
 * server/env.ts's split-bearer pair (mercury, netlify — `recognizeEnv` now detects the
 * reader+wrapper pair as a unit, before the plain-accessor branch ever reaches the reader alone)
 * and its `trimTrailingSlashFn`/`auth: "basic"` accessors (zendesk, dependencytrack). Of these
 * four, only mercury and zendesk also move the `reach` headline (server-identical against the
 * REAL corpus) — netlify and dependencytrack were already excluded from `src/server.ts` in
 * the retired byte-identity expectations file for reasons unrelated to env (their real corpus
 * source diverges elsewhere), so this local round trip (this repo's own spec -> emit -> derive ->
 * re-emit) is a weaker, and different, claim than corpus byte-identity.
 *
 * zzwrite is Task 8's fixture, and the last one to move: it is the ONLY fixture with
 * `auth: "client-credentials"`, whose four module-scope statements (`let cachedToken`,
 * `let tokenExpiresAt`, `async function token()`, `async function authHeaders()`)
 * `matchClientCredentials` (server/env.ts) now claims as one entry. It is also the only fixture
 * that exercises the AWAITED headers accessor — `headerOption` writes `await authHeaders()`
 * exactly for this auth mode — so it is the only round-trip proof of
 * `fetch-helper:headers-await-mismatch`'s two agreeing sides, in both the read helper and the
 * write helper, and of the token function's own `serviceLabel` agreeing with the fetch helper's.
 *
 * `bitrise` is Task 7's fixture, unblocked by `recognizeStubShape`/`recognizeStubHandler`
 * (server/tools-hand.ts) — its two `impl: "stub"` tools were the last thing standing between it and
 * this list. Like `mercury`/`netlify`/`zendesk`/`dependencytrack` above, this is a LOCAL claim, not
 * a corpus one — the retired byte-identity expectations listed bitrise as `4/7` against the real
 * connector, whose `bitrise_list`/`bitrise_get` are hand-written conditionals this spec language
 * cannot express (see that fixture's own header comment); `impl: "stub"` here is a deliberate
 * placeholder for functionality outside the DSL's reach, not an attempt at a fifth matching file.
 * The fixture's own `handlerStyle: "block"` and `fetchHelper.staticPathStyle: "template"` both go
 * unrecovered without being GAPS: both stub tools abstain from the handlerStyle vote (see
 * `ToolShape`'s own docstring) and the connector's only OTHER tool is the search one, which never
 * votes either; and the search tool's own path (`/v0.1/apps/${arg.appSlug}/builds?limit=50`) is
 * dynamic, so no tool in this connector carries any staticPathStyle evidence at all. Neither
 * setting is observable in a single byte this connector emits, so their absence from the derived
 * spec is the correct minimal spec, not a recovery this deriver failed at.
 *
 * zzcond is the HAND-ROLLED conditional fixture — the minimal one, not the only one (`codemagic`
 * below carries two ladders): one hand-rolled tool, one optional no-default arg, one guard. It left
 * this list in Task 4, when the emitter learned to write the ladder and `src/derive/` could not yet
 * read one, and Task 6 (server/conditional-path.ts) returns it. Deliberately without `query` —
 * ToolSchema refuses that pairing outright, so a fixture combining the two would not parse. Its
 * guarded tool abstains from the handlerStyle vote for the same reason a query, stub or search tool
 * does (`renderTool` forces the block form on it whatever `handlerStyle` says), which is what keeps
 * the derived spec free of a `handlerStyle` its author never wrote.
 *
 * `codemagic` is the pathWhen fixture's REAL-connector counterpart: two guarded tools (one of them
 * with a defaulted `limit` hoist) plus a search tool, so it is the only fixture where a ladder
 * shares a handler with a hoisted argument and the only one with two ladders in one connector. That
 * it round-trips here yet reported a PARTIAL match in the retired byte-identity expectations is not
 * a contradiction — those carried the count, deliberately not restated here where nothing would
 * fail if it drifted. This list is a LOCAL claim about emit → derive → re-emit, and the two files
 * the corpus diff loses are lost to the real connector's own byte conventions, not to anything the
 * deriver failed to recover. `src/server.ts` differs by one statement's POSITION (the real
 * connector writes `const limit = p.limit ?? 50;` after its guard, `renderTool` writes every hoist
 * before the ladder); `README.md` is hand-written prose, the same gap mercury/zendesk/bitrise
 * carry. Both are recorded in docs/ROADMAP.md's Known limitations.
 *
 * `intercom`/`lever` are Task 5's real-connector auth fixtures: `intercom` sets `extraHeaders`
 * (`env[].extraHeaders`, the value position) and `lever` sets `auth: "basic"` with a single "vars"
 * entry (the literal `""`-password form). Both round-trip HERE — this repo's own spec -> emit ->
 * derive -> re-emit — even though the retired byte-identity expectations declared a PARTIAL match
 * for each against the real corpus connector. That is where the count lived; restating it here is
 * what goes stale silently. Two files are outside the match either way: `README.md` is the same
 * hand-written-prose gap mercury/zendesk/bitrise carry, and `src/search-filter.ts` diverges because
 * each real connector's extractor hand-writes its own local helper (`categoryField` for lever's
 * nested `categories.<key>`, a doubly-nested `row.tags.tags[]` unwrap for intercom) that this
 * generator's `path`/`tags` entry kinds cannot reproduce byte-for-byte — a LOCAL claim, not a
 * corpus one, same distinction the block above draws for mercury/netlify/zendesk/dependencytrack.
 * `readwise`, the third real connector this task read, has no fixture at all: both of its search
 * tools (`fieldsOf` for highlights, `bookFieldsOf` for books) take the bespoke-extractor branch
 * (each field list ends in `{"tags":"objects"}`, which forces the extractor branch — see
 * `resolveKeyedShape`'s own docstring), and `validateSingleExtractor` (src/validate.ts) refuses
 * more than one such filter per connector. This is the documented, measured outcome, not a gap
 * nobody looked at — see that function's own docstring and docs/ROADMAP.md's *Bespoke field
 * extractors* bullet, which names readwise by corpus measurement as the one connector this
 * single-extractor rule alone keeps unreachable.
 *
 * `zzauth`, `zzauthbasic` and `zzauthextra` are the synthetic fixtures for the three auth shapes
 * no real fixture combines: a FUSED (no `tokenLocal`) `authScheme` accessor, a FUSED one-var
 * `auth: "basic"` accessor, and a FUSED accessor with TWO `extraHeaders` entries — every real
 * fixture that sets `extraHeaders` carries exactly one, so `zzauthextra` is the only fixture that
 * puts key ORDER in front of both `deriveSpec` and `renderEnvAccessor`'s `extraProps`
 * (src/emit/server/env.ts): a recognizer that silently sorted or reversed the record's keys would
 * still pass every other fixture here and only fail on that one, on the second (re-emitted) pass.
 * They were one fixture until 2026-12-03, when `bun run acceptance` showed its two uncalled
 * accessors fail nimbus-mcp-servers' lint and typecheck; `validateSpec` now refuses an accessor
 * nothing calls, so each shape is the fetch helper's `headers` in a fixture of its own.
 *
 * `zzhandshake` is the one fixture round-tripped on the STANDALONE target (`STANDALONE_ONLY`): it
 * declares `contractVersions`, which the servers target refuses. It proves the rest-kit handshake
 * tail, its `./handshake.js` import and the manifest field derive back; `HANDSHAKE_STYLES` at the
 * end of this file proves the other two styles' connect sites the same way.
 */
const ROUND_TRIP = [
  "newrelic",
  "datadog",
  "grafana",
  "sentry",
  "zzreadonly",
  "zzscratch",
  "zzstandalone",
  "zzstandalonehand",
  "zzextract",
  "zzsearch",
  "zzsearchstub",
  "mercury",
  "netlify",
  "zendesk",
  "dependencytrack",
  "discord",
  "zzquery",
  "bitrise",
  "zzcond",
  "codemagic",
  "intercom",
  "lever",
  "zzauth",
  "zzauthbasic",
  "zzauthextra",
  "zzwriteonly",
  "zzwriterest",
  "zzwrite",
  "zzcli",
  "zzcliwrite",
  "zzcliproject",
  "google-meet",
  "zzhandshake",
];

/**
 * The fixtures round-tripped on the STANDALONE target, by name. Each declares `contractVersions`,
 * which the servers target refuses (src/emit/index.ts), so the default target has no output to
 * round-trip. Named rather than inferred, so a fixture cannot leave the servers round trip
 * unnoticed: the "names every standalone-only fixture" test below holds this set equal to the
 * fixtures that declare the field. `zzhandshake` is the rest-kit one; the other two styles' connect
 * sites are round-tripped from `HANDSHAKE_STYLES` below.
 */
const STANDALONE_ONLY = new Set(["zzhandshake"]);

/**
 * Fixtures that DERIVE, and re-emit every file byte-identically except the ones named.
 *
 * A third list rather than an omission from either of the other two, for the same reason
 * the retired byte-identity expectations omitted a file instead of hiding it: "derives, but one
 * file moves" is a real outcome, and filing it as blocked (it is not blocked) or under ROUND_TRIP
 * (it does not round-trip) would state something untrue.
 *
 * Checked in BOTH directions, and the second direction is the point. The listed files must
 * actually DIFFER, so an entry that closes fails here rather than quietly weakening the check
 * that remains. And `unrecovered` names the spec fields the deriver could not recover: the test
 * puts them BACK, re-emits a second time, and then requires EVERY file to match. Without that
 * pass, `reason` would be an unchecked claim — a future regression in `description`,
 * `displayName` or the README's own License section moves the same file, and this entry would
 * absorb it and still report green.
 *
 * Empty since 2026-12-07, when its last entry closed: `google-meet`'s README.md moved with a
 * `title` the deriver recovered from identifiers alone, until deriveSpec learned to read the
 * README's heading. Kept rather than removed, unlike the retired blocked list: it is the documented
 * home (docs/GOVERNANCE.md, the add-fixture skill) for the next fixture that derives but moves a
 * file, and the "accounts for every fixture" test below still reads it.
 */
type PartialGap = {
  reason: string;
  files: string[];
  /**
   * The fixture's OWN spec, and the spec `deriveSpec` produced -> the derived spec with only the
   * fields it could not recover put back. Handed the derived spec so an entry restores a field
   * INSIDE a tool without replacing the tool wholesale: a restore that swapped in the fixture's
   * `tools` would also paper over any other tool field the deriver got wrong.
   */
  unrecovered: (
    spec: Record<string, unknown>,
    derived: Record<string, unknown>,
  ) => Record<string, unknown>;
};

const PARTIAL_ROUND_TRIP: Record<string, PartialGap> = {};

/**
 * There is no list of fixtures that must BLOCK. There was one, pinned to each entry's measured
 * blocker kinds, and its last three entries were the write fixtures — blocked on the register
 * function's `server: ConsentServer & { tool: … }` parameter until `src/derive/` learned to read
 * the consent registrar (server/consent.ts), which moved all three into ROUND_TRIP. An empty list
 * generates zero tests, so the mechanism checked nothing and was removed rather than kept as a loop
 * over nothing.
 *
 * A fixture that cannot derive therefore has no home here, and the "accounts for every fixture"
 * test below fails on it by name. If one is ever added on purpose, give it a list again whose
 * entries pin `derivation.blockers`' kinds EQUAL, in order — measured by running `deriveSpec`,
 * never inferred from the spec or the emitter. That is the rule the old list enforced, and the
 * reason it existed: three successive versions of its prose described gaps that had already closed.
 */

/**
 * The fixture's spec as its AUTHOR wrote it — raw, not `parseSpec`'d, so a field the schema would
 * default is absent rather than filled in. `PARTIAL_ROUND_TRIP`'s `unrecovered` reads the field
 * it names from here rather than carrying a literal, so an entry cannot go on asserting against a
 * value the fixture no longer holds.
 */
function fixtureSpec(name: string): Record<string, unknown> {
  const specPath = join(import.meta.dir, "..", "..", "fixtures", `${name}.spec.json`);
  return JSON.parse(readFileSync(specPath, "utf8")) as Record<string, unknown>;
}

type Target = "servers" | "standalone";

/** Every path a spec emits, keyed to its content — the full file set, not just server.ts. */
function emitToMap(spec: unknown, target: Target): Map<string, string> {
  const files = formatAll(generate(parseSpec(spec), { target }));
  return new Map(files.map((f) => [displayPath(f.path), f.content]));
}

function targetFor(name: string): Target {
  return STANDALONE_ONLY.has(name) ? "standalone" : "servers";
}

beforeAll(async () => {
  await initFormatter();
  await initParser();
});

/** A spec's write-safety declarations, after `parseSpec`'s defaults, keyed by tool name. */
function writeSafety(raw: unknown): Record<string, unknown> {
  const spec = parseSpec(raw);
  return {
    writeScope: spec.writeScope,
    tools: spec.tools.map((t) => ({
      name: t.name,
      effect: t.effect,
      ...Object.fromEntries(WRITE_SAFETY_TOOL_FIELDS.map((f) => [f, t[f]])),
    })),
  };
}

/**
 * Emit -> derive -> re-emit, asserting file-for-file.
 *
 * With no `gap`, every file must match. With one, `gap.files` must each actually DIFFER (an entry
 * that closes fails here rather than quietly turning into a weaker check on the files that
 * remain) — and then the whole thing is re-emitted a SECOND time with `gap.unrecovered`'s fields
 * put back, where every file must match. That second pass is what turns "one file moves" into
 * "exactly these spec fields are unrecoverable, and nothing else about this fixture is wrong",
 * which is the claim `gap.reason` actually makes.
 */
function checkReEmission(
  name: string,
  gap?: PartialGap,
  raw: Record<string, unknown> = fixtureSpec(name),
  target: Target = targetFor(name),
): void {
  const files = emitToMap(raw, target);
  const server = files.get("src/server.ts");
  const manifest = files.get("nimbus.extension.json");
  if (server === undefined || manifest === undefined) {
    throw new Error(`${name} emitted no src/server.ts or nimbus.extension.json`);
  }

  const derivation = deriveSpec({
    server,
    manifest,
    filter: files.get("src/search-filter.ts"),
    tools: files.get("src/tools.ts"),
    readme: files.get("README.md"),
  });
  if (!derivation.ok) {
    throw new Error(`${name} did not derive: ${derivation.blockers.map((b) => b.kind).join(", ")}`);
  }

  // The write-safety declarations, compared as SPEC values and not only through the bytes they
  // emit. Every one of them reaches the output — the registrar's scope kinds, each write tool's
  // config literal — so the byte comparison below would catch most drift on its own; this is what
  // names the field when it does, and what checks the derived `effect` behind a consent write,
  // which only the manifest's deduplicated `hitlRequired` set otherwise sees. Every fixture runs
  // it, so a read-only one proves the deriver invents none of these fields.
  expect(writeSafety(derivation.spec)).toEqual(writeSafety(raw));

  const reFiles = emitToMap(derivation.spec, target);

  // Byte equality per file is not enough: a recognizer that caused an extra file to be
  // emitted (or dropped one) would still pass a loop that only checks paths present in
  // `files`. Assert the two path sets are equal in both directions first.
  const originalPaths = [...files.keys()].sort();
  const reEmittedPaths = [...reFiles.keys()].sort();
  expect(reEmittedPaths).toEqual(originalPaths);

  for (const [path, content] of files) {
    if (gap?.files.includes(path) === true) {
      expect(reFiles.get(path)).not.toBe(content);
      continue;
    }
    expect(reFiles.get(path)).toBe(content);
  }

  if (gap === undefined) return;
  const restoredSpec = {
    ...derivation.spec,
    ...gap.unrecovered(raw, derivation.spec),
  };
  const restored = emitToMap(restoredSpec, target);
  expect([...restored.keys()].sort()).toEqual([...files.keys()].sort());
  for (const [path, content] of files) {
    expect(restored.get(path)).toBe(content);
  }
}

describe("deriveSpec round-trips this repository's own output", () => {
  // Every fixture in fixtures/ must appear in exactly one of ROUND_TRIP / PARTIAL_ROUND_TRIP —
  // an unlisted fixture is a gap nobody can see. Fail loudly rather than silently
  // skipping one added later.
  it("accounts for every fixture in fixtures/", () => {
    const names = readdirSync(join(import.meta.dir, "..", "..", "fixtures"))
      .filter((f) => f.endsWith(".spec.json"))
      .map((f) => f.replace(".spec.json", ""))
      .sort();
    const listed = [...ROUND_TRIP, ...Object.keys(PARTIAL_ROUND_TRIP)];
    expect(names.filter((n) => !listed.includes(n))).toEqual([]);
    expect(listed.filter((n) => !names.includes(n))).toEqual([]);
    // In EXACTLY one: a fixture in two lists would satisfy both checks above while making one of
    // them vacuous.
    expect(listed).toHaveLength(new Set(listed).size);
  });

  // The other direction of STANDALONE_ONLY: every fixture the servers target refuses is in it, and
  // nothing else is. A declaring fixture missing from it would throw in generate() rather than skip,
  // but one that stopped declaring would silently lose its servers round trip without this.
  it("names every standalone-only fixture — exactly the ones that declare contractVersions", () => {
    const names = readdirSync(join(import.meta.dir, "..", "..", "fixtures"))
      .filter((f) => f.endsWith(".spec.json"))
      .map((f) => f.replace(".spec.json", ""));
    const declaring = names.filter((n) => fixtureSpec(n)["contractVersions"] !== undefined).sort();
    expect(declaring).toEqual([...STANDALONE_ONLY].sort());
    expect(declaring).toEqual(["zzhandshake"]);
  });

  for (const name of ROUND_TRIP) {
    it(`re-emits byte-identical output for every file ${name} emits`, () => {
      checkReEmission(name);
    });
  }

  for (const [name, gap] of Object.entries(PARTIAL_ROUND_TRIP)) {
    const but = gap.files.length === 0 ? "" : ` but ${gap.files.join(", ")}`;
    it(`re-emits every file ${name} emits${but} once its unrecovered fields are restored (${gap.reason})`, () => {
      checkReEmission(name, gap);
    });
  }
});

/**
 * The handshake's three connect sites, one per style: `tail()` writes it at module scope for
 * hand-rolled and rest-kit, `renderRunReadOnlyGlue` inside the inlined helper for read-only-kit.
 * `zzhandshake` is the rest-kit fixture above; these two are the existing synthetic fixtures with
 * `contractVersions` added, so all three styles' recognizers are proved against what the emitter
 * actually writes, on the standalone target, where alone the field is emitted.
 */
const HANDSHAKE_STYLES: Record<string, string> = {
  "hand-rolled": "zzstandalonehand",
  "read-only-kit": "zzreadonly",
};

describe("the contract-version handshake round-trips in every style", () => {
  for (const [style, base] of Object.entries(HANDSHAKE_STYLES)) {
    it(`re-emits byte-identical standalone output for ${base} + contractVersions (${style})`, () => {
      const raw: Record<string, unknown> = { ...fixtureSpec(base), contractVersions: ["1"] };
      expect(raw["style"]).toBe(style);
      checkReEmission(base, undefined, raw, "standalone");
    });
  }
});
