/** The document's server URL: which base the fetch helper uses, and why one is unfetchable. */

import type { OpenApiDocument } from "../schema.ts";
import { type Collected, refuse } from "./collected.ts";

/* ------------------------------------------------------------------------------------------ *
 * The server
 * ------------------------------------------------------------------------------------------ */

type Server = { readonly base: string; readonly host: string };

/**
 * The one server's URL, as a base for the fetch helper and a host for `network`.
 *
 * Four absences, four names — see the header of `../spec.ts` for why none of them is a placeholder. The
 * multi-server arm returns without looking at any URL, deliberately: which server is meant is the
 * question that has not been answered, and adding "and the first one is templated too" invites
 * fixing the wrong one. Same shape as `readPathVariables` skipping the agreement check on a path
 * it could not read.
 *
 * The templating check tests for braces rather than for a `variables` block. The block is what a
 * correct document adds ALONGSIDE the templating, so requiring it would let
 * `https://{tenant}.api.example/v1` with no block through — and `fetchHelper.base` has no
 * equivalent of `parsePathTemplate`'s `FOREIGN_PLACEHOLDER` guard, so those braces would be
 * emitted as literal characters and the connector would request a host that does not exist.
 *
 * **That check is also what keeps a `${` out of the emitted source, and it says so rather than
 * doing it by accident.** `src/emit/server/fetch-helper.ts` splices `fetchHelper.base` RAW into a
 * template literal (`` `${base}${path}` ``), so a `${` reaching that line is a live interpolation
 * rather than data. Both consequences are named in its message, because the two are separable: if
 * server-variable expansion is ever implemented, the brace refusal narrows and the injection half
 * has to be re-established explicitly in the same change.
 *
 * `assertSafeBase` covers the half the brace check cannot: a backtick. Measured on the pinned Bun
 * 1.3.14 — `new URL()` percent-encodes a backtick in the PATH (as %60) and in the fragment, but
 * **keeps it in the host**, so a hostname containing one survives normalization intact and reaches
 * both the emitted template literal and the `network` permission.
 */
export function readServer(doc: OpenApiDocument, c: Collected): Server | undefined {
  const servers = doc.servers;
  if (servers === undefined) {
    return refuse(
      c,
      "no-servers",
      'this document declares no "servers", so it does not say where the API is. Add one, or ' +
        "write the spec by hand.",
    );
  }
  if (servers.length === 0) {
    return refuse(
      c,
      "empty-servers",
      'this document declares "servers": [], so it names no base URL. An empty list is not the ' +
        "same as a default — OpenAPI's default is a server at `/`, which is relative to a host " +
        "this generator has no way to know.",
    );
  }
  if (servers.length > 1) {
    const urls = servers.map((s) => s.url ?? "(no url)").join(", ");
    return refuse(
      c,
      "multiple-servers",
      `this document declares ${servers.length} servers (${urls}). A connector has one base URL ` +
        "and one network permission, and taking the first would point it at an endpoint nobody " +
        "chose. Pass a document with one server, or write the spec by hand.",
    );
  }

  const url = servers[0]?.url;
  if (url === undefined) {
    return refuse(
      c,
      "server-url-missing",
      'the one server declares no "url", so the document names no base URL to fetch from.',
    );
  }
  if (/[{}]/.test(url)) {
    return refuse(
      c,
      "server-url-templated",
      `the server url "${url}" carries braces. OpenAPI server-variable templating is one thing ` +
        "they mean, and a generated fetch helper does not expand it — the braces would be sent " +
        "as literal characters. The other is that the fetch helper splices this base into a " +
        "template literal, where a ${ is a live interpolation rather than data. Substitute the " +
        "variables and pass the resulting URL.",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return refuse(c, "server-url-not-fetchable", relativeUrlDetail(url));
  }

  // Named for the CLAIM rather than for the parse that produced it. "did new URL() throw" is a
  // different question from "can a connector fetch this and declare its host": `mailto:a@b.test`
  // parses cleanly and produced `"network": [""]` while this refusal's own message said there was
  // no host to put there. The message names which of the two it was.
  const unfetchable = unfetchableDetail(parsed);
  if (unfetchable !== undefined) {
    return refuse(
      c,
      "server-url-not-fetchable",
      `the server url "${url}" ${unfetchable}. A connector fetches this URL over http(s) and ` +
        'declares its host in "network"; neither is possible here.',
    );
  }

  if (parsed.search !== "" || parsed.hash !== "") {
    return refuse(
      c,
      "server-url-not-a-base",
      `the server url "${url}" carries a ${parsed.search === "" ? "fragment" : "query string"}. ` +
        "Every tool path is appended to the base, so it would land after it — " +
        '"/v1?trace=1" + "/widgets" is "/v1?trace=1/widgets". Move it into the operations, or ' +
        "drop it.",
    );
  }

  // `parsed.href` rather than the document's own text, which is the structural half of the
  // injection fix: normalization percent-encodes a backtick in the path and in the fragment, so
  // only the host can still carry one, and `assertSafeBase` refuses that. It also lower-cases the
  // host — matching `parsed.host`, which is what `network` gets — and resolves dot segments.
  //
  // Every trailing slash is dropped, not just one: `href` adds one to a bare origin, and a
  // document that writes two would otherwise emit "https://api.test/v1//widgets" — every tool
  // path begins with "/" (the mapper refuses one that does not). The two spellings of a base
  // denote the same thing, so this is normalization rather than a change worth noting.
  //
  // Counted rather than matched with `/\/+$/`, which backtracks quadratically on a long interior
  // run of slashes and, unlike slugifyConnectorName's trim, could actually be handed one: the
  // WHATWG parser does not collapse path slashes, so `https://api.test/////…/a` survives into
  // `href` verbatim. Measured on the pinned Bun, 16k interior slashes took 63ms against the regex
  // and quadrupled per doubling; this loop is flat.
  let end = parsed.href.length;
  while (end > 0 && parsed.href.charAt(end - 1) === "/") end -= 1;
  const base = parsed.href.slice(0, end);
  return assertSafeBase(base, url, parsed.host, c);
}

/**
 * Why a parsed server url cannot be fetched, or `undefined` when it can — the absolute-URL half of
 * `server-url-not-fetchable`, split out for the same reason `relativeUrlDetail` below is.
 *
 * The host arm is belt: measured on the pinned Bun 1.3.14, a special scheme cannot have an empty
 * host — `new URL("http:///x")` yields host "x", hoisting the first path segment — so the protocol
 * arm above already implies a host today. It stays because the implication is a property of WHATWG
 * URL rather than of this code, and it shares a statement with its `undefined` so it is not an
 * uncovered line.
 */
function unfetchableDetail(parsed: URL): string | undefined {
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return (
      `declares the scheme "${parsed.protocol}", and a generated fetch helper issues http(s) ` +
      "requests only"
    );
  }
  return parsed.host === ""
    ? 'names no host, so there is nothing to declare in "network"'
    : undefined;
}

/** The relative-URL half of `server-url-not-fetchable`, split out only to keep the caller flat. */
function relativeUrlDetail(url: string): string {
  return (
    `the server url "${url}" is not an absolute URL. A relative server url is resolved against ` +
    "the document's own location, which a spec has no way to record, so there is no host to " +
    'declare in "network" and nothing for the fetch helper to prefix.'
  );
}

/**
 * The last guard before a document-supplied string becomes emitted source.
 *
 * `src/emit/server/fetch-helper.ts` writes `` const url = ... : `${base}${path}`; `` with the base
 * spliced RAW, so a backtick in it does not stay data — it closes the literal, and everything
 * after it is executable. That reaches `tsc --noEmit --strict` clean and Biome will reformat it,
 * which is why neither is the gate here.
 *
 * Only the backtick is tested, and the omission of `${` is deliberate rather than a gap: the brace
 * refusal above rejects every brace before this runs, so a `${` cannot reach here and an arm for
 * it would be one no test could make true. That coupling is stated in `readServer`'s docstring so
 * that narrowing the brace check means re-establishing this one in the same change.
 */
function assertSafeBase(base: string, url: string, host: string, c: Collected): Server | undefined {
  if (base.includes("`")) {
    return refuse(
      c,
      "server-url-unsafe",
      `the server url "${url}" contains a backtick. The generated fetch helper interpolates its ` +
        "base into a template literal, so a backtick would close that literal and the rest of " +
        "the url would be emitted as executable code rather than as part of the address.",
    );
  }
  return { base, host };
}
