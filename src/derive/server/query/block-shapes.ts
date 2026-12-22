/** What a recognized query block yields. */

import type { AstNode } from "../../ast.ts";
import type { HoistMeta } from "../hoists.ts";
import type { QueryEntry } from "./set-calls.ts";

/**
 * The `new URL(...)` prefix, in the two forms `baseExpr` (src/emit/server/fetch-helper.ts) can
 * write: the resolved literal text, or `` `${<baseConst>}` ``. Compared against the recognized
 * fetch helper's own fields by the caller — see `deriveRestKitSpec`, which is also where a
 * `literal` prefix's base is finally taken back OFF the path.
 *
 * The literal variant's field is named `leadingQuasi`, not `text` or `base`, and the name is
 * load-bearing: it is the template's whole leading quasi, which CONTAINS the base but is not it.
 * `renderPath` splices the prefix in as raw template text immediately ahead of the path's first
 * literal segment, so the two arrive fused (`https://api.x.test` + `/v1/items` -> one quasi
 * `https://api.x.test/v1/items`) with no marker between them. A base may itself carry a path
 * component (discord's `https://discord.com/api/v10`) and a query tool's path must start with "/"
 * (ToolSchema's `checkQueryPathPrefix`), so several splits of that quasi are byte-identical and
 * THIS recognizer cannot pick the right one — only the module's own fetch helper says where the
 * base ends. The quasi is handed over whole and the caller, which has that fact, does the split.
 * Reading this field as though it were the base is the single mistake the split exists to
 * prevent, so it is spelled so that the misreading does not survive being written down.
 */
export type BasePrefix =
  | { kind: "literal"; leadingQuasi: string }
  | { kind: "const"; name: string };

/**
 * A recognized query block. `path` still carries a `literal` base prefix (see `BasePrefix`); a
 * `const` one is already gone, because the base const is a whole template expression and dropping
 * it is unambiguous.
 *
 * There is no `staticStyle`, deliberately: `renderPath`'s fast path is
 * `if (!dynamic && prefix === "")`, so a query tool's non-empty prefix forces the template branch
 * regardless of `ctx.staticStyle`, exactly as a dynamic segment does. The path therefore carries
 * no evidence of the connector's convention, and reporting "template" for one would be reading
 * the prefix as if it were the convention — which `voteStaticPathStyle` BLOCKS on when another
 * tool votes "quoted", manufacturing a refusal against a module the emitter wrote correctly.
 */
export type QueryBlock = {
  readonly path: string;
  readonly query: QueryEntry[];
  /** Absent for the shared JSON client's search run, whose path is relative (`readSearchRun`). */
  readonly basePrefix?: BasePrefix;
  readonly hoistMeta: ReadonlyMap<string, HoistMeta>;
  /**
   * The expression the block's final `return` returns, left UNREAD — set only for the
   * `"binds-path"` tail, whose `return` carries a `jsonResult(await <helper>(path))` call rather
   * than the URL itself. Handed back rather than read here for the same reason
   * `recognizeHoistedBlock` hands its own `returned` back (hoists.ts): what a returned expression
   * means is the caller's concern, and only tools-hand.ts knows the fetch helper's local name to
   * check that call against.
   */
  readonly returned?: AstNode;
};

/**
 * The hand-rolled tail's path const, pinned for the same reason `URL_LOCAL` is: `renderTool`
 * (src/emit/server/tools-hand.ts) writes `` const path = `${u}`; `` literally and then
 * substitutes the bare identifier `path` into the fetch call (`callPath`), and
 * `RESERVED_IDENTIFIERS` (src/validate.ts) reserves "path" unconditionally BECAUSE it does.
 *
 * Exported because the statement that BINDS it is matched here while the call that READS it is
 * matched in tools-hand.ts, and the two must name the same binding. A second literal there is a
 * place for one side to be tightened while the other keeps accepting what its twin just learned
 * to reject — the rule hoists.ts's module docstring states.
 */
export const PATH_LOCAL = "path";

/**
 * Which run a query block writes, and how it ends: rest-kit's `new URL` run returning the URL, the
 * hand-written helpers' `new URL` run binding `path` from it, or the shared JSON client's
 * `URLSearchParams` run binding a relative `path` (`readSearchRun`). The caller names it from what
 * the module's fetch helper is, so no form is accepted where the emitter would write another.
 */
export type QueryTail = "returns-url" | "binds-path" | "search";
