/** From a connector's files to a spec: which target and style they are. */

import { capitalize, titleIdentifier } from "../../spec.ts";
import { type AstNode, parseModule } from "../ast.ts";
import { blocked } from "../blockers.ts";
import { createClaimSet } from "../claims.ts";
import { deriveManifest, type ManifestFields, MissingManifestKey } from "../manifest.ts";
import { frameFailureKind, isStandaloneKitImport, recognizeFrame } from "../server/index.ts";
import { assemble } from "./by-style.ts";
import type { Derivation, SourceFiles } from "./derivation.ts";
import { deriveServersSpec } from "./servers-target.ts";

/**
 * Which target a parsed `src/server.ts` was generated for — the one decision both `deriveSpec`'s
 * routing and `deriveFromDirectory`'s reported target read. An IMPORT of the SDK's connector kit,
 * never the text: a comment naming it is not one.
 */
export function targetOf(statements: readonly AstNode[]): "servers" | "standalone" {
  return statements.some(isStandaloneKitImport) ? "standalone" : "servers";
}

/**
 * Derive a spec object from one connector's source, or report what stopped it.
 *
 * The totality rule is the last step and it has no exceptions: every top-level statement must be
 * covered by some recognizer's claim. There is no "ignore the rest" path, because a scrape that
 * ignores what it does not recognize reports silence as absence — the method that produced three
 * consecutive wrong reach numbers. It is enforced inside each style's assembly, on that style's
 * own `frame.verifyStatements`, before any recognizer's "undefined" case is reported.
 *
 * The returned spec is RAW, not parsed. parseSpec and validateSpec are the `emits` tier
 * boundary and run in the reporting layer, so a derived spec that trips RESERVED_IDENTIFIERS is
 * counted rather than thrown.
 */
export function deriveSpec(files: SourceFiles): Derivation {
  return withReadmeTitle(deriveFromSources(files), files.readme);
}

/** The `# <title> Connector` heading both of `emitReadme`'s templates open with. */
const README_HEADING = /^# (.+) Connector\r?\n/;

/**
 * Every title recognizer recovers `title` from an IDENTIFIER — `register<X>Tool`,
 * `register<X>Tools`, `<X>SearchMatchOptions` — and every one of those is `titleIdentifier(title)`,
 * which strips everything but `[A-Za-z0-9]`. That is many-to-one: "Google Meet" and "GoogleMeet"
 * write the same identifiers. Its one consumer that writes `title` verbatim is `README.md`, so a
 * recovered title can reproduce every identifier and still regenerate a different README — what
 * kept `google-meet` out of the full round trip.
 *
 * So the README's heading is read, and adopted only when it is the same title up to exactly that
 * stripping: then every identifier is unchanged by construction, and the README is reproduced.
 * Anything else — no README, a hand-written heading, one whose identifier differs — leaves the
 * derived title alone and reports it as unconfirmed, the `$effectAmbiguity` precedent: a value
 * that may regenerate the wrong bytes in a file the deriver otherwise never reads is worth a note,
 * not a blocker.
 */
function withReadmeTitle(derivation: Derivation, readme: string | undefined): Derivation {
  if (!derivation.ok) return derivation;
  const spec = derivation.spec;
  const name = spec["name"] as string;
  const derived = spec["title"] as string | undefined;
  const current = derived ?? capitalize(name);
  const heading = readme === undefined ? undefined : README_HEADING.exec(readme)?.[1];
  if (heading === current) return derivation;
  if (heading === undefined || titleIdentifier(heading) !== titleIdentifier(current)) {
    return { ...derivation, $titleUnconfirmed: current };
  }
  // The heading is the title: in place when the spec already states one, otherwise right after
  // `name`, where a hand-written spec puts it — the printed spec's key order is what a reader sees.
  const entries = Object.entries(spec).filter(([k]) => k !== "title");
  const at =
    derived === undefined
      ? entries.findIndex(([k]) => k === "name") + 1
      : Object.keys(spec).indexOf("title");
  entries.splice(at, 0, ["title", heading]);
  return { ...derivation, spec: Object.fromEntries(entries) };
}

function deriveFromSources(files: SourceFiles): Derivation {
  let manifest: ManifestFields;
  try {
    manifest = deriveManifest(files.manifest);
  } catch (err) {
    // A well-formed manifest missing one key the emitter always writes (iac: no syncInterval)
    // is a different failure from a file that is absent or unparseable — see
    // MissingManifestKey's own docstring. Anything else (JSON.parse throwing, reqString's
    // wrong-type TypeError) stays the coarse no-manifest bucket.
    if (err instanceof MissingManifestKey) {
      return blocked(`manifest:missing-${err.key}`, err.message);
    }
    return blocked("no-manifest", err instanceof Error ? err.message : String(err));
  }

  let statements: AstNode[];
  try {
    statements = files.serverStatements ?? parseModule(files.server);
  } catch (err) {
    return blocked("parse-error", err instanceof Error ? err.message : String(err));
  }

  // The target is read off the module (`targetOf`, which deriveFromDirectory reports too): only a
  // standalone server imports the SDK's connector kit, and only a standalone server is one file.
  if (targetOf(statements) === "standalone") {
    const claims = createClaimSet();
    const frame = recognizeFrame(statements, claims);
    if (frame === undefined) {
      return blocked(frameFailureKind(statements), "src/server.ts is not a recognized frame");
    }
    return (
      handshakeMismatch(frame.handshake === true, manifest) ??
      assemble(frame, claims, manifest, { source: files.server }, files.filter, false)
    );
  }
  return handshakeMismatch(false, manifest) ?? deriveServersSpec(statements, files, manifest);
}

/**
 * `src/server.ts` and `nimbus.extension.json` disagreeing about the handshake, as a blocker naming
 * both, or undefined when they agree. The emitter writes both from one field (`contractVersions`),
 * and the frame that reads the connect site never sees the manifest, so this is the one place the
 * two meet. The servers bootstrap cannot handshake at all (generate() refuses the field there), so
 * on that target a declaring manifest is the disagreement.
 */
function handshakeMismatch(handshake: boolean, manifest: ManifestFields): Derivation | undefined {
  const declared = manifest.contractVersions !== undefined;
  if (handshake === declared) return undefined;
  return blocked(
    "handshake:manifest-mismatch",
    `src/server.ts ${handshake ? "connects through ./handshake.js" : "connects without a handshake"}, ` +
      `but nimbus.extension.json ${declared ? "declares" : "declares no"} contractVersions`,
  );
}
