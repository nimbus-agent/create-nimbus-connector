/** The `fetchHelper` block. */

import { z } from "zod";
import { isEnvRefHeaderValue, RESOLVED_ENV_REF } from "./env-refs.ts";
import { identifierField } from "./identifiers.ts";
import { rawSplicedString } from "./raw-splice.ts";

export const FetchHelperSchema = z
  .strictObject({
    local: identifierField(),
    /** Template over ${env.X}, e.g. "https://api.newrelic.com" or "https://${env.siteHost}". */
    base: rawSplicedString(
      "fetchHelper.base",
      "the fetch helper's URL template literal",
      RESOLVED_ENV_REF,
    ),
    /**
     * Hoist `base` to a module-scope `const <name> = "<base>";` and reference that const
     * from the emitted helper(s) instead of inlining the literal. mercury spells it `BASE`,
     * bitrise `BITRISE_API`. Omitted inlines the literal, which is what
     * newrelic/datadog/grafana/sentry do.
     */
    baseConst: identifierField().optional(),
    /**
     * Name of an env accessor returning the header record.
     *
     * An identifier, because `headerOption` (src/emit/server/fetch-helper.ts) emits it as a CALL
     * — `headers: <name>()` — with nothing between the spec string and the emitted expression.
     * A value of `((): Record<string, string> => { globalThis.__PWNED__ = "x"; return headers();
     * })` emitted an IIFE the fetch helper invokes on every request, and it typechecked.
     */
    headers: identifierField().optional(),
    /** Literal header object, values may reference ${env.X}. Mutually exclusive with `headers`. */
    inlineHeaders: z.record(z.string(), z.string()).optional(),
    normalizeLeadingSlash: z.boolean().default(false),
    jsonFallbackRaw: z.boolean().default(false),
    /**
     * Keep the hand-written `fetch` helpers on the servers target, where a spec otherwise fetches
     * through nimbus-mcp-servers' shared JSON client (`usesJsonApiKit`). The way to keep the
     * bytes a connector generated before 0.17.0 had; the standalone target always writes them.
     */
    handWritten: z.boolean().default(false),
    /**
     * How a fully-static path renders in a fetch-helper call. A per-connector convention:
     * 17 corpus connectors quote it, 8 use a backtick template literal, none mix.
     */
    staticPathStyle: z.enum(["quoted", "template"]).default("quoted"),
  })
  // A `${env.X}` reference resolves to an accessor CALL, and the const is initialised at
  // module scope, before the process env has been guarded — hoisting it would move the
  // accessor's throw from the first request to import time, and freeze a value the
  // accessor is written to recompute. Only a fully static base may be hoisted.
  .refine((f) => f.baseConst === undefined || !/\$\{env\./.test(f.base), {
    message:
      '"baseConst" requires a fully static "base" — a base naming ${env.X} resolves to an ' +
      "accessor call, which must not run at module-initialisation time",
  })
  // The "accepted then discarded" class, on the one field where the discarded thing is a
  // CREDENTIAL — see isEnvRefHeaderValue, which is the emitter's own predicate rather than a
  // copy of it. An anchored value keeps working; a value with no ${ at all is a plain header
  // and is untouched; only the mixed form is refused, and it is refused because there is no
  // spelling of it the emitter honours.
  .superRefine((f, ctx) => {
    for (const [name, value] of Object.entries(f.inlineHeaders ?? {})) {
      if (!value.includes("${") || isEnvRefHeaderValue(value)) continue;
      ctx.addIssue({
        code: "custom",
        path: ["inlineHeaders", name],
        message:
          `inline header ${JSON.stringify(name)} mixes text with an interpolation ` +
          `(${JSON.stringify(value)}). The emitter resolves a value that is exactly ` +
          '"${env.NAME}" and JSON-quotes everything else, so this one is emitted as those ' +
          "literal characters and sent on the wire verbatim — for an Authorization header, " +
          "the credential is never read. Move the surrounding text into the env accessor " +
          '(env[].prefix / env[].suffix) and leave "${env.NAME}" alone here.',
      });
    }
  });
export type FetchHelperSpec = z.infer<typeof FetchHelperSchema>;

/**
 * `fetchHelper.staticPathStyle`'s two values, derived from the schema rather than restated — it
 * appeared as an inline `"quoted" | "template"` at eleven sites across src/emit and src/derive
 * when this alias was introduced (measured 2026-08-06), which was eleven places for the schema to
 * be widened and one of them to be missed.
 *
 * That eleven is a HISTORICAL count and no command reproduces it — the change that motivated the
 * alias is what removed the sites. The figure that stays checkable is the current one, and it only
 * grows: `grep -rn "StaticPathStyle" src/` reports 27 lines as of 2026-08-07 (20 use sites, six
 * imports, and this declaration). The field carries `.default("quoted")`, so `z.infer`'s output is
 * already the non-optional union — `NonNullable` would be noise (verified: both forms compile
 * identically).
 */
export type StaticPathStyle = z.infer<typeof FetchHelperSchema>["staticPathStyle"];
