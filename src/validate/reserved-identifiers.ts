/** The module-scope names the emitters declare, which a spec may not reuse. */

/** Identifiers the emitter itself introduces. A spec may never reuse one. */
export const RESERVED_IDENTIFIERS: readonly string[] = [
  "mcp",
  "server",
  "reg",
  "transport",
  "z",
  "jsonResult",
  "p",
  "parsed",
  "path",
  "pathPart",
  "res",
  "text",
  "McpServer",
  "StdioServerTransport",
  "createRegisterSimpleTool",
  "createZodToolRegistrar",
  "makeRestToolRegistrar",
  "requireProcessEnv",
  // Stage C's client-credentials branch emits these at module scope (see env.ts's
  // renderTokenFunction) and imports encodeBasicAuthHeader for credentialsIn: "basic".
  // Verified collision: a single entry whose env `local` is "token" or "cachedToken" emits
  // two declarations of that name in the same module.
  "token",
  "cachedToken",
  "tokenExpiresAt",
  "encodeBasicAuthHeader",
  // Stage D's transform: "trimTrailingSlashFn" emits `function trimTrailingSlash` at module
  // scope (see env.ts), so a `local` of that name would be declared twice.
  "trimTrailingSlash",
  "URLSearchParams",
  // The read-only-kit style and search tools, all of them names the emitted src/server.ts
  // declares or binds at module scope. Reserved unconditionally, matching how "token" and
  // "cachedToken" are treated: the list is a flat set checked before any style or tool kind is
  // considered, and making entries conditional would mean a spec validating or failing
  // depending on a field elsewhere in the file.
  //
  //   runReadOnlyMcpConnector  imported (servers) or declared by the emitted glue (standalone)
  //   ZodToolRegistrar         the glue's registrar type alias, standalone only
  //   searchToolInputSchema    imported (servers) or declared by the emitted glue (standalone)
  //   matchesResult            imported by every search connector
  //   McpListResult
  //   ZodObjectSchema          type imports the two standalone glues' signatures name
  //   SearchMatchOptions
  //
  // "root" is the one that is not an import: renderSearchTool emits `const root = await
  // <fetchHelper.local>(...)` for a search tool with `rows`. A fetch helper named "root" emits
  // `const root = await root(...)`, which is a use-before-declaration error rather than a
  // shadow. Function-scope rather than module-scope, but the failure mode and the fix are the
  // same, and reserving it keeps the rule one rule.
  "runReadOnlyMcpConnector",
  "ZodToolRegistrar",
  "searchToolInputSchema",
  "matchesResult",
  "McpListResult",
  "ZodObjectSchema",
  "SearchMatchOptions",
  "root",
  // Globals the emitted code calls directly — a `local` that shadows one produces valid
  // syntax that fails only at `tsc` (or worse, at runtime), e.g. `local: "fetch"` emits
  // `function fetch()` shadowing the global, then calls it with two arguments. "URL" belongs
  // here rather than beside "root" above: the conditional-query branch's `const u = new
  // URL(<path>)` calls the global directly, the same shadow risk as "fetch" or "JSON", not
  // the use-before-declaration risk "root" is reserved for.
  //
  // The four at the end of this block were MISSING while their siblings were listed, and the
  // gap is what the standing rule in CLAUDE.md exists to prevent. They were found by scanning
  // every emitted `.ts` file — all 24 fixtures, both targets, plus the Gateway wiring and the
  // branch shapes no fixture reaches — for FREE identifiers: names a module references without
  // declaring or importing them. That scan ships as test/emitted-globals.test.ts, so the next
  // emitter to reach for a global fails there instead of arriving as a missing entry here.
  //
  //   Date Math Number   renderTokenFunction (env.ts) writes `Date.now()`, `Math.min`,
  //                      `Math.floor` and `Number.POSITIVE_INFINITY`. A `local` of any of the
  //                      three shadows the global with the accessor function and every one of
  //                      those property reads becomes TS2339 — compiled, not reasoned about.
  //   undefined          broader than the other three, and not a client-credentials matter at
  //                      all: `guardLines` writes `<binding> === undefined` in EVERY branch that
  //                      guards. A module-scope declaration of that name makes the comparison
  //                      TS2367 ("no overlap") in both the plain and the client-credentials
  //                      shapes. `accessorReferences` (`env-checks.ts`) already refuses it as a BINDING;
  //                      nothing refused it as a `local`.
  //
  // `Record` is free in the emitted output too and is deliberately NOT here: it is a type-space
  // name, `function Record(): Record<string, string>` declares a value and resolves the
  // annotation in the other namespace, and it compiles clean under --strict. Measured, the same
  // way `<X>SearchMatchOptions` was — a name that only looks like a collision is not one, and
  // reserving it would reject a spec that works.
  "fetch",
  "process",
  "JSON",
  "String",
  "Error",
  "encodeURIComponent",
  "Promise",
  "console",
  "RequestInit",
  "URL",
  "Date",
  "Math",
  "Number",
  "undefined",
  // Stage E's extractor branch. src/server.ts imports the filter export from
  // ./search-filter.ts, so that name lands in server.ts's module scope beside the fetch
  // helper; the rest are declared or imported by src/search-filter.ts itself.
  //
  //   fieldsOf                 the extractor the fieldsOf branch declares
  //   asObjectish              its guard
  //   stringField              plain-key entries
  //   nestedString              path entries
  //   tagText/tagNamesFromObjects   tag entries
  //   makeQueryFilter/fieldsFromKeys  emitted since Stage D, never reserved until now
  //
  // Reserved flat and unconditionally, matching the rule the list already states: making an
  // entry conditional would mean a spec validating or failing depending on a field elsewhere
  // in the file. This slightly over-rejects — an env accessor named "stringField" collides
  // with nothing real — and that cost is accepted for one rule instead of two.
  "fieldsOf",
  "asObjectish",
  "stringField",
  "nestedString",
  "tagText",
  "tagNamesFromObjects",
  "makeQueryFilter",
  "fieldsFromKeys",
  // The conditional-query branch's hand-rolled handler emits `const u = new URL(<path>)` and
  // then, in the same scope, calls `await <fetchHelper.local>(path)`. Unlike "root" above,
  // there is no self-reference in the initializer — `new URL(...)` never mentions the fetch
  // helper, so the const finishes constructing cleanly. The failure lands one statement
  // later: a fetch helper named "u" shadows that const, so the handler's own call resolves
  // to the URL value instead of the function — a wrong-target call ("u is not callable" at
  // tsc), not a use-before-declaration. In the rest-kit branch this never fires — the path
  // callback never references the fetch helper, which lives in the module-scope factory
  // instead — but the reservation stays unconditional, matching the rule this list already
  // states: RESERVED_IDENTIFIERS is a flat set checked before any style is considered, and
  // making an entry conditional would mean a spec validating or failing depending on a field
  // elsewhere in the file. Corpus note: the URL local's name is genuinely split (search x23,
  // u x20, params x15, qs x10), and "u" is chosen not for being the corpus majority but
  // because it is what discord and google-meet write — the two connectors this branch exists
  // to reproduce.
  "u",
  // The shared JSON client's query run (src/emit/server/query.ts's `renderSearchRun`, servers
  // target only) declares `const search = new URLSearchParams()` and, when every entry is
  // guarded, `const qs = search.toString()` in the handler, beside its hoisted arguments: a hoist
  // of either name redeclares it in one block. Reserved unconditionally for the reason "u" is.
  // `search` is the corpus's own majority name for this const (the note above).
  "search",
  "qs",
  // The shared JSON client's env readers (src/emit/server/env.ts's `kitReads`), imported at module
  // scope from `shared/env-json-api.ts` when an accessor on that client calls them.
  "requiredEnv",
  "optionalEnv",
  // Its header factory, imported beside them when the config calls it in place of an accessor
  // (src/spec.ts's `authHeadersEntry`).
  "envAuthHeaders",
  // Task 4 fix round 2: the query branch's absolute-URL passthrough (fetch-helper.ts's
  // hasQueryTool gate) declares `const url = path.startsWith("http") ? path : ...` at
  // function scope, inside `renderFetchHelper` (the read helper) and `renderWriteHelper` —
  // and it was already there, unconditionally, in `renderRestKitFetchHelper` before this
  // feature existed. Two collisions, same shape as "u"'s reservation above: a fetch helper
  // named "url" shadows the passthrough const, so the emitted `fetch(url, ...)` calls a
  // string with .startsWith() semantics gone (a compile error only if url() is then called
  // as a function, e.g. via `headers: url()`); a `baseConst: "url"` shadows it the other way
  // — the passthrough's own initializer references `${base}` where `base` resolves to
  // `${url}`, so `const url = ... : \`${url}${path}\`` reads `url` before its own
  // declaration finishes (TS2448). Reserved unconditionally, not only when a query tool
  // exists: RESERVED_IDENTIFIERS is checked before any tool kind is considered, and rest-kit
  // has emitted this same `const url` unconditionally since before "u"/"URL" were reserved —
  // this entry was simply missed then.
  "url",
  // The consent registrar (src/emit/server/consent.ts), servers target only, reserved
  // unconditionally for the reason every entry above is. Two imports at module scope
  // (ConsentServer, createWriteToolRegistrar), one more a rest-kit write connector imports
  // (makeRestWriteToolRegistrar; requireProcessEnv, which its before-state reads call, is
  // already listed), and two function-scope names that
  // still collide: `registerWriteTool` is the const every write registers through inside
  // `register<Title>Tools`, so a fetch helper of that name would be shadowed there; `args` is the
  // parameter of `scopeTargetOf` and `capturePreState`, and a before-state read calls the fetch
  // helper from inside that arrow — `local: "args"` emits `args(...)` on the parsed arguments.
  "ConsentServer",
  "createWriteToolRegistrar",
  "registerWriteTool",
  "makeRestWriteToolRegistrar",
  "args",
  // The `cli` tool kind (src/emit/server/cli.ts), servers target only. Seven imports from
  // nimbus-mcp-servers' shared/ modules — the JSON runner and its spawn, the write runner, the
  // three argument guards, and gcloud's env and project helpers — and `awsCliEnv`, the env
  // builder the emitter writes itself for `cli.env: "aws"`. `args`, already above, is also the
  // handler's argv local and the runner's `argv` parameter.
  "createCliJsonRunner",
  "nimbusSpawn",
  "runCliOkThrowing",
  "cliArg",
  "awsCliArg",
  "azCliArg",
  "gcloudEnv",
  "gcloudProjectArgs",
  "awsCliEnv",
  // The servers target's shared JSON client (src/emit/server/fetch-helper.ts's
  // `renderJsonApiHelpers`): the getter and sender factories and the config type imported from
  // nimbus-mcp-servers' shared/env-json-api.ts, and `apiConfig`, the module-scope config a
  // connector with both a read and a write declares once for the two.
  "createJsonGetter",
  "createJsonSender",
  "JsonApiConfig",
  "apiConfig",
  // The contract-version handshake (src/emit/handshake.ts), standalone and declaring specs only,
  // reserved unconditionally for the reason every entry above is.
  //
  //   openMcpInput   imported into src/server.ts from ./handshake.js
  //   input          the const src/server.ts awaits it into — at module scope for hand-rolled
  //                  and rest-kit, so a fetch helper or env accessor of that name is redeclared
  //   Readable  CONTRACT_HANDSHAKE_EXIT  NdjsonLineReader  performHandshake
  //   DECLARED_CONTRACT_VERSIONS
  //                  src/handshake.ts's own module scope: its three imports and the declared set
  //   AsyncIterator AsyncGenerator Uint8Array Symbol TextEncoder
  //                  the globals src/handshake.ts reads, found by test/emitted-globals.test.ts.
  //                  The first three are named only in type positions; reserved rather than
  //                  argued into NOT_A_COLLISION, because no fixture uses them as a name and
  //                  proving each harmless by compiling it would cost more than reserving it.
  //
  // No spec name reaches src/handshake.ts today, so the second and third groups guard a future
  // emitter path rather than a collision that happens now; the list is one flat rule either way.
  "openMcpInput",
  "input",
  "Readable",
  "CONTRACT_HANDSHAKE_EXIT",
  "NdjsonLineReader",
  "performHandshake",
  "DECLARED_CONTRACT_VERSIONS",
  "AsyncIterator",
  "AsyncGenerator",
  "Uint8Array",
  "Symbol",
  "TextEncoder",
];
