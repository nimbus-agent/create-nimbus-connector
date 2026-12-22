/** The write registrar: its import and the scope kinds it is given. */

import type { AstNode } from "../../ast.ts";
import {
  arrayElements,
  asExpression,
  bareKeyedProps,
  callTo,
  callToAny,
  constDecl,
  importNames,
  importSource,
  isBareType,
  isIdent,
  isTypeOnlyImport,
  stringLit,
} from "../../read.ts";

/** The emitter's exact specifier (src/emit/server/consent.ts's `CONSENT_KIT`). */
const CONSENT_KIT = "../../../shared/consent-kit.ts";

/** The registrar const's name, which `renderWriteRegistrar` always writes. */
export const WRITE_REGISTRAR = "registerWriteTool";

/** `import { type ConsentServer, createWriteToolRegistrar } from "../../../shared/consent-kit.ts";` */
export function isConsentImport(node: AstNode): boolean {
  if (importSource(node) !== CONSENT_KIT || isTypeOnlyImport(node)) return false;
  const names = importNames(node);
  if (names?.length !== 2) return false;
  const [type, fn] = names;
  return (
    type?.imported === "ConsentServer" &&
    type.local === "ConsentServer" &&
    type.isType &&
    fn?.imported === "createWriteToolRegistrar" &&
    fn.local === "createWriteToolRegistrar" &&
    !fn.isType
  );
}

/**
 * Whether `node` is SOME `const <x> = createWriteToolRegistrar(…)`, whatever its arguments — used
 * only to tell a write registrar in the wrong form from a register function that has none, two
 * refusals that point at different work.
 */
export function isWriteRegistrarAttempt(node: AstNode | undefined): boolean {
  return callToAny(constDecl(node)?.init, "createWriteToolRegistrar") !== undefined;
}

/** `server`, or `server as ConsentServer` when `cast` — read-only-kit's `unknown` server. */
function isServerArg(node: AstNode | undefined, cast: boolean): boolean {
  if (!cast) return isIdent(node, "server");
  const as = asExpression(node);
  return isIdent(as?.expression, "server") && isBareType(as?.typeAnnotation, "ConsentServer");
}

/**
 * `const registerWriteTool = createWriteToolRegistrar(<server>, { connector: "<name>", scopeEnv:
 * "NIMBUS_MCP_<ID>_WRITE_SCOPE", scopeKinds: [<kinds>] });` -> the kinds, or undefined.
 *
 * The cast is the caller's to decide, from the style: hand-rolled and rest-kit pass the server
 * uncast (their parameter is already a `ConsentServer`), read-only-kit casts its `unknown` one.
 * Either form in the other style is a module this emitter did not write.
 */
export function writeRegistrarKinds(
  node: AstNode | undefined,
  name: string,
  cast: boolean,
): string[] | undefined {
  const decl = constDecl(node);
  if (decl?.name !== WRITE_REGISTRAR) return undefined;
  const args = callTo(decl.init, "createWriteToolRegistrar", 2);
  if (args === undefined || !isServerArg(args[0], cast)) return undefined;

  const props = bareKeyedProps(args[1]);
  if (props?.length !== 3) return undefined;
  const [connector, scopeEnv, scopeKinds] = props;
  if (connector?.key !== "connector" || stringLit(connector.value) !== name) return undefined;
  const id = name.toUpperCase().replaceAll("-", "_");
  if (
    scopeEnv?.key !== "scopeEnv" ||
    stringLit(scopeEnv.value) !== `NIMBUS_MCP_${id}_WRITE_SCOPE`
  ) {
    return undefined;
  }
  if (scopeKinds?.key !== "scopeKinds") return undefined;
  const elements = arrayElements(scopeKinds.value);
  if (elements === undefined || elements.length === 0) return undefined;
  const kinds: string[] = [];
  for (const element of elements) {
    const kind = stringLit(element);
    // A repeated kind is one parseSpec refuses ("more than once"), so no spec emits it.
    if (kind === undefined || kinds.includes(kind)) return undefined;
    kinds.push(kind);
  }
  return kinds;
}
