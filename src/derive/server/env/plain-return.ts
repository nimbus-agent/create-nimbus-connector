/** The return statement of an accessor with no auth mode. */

import type { AstNode } from "../../ast.ts";
import {
  callArgs,
  calleeOf,
  isIdent,
  memberName,
  memberObject,
  regExpLit,
  stringLit,
  templateLiteral,
} from "../../read.ts";
import type { EnvEntry } from "./entry.ts";

/**
 * The value `transformed()` in src/emit/server/env.ts writes for a binding: the bare binding
 * (no transform), `<binding>.replace(/\/$/, "")` (`transform: "stripTrailingSlash"`), or
 * `trimTrailingSlash(<binding>)` (`transform: "trimTrailingSlashFn"`). Any other call or
 * expression referencing the binding is a shape this recognizer does not model.
 */
function matchTransformExpr(
  node: AstNode,
  binding: string,
): { transform?: "stripTrailingSlash" | "trimTrailingSlashFn" } | undefined {
  if (isIdent(node, binding)) return {};

  const args = callArgs(node);
  if (args === undefined) return undefined;
  const callee = calleeOf(node);

  if (isIdent(callee, "trimTrailingSlash")) {
    if (args.length === 1 && isIdent(args[0], binding)) {
      return { transform: "trimTrailingSlashFn" };
    }
    return undefined;
  }

  // `memberName`/`memberObject` carry the same computed-member guard `server/index.ts`'s
  // `isConnect` does: `binding[replace](...)` has an Identifier `property` too (the KEY
  // variable's name), which would otherwise be read as `.replace` whenever that variable was
  // named "replace".
  if (memberName(callee) === "replace" && isIdent(memberObject(callee), binding)) {
    const re = regExpLit(args[0]);
    if (
      args.length === 2 &&
      re?.pattern === String.raw`\/$` &&
      re.flags === "" &&
      stringLit(args[1]) === ""
    ) {
      return { transform: "stripTrailingSlash" };
    }
  }
  return undefined;
}

/**
 * The non-auth return shapes `returnLines`/`wrapped`/`transformed` write for a single-var
 * accessor: the (possibly transformed) binding, bare, or wrapped in a template literal when a
 * prefix or suffix is present. `prefix`/`suffix` are read from the template's cooked quasis
 * unconditionally — `wrapped()` substitutes `?? ""` for whichever of the two is unset, so an
 * empty cooked string round-trips to identical bytes whether recorded as `""` or omitted.
 */
export function classifyPlainReturn(
  arg: AstNode,
  binding: string,
): Pick<EnvEntry, "transform" | "prefix" | "suffix"> | undefined {
  const direct = matchTransformExpr(arg, binding);
  if (direct !== undefined) return direct;

  const t = templateLiteral(arg);
  if (t?.expressions.length !== 1) return undefined;

  const inner = matchTransformExpr(t.expressions[0]!, binding);
  if (inner === undefined) return undefined;

  const prefix = t.quasis[0];
  const suffix = t.quasis[1];
  if (prefix === undefined || suffix === undefined) return undefined;

  return { ...inner, prefix, suffix };
}
