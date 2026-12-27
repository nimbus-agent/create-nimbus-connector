/**
 * `bun scripts/check-sdk-major.ts` — fail when npm holds a newer `@nimbus-dev/sdk` major than a
 * standalone package declares. A caret range never crosses a major, so nothing else would notice.
 */

import { STANDALONE_DEPENDENCIES } from "../src/emit/package-json.ts";

const LATEST_URL = "https://registry.npmjs.org/@nimbus-dev/sdk/latest";

/** A whole version, with or without a prerelease and build part. A prefix that looks like one is not enough. */
const VERSION = /^(\d+)\.\d+\.\d+(?:-[\dA-Za-z.-]+)?(?:\+[\dA-Za-z.-]+)?$/;

const majorOf = (version: string): number | undefined => {
  const digits = VERSION.exec(version)?.[1];
  return digits === undefined ? undefined : Number(digits);
};

export async function main(
  get: (url: string) => Promise<Response> = fetch,
  log: (line: string) => void = console.log,
): Promise<0 | 1> {
  const response = await get(LATEST_URL);
  if (!response.ok) {
    log(`${LATEST_URL} answered ${response.status}`);
    return 1;
  }
  const body: unknown = await response.json();
  const version = (body as { version?: unknown } | null)?.version;
  const range = STANDALONE_DEPENDENCIES["@nimbus-dev/sdk"];
  const declared = majorOf(range.replace(/^\^/, ""));
  const latest = typeof version === "string" ? majorOf(version) : undefined;
  // Only the parsed number is printed, never the text npm answered with.
  if (declared === undefined || latest === undefined) {
    log(`npm's answer holds no version to compare with the declared range ${range}`);
    return 1;
  }
  if (latest > declared) {
    log(
      `@nimbus-dev/sdk ${latest} is published, but a standalone package declares ${range}. ` +
        "Move STANDALONE_DEPENDENCIES in src/emit/package-json.ts to the new major.",
    );
    return 1;
  }
  log(`@nimbus-dev/sdk ${range} covers the newest major (${latest})`);
  return 0;
}

if (import.meta.main) process.exitCode = await main();
