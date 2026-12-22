import { describe, expect, it } from "bun:test";
import { generate } from "../../src/emit/index.ts";
import { parseSpec } from "../../src/spec.ts";
import { detailOf, kindsOf } from "../support/openapi-doc.ts";
import { HTTP_BEARER, LIST_WIDGETS, mustAssemble, mustRefuse } from "./spec/assemble.ts";
import { schemesExtra } from "./spec/assembly.test.ts";

/**
 * Every document here is SYNTHETIC — invented in this repository, not transcribed from any
 * published API. `documentFor` and `onePath` come from `test/support/openapi-doc.ts`, shared with
 * `operation.test.ts` rather than copied into it: Task 2's report named the copy as the wrong fix.
 *
 * The two assertions these tests exist for are in "the assembled spec is a spec" (spec/assembly)
 * and "the notes" (spec/placeholders). Everything else is the refusal surface around them.
 */

/* ------------------------------------------------------------------------------------------ *
 * What the document supplies
 * ------------------------------------------------------------------------------------------ */

describe("the fields the document itself supplies", () => {
  it("slugifies info.title into the connector name", () => {
    const { spec } = mustAssemble(LIST_WIDGETS);
    expect(spec.name).toBe("zz-widgets");
  });

  // Leading AND trailing punctuation, because the trim is one regex with two alternations and a
  // title that only ends in a bracket would leave half of it unexercised.
  it("slugifies a title carrying punctuation the name regex forbids", () => {
    const { spec } = mustAssemble(LIST_WIDGETS, {
      info: { title: "(Acme, Inc.) API (v2)", version: "1.0.0" },
    });
    expect(spec.name).toBe("acme-inc-api-v2");
  });

  it("takes fetchHelper.base from the one server url, whole, and network from its host", () => {
    const { spec } = mustAssemble(LIST_WIDGETS);
    expect(spec.fetchHelper).toMatchObject({ base: "https://api.zzwidgets.test/v1" });
    expect(spec.network).toEqual(["api.zzwidgets.test"]);
  });

  it("drops a trailing slash from the base, which would otherwise double the path separator", () => {
    const { spec } = mustAssemble(LIST_WIDGETS, { servers: [{ url: "https://api.zz.test/v1/" }] });
    expect(spec.fetchHelper).toMatchObject({ base: "https://api.zz.test/v1" });
  });

  // The `+` in the strip is what this covers, and it had no test until the review found that
  // `replace(/\/$/, "")` failed nothing: one trailing slash is what `href` itself adds to a bare
  // origin, so a single-slash case cannot tell the two apart. Two is a thing only the document
  // can write, and one left behind emits "/v1//widgets".
  it("drops EVERY trailing slash, not just the one href adds to a bare origin", () => {
    const { spec } = mustAssemble(LIST_WIDGETS, { servers: [{ url: "https://api.zz.test/v1//" }] });
    expect(spec.fetchHelper).toMatchObject({ base: "https://api.zz.test/v1" });
  });

  it("keeps the port in the network entry, because a permission without it is a different host", () => {
    const { spec } = mustAssemble(LIST_WIDGETS, { servers: [{ url: "https://api.zz.test:8443" }] });
    expect(spec.network).toEqual(["api.zz.test:8443"]);
  });

  it("derives the fetch helper's local name from the connector name", () => {
    const { spec } = mustAssemble(LIST_WIDGETS);
    expect(spec.fetchHelper).toMatchObject({ local: "zzwidgetsFetch", headers: "authHeaders" });
  });
});

/* ------------------------------------------------------------------------------------------ *
 * Servers
 * ------------------------------------------------------------------------------------------ */

describe("the servers array, where four absences are four different refusals", () => {
  it("refuses a document that declares no servers at all", () => {
    expect(kindsOf(mustRefuse(LIST_WIDGETS, { servers: undefined }))).toEqual(["no-servers"]);
  });

  it("refuses an empty servers array, which is not the same fault as declaring none", () => {
    expect(kindsOf(mustRefuse(LIST_WIDGETS, { servers: [] }))).toEqual(["empty-servers"]);
  });

  it("refuses a first server that declares no url", () => {
    expect(kindsOf(mustRefuse(LIST_WIDGETS, { servers: [{ description: "prod" }] }))).toEqual([
      "server-url-missing",
    ]);
  });

  it("refuses a server url carrying OpenAPI server-variable templating", () => {
    const refusals = mustRefuse(LIST_WIDGETS, {
      servers: [
        {
          url: "https://{tenant}.api.example/v1",
          variables: { tenant: { default: "acme" } },
        },
      ],
    });
    expect(kindsOf(refusals)).toEqual(["server-url-templated"]);
    expect(detailOf(refusals, "server-url-templated")).toContain("{tenant}");
  });

  it("refuses the same templating with no variables block, since the braces are what break", () => {
    const refusals = mustRefuse(LIST_WIDGETS, {
      servers: [{ url: "https://{tenant}.api.example/v1" }],
    });
    expect(kindsOf(refusals)).toEqual(["server-url-templated"]);
  });

  // The distinction the brief draws: a placeholder stands in for a Nimbus convention the document
  // cannot express, where any value is provisional. A base URL is a fact the document is supposed
  // to carry, and inventing one points the connector at an endpoint nobody chose — while `network`
  // would then declare a host it never contacts.
  it("refuses more than one server rather than silently taking the first", () => {
    const refusals = mustRefuse(LIST_WIDGETS, {
      servers: [{ url: "https://api.zz.test/v1" }, { url: "https://eu.api.zz.test/v1" }],
    });
    expect(kindsOf(refusals)).toEqual(["multiple-servers"]);
    expect(detailOf(refusals, "multiple-servers")).toContain("https://eu.api.zz.test/v1");
  });

  it("says nothing about the first server's url when it could not choose a server", () => {
    // One cause, one refusal. Reporting "and the first one is templated too" invites fixing the
    // wrong thing: which server is meant is the question that has not been answered.
    const refusals = mustRefuse(LIST_WIDGETS, {
      servers: [{ url: "https://{tenant}.api.zz.test" }, { url: "https://eu.api.zz.test" }],
    });
    expect(kindsOf(refusals)).toEqual(["multiple-servers"]);
    expect(kindsOf(refusals)).not.toContain("server-url-templated");
  });

  it("refuses a relative server url, which carries no host for network to declare", () => {
    const refusals = mustRefuse(LIST_WIDGETS, { servers: [{ url: "/v1" }] });
    expect(kindsOf(refusals)).toEqual(["server-url-not-fetchable"]);
    expect(detailOf(refusals, "server-url-not-fetchable")).toContain("/v1");
  });

  // The refusal used to be predicated on "did `new URL()` throw", while its message claimed the
  // fact it protects — that there is no host for `network`. `mailto:` parses cleanly, so it
  // assembled and produced `"network": [""]`: the exact state the message described, without
  // firing. Same shape as `Bound.exclusive` -> `Bound.widened` one task ago, so the predicate is
  // now the claim: an http(s) URL with a host.
  it("refuses a scheme a generated fetch helper cannot issue, however cleanly it parses", () => {
    for (const url of ["mailto:a@b.test", "ftp://api.zz.test/v1", "file:///etc/hosts"]) {
      const refusals = mustRefuse(LIST_WIDGETS, { servers: [{ url }] });
      expect(kindsOf(refusals)).toEqual(["server-url-not-fetchable"]);
      expect(detailOf(refusals, "server-url-not-fetchable")).toContain("http(s)");
    }
  });

  // Assembled before this refusal existed, emitting `.../v1?trace=1/widgets` — the query string
  // swallows every tool path appended after it.
  it("refuses a base carrying a query string or a fragment, which a tool path lands after", () => {
    for (const [url, word] of [
      ["https://api.zz.test/v1?trace=1", "query string"],
      ["https://api.zz.test/v1#frag", "fragment"],
    ] as const) {
      const refusals = mustRefuse(LIST_WIDGETS, { servers: [{ url }] });
      expect(kindsOf(refusals)).toEqual(["server-url-not-a-base"]);
      expect(detailOf(refusals, "server-url-not-a-base")).toContain(word);
    }
  });
});

/* ------------------------------------------------------------------------------------------ *
 * The server url as emitted source
 * ------------------------------------------------------------------------------------------ */

/**
 * `src/emit/server/fetch-helper.ts` splices `fetchHelper.base` RAW into a template literal, so a
 * document-supplied url is one backtick away from being executable code in the generated package.
 *
 * The reproduction that motivated these tests cleared every bar this repository states as the real
 * one: `parseSpec` accepted it (`FetchHelperSchema.base` is `z.string().min(1)`), the emitter
 * spliced it, **Biome reformatted it** — adding spaces around the `+` it had just created — and
 * `tsc --noEmit --strict` passed it clean. Nothing downstream can be the gate; this is.
 */
const INJECTION = "`+String(Date.now())+`";

/**
 * The emitted `src/tools.ts` for an assembled spec — on the servers target, the module the fetch
 * helper's URL template lands in. `generate` is pure — no formatter needed.
 */
function emittedServer(spec: Record<string, unknown>): string {
  const file = generate(parseSpec(spec)).find((f) => f.path.join("/") === "src/tools.ts");
  if (file === undefined) throw new Error("no src/tools.ts was generated");
  return file.content;
}

describe("a server url cannot become code in the generated package", () => {
  /*
   * The fix has two halves, and this is the one that covers the reported reproduction. `new URL()`
   * percent-encodes a backtick in the PATH, so the base becomes `…/v1%60+String(Date.now())+%60`
   * — the injection is still every character the document wrote, and it is now DATA inside one
   * template literal rather than the end of it.
   *
   * The assertion is on the emitted source, not on the base string, because the base string is one
   * abstraction away from the harm. `not.toContain` on the opening sequence is what says the
   * literal is never closed; asserting the encoded text is present is what says nothing was
   * silently dropped instead.
   */
  it("neutralises the reported injection into data rather than dropping or refusing it", () => {
    const { spec } = mustAssemble(LIST_WIDGETS, {
      servers: [{ url: `https://api.zz.test/v1${INJECTION}` }],
    });
    expect(spec.fetchHelper).toMatchObject({
      base: "https://api.zz.test/v1%60+String(Date.now())+%60",
    });
    const server = emittedServer(spec);
    expect(server).toContain("https://api.zz.test/v1%60+String(Date.now())+%60");
    expect(server).not.toContain("`+String");
  });

  // The other half. The host is the one place `new URL()` does NOT encode a backtick — measured on
  // the pinned Bun 1.3.14, where it encodes one in the path as %60 and one in the fragment but
  // leaves the host alone — so normalization cannot be the whole fix and this refusal is the rest.
  it("refuses a backtick in the HOST, which url normalization does not encode", () => {
    const refusals = mustRefuse(LIST_WIDGETS, {
      servers: [{ url: "https://`a`.zz.test/v1" }],
    });
    expect(kindsOf(refusals)).toEqual(["server-url-unsafe"]);
    expect(detailOf(refusals, "server-url-unsafe")).toContain("backtick");
  });

  // Asserted here, under this heading, rather than left to the templating tests: `${` is refused
  // for TWO reasons and only one of them is about OpenAPI. A `${` reaching the emitted template
  // literal is a live interpolation, and the brace check is what stops it — by statement now
  // rather than by accident.
  it("refuses a ${ in a url, whose braces would interpolate rather than address", () => {
    const refusals = mustRefuse(LIST_WIDGETS, {
      servers: [{ url: "https://api.zz.test/v1${process.env.HOME}" }],
    });
    expect(kindsOf(refusals)).toEqual(["server-url-templated"]);
    expect(detailOf(refusals, "server-url-templated")).toContain("interpolation");
  });

  // The ordinary case, so the two rules above cannot pass by refusing or rewriting everything.
  it("leaves an ordinary server url untouched all the way into emitted source", () => {
    const { spec } = mustAssemble(LIST_WIDGETS);
    expect(emittedServer(spec)).toContain('base: "https://api.zzwidgets.test/v1"');
  });
});

/* ------------------------------------------------------------------------------------------ *
 * Auth
 * ------------------------------------------------------------------------------------------ */

function envOf(spec: Record<string, unknown>): Record<string, unknown> {
  const env = (spec.env as Record<string, unknown>[])[0];
  if (env === undefined) throw new Error("the assembled spec declares no env entry");
  return env;
}

describe("the env auth mode, read from components.securitySchemes", () => {
  it('maps type: http, scheme: bearer onto auth: "bearer"', () => {
    const { spec } = mustAssemble(LIST_WIDGETS, schemesExtra({ a: HTTP_BEARER }));
    expect(envOf(spec)).toStrictEqual({
      vars: ["ZZ_WIDGETS_TOKEN"],
      local: "authHeaders",
      auth: "bearer",
    });
  });

  it("reads a scheme name case-insensitively, as RFC 7235 defines it", () => {
    const { spec } = mustAssemble(
      LIST_WIDGETS,
      schemesExtra({ a: { type: "http", scheme: "Bearer" } }),
    );
    expect(envOf(spec)).toMatchObject({ auth: "bearer" });
  });

  it('maps type: http, scheme: basic onto auth: "basic" with the two vars EnvSchema demands', () => {
    const { spec } = mustAssemble(
      LIST_WIDGETS,
      schemesExtra({ a: { type: "http", scheme: "basic" } }),
    );
    expect(envOf(spec)).toStrictEqual({
      vars: ["ZZ_WIDGETS_USERNAME", "ZZ_WIDGETS_PASSWORD"],
      local: "authHeaders",
      auth: "basic",
    });
  });

  it('maps type: apiKey, in: header onto auth: "headers" carrying the document\'s header name', () => {
    const { spec } = mustAssemble(
      LIST_WIDGETS,
      schemesExtra({ a: { type: "apiKey", in: "header", name: "X-Widget-Key" } }),
    );
    expect(envOf(spec)).toStrictEqual({
      vars: ["ZZ_WIDGETS_API_KEY"],
      local: "authHeaders",
      auth: "headers",
      headerNames: ["X-Widget-Key"],
    });
  });

  it("refuses an oauth2 flow by name, because credentialsIn is not a fact the document carries", () => {
    const refusals = mustRefuse(
      LIST_WIDGETS,
      schemesExtra({
        a: {
          type: "oauth2",
          flows: { clientCredentials: { tokenUrl: "https://api.zz.test/token", scopes: {} } },
        },
      }),
    );
    expect(kindsOf(refusals)).toEqual(["security-scheme"]);
    expect(detailOf(refusals, "security-scheme")).toContain("credentialsIn");
  });

  it("refuses openIdConnect by name", () => {
    const refusals = mustRefuse(
      LIST_WIDGETS,
      schemesExtra({
        a: { type: "openIdConnect", openIdConnectUrl: "https://zz.test/.well-known" },
      }),
    );
    expect(kindsOf(refusals)).toEqual(["security-scheme"]);
    expect(detailOf(refusals, "security-scheme")).toContain("openIdConnect");
  });

  it("refuses mutualTLS by name", () => {
    const refusals = mustRefuse(LIST_WIDGETS, schemesExtra({ a: { type: "mutualTLS" } }));
    expect(kindsOf(refusals)).toEqual(["security-scheme"]);
    expect(detailOf(refusals, "security-scheme")).toContain("mutualTLS");
  });

  it("refuses an http scheme the spec language has no mode for", () => {
    const refusals = mustRefuse(
      LIST_WIDGETS,
      schemesExtra({ a: { type: "http", scheme: "digest" } }),
    );
    expect(kindsOf(refusals)).toEqual(["security-scheme"]);
    expect(detailOf(refusals, "security-scheme")).toContain("digest");
  });

  it("refuses an apiKey in query, which is a credential on the wire rather than a header", () => {
    const refusals = mustRefuse(
      LIST_WIDGETS,
      schemesExtra({ a: { type: "apiKey", in: "query", name: "api_key" } }),
    );
    expect(kindsOf(refusals)).toEqual(["security-scheme"]);
    expect(detailOf(refusals, "security-scheme")).toContain('in: "query"');
  });

  it("refuses an apiKey in cookie", () => {
    const refusals = mustRefuse(
      LIST_WIDGETS,
      schemesExtra({ a: { type: "apiKey", in: "cookie", name: "session" } }),
    );
    expect(kindsOf(refusals)).toEqual(["security-scheme"]);
    expect(detailOf(refusals, "security-scheme")).toContain('in: "cookie"');
  });

  it("refuses an apiKey scheme that names no header", () => {
    const refusals = mustRefuse(
      LIST_WIDGETS,
      schemesExtra({ a: { type: "apiKey", in: "header" } }),
    );
    expect(kindsOf(refusals)).toEqual(["security-scheme-shape"]);
  });

  it("refuses an http scheme that names no scheme", () => {
    const refusals = mustRefuse(LIST_WIDGETS, schemesExtra({ a: { type: "http" } }));
    expect(kindsOf(refusals)).toEqual(["security-scheme-shape"]);
  });

  it("refuses a security scheme that is not a security scheme object", () => {
    const refusals = mustRefuse(LIST_WIDGETS, schemesExtra({ a: "bearer" }));
    expect(kindsOf(refusals)).toEqual(["security-scheme-shape"]);
  });

  it("refuses a document declaring no security scheme, rather than emitting an anonymous connector", () => {
    expect(kindsOf(mustRefuse(LIST_WIDGETS, { components: undefined }))).toEqual([
      "no-security-scheme",
    ]);
  });

  it("refuses an empty securitySchemes object for the same reason", () => {
    expect(kindsOf(mustRefuse(LIST_WIDGETS, schemesExtra({})))).toEqual(["no-security-scheme"]);
  });

  it("refuses more than one security scheme rather than picking one", () => {
    const refusals = mustRefuse(
      LIST_WIDGETS,
      schemesExtra({
        bearerAuth: HTTP_BEARER,
        keyAuth: { type: "apiKey", in: "header", name: "K" },
      }),
    );
    expect(kindsOf(refusals)).toEqual(["multiple-security-schemes"]);
    expect(detailOf(refusals, "multiple-security-schemes")).toContain("keyAuth");
  });
});
