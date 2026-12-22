/** What the deriver takes in and hands back, and how it refuses. */

import type { AstNode } from "../ast.ts";
import { type Blocker, blockerFor } from "../blockers.ts";
import type { SearchToolFields } from "../server/search.ts";
import type { ToolFields } from "../server/tools-hand.ts";

/**
 * `filter` is `src/search-filter.ts`'s text, supplied whenever the directory being read has one
 * — `undefined` for a connector that never declares a search tool. An absent filter file
 * alongside a RECOGNIZED search tool is a blocker (see `deriveSharedStyleSpec`), not a silent
 * omission: a search tool whose filter cannot be read must not derive a spec that regenerates a
 * connector with a different filter.
 */
export type SourceFiles = {
  server: string;
  manifest: string;
  filter?: string;
  /**
   * `src/tools.ts`. Required for a servers-target connector, whose `server.ts` is only the
   * bootstrap — every tool, helper and import the recognizers read lives here. Optional in the
   * type because a standalone connector is one file and has none; its absence on the servers
   * target is a `missing-file:src/tools.ts` blocker, the same one `deriveFromDirectory` reports.
   */
  tools?: string;
  /**
   * `server` already parsed, for a caller that parsed it to decide the target
   * (`deriveFromDirectory`) and would otherwise make `deriveSpec` parse the same text again.
   * It must be the parse of exactly `server`; nothing checks that, because the one caller that
   * sets it holds both from the same read.
   */
  serverStatements?: AstNode[];
  /**
   * `README.md`, read for one thing: the `# <title> Connector` heading `emitReadme` writes, which
   * is the only place `title` reaches the output verbatim — see `withReadmeTitle`. Optional, and
   * never a blocker when absent: no recognizer depends on it.
   */
  readme?: string;
};

/**
 * The module the recognizers read, with the text it was parsed from and, when it is not
 * `src/server.ts`, the file name its blockers carry (see `Blocker.file`). On the servers target
 * that module is `src/tools.ts`; on standalone it is the single `src/server.ts`.
 */
export type ModuleSource = { readonly source: string; readonly file?: string };

export function moduleBlocker(node: AstNode, module: ModuleSource): Blocker {
  return blockerFor(node, module.source, module.file);
}

/** A shape recognized by `recognizeSearchTool` rather than `recognizeOne` — see `SearchToolFields`'s own docstring for why `impl` is the discriminant. */
export function isSearchTool(t: ToolFields | SearchToolFields): t is SearchToolFields {
  return (t as SearchToolFields).impl === "search";
}

export type Derivation =
  | {
      ok: true;
      spec: Record<string, unknown>;
      $effectAmbiguity?: string[];
      /**
       * The title the spec resolves to, when nothing verbatim confirmed it — see
       * `withReadmeTitle`. A sibling of `spec`, never inside it, for `$effectAmbiguity`'s reason:
       * `ConnectorSpecSchema` is strict, and the round trip parses `spec` unconditionally.
       */
      $titleUnconfirmed?: string;
    }
  | { ok: false; blockers: Blocker[] };

export function blocked(kind: string, detail: string): Derivation {
  return { ok: false, blockers: [{ kind, detail, line: 0 }] };
}

/**
 * `{ <key>: <value> }` when the value is set, and nothing at all when it is not.
 *
 * The derived spec OMITS every field sitting at its schema default, so a connector whose author
 * never set one stays byte-comparable with the hand-written fixtures — writing the default back
 * explicitly would re-emit a spec that regenerates different bytes. That rule was spelled
 * `...(x === undefined ? {} : { x })` thirteen times across the assembly; naming it says what the spread
 * is FOR, which the punctuation never did.
 *
 * `undefined` is the only omission signal, so a field whose default is a VALUE rather than absence
 * — `argsSchemaStyle`'s `"inline"`, `staticPathStyle`'s `"quoted"` — is reduced to `undefined` by
 * `finalizeTools` before it gets here, in one place rather than at each call site.
 */
export function optional<T>(key: string, value: T | undefined): Record<string, T> {
  return value === undefined ? {} : { [key]: value };
}
