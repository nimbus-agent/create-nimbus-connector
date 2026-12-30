/**
 * A whole OpenAPI document plus a selection of its operations → one connector spec.
 *
 * `./document.ts` says what the document contains and `./operation.ts` says what one operation can
 * become; this is the third question — what a CONNECTOR needs that neither of those answers. The
 * spec language requires a name, a display name, a description, a service label, a style, an env
 * entry, a fetch helper and a network permission, and an OpenAPI document states four of those at
 * most. So every field below is one of exactly three things, and keeping them apart is the whole
 * design of this file:
 *
 * 1. **Read from the document** — `name` (slugified `info.title`), `fetchHelper.base` and
 *    `network` (`servers[0].url`), the env auth mode (`components.securitySchemes`), and every
 *    tool. A construct here that this generator cannot express is REFUSED by name; it is never
 *    guessed at, because a guess about the API produces a connector that talks to the wrong place.
 * 2. **A placeholder that parses** — `style`, `syncInterval`, `minNimbusVersion`, `displayName`,
 *    `serviceLabel`, the connector `description`, and a tool description the document leaves out.
 *    These stand in for Nimbus conventions no document states, where any value is provisional and
 *    the author is expected to set it, so they carry a to-do marker (the prefix the
 *    `PLACEHOLDER` strings below spell out) wherever the field is prose.
 *    They live in `PLACEHOLDER`, in one place, so the set is readable at a glance.
 * 3. **Derived by this generator's own conventions** — the fetch helper's `local`, the env
 *    accessor's `local`, and the credential variable names, all following the shapes the
 *    interactive path (`src/prompts.ts` and `src/prompt-spec.ts`) already produces.
 *
 * **The line between 1 and 2, which the four server refusals exist to hold.** A placeholder stands
 * in for something the document has no way to say. A base URL is a FACT about the API that an
 * OpenAPI document is supposed to carry: inventing one emits a spec pointing at an endpoint nobody
 * chose, and `network` would then declare a host the connector never contacts. So an absent
 * `servers`, an empty one, a first entry with no `url`, and a URL carrying OpenAPI server-variable
 * templating are four refusals with four names, not one placeholder.
 *
 * **Every note reaches the output individually.** `MappedTool.notes` is folded into that tool's
 * description, one note per line, and reported to the caller as well. One of those notes is the
 * only record that a generated tool's `min`/`max` is INCLUSIVE where the document's bound was
 * exclusive — Task 2 chose to map and note rather than refuse, and the note is the entire honesty
 * of that trade. Summarising the notes, truncating them, or replacing them with a single
 * generic "review this" turns a knowing divergence into a silent one.
 *
 * **The refusal kinds**, each naming a construct rather than a symptom:
 *
 *   connector-name             an `info.title` that slugifies to nothing a `name` can hold
 *   derived-identifier         a derived local that is not a usable JS identifier
 *   no-servers                 no `servers` array at all
 *   empty-servers              `servers: []`
 *   multiple-servers           more than one server, so which base URL is meant is unanswered
 *   server-url-missing         a first server declaring no `url`
 *   server-url-templated       a server URL carrying braces — templating, or a live `${`
 *   server-url-not-fetchable   a server URL a connector cannot fetch and declare a host for
 *   server-url-not-a-base      a server URL carrying a query string or a fragment
 *   server-url-unsafe          a server URL that would close the emitted template literal
 *   no-security-scheme         no `components.securitySchemes` to read an auth mode from
 *   multiple-security-schemes  more than one scheme, so which credential is meant is unanswered
 *   security-scheme-shape      a scheme object missing the field its own `type` requires
 *   security-scheme            a scheme the spec language has no env auth mode for
 *   no-operations              nothing to turn into a tool
 *   tool-name                  an operationId with no letter or digit to make a tool name from
 *   duplicate-tool-name        two selected operations mapping onto one tool name
 *   spec-rejected              the assembled spec failed the real `parseSpec`/`validateSpec`
 *
 * plus every kind `mapOperation` contributes, unchanged and un-prefixed — those already name their
 * own operation.
 *
 * **`spec-rejected` is a backstop, and it is the reason this file restates almost nothing.** The
 * contract of this task is that what it produces passes the REAL `parseSpec` and `validateSpec`,
 * so it runs them, and a rejection becomes a refusal carrying the real message. That is not
 * belt-and-braces over the named checks above: `validateSpec` checks every hoisted argument's
 * local against the whole module scope, so a defaulted parameter named after the env accessor or
 * the fetch helper this file itself derives collides — a rule no single-operation mapper can see,
 * and one this file would otherwise have to restate (and drift from) to catch. The named refusals exist where a better
 * diagnosis than the schema's own is available; the backstop covers everything else, including
 * rules added to the spec language later.
 *
 * **What is deliberately NOT inferred, and what is not READ at all.** `credentialsIn` — the
 * document cannot fill it: an oauth2 `clientCredentials` flow carries a `tokenUrl` but says
 * nothing about whether the secret goes in a Basic header or in the body, which `EnvSchema`
 * requires. `effect` — Task 2 notes each non-GET instead, because the corpus is emphatic that
 * deriving HITL from the method is wrong for a third of connectors. `title` — it reaches emitted
 * identifiers through `registrarName` and `src/emit/wiring.ts`, and `parseSpec` already defaults
 * it from `name`.
 *
 * **The document's `security` requirements — root-level and per-operation — are not read.** They
 * are what says WHICH of several declared schemes applies where, so not reading them is precisely
 * why `multiple-security-schemes` refuses rather than choosing: the field that would answer the
 * question is one this file ignores. Stated here rather than only in that arm's message, because a
 * reader looking for "what does this take from the document" should find the omission in the list
 * of omissions.
 */

export { type Assembled, assembleSpec } from "./spec/assemble.ts";
