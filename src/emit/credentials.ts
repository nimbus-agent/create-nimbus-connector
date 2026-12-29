import { byCodeUnit } from "../by-code-unit.ts";
import type { ConnectorSpec } from "../spec.ts";

/** What Nimbus accepts as the name of a credential in an extension's manifest. */
const CREDENTIAL_NAME = /^[a-z][a-z0-9_]{0,31}$/;

/** What it accepts as the variable; the prefixes are its own and those that change what runs. */
const CREDENTIAL_ENV = /^(?!NIMBUS_|BUN_|NODE_|LD_|DYLD_)[A-Z][A-Z0-9_]{0,63}$/;

/** Variables of the system. Nimbus refuses a manifest that names one of them as a credential. */
const SYSTEM_VARIABLES: ReadonlySet<string> = new Set([
  "APPDATA",
  "COMSPEC",
  "HOME",
  "LANG",
  "LOCALAPPDATA",
  "PATH",
  "PATHEXT",
  "SYSTEMROOT",
  "TEMP",
  "TMP",
  "TMPDIR",
  "TZ",
  "USERPROFILE",
]);

const variables = (spec: ConnectorSpec): string[] =>
  [...new Set(spec.env.flatMap((e) => e.vars))].sort(byCodeUnit);

/** `ACME_TOKEN` of connector `acme` is `token`: short enough to type, and it says what it is. */
function shortName(spec: ConnectorSpec, variable: string): string {
  const lower = variable.toLowerCase();
  const prefix = `${spec.name.replaceAll("-", "_")}_`;
  const rest = lower.startsWith(prefix) ? lower.slice(prefix.length) : lower;
  return CREDENTIAL_NAME.test(rest) ? rest : lower;
}

/**
 * The manifest's `credentials` of a standalone connector: every variable the connector reads.
 *
 * Nimbus starts an extension with a small fixed environment. A variable the manifest does not
 * declare never arrives, so a connector without this answers "ACME_TOKEN is not set" to every call.
 * Sorted, because `--from-connector` recovers the variables of a spec but not their order.
 */
export function manifestCredentials(spec: ConnectorSpec): Record<string, { env: string }> {
  const declared = variables(spec).filter(
    (v) => CREDENTIAL_ENV.test(v) && !SYSTEM_VARIABLES.has(v),
  );
  const short = declared.map((v) => shortName(spec, v));
  const distinct = new Set(short).size === short.length;
  const out: Record<string, { env: string }> = {};
  declared.forEach((env, i) => {
    const name = distinct ? short[i]! : env.toLowerCase();
    if (CREDENTIAL_NAME.test(name)) out[name] = { env };
  });
  return out;
}

/** The variables Nimbus would refuse in a manifest, so the README can say that they stay unset. */
export function undeclaredVariables(spec: ConnectorSpec): string[] {
  const declared = new Set(Object.values(manifestCredentials(spec)).map((c) => c.env));
  return variables(spec).filter((v) => !declared.has(v));
}
