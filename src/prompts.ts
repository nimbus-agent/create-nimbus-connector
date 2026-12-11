import { runQuestionnaire } from "./questionnaire.ts";
import type { ConnectorSpec } from "./spec.ts";

/**
 * Bun implements the browser `prompt(message, default)`: synchronous, prints
 * the ` [default]` hint itself, and returns the default on empty input or EOF.
 * Verified on Bun 1.3.14.
 *
 * Deliberately NOT `for await (const line of console)`: Bun does make `console`
 * async-iterable, but each call opens a fresh iterator over the same stdin
 * stream, and returning early closes it — a real hazard across nine
 * sequential questions. `prompt()` avoids the whole class of problem.
 */
function ask(question: string, fallback = ""): string {
  return prompt(question, fallback) ?? fallback;
}

/** The interactive questionnaire, answered over Bun's `prompt()`. Its logic is src/questionnaire.ts. */
export function promptForSpec(seedName?: string): ConnectorSpec {
  return runQuestionnaire(ask, seedName);
}
