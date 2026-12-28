/** Deriving a rest-kit connector. */

import { capitalize } from "../../spec.ts";
import { blocked } from "../blockers.ts";
import type { ClaimSet } from "../claims.ts";
import type { ManifestFields } from "../manifest.ts";
import { recognizeRestFetchHelper } from "../server/fetch-helper.ts";
import type { Frame } from "../server/frame.ts";
import {
  recognizeRestRegistrar,
  recognizeRestTools,
  recognizeRestWriteRegistrar,
} from "../server/tools-rest.ts";
import { type Derivation, type ModuleSource, moduleBlocker, optional } from "./derivation.ts";
import { finalizeTools } from "./finalize.ts";
import { rebaseQueryTools } from "./rebase.ts";

/**
 * `registrarName`'s sanitizing formula (src/spec.ts), mirrored rather than called: that function
 * takes a full `ConnectorSpec`, and constructing one here for a single-field read would need a
 * cast this module's accessors are built specifically to avoid (see read.ts's own header).
 * `capitalize` (src/spec.ts) IS imported rather than mirrored, deliberately — it is not a full
 * title-case (it upper-cases only the first character, e.g. capitalize("google-meet") ->
 * "Google-meet", hyphen and all), a shape non-obvious enough that reimplementing it here would
 * risk exactly the class of drift this task already found twice.
 *
 * Both are cited by SYMBOL, not by line: this docstring carried `src/spec.ts:745-746` and
 * `740-741` for them, and both had drifted (to 779-781 and 774-776) by the time anyone checked.
 * A line number is a citation that goes stale silently, which is the one thing a citation must
 * not do.
 */
function registrarNameFor(title: string): string {
  return `register${title.replaceAll(/[^A-Za-z0-9]/g, "")}Tool`;
}

/**
 * `register<X>Tool` -> the spec `title` that reproduces it exactly, or `undefined` (refuse) when
 * none does.
 *
 * The registrar's own name is a spec-derived identifier (`registrarName`, computed from
 * `spec.title` — not a `local` field a spec sets directly), and `deriveSpec` used to recover it
 * and then discard it, deriving `ok: true` for any rest-kit module regardless of whether the
 * name it actually carries is reproducible at all: a review demonstrated that renaming
 * `zzstandalone`'s registrar to `registerZzTool` in its own emitted `server.ts` still derived
 * successfully, and re-emitting wrote `registerZzstandaloneTool` back — a different file, from a
 * `deriveSpec` whose contract is "a derived spec or a named blocker," never a spec for a module
 * it provably cannot regenerate.
 *
 * Inverting is strictly better than refusing outright on sight of a non-default name — three
 * corpus connectors this task newly frames (`registerCciTool`, `registerGhaTool`,
 * `registerPdTool`) use exactly this idiom, and Task 6 makes their registrar axis live — but the
 * inversion is VERIFIED here, not trusted from the regex capture alone: a greedy `.+` is not
 * provably a perfect inverse for every input (an underscore or `$` inside the captured group,
 * legal in a JS identifier, sanitizes away when `registrarNameFor` re-encodes it, so the round
 * trip silently fails for exactly the inputs where blind trust would have been wrong). Checked
 * in two steps, either of which can succeed:
 *
 *   1. The schema's own default (`capitalize(name)`) already reproduces the observed name — the
 *      common case (`zzstandalone`, and any spec whose author never set a custom `title`) — so
 *      `{ title: undefined }` lets the derived spec omit `title` and stay minimal. This is
 *      checked FIRST specifically so a default-shaped registrar can never be second-guessed into
 *      an unnecessary explicit `title`.
 *   2. The literal recovered fragment reproduces it -> `{ title: <recovered> }`.
 *
 * Neither reproducing it exactly is a refusal (`undefined`), not a partial derivation.
 */
function recognizeRestTitle(
  observedRegistrar: string,
  name: string,
  suffix = "Tool",
): { title: string | undefined } | undefined {
  const match = new RegExp(`^register(.+)${suffix}$`).exec(observedRegistrar);
  if (match === null) return undefined;
  const recovered = match[1]!;
  const encode = (title: string): string => registrarNameFor(title).replace(/Tool$/, suffix);

  if (encode(capitalize(name)) === observedRegistrar) return { title: undefined };
  if (encode(recovered) === observedRegistrar) return { title: recovered };
  return undefined;
}

/**
 * The title both rest factories must reproduce: read off the read factory's `register<X>Tool` when
 * there is one, and off the write factory's `register<X>WriteTool` (`restWriteRegistrarName`,
 * src/spec.ts) when it is the only one. With both, the write factory's name must be the one that
 * title writes — two names recovered separately are two chances to disagree.
 */
function restTitle(
  read: string | undefined,
  write: string | undefined,
  name: string,
): { title: string | undefined } | undefined {
  if (read === undefined) {
    return write === undefined ? undefined : recognizeRestTitle(write, name, "WriteTool");
  }
  const recovered = recognizeRestTitle(read, name);
  if (recovered === undefined || write === undefined) return recovered;
  const expected = registrarNameFor(recovered.title ?? capitalize(name)).replace(
    /Tool$/,
    "WriteTool",
  );
  return expected === write ? recovered : undefined;
}

/**
 * The rest-kit assembly.
 *
 * rest-kit's tool registrar and fetch helper are both a different shape from hand-rolled/
 * read-only-kit's (recognizeRestRegistrar+recognizeRestTools vs recognizeTools,
 * recognizeRestFetchHelper vs recognizeFetchHelper — see their own docstrings) and it emits
 * no env accessors at all (emitServer gates renderEnvAccessors on isHandStyle), so the two
 * styles are assembled in separate functions rather than threading a style check through
 * recognizeEnv/recognizeFetchHelper/recognizeTools's shared call sites. `deriveSpec` dispatches
 * on `frame.style` and does nothing else with either result.
 */
export function deriveRestKitSpec(
  frame: Frame,
  claims: ClaimSet,
  manifest: ManifestFields,
  module: ModuleSource,
): Derivation {
  const readRegistrar = recognizeRestRegistrar(frame.toolStatements, claims);
  // The write factory only beside the consent registrar it is built over; without one, a
  // `makeRestWriteToolRegistrar` const stays unclaimed and blocks by name.
  const writeRegistrar =
    frame.writeScope === undefined
      ? undefined
      : recognizeRestWriteRegistrar(frame.toolStatements, claims);
  // The read factory carries the connector's fields when there is one; a connector whose every
  // tool is a write builds only the write factory, which carries the same three.
  const registrar = readRegistrar ?? writeRegistrar;
  // The write registrar and the reader its before-state reads go through, when there is one.
  const writeTools =
    writeRegistrar === undefined
      ? undefined
      : {
          registrar: writeRegistrar.registrar,
          reader: {
            kind: "rest" as const,
            fetch: writeRegistrar.fetchLocal,
            tokenEnv: writeRegistrar.tokenEnv,
            serviceLabel: writeRegistrar.serviceLabel,
          },
        };
  // recognizeRestTools needs the registrars' own names to know which calls are its
  // registrations — nothing to search for without one, so tools stays undefined rather than
  // scanning for a name that was never recognized.
  const tools =
    registrar === undefined
      ? undefined
      : recognizeRestTools(frame.toolStatements, claims, readRegistrar?.registrar, writeTools);
  const restFetchHelper = recognizeRestFetchHelper(frame.verifyStatements, claims);

  // Same totality rule as the shared path in deriveSharedStyleSpec, checked before either
  // recognizer's own "undefined" case: an unclaimed statement (a bespoke `reg()` call, a helper
  // function neither recognizer models, a query-branch tool) blocks the module on its own bucket
  // rather than falling through to the generic "unrecognized-handler" blocked() below.
  const unclaimed = claims.unclaimed(frame.verifyStatements);
  if (unclaimed.length > 0) {
    return { ok: false, blockers: unclaimed.map((n) => moduleBlocker(n, module)) };
  }
  if (registrar === undefined || tools === undefined || restFetchHelper === undefined) {
    return blocked(
      "unrecognized-handler",
      "a rest-kit registrar, its calls, or its fetch helper were not understood",
    );
  }

  // The factory's `fetch:` property (registrar.fetchLocal) and the recognized fetch-helper
  // function's own name (restFetchHelper.local) are recovered by two separate recognizers
  // that never cross-check each other's output — a module naming a DIFFERENT function in the
  // factory than the one actually recognized (e.g. `fetch: fetch`, the global) would
  // otherwise derive `ok: true` for a spec whose emitted factory calls a name the derived
  // `fetchHelper.local` does not match, same "claimed but not reproducible" defect class as
  // the registrar name below.
  // The two factories, when both exist, are written from the same three spec fields — the token
  // var, the label and the fetch helper — so a module whose two disagree is one no spec emits.
  if (
    readRegistrar !== undefined &&
    writeRegistrar !== undefined &&
    (readRegistrar.tokenEnv !== writeRegistrar.tokenEnv ||
      readRegistrar.serviceLabel !== writeRegistrar.serviceLabel ||
      readRegistrar.fetchLocal !== writeRegistrar.fetchLocal)
  ) {
    return blocked(
      "rest-write-factory-mismatch",
      "the write factory's tokenEnv, serviceLabel or fetch is not the read factory's",
    );
  }

  if (registrar.fetchLocal !== restFetchHelper.local) {
    return blocked(
      "rest-fetch-helper-name-mismatch",
      `the factory names fetch helper "${registrar.fetchLocal}", but the recognized fetch ` +
        `helper function is named "${restFetchHelper.local}"`,
    );
  }

  // The same class of guard as the name mismatch above, one recognizer further along: the query
  // tools' base prefixes and the fetch helper's own base are recovered independently and have to
  // agree. See `rebaseQueryTools`, which also finishes a literal prefix's path.
  const rebasedTools = rebaseQueryTools(tools.tools, tools.basePrefixes, restFetchHelper);
  if (rebasedTools === undefined) {
    return blocked(
      "query:base-prefix-mismatch",
      "a query tool's new URL(...) prefix is not the base this module's fetch helper declares",
    );
  }

  const titleRecovery = restTitle(readRegistrar?.registrar, writeRegistrar?.registrar, frame.name);
  if (titleRecovery === undefined) {
    return blocked(
      "unrecognized-registrar-name",
      `"${registrar.registrar}" does not correspond to any title that reproduces it — ` +
        "registrarName() would emit a different const name than the module's own",
    );
  }

  const finalized = finalizeTools(tools, rebasedTools, manifest.hitlRequired);
  if ("ok" in finalized) return finalized;
  const { staticPathStyle, argsSchemaStyle, attribution } = finalized;

  return {
    ok: true,
    spec: {
      name: frame.name,
      ...optional("title", titleRecovery.title),
      displayName: manifest.displayName,
      description: manifest.description,
      serviceLabel: registrar.serviceLabel,
      style: frame.style,
      // Emitted only when it differs from ConnectorSpecSchema's "inline" default, so a
      // connector using the default stays byte-comparable with the hand-written fixtures.
      ...optional("argsSchemaStyle", argsSchemaStyle),
      network: manifest.network,
      ...optional("id", manifest.id),
      ...optional("filesystem", manifest.filesystem),
      syncInterval: manifest.syncInterval,
      ...optional("contractVersions", manifest.contractVersions),
      minNimbusVersion: manifest.minNimbusVersion,
      // The single entry ConnectorSpecSchema's rest-kit refine requires: one var, auth
      // "bearer". `local` names nothing the emitted source calls — rest-kit's
      // makeRestToolRegistrar resolves the credential itself via requireProcessEnv(tokenEnv)
      // — so its value is unobservable in the emitted bytes; any valid identifier round-trips
      // identically, and this one is chosen only to read as what it is.
      env: [{ vars: [registrar.tokenEnv], local: "restAuthToken", auth: "bearer" }],
      fetchHelper: {
        local: restFetchHelper.local,
        base: restFetchHelper.base,
        ...optional("baseConst", restFetchHelper.baseConst),
        ...optional("inlineHeaders", restFetchHelper.inlineHeaders),
        // Emitted only when it differs from FetchHelperSchema's "quoted" default — same
        // reasoning as argsSchemaStyle above.
        ...optional("staticPathStyle", staticPathStyle),
      },
      tools: attribution.tools,
    },
    ...(attribution.ambiguous.length > 0 ? { $effectAmbiguity: attribution.ambiguous } : {}),
  };
}
