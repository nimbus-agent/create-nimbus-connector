/** The env entry a recognizer rebuilds. */

import type { AstNode } from "../../ast.ts";
import { typeAnnotationName, typeArguments } from "../../read.ts";

export type EnvEntry = {
  vars: string[];
  local: string;
  bindings: string[];
  required: boolean;
  default?: string;
  transform?: "stripTrailingSlash" | "trimTrailingSlashFn";
  prefix?: string;
  suffix?: string;
  auth?: "bearer" | "basic" | "headers" | "client-credentials";
  headerNames?: string[];
  /** The split accessor's raw-credential reader name — see matchSplitBearerReader/-Wrapper in split-bearer.ts. */
  tokenLocal?: string;
  /** The non-`Bearer` scheme word — see `matchSchemeTemplate` in `auth-return.ts`. */
  authScheme?: string;
  /** The three `auth: "client-credentials"` fields — see `matchClientCredentials` in `client-credentials.ts`. */
  tokenUrl?: string;
  scope?: string;
  credentialsIn?: "basic" | "body";
  /** Static headers recovered from the trailing run before Accept — see `splitExtraHeaders`. */
  extraHeaders?: Record<string, string>;
};

/**
 * `Record<string, string>` exactly — the head name AND both type arguments.
 *
 * Every accessor this module recognizes that returns a header record returns that instantiation
 * and no other: `renderEnvAccessor`'s auth branch, `renderSplitAccessor`'s wrapper, `renderBasic`,
 * and `renderClientCredentials` inside a `Promise<…>` (all in src/emit/server/env.ts). The four
 * matchers below used to pin it with `typeAnnotationName(...) === "Record"`, which reports the
 * head name only — so `Record<string, number>` and `Record<unknown, unknown>` satisfied it, and a
 * module writing either recovered IDENTICAL `EnvEntry` fields and re-emitted `Record<string,
 * string>`. Different bytes, an unchanged spec, and nothing able to see it: the since-retired
 * `diff:golden` compared emitted output only, the round trip emits the annotation on both legs, and
 * the totality rule reports statements nobody claimed, not statements claimed wrongly.
 *
 * Shared across all four rather than repeated at each, because the asymmetry is exactly what
 * surfaced the defect: `hasWriteHelperSignature` (server/fetch-helper.ts) had already pinned
 * `Promise`'s own argument for this reason, through the `typeArguments` accessor added for it,
 * while its sibling here still pinned by head name. A guard duplicated four times is four places
 * for the next tightening to be applied three times.
 */
export function isStringRecord(node: AstNode | undefined): boolean {
  if (typeAnnotationName(node) !== "Record") return false;
  const args = typeArguments(node);
  return (
    args?.length === 2 &&
    typeAnnotationName(args[0]) === "string" &&
    typeAnnotationName(args[1]) === "string"
  );
}
