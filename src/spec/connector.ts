/** The whole spec: the top-level fields and the rules that span them. */

import { z } from "zod";
import { CliSchema } from "./cli.ts";
import { EnvSchema } from "./env.ts";
import { FetchHelperSchema } from "./fetch-helper.ts";
import { rawSplicedString } from "./raw-splice.ts";
import { ToolSchema } from "./tool.ts";
import { SCOPE_KIND, SCOPE_KIND_MESSAGE } from "./write-safety.ts";

/**
 * The two styles that emit their own fetch helper and env accessors. `read-only-kit`
 * differs from `hand-rolled` only in the server file's prologue and epilogue — its import
 * group, and the `runReadOnlyMcpConnector` wrapper the registrations sit inside instead of
 * the McpServer/StdioServerTransport wiring. Neither touches how arguments, env, headers or
 * the fetch helper are declared, so every schema rule keyed to "hand-rolled" applies to it
 * unchanged.
 */
function isHandStyle(style: string): boolean {
  return style === "hand-rolled" || style === "read-only-kit";
}

export const ConnectorSpecSchema = z
  .strictObject({
    name: z.string().regex(/^[a-z0-9-]+$/, "name must be lower-kebab-case"),
    title: z.string().min(1).optional(),
    displayName: z.string().min(1),
    id: z.string().min(1).optional(),
    description: z.string().min(1),
    serviceLabel: rawSplicedString(
      "serviceLabel",
      "an emitted error message's template literal and a block comment in the Gateway wiring",
      undefined,
    ),
    style: z.enum(["rest-kit", "hand-rolled", "read-only-kit"]).default("rest-kit"),
    /**
     * How a REST tool's handler is written. `"concise"` is an expression-bodied arrow
     * (`async () => jsonResult(await nrGet(...))`), the form newrelic/datadog/grafana/
     * sentry use; `"block"` is a statement body with an explicit `return`, which 57 of the
     * 60 corpus connectors built on `runReadOnlyMcpConnector` use. A per-connector
     * convention like `fetchHelper.staticPathStyle`, and it never mixes within a connector.
     * A stub or search handler always has a block body and is unaffected.
     */
    handlerStyle: z.enum(["concise", "block"]).default("concise"),
    /**
     * How a tool's `z.object({...})` argument schema is printed: on one line, or one field
     * per line. Biome preserves whichever the emitter produces, so it is the emitter's
     * choice rather than the formatter's. `z.object({})` is always one line — an empty
     * object has nothing to break onto.
     */
    argsSchemaStyle: z.enum(["inline", "expanded"]).default("inline"),
    network: z.array(z.string()).default([]),
    /**
     * The manifest's `permissions.filesystem`, emitted after `network` when declared. 29 of
     * the 94 corpus manifests carry it — most, like zendesk, as a pair of empty arrays
     * stating explicitly that the connector touches no files. Omitted leaves the key out
     * entirely, which is what the other 65 do, so the existing fixtures cannot move.
     */
    filesystem: z
      .strictObject({
        read: z.array(z.string()).default([]),
        write: z.array(z.string()).default([]),
      })
      .optional(),
    syncInterval: z.number().int().positive().default(300),
    /**
     * The contract versions this connector speaks, emitted into the manifest immediately before
     * `minNimbusVersion`. A contract version is a positive integer without leading zeros
     * (nimbus-sdk section 3), so the pattern is ASCII-only: `"0"`, `"01"`, `""` and non-ASCII
     * digits are all invalid. Omitted leaves the key out, so existing manifests cannot move.
     */
    contractVersions: z
      .array(
        z.string().regex(/^[1-9]\d*$/, 'a contract version is a positive integer, such as "1"'),
      )
      .nonempty()
      .refine((v) => new Set(v).size === v.length, "contractVersions must not repeat a version")
      .optional(),
    minNimbusVersion: z.string().default("0.2.0"),
    env: z.array(EnvSchema).default([]),
    /**
     * Required unless the connector declares `cli`; with `cli`, required only while a REST or
     * search tool needs it — see the refinement below.
     */
    fetchHelper: FetchHelperSchema.optional(),
    cli: CliSchema.optional(),
    tools: z.array(ToolSchema).default([]),
    /**
     * The scope kinds this connector's writes may target (`item`, `calendar_event`). Declared
     * once so a tool's `scopeTarget.kind` is checked against a closed set rather than free text,
     * and valid only on a connector that has a write tool — see the refinement below.
     */
    writeScope: z
      .strictObject({
        kinds: z
          .array(z.string().regex(SCOPE_KIND, SCOPE_KIND_MESSAGE))
          .min(1, '"writeScope.kinds" must declare at least one scope kind'),
      })
      .optional(),
  })
  .superRefine((s, ctx) => {
    const writes = s.tools.filter((t) => t.effect !== "read");
    if (writes.length > 0 && s.writeScope === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["writeScope"],
        message:
          `"writeScope" is required when any tool has "effect" "write" or "delete" ` +
          `(${writes.map((t) => t.name).join(", ")})`,
      });
    }
    if (writes.length === 0 && s.writeScope !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["writeScope"],
        message: '"writeScope" is only valid on a connector with a write or delete tool',
      });
    }
    if (s.writeScope === undefined) return;
    const kinds = new Set<string>();
    for (const [i, k] of s.writeScope.kinds.entries()) {
      if (kinds.has(k)) {
        ctx.addIssue({
          code: "custom",
          path: ["writeScope", "kinds", i],
          message: `"writeScope.kinds" lists ${JSON.stringify(k)} more than once`,
        });
      }
      kinds.add(k);
    }
    for (const [i, t] of s.tools.entries()) {
      if (t.scopeTarget !== undefined && !kinds.has(t.scopeTarget.kind)) {
        ctx.addIssue({
          code: "custom",
          path: ["tools", i, "scopeTarget", "kind"],
          message:
            `"scopeTarget.kind" ${JSON.stringify(t.scopeTarget.kind)} is not in ` +
            `"writeScope.kinds" (${[...kinds].join(", ")})`,
        });
      }
    }
  })
  .superRefine((s, ctx) => {
    const cliTools = s.tools.filter((t) => t.impl === "cli");
    // A REST or search tool fetches, and so does any tool's HTTP before-state read — a stub's too.
    const httpTools = s.tools.filter(
      (t) => t.impl === "rest" || t.impl === "search" || t.preState?.path !== undefined,
    );
    if (cliTools.length > 0 && s.cli === undefined) {
      ctx.addIssue({
        code: "custom",
        path: ["cli"],
        message: `"cli" is required when any tool has "impl": "cli" (${cliTools.map((t) => t.name).join(", ")})`,
      });
    }
    if (s.cli !== undefined && cliTools.length === 0) {
      ctx.addIssue({
        code: "custom",
        path: ["cli"],
        message: '"cli" is only valid on a connector with an "impl": "cli" tool',
      });
    }
    if (s.fetchHelper === undefined && (s.cli === undefined || httpTools.length > 0)) {
      ctx.addIssue({
        code: "custom",
        path: ["fetchHelper"],
        message:
          s.cli === undefined
            ? '"fetchHelper" is required'
            : `"fetchHelper" is required while a tool fetches over HTTP (${httpTools.map((t) => t.name).join(", ")})`,
      });
    }
    // `gcloudProjectArgs()` appends the CONFIGURED project to every argv, a write's included, so a
    // write would act on that project whatever scope its consent check approved (`checkCliScope`).
    const cliWrites = cliTools.filter((t) => t.effect !== "read");
    if (s.cli?.projectArgs !== undefined && cliWrites.length > 0) {
      ctx.addIssue({
        code: "custom",
        path: ["cli", "projectArgs"],
        message:
          '"cli.projectArgs" appends the configured project to every command, writes included, so it ' +
          `cannot sit beside a "cli" write (${cliWrites.map((t) => t.name).join(", ")}): pass the ` +
          'project the write is scoped to through its own "command" or "flags" instead',
      });
    }
    if (s.cli !== undefined && s.style === "rest-kit") {
      ctx.addIssue({
        code: "custom",
        path: ["cli"],
        message:
          'style "rest-kit" cannot declare "cli": makeRestToolRegistrar performs an HTTP request ' +
          'for every tool. Use style "read-only-kit" or "hand-rolled".',
      });
    }
  })
  .refine(
    (s) =>
      !isHandStyle(s.style) ||
      s.fetchHelper === undefined ||
      (s.fetchHelper.headers === undefined) !== (s.fetchHelper.inlineHeaders === undefined),
    {
      message:
        "a hand-rolled connector must declare exactly one of fetchHelper.headers or fetchHelper.inlineHeaders",
    },
  )
  .refine(
    (s) =>
      s.style !== "rest-kit" ||
      s.fetchHelper === undefined ||
      (s.fetchHelper.headers === undefined &&
        s.fetchHelper.normalizeLeadingSlash === false &&
        s.fetchHelper.jsonFallbackRaw === false &&
        s.fetchHelper.handWritten === false),
    {
      message:
        'fetchHelper.headers, .normalizeLeadingSlash, .jsonFallbackRaw and .handWritten apply only to style "hand-rolled" — the rest-kit helper ignores them',
    },
  )
  .refine(
    (s) =>
      s.style !== "rest-kit" ||
      (s.env.length === 1 && s.env[0]?.auth === "bearer" && s.env[0]?.vars.length === 1),
    {
      message:
        'a rest-kit connector must declare exactly one env entry, with auth: "bearer" and a single var — makeRestToolRegistrar resolves the token itself and no env accessors are emitted',
    },
  )
  // The same rule as the fetchHelper one above, for the env half: a field only `renderEnvAccessor`
  // reads is dead on a style that emits no accessor, and validating it would let it vanish between
  // spec and output with nothing on screen. `makeRestToolRegistrar` resolves the credential itself
  // and writes its own `Authorization`; rest-kit's header seam is `fetchHelper.inlineHeaders`,
  // which is where a static extra header goes on this style.
  //
  // These three and no others, which the refine above is what makes exhaustive: it already pins a
  // rest-kit entry to one var with `auth: "bearer"`, and that shape leaves `prefix`/`suffix`/
  // `transform` (refused beside any `auth`), `headerNames` (needs `auth: "headers"`) and
  // `tokenUrl` (needs client-credentials) unreachable already. `local` is required by EnvSchema
  // and every rest-kit spec sets it, so it is structural rather than droppable.
  .refine(
    (s) =>
      s.style !== "rest-kit" ||
      s.env.every(
        (e) =>
          e.authScheme === undefined && e.extraHeaders === undefined && e.tokenLocal === undefined,
      ),
    {
      message:
        '"authScheme", "extraHeaders" and "tokenLocal" apply only to a style that emits an env ' +
        "accessor — a rest-kit connector emits none, so each would be silently dropped at " +
        "emission. makeRestToolRegistrar writes the Authorization header itself; a static extra " +
        "header goes in fetchHelper.inlineHeaders",
    },
  )
  // Not a validate.ts identifier claim, because the colliding names are not spec-authored:
  // renderTokenFunction emits `cachedToken` and `token` at module scope, hard-coded, once per
  // client-credentials entry. Two entries emit each name twice. Nothing in the corpus has two
  // token exchanges, and supporting them would mean parameterising those names — a change to
  // emitted shape for a case no connector has, so this is rejected instead.
  .refine((s) => s.env.filter((e) => e.auth === "client-credentials").length <= 1, {
    message:
      'a connector may declare at most one env entry with auth: "client-credentials" — the ' +
      "emitted token exchange declares `token` and `cachedToken` at module scope, so a second " +
      "entry would redeclare both",
  })
  .refine((s) => s.style !== "rest-kit" || !s.env.some((e) => e.auth === "client-credentials"), {
    message:
      'style "rest-kit" cannot use client-credentials: makeRestToolRegistrar resolves a single ' +
      'bearer credential itself and has no seam for a token exchange. Use style "hand-rolled".',
  })
  .refine(
    (s) =>
      s.style !== "rest-kit" ||
      s.fetchHelper === undefined ||
      (!/\$\{env\./.test(s.fetchHelper.base) &&
        Object.values(s.fetchHelper.inlineHeaders ?? {}).every((v) => !/\$\{env\./.test(v))),
    {
      message:
        "a rest-kit connector cannot reference ${env.X} in fetchHelper.base or fetchHelper.inlineHeaders — rest-kit emits no env accessors, so the call would be undefined",
    },
  )
  // Measured: the intersection of the 10 rest-tool-kit users and the 45 mcp-search-tool
  // users in the corpus is empty, and the code explains why — makeRestToolRegistrar
  // performs the fetch AND wraps the result, so there is no callback between the response
  // and the MCP result for the filter to run in. Same shape as the client-credentials
  // exclusion above.
  .refine((s) => s.style !== "rest-kit" || !s.tools.some((t) => t.impl === "search"), {
    message:
      'style "rest-kit" cannot declare an "impl": "search" tool: makeRestToolRegistrar ' +
      "performs the request and wraps the result itself, so it has no seam for the filter. " +
      'Use style "read-only-kit" or "hand-rolled".',
  })
  // Measured 2026-08-09 against the pre-move packages/mcp-connectors tree 67c7390a: zero of the
  // twelve conditional-endpoint corpus connectors use makeRestToolRegistrar. Without this, a
  // rest-kit tool with pathWhen would silently emit a single path expression — tools-rest.ts has no
  // ladder callback, only the one-hoist-or-none shape the registrar's path argument accepts — so
  // the spec would describe a request the emitted package does not make.
  .refine((s) => s.style !== "rest-kit" || !s.tools.some((t) => t.pathWhen !== undefined), {
    message:
      'style "rest-kit" cannot declare "pathWhen": makeRestToolRegistrar takes one path ' +
      'expression per tool and has no seam for a guard ladder. Use style "read-only-kit" or ' +
      '"hand-rolled".',
  })
  // One emitted `export const` per filter, all in one src/search-filter.ts. Two tools
  // naming the same export would emit a duplicate declaration. No corpus connector reuses
  // one filter across two search tools (raindrop's two are distinct exports).
  .superRefine((s, ctx) => {
    const seen = new Set<string>();
    for (const t of s.tools) {
      const name = t.filter?.export;
      if (name === undefined) continue;
      if (seen.has(name)) {
        ctx.addIssue({
          code: "custom",
          message:
            `two tools declare "filter.export": "${name}" — each search tool emits its own ` +
            "export into src/search-filter.ts, so the names must differ",
        });
      }
      seen.add(name);
    }
  });

export type ConnectorSpec = z.infer<typeof ConnectorSpecSchema> & {
  readonly title: string;
  readonly id: string;
};
