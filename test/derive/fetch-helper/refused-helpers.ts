/** Fetch helpers that differ from the emitted form in one way each, which recognizeFetchHelper must refuse. */

import { NEWRELIC } from "./sample-helpers.ts";

// Every helper recognizeFetchHelper must refuse, each with the reason it exists. One row per
// case: the assertions are identical in all of them — no fields recovered, and nothing claimed —
// so only the source and its rationale differ.
export const REFUSED_HELPERS = [
  // Gap 1: rejects base template with accessor taking arguments
  [
    "rejects base template with accessor taking arguments",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://${region(x)}${path}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],

  // Gap 2, superseded by the final fix wave: a `pathPart` const whose init does not match the
  // normalizeLeadingSlash ternary used to be tolerated as inert clutter, because the body was
  // only probed for known shapes rather than walked positionally. Final fix wave (Fix 2):
  // recognizeFetchHelper now walks the body statement by statement, so an extra statement that
  // is not the exact sequence the emitter writes is rejected outright — the same class of bug
  // as the mutation tests below, just found first as a stale assumption in this pre-existing
  // test rather than as a fresh mutation.
  [
    "rejects a pathPart const whose init is not the normalizeLeadingSlash ternary, rather than tolerating it as clutter",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const pathPart = somethingElse();",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],

  // Defect: a SpreadElement in the headers object has no `key`, and indexing into it
  // unguarded crashed the whole sweep on discord, google-meet, zzstandalone, zzwriterest,
  // zzwrite and zzwriteonly. Must reject the helper, not throw.
  [
    "rejects (without crashing) a headers object containing a spread",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      '    headers: { ...common, "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],

  // I-2: a computed `headers` key (`{ [headers]: … }`) must not be read as though it declared a
  // property literally named "headers" just because the indexing variable happens to share that
  // name — the same KEY VARIABLE hazard `memberName`/`memberObject` guard on the member-expression
  // side. Reject rather than extract, the safe direction.
  [
    "rejects a computed [headers] key rather than treating it as the literal headers property",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      '    [headers]: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],

  // Same hazard for hasUnexpectedFetchOption: a computed key elsewhere in the fetch options
  // object (not itself named "headers") is unresolvable, not simply "not headers, therefore
  // fine" — it must block the whole helper rather than be waved through.
  [
    "rejects a computed key elsewhere in the fetch options object, rather than ignoring it",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "    [opt]: controller.signal,",
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],

  // Gap 3: rejects inline header with accessor taking arguments
  [
    "rejects inline header with accessor taking arguments",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      '    headers: { "X-Api-Key": apiKey(token), Accept: "application/json" },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],

  // --- Gap C near misses: jsonFallbackRaw is recovered from the read helper's final statement,
  // so that statement is classified rather than assumed. Each of these is one step off the
  // `try { return JSON.parse(text) as unknown; } catch { return { raw: text }; }` shape the
  // emitter writes, and must reject rather than be read as it. The positive side of Gap C — the
  // plain `return JSON.parse(text) as unknown;` ending — is asserted in its own test below.

  [
    "rejects a try/catch whose catch has a bound parameter, rather than treating it as the fallback shape",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  try {",
      "    return JSON.parse(text) as unknown;",
      "  } catch (err) {",
      "    return { raw: text };",
      "  }",
      "}",
    ].join("\n"),
  ],
  [
    "rejects a try/catch whose catch returns something other than { raw: text }",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  try {",
      "    return JSON.parse(text) as unknown;",
      "  } catch {",
      "    return null;",
      "  }",
      "}",
    ].join("\n"),
  ],
  [
    "rejects a try/catch with an extra statement in the try block",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  try {",
      "    const parsed = JSON.parse(text) as unknown;",
      "    return parsed;",
      "  } catch {",
      "    return { raw: text };",
      "  }",
      "}",
    ].join("\n"),
  ],
  [
    "rejects a final statement that is neither the plain return nor the fallback try/catch",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return text;",
      "}",
    ].join("\n"),
  ],

  // Over-claiming defect: reconstructBase dropped the quasi trailing the path expression
  // without checking it, so a template with text after `${path}` (`.json`) derived a base that
  // silently lost the suffix instead of being rejected. `${path}` here (with nothing after it)
  // is the one shape reconstructBase may accept; anything else after the expression must reject.
  [
    "rejects a fetch URL template with text after the path expression",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}.json`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],

  // --- Computed-member sweep: same hazard as server/index.ts's isConnect. A computed member
  // (`x[name]`) has an Identifier `property` too — the KEY variable's name, not a property
  // name — so each of these must be rejected rather than read as the literal member access.

  [
    'rejects a computed path[startsWith]("/") instead of establishing path.startsWith',
    [
      "async function probeGet(path: string): Promise<unknown> {",
      '  const pathPart = path[startsWith]("/") ? path : `/${path}`;',
      "  const res = await fetch(`https://api.example.com${pathPart}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],
  [
    "rejects a computed res[text]() instead of establishing res.text()",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res[text]();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],
  [
    "rejects a computed !res[ok] instead of establishing !res.ok",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res[ok]) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],
  [
    "rejects a computed JSON[parse](text) instead of establishing JSON.parse(text)",
    [
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`https://api.example.com${path}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON[parse](text) as unknown;",
      "}",
    ].join("\n"),
  ],

  // --- Hoisted base const: reconstructBase resolves a single non-final Identifier against a
  // module-scope `const X = "literal"`, because renderBaseConst can only ever hoist ONE const
  // holding the ENTIRE base (`const ${baseConst} = ${JSON.stringify(base)};`), and
  // FetchHelperSchema's own refine forbids mixing that const with a ${env.X} accessor. Anything
  // this shape cannot produce is refused rather than partially resolved — see reconstructBase's
  // own comment for why guessing at a partial base is worse than a visible blocker.

  [
    "refuses an identifier that does not resolve to a module-scope string const",
    [
      "const ZZ_API = someExpression();",
      "async function zzGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`${ZZ_API}${path}`, { headers: headers() });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`ZZ Hoist ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],
  [
    "refuses an identifier with no matching declaration at module scope at all",
    [
      "async function zzGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`${ZZ_API}${path}`, { headers: headers() });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`ZZ Hoist ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],
  [
    "refuses two hoisted consts in one base — renderBaseConst can only write one",
    [
      'const API_HOST = "https://api.example.com";',
      'const API_VERSION = "/v2";',
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`${API_HOST}${API_VERSION}${path}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],
  [
    "refuses a hoisted const mixed with an env accessor — the schema refine forbids the combination",
    [
      'const BASE = "https://api.example.com";',
      "async function probeGet(path: string): Promise<unknown> {",
      "  const res = await fetch(`${BASE}${apiVersion()}${path}`, {",
      '    headers: { "X-Api-Key": apiKey() },',
      "  });",
      "  const text = await res.text();",
      "  if (!res.ok) {",
      "    throw new Error(`Probe ${String(res.status)}: ${text.slice(0, 400)}`);",
      "  }",
      "  return JSON.parse(text) as unknown;",
      "}",
    ].join("\n"),
  ],

  // Key SPELLING inside the inline headers object. `headerOption` (src/emit/server/fetch-helper.ts)
  // writes each header name as `IDENTIFIER_RE.test(k) ? k : JSON.stringify(k)`, so a quoted
  // `"Accept"` is a spelling it cannot produce — and one whose recovered `inlineHeaders` record is
  // IDENTICAL to the bare form's, so the derived spec re-emits different bytes while the
  // since-retired diff:golden (it emitted what it read), the round trip and the totality rule all
  // stay silent. `quoteMinimalProps` (src/derive/read.ts) is the pin; the other direction —
  // `"X-Api-Key"` STAYING quoted — is pinned by the newrelic recognition test below, which a
  // `bareKey === true` rule would break.
  [
    "rejects a needlessly quoted Accept in the inline headers object",
    NEWRELIC.replace('Accept: "application/json"', '"Accept": "application/json"'),
  ],
];
