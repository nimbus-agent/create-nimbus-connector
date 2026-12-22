/**
 * The write-safety declarations, read back from the consent registrar — the inverse of
 * src/emit/server/consent.ts.
 *
 * Three constructs carry them, and each is read whole or not at all, by the same discipline every
 * other recognizer here follows: an element in any form the emitter does not write is refused, and
 * the refusal surfaces as a named blocker rather than as a guess.
 *
 * - The consent import, `import { type ConsentServer, createWriteToolRegistrar } from "…";`.
 * - The registrar const, `const registerWriteTool = createWriteToolRegistrar(<server>, { connector,
 *   scopeEnv, scopeKinds })`, which yields `writeScope.kinds`. `connector` and `scopeEnv` are
 *   derived from the connector id, never chosen, so they are checked rather than recovered.
 * - Each write tool's config literal, `{ mutates, recoverable, scopeTargetOf[, capturePreState] }`,
 *   which yields the four per-tool fields.
 *
 * What this module reads is the CONFIG; the registration around it — the tool's name, schema and
 * handler — is read by the same recognizers a read tool goes through (server/tools-hand.ts,
 * server/tools-rest.ts), which hand the config here with the args they recovered.
 */

export type { PreStateReader } from "./consent/pre-state.ts";
export {
  isConsentImport,
  isWriteRegistrarAttempt,
  WRITE_REGISTRAR,
  writeRegistrarKinds,
} from "./consent/registrar.ts";
export {
  combineStaticStyles,
  type RecognizedWriteConfig,
  recognizeWriteConfig,
  type WriteFields,
} from "./consent/write-config.ts";
