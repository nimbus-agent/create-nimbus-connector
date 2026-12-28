/** The extra checks a servers-target connector's two files must pass. */

import { capitalize, titleIdentifier } from "../../spec.ts";
import { type AstNode, parseModule } from "../ast.ts";
import { blocked } from "../blockers.ts";
import { createClaimSet } from "../claims.ts";
import type { ManifestFields } from "../manifest.ts";
import {
  type Bootstrap,
  bootstrapFailureKind,
  recognizeBootstrap,
  recognizeServersFrame,
} from "../server/bootstrap.ts";
import type { Frame } from "../server/frame.ts";
import { kitImportMismatch } from "../server/kit-imports.ts";
import { assemble } from "./by-style.ts";
import { type Derivation, optional, type SourceFiles } from "./derivation.ts";

/** `register<X>Tools`, as `registerToolsFn` (src/emit/server/bootstrap.ts) builds it. */
function registerToolsFor(title: string): string {
  return `register${titleIdentifier(title)}Tools`;
}

/**
 * The two names the servers layout carries beyond what the single-file recognizers read, held
 * against the derived spec: `<ID>_TOOL_NAMES` must list exactly the recognized tools in order,
 * and the bootstrap's `register<X>Tools` must be what the derived `title` reproduces.
 *
 * The title is recovered here only when nothing else recovered one — the same two steps
 * `recognizeRestTitle` takes for rest-kit's `register<X>Tool`: the schema default first, so a
 * default-shaped name never grows an explicit `title`, then the literal fragment. A title some
 * other recognizer DID recover (rest-kit's registrar, the search filter's type alias) is checked
 * rather than overridden; a disagreement is a module this generator cannot have written.
 */
function checkServersNames(
  derivation: Derivation,
  bootstrap: Bootstrap,
  toolNames: readonly string[],
): Derivation {
  if (!derivation.ok) return derivation;
  const spec = derivation.spec;
  const tools = (spec["tools"] as readonly { name?: unknown }[] | undefined) ?? [];
  const recognized = tools.map((t) => t.name);
  const sameNames =
    recognized.length === toolNames.length && recognized.every((n, i) => n === toolNames[i]);
  if (!sameNames) {
    return blocked(
      "frame:tool-names-mismatch",
      `the exported tool names ${JSON.stringify(toolNames)} are not the registered tools ` +
        JSON.stringify(recognized),
    );
  }

  const name = spec["name"] as string;
  const title = spec["title"] as string | undefined;
  if (registerToolsFor(title ?? capitalize(name)) === bootstrap.register) return derivation;
  const fragment = /^register(.+)Tools$/.exec(bootstrap.register)?.[1];
  if (
    title === undefined &&
    fragment !== undefined &&
    registerToolsFor(fragment) === bootstrap.register
  ) {
    const { name: _name, ...rest } = spec;
    return { ...derivation, spec: { name, title: fragment, ...rest } };
  }
  return blocked(
    "unrecognized-register-name",
    `"${bootstrap.register}" does not correspond to any title that reproduces it`,
  );
}

/**
 * The consent registrar and the plain one, held against the tools that were recognized, and
 * `writeScope` added to the spec.
 *
 * The emitter builds each registrar from the tool list (src/emit/server/consent.ts): the consent
 * registrar exactly when a write tool exists, the plain one exactly when some other tool does, or
 * when there are no tools at all (`needsReadRegistrar`). Both registrars are claimed by the frame
 * before any tool is read, so neither recognizer can see the other's evidence — a module with a
 * registrar nothing uses, or a write without the registrar, would otherwise derive a spec that
 * re-emits without it, or with it.
 */
function checkConsent(derivation: Derivation, frame: Frame): Derivation {
  if (!derivation.ok) return derivation;
  const { tools, ...spec } = derivation.spec as { tools: readonly { mutates?: unknown }[] };
  const configured = tools.filter((t) => t.mutates !== undefined).length;
  const needsRead = tools.length === 0 || configured < tools.length;
  if (frame.readRegistrar !== needsRead) {
    return blocked(
      "consent:read-registrar-mismatch",
      `this module ${frame.readRegistrar === true ? "builds" : "does not build"} the plain ` +
        `registrar, but ${needsRead ? "a tool other than a consent write needs it" : "every tool is a consent write"}`,
    );
  }
  if ((frame.writeScope !== undefined) !== configured > 0) {
    return blocked(
      "consent:write-registrar-mismatch",
      `this module ${frame.writeScope === undefined ? "builds no" : "builds a"} consent ` +
        `registrar, but ${configured > 0 ? "a tool registers" : "no tool registers"} through one`,
    );
  }
  return {
    ...derivation,
    spec: {
      ...spec,
      ...optional("writeScope", frame.writeScope && { kinds: [...frame.writeScope.kinds] }),
      tools,
    },
  };
}

/**
 * The servers target: `src/server.ts` is the bootstrap (read whole, see server/bootstrap.ts) and
 * every recognizer reads `src/tools.ts`, whose blockers carry that file name.
 */
export function deriveServersSpec(
  serverStatements: readonly AstNode[],
  files: SourceFiles,
  manifest: ManifestFields,
): Derivation {
  const bootstrap = recognizeBootstrap(serverStatements);
  if (bootstrap === undefined) {
    return blocked(
      bootstrapFailureKind(serverStatements),
      "src/server.ts is not a recognized bootstrap",
    );
  }
  if (files.tools === undefined) {
    return blocked(
      "missing-file:src/tools.ts",
      "src/server.ts registers every tool from ./tools.ts, which was not supplied",
    );
  }

  let statements: AstNode[];
  try {
    statements = parseModule(files.tools);
  } catch (err) {
    return blocked("parse-error:src/tools.ts", err instanceof Error ? err.message : String(err));
  }

  const claims = createClaimSet();
  const frame = recognizeServersFrame(statements, claims, bootstrap, files.tools);
  if ("refused" in frame) {
    return blocked(frame.refused, `src/tools.ts was read and refused: ${frame.refused}`);
  }
  const module = { source: files.tools, file: "src/tools.ts" };
  const derivation = assemble(frame, claims, manifest, module, files.filter, true);
  const checked = checkKitImports(checkConsent(derivation, frame), statements);
  return checkServersNames(checked, bootstrap, frame.toolNames);
}

/**
 * The shared kits' import lists, held to the spec just derived: the frame claimed them by source
 * alone, and the names in them are chosen by the spec (`expectedKitImports`).
 */
function checkKitImports(derivation: Derivation, statements: readonly AstNode[]): Derivation {
  if (!derivation.ok) return derivation;
  const source = kitImportMismatch(
    statements,
    derivation.spec as Parameters<typeof kitImportMismatch>[1],
  );
  if (source === undefined) return derivation;
  return blocked(
    "kit-import-mismatch",
    `src/tools.ts imports names from ${source} other than the ones its tools call for`,
  );
}
