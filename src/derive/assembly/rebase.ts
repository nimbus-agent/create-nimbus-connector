/** Rewriting paths from the written base URL to the spec's own. */

import type { BasePrefix } from "../server/query.ts";

export function rebaseQueryTools<
  T extends { readonly path?: string; readonly pathWhen?: readonly { readonly path: string }[] },
>(
  tools: readonly T[],
  prefixes: readonly (BasePrefix | undefined)[],
  helper: { readonly base: string; readonly baseConst?: string },
  guardPrefixes: readonly ((BasePrefix | undefined)[] | undefined)[] = [],
): T[] | undefined {
  const out: T[] = [];
  for (const [i, unguarded] of tools.entries()) {
    // A guard with its own query carries the same prefix its fallthrough's query would, and is
    // taken off the same way — the guard's path first, so `tool` below is already rebased there.
    const rebasedGuards = rebaseGuards(unguarded.pathWhen, guardPrefixes[i], helper);
    if (rebasedGuards === null) return undefined;
    const tool =
      rebasedGuards === undefined ? unguarded : { ...unguarded, pathWhen: rebasedGuards };
    const prefix = prefixes[i];
    if (prefix === undefined) {
      out.push(tool);
      continue;
    }
    // `tool.path === undefined` is unreachable for any tool this ever actually fires on — a
    // `prefix` exists only for a query tool (see `basePrefixes`' own docstring), and a stub can
    // never be one (ToolSchema's refine rejects `impl: "stub"` beside `query`) — but `path` is
    // optional on the SHARED `T` bound (Task 7 widened it so a stub's fields could flow through
    // this same array), so the type no longer proves that on its own; this is what keeps
    // `tool.path.slice(...)` below from a possibly-undefined access.
    if (tool.path === undefined) return undefined;
    const path = rebasePath(tool.path, prefix, helper);
    if (path === undefined) return undefined;
    out.push({ ...tool, path });
  }
  return out;
}

/**
 * One prefixed path with its base taken off, or undefined when the prefix is not this helper's
 * base. A `const` prefix was already dropped from the path by the recognizer, so it only has to
 * name the helper's const. A `literal` one must lie wholly inside the leading quasi — it cannot
 * span a `${…}`. Testing the quasi rather than the recovered path is what keeps a base longer
 * than that quasi from matching by running on into a placeholder's rendered text.
 */
function rebasePath(
  path: string,
  prefix: BasePrefix,
  helper: { readonly base: string; readonly baseConst?: string },
): string | undefined {
  if (prefix.kind === "const") return prefix.name === helper.baseConst ? path : undefined;
  if (helper.baseConst !== undefined || !prefix.leadingQuasi.startsWith(helper.base)) {
    return undefined;
  }
  return path.slice(helper.base.length);
}

/**
 * A tool's guards with every query-bearing guard's base prefix taken off, `undefined` when there
 * is nothing to rebase, or `null` when a prefix is not this helper's base (the caller blocks).
 */
function rebaseGuards<G extends { readonly path: string }>(
  guards: readonly G[] | undefined,
  prefixes: readonly (BasePrefix | undefined)[] | undefined,
  helper: { readonly base: string; readonly baseConst?: string },
): G[] | undefined | null {
  if (guards === undefined || prefixes === undefined) return undefined;
  const out: G[] = [];
  for (const [g, guard] of guards.entries()) {
    const prefix = prefixes[g];
    if (prefix === undefined) {
      out.push(guard);
      continue;
    }
    const path = rebasePath(guard.path, prefix, helper);
    if (path === undefined) return null;
    out.push({ ...guard, path });
  }
  return out;
}
