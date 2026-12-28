/** The hand-written specs in `fixtures/`, read by name. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { type ConnectorSpec, parseSpec } from "../../src/spec.ts";

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");
const SUFFIX = ".spec.json";

/** Every fixture's name, sorted. */
export function fixtureNames(): string[] {
  return readdirSync(FIXTURES)
    .filter((f) => f.endsWith(SUFFIX))
    .map((f) => f.slice(0, -SUFFIX.length))
    .sort();
}

/** The fixtures transcribed from real Nimbus connectors. A `zz` name marks a synthetic one. */
export function realConnectorFixtures(): string[] {
  return fixtureNames().filter((name) => !name.startsWith("zz"));
}

/**
 * A spec as its author wrote it, not `parseSpec`'d: a field the schema would default is absent
 * rather than filled in.
 */
export function rawFixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}${SUFFIX}`), "utf8")) as Record<
    string,
    unknown
  >;
}

/** The same spec, parsed. */
export function specFixture(name: string): ConnectorSpec {
  return parseSpec(rawFixture(name));
}
