/** Assembling a hand-rolled or read-only-kit spec from what was recognized. */

import { type ConnectorSpec, usesJsonApiKit } from "../../spec.ts";
import { blocked } from "../blockers.ts";
import type { ClaimSet } from "../claims.ts";
import type { ManifestFields } from "../manifest.ts";
import { assembleCliBlock, type CliRunner } from "../server/cli.ts";
import type { EnvEntry } from "../server/env.ts";
import type { Frame } from "../server/frame.ts";
import type { SearchToolFields } from "../server/search.ts";
import type { recognizeTools, ToolFields } from "../server/tools-hand.ts";
import { crossCheckRecognizers } from "./cross-check.ts";
import { type Derivation, type ModuleSource, moduleBlocker, optional } from "./derivation.ts";
import { finalizeTools } from "./finalize.ts";
import { rebaseQueryTools } from "./rebase.ts";
import {
  envReadersFor,
  type Found,
  recognizeClientAndEnv,
  recognizeHelpersAndTools,
} from "./recognize-shared.ts";
import { resolveSearchFilter } from "./search.ts";

/**
 * The hand-rolled and read-only-kit assembly — one path, because the two styles differ only in
 * the frame that got them here (see `Frame`'s two statement lists), not in the env accessors,
 * fetch helper or `reg()` handlers those recognizers then read.
 */
export function deriveSharedStyleSpec(
  frame: Frame,
  claims: ClaimSet,
  manifest: ManifestFields,
  module: ModuleSource,
  filterSource: string | undefined,
  servers: boolean,
): Derivation {
  // Phases, in the order the checks must run: the first blocker found names the module.
  const client = recognizeClientAndEnv(frame, claims, servers);
  if ("ok" in client) return client;

  const found = recognizeHelpersAndTools(frame, claims, module, client);

  // The totality rule walks frame.verifyStatements, NOT the module's own statement list. For
  // read-only-kit those differ by exactly one statement, whichever of the style's two entry
  // shapes the module writes: the inline wrapper, replaced by its callback body, or the exported
  // `register<X>Tools` declaration, replaced by its own body (server/index.ts's
  // `namedRegistrarBody`). Either way the container is spliced out rather than claimed, which is
  // what stops the registrations inside it from inheriting coverage from a claim on it.
  const unclaimed = claims.unclaimed(frame.verifyStatements);
  if (unclaimed.length > 0) {
    return { ok: false, blockers: unclaimed.map((n) => moduleBlocker(n, module)) };
  }

  const present = requireHelperAndTools(found);
  if ("ok" in present) return present;
  const { toolsResult } = present;

  const cliPart = assembleCliPart(found, toolsResult);
  if ("ok" in cliPart) return cliPart;
  const { cliRunner, fetchHelper } = found;
  if (fetchHelper === undefined) {
    return finishCliOnly(frame, manifest, toolsResult, cliRunner, cliPart.cli ?? {});
  }

  const reconciled = reconcileRecognizers(found, client, toolsResult, fetchHelper);
  if ("ok" in reconciled) return reconciled;
  const { rebasedTools } = reconciled;

  let tools: (ToolFields | SearchToolFields)[] = rebasedTools;
  let title: string | undefined;
  if (found.searchTools.length > 0) {
    const resolved = resolveSearchFilter(found.searchTools, rebasedTools, filterSource, frame.name);
    if ("ok" in resolved) return resolved;
    tools = resolved.tools;
    title = resolved.title;
  }

  const finalized = finalizeTools(toolsResult, tools, manifest.hitlRequired);
  if ("ok" in finalized) return finalized;
  return buildSharedSpec({
    frame,
    manifest,
    toolsResult,
    fetchHelper,
    env: client.env,
    cli: cliPart.cli,
    title,
    finalized,
    jsonApiRecognized: client.jsonApi !== undefined,
    servers,
  });
}

/**
 * The presence checks that follow the totality rule. A connector of `cli` tools (and stubs) issues
 * no request, and may have no fetch helper; one that imports no CLI kit cannot be one.
 */
function requireHelperAndTools(found: Found) {
  const { fetchHelper, cliImports, toolsResult, cliTools } = found;
  const noHelper = (): Derivation =>
    blocked("no-fetch-helper", "neither a read nor a write helper was recognized");
  if (fetchHelper === undefined && cliImports.length === 0) return noHelper();
  if (toolsResult === undefined) {
    return blocked("unrecognized-handler", "a reg() handler was not understood");
  }
  const needsHelper = toolsResult.tools.some((t) => t.impl !== "cli" && t.impl !== "stub");
  if (fetchHelper === undefined && (needsHelper || cliTools.length === 0)) return noHelper();
  return { toolsResult };
}

/** The connector's `cli` block, held against the runner and the fetch helper's service label. */
function assembleCliPart(found: Found, toolsResult: NonNullable<Found["toolsResult"]>) {
  const { cliRunner, awsEnv, cliTools, fetchHelper } = found;
  let cli: Record<string, unknown> | undefined;
  if (cliTools.length > 0) {
    const block = assembleCliBlock({
      runner: cliRunner,
      awsEnv,
      evidence: toolsResult.cliEvidence ?? [],
      preStateReads: cliTools.some((t) => t.preState !== undefined && "command" in t.preState),
    });
    if ("refused" in block) return blocked(block.refused, block.detail);
    cli = block.cli;
  } else if (cliRunner !== undefined || awsEnv) {
    return blocked("cli:runner-mismatch", "this module declares a cli runner no tool reads");
  }
  // One `spec.serviceLabel` names the fetch helper's errors and the runner's both.
  if (cliRunner !== undefined && fetchHelper !== undefined) {
    if (cliRunner.label !== fetchHelper.serviceLabel) {
      return blocked(
        "cli:label-mismatch",
        `the cli runner's label "${cliRunner.label}" is not the fetch helper's service label`,
      );
    }
  }
  return { cli };
}

/**
 * The cross-recognizer checks, in order: the send form every write call used, the recognizers
 * agreeing with one another, the shared client's env readers, and the query tools' base prefix.
 */
function reconcileRecognizers(
  found: Found,
  client: Exclude<ReturnType<typeof recognizeClientAndEnv>, { ok: boolean }>,
  toolsResult: NonNullable<Found["toolsResult"]>,
  fetchHelper: NonNullable<Found["fetchHelper"]>,
) {
  const { jsonApi } = client;
  // Every write call in the argument order its helper takes — see `SendForm`.
  const sendForm = jsonApi === undefined ? "legacy" : "json-api";
  if ((toolsResult.sendForms ?? []).some((f) => f !== sendForm)) {
    return blocked(
      "fetch-helper:send-form-mismatch",
      `a write call's arguments are not in the order this module's ${sendForm} write helper takes`,
    );
  }

  const disagreement = crossCheckRecognizers({
    env: client.env,
    fetchHelper,
    readHelper: found.recognizedHelper,
    writeHelper: found.writeHelper,
    tokenServiceLabels: client.tokenServiceLabels,
    tools: toolsResult.tools,
    sharedClient: jsonApi !== undefined,
  });
  if (disagreement !== undefined) return disagreement;

  // The env readers the shared client's import names are evidence about the accessors, which that
  // recognizer never sees: the import names one exactly when an accessor calls it, so one named and
  // unused, or used and not named, is a module no spec regenerates.
  if (jsonApi !== undefined) {
    const wanted = envReadersFor(client.accessorEnv);
    if (wanted.join() !== jsonApi.envReaders.join()) {
      return blocked(
        "env:reader-import-mismatch",
        `the shared client's import names [${jsonApi.envReaders.join(", ")}], but the env ` +
          `accessors call [${wanted.join(", ")}]`,
      );
    }
  }

  // The same class of guard, one recognizer further along: the query tools' base prefixes and the
  // fetch helper's own base are recovered independently and have to agree. See `rebaseQueryTools`,
  // which also finishes a literal prefix's path — and which is where an `${env.X}` base, legal for
  // this style but not for rest-kit, is refused rather than mis-split.
  const rebasedTools = rebaseQueryTools(
    toolsResult.tools,
    toolsResult.basePrefixes,
    fetchHelper,
    toolsResult.guardPrefixes,
  );
  if (rebasedTools === undefined) {
    return blocked(
      "query:base-prefix-mismatch",
      "a query tool's new URL(...) prefix is not the base this module's fetch helper declares",
    );
  }
  return { rebasedTools };
}

/** The spec the shared-style assembly ends in, and the helper-form decision made on it. */
function buildSharedSpec(parts: {
  frame: Frame;
  manifest: ManifestFields;
  toolsResult: NonNullable<Found["toolsResult"]>;
  fetchHelper: NonNullable<Found["fetchHelper"]>;
  env: EnvEntry[];
  cli: Record<string, unknown> | undefined;
  title: string | undefined;
  finalized: Exclude<ReturnType<typeof finalizeTools>, { ok: boolean }>;
  jsonApiRecognized: boolean;
  servers: boolean;
}): Derivation {
  const { frame, manifest, toolsResult, env, cli, title, finalized } = parts;
  const { staticPathStyle, argsSchemaStyle, attribution } = finalized;
  const { serviceLabel, ...helper } = parts.fetchHelper;
  const spec = {
    name: frame.name,
    ...optional("title", title),
    displayName: manifest.displayName,
    description: manifest.description,
    serviceLabel,
    style: frame.style,
    // handlerStyle is top-level (ConnectorSpecSchema), not per-tool — recognizeTools
    // recovers it from the SET of recognized tools; see its docstring for the rule.
    // Omitted lets the schema's `.default("concise")` apply.
    ...optional("handlerStyle", toolsResult.handlerStyle),
    // Emitted only when it differs from ConnectorSpecSchema's "inline" default, so a
    // connector using the default stays byte-comparable with the hand-written fixtures.
    ...optional("argsSchemaStyle", argsSchemaStyle),
    network: manifest.network,
    ...optional("id", manifest.id),
    ...optional("filesystem", manifest.filesystem),
    syncInterval: manifest.syncInterval,
    ...optional("contractVersions", manifest.contractVersions),
    minNimbusVersion: manifest.minNimbusVersion,
    env,
    fetchHelper: {
      ...helper,
      // Emitted only when it differs from FetchHelperSchema's "quoted" default — same
      // reasoning as argsSchemaStyle above.
      ...optional("staticPathStyle", staticPathStyle),
    },
    ...optional("cli", cli),
    tools: attribution.tools,
  };
  // The helper form is the spec's to decide, not the module's. A json-api module whose spec would
  // re-emit the hand-written helpers (a client-credentials accessor, `normalizeLeadingSlash`) is not this
  // generator's output. A servers module with hand-written helpers whose spec would otherwise
  // select the shared client is `fetchHelper.handWritten` — recorded, so it regenerates as written
  // (0.16.0 and earlier wrote every servers connector that way). Standalone has only the one form.
  const selects = usesJsonApiKit(spec as unknown as ConnectorSpec);
  if (parts.jsonApiRecognized && !selects) {
    return blocked(
      "fetch-helper:json-api-mismatch",
      "this module fetches through the shared JSON client, but its spec selects the hand-written helpers",
    );
  }
  if (!parts.jsonApiRecognized && parts.servers && selects) {
    spec.fetchHelper = { ...spec.fetchHelper, handWritten: true as const };
  }
  return {
    ok: true,
    spec,
    ...(attribution.ambiguous.length > 0 ? { $effectAmbiguity: attribution.ambiguous } : {}),
  };
}

/**
 * The shared-style assembly's tail for a connector with no fetch helper: every tool a `cli` tool
 * or a stub. Nothing here has a base, a path style or a query prefix to recover, so only the
 * fields both tails share remain. `serviceLabel` is the runner's label; a connector with no runner
 * prints it nowhere, and the manifest's display name stands in.
 */
function finishCliOnly(
  frame: Frame,
  manifest: ManifestFields,
  toolsResult: NonNullable<ReturnType<typeof recognizeTools>>,
  cliRunner: CliRunner | undefined,
  cli: Record<string, unknown>,
): Derivation {
  const finalized = finalizeTools(toolsResult, toolsResult.tools, manifest.hitlRequired);
  if ("ok" in finalized) return finalized;
  const { argsSchemaStyle, attribution } = finalized;
  return {
    ok: true,
    spec: {
      name: frame.name,
      displayName: manifest.displayName,
      description: manifest.description,
      serviceLabel: cliRunner?.label ?? manifest.displayName,
      style: frame.style,
      ...optional("handlerStyle", toolsResult.handlerStyle),
      ...optional("argsSchemaStyle", argsSchemaStyle),
      network: manifest.network,
      ...optional("id", manifest.id),
      ...optional("filesystem", manifest.filesystem),
      syncInterval: manifest.syncInterval,
      minNimbusVersion: manifest.minNimbusVersion,
      env: [],
      cli,
      tools: attribution.tools,
    },
    ...(attribution.ambiguous.length > 0 ? { $effectAmbiguity: attribution.ambiguous } : {}),
  };
}
