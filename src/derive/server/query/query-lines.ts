/** The lines of a query block, and the entries they stand for. */

import type { AstNode } from "../../ast.ts";
import { expressionOf } from "../../read.ts";
import type { ArgFields } from "../args.ts";
import type { PathLocal } from "../path-template.ts";
import {
  type EntrySink,
  guardedSet,
  type QueryEntry,
  type QueryLine,
  searchParamsSink,
  setCall,
} from "./set-calls.ts";

/**
 * The `searchParams` statements of one query block, in order — refusing on the first statement
 * that is neither a bare `set` call nor an `if` wrapping exactly one.
 *
 * Zero statements yields `[]` rather than a refusal; it is `recognizeQueryBlock` that treats an
 * empty query as one, because the fact that makes it wrong lives there: `renderTool` emits the
 * `new URL` trio only inside `if (query !== undefined)`, and ToolSchema rejects an empty `query`
 * array, so a trio with no lines between it is not a shape the emitter can produce.
 */
export function recognizeQueryLines(
  statements: readonly AstNode[],
  urlVar: string,
  locals: ReadonlyMap<string, PathLocal>,
): QueryLine[] | undefined {
  return recognizeEntryLines(statements, searchParamsSink(urlVar), locals);
}

/**
 * `recognizeQueryLines` for any `EntrySink` — a `cli` tool's flags read through `args.push`.
 * `param`, when given, is the only receiver a `<param>.<arg>` value or guard may name.
 */
export function recognizeEntryLines(
  statements: readonly AstNode[],
  sink: EntrySink,
  locals: ReadonlyMap<string, PathLocal>,
  param?: string,
): QueryLine[] | undefined {
  const out: QueryLine[] = [];
  for (const statement of statements) {
    const bare = setCall(expressionOf(statement), sink, locals, param);
    if (bare !== undefined) {
      out.push({
        name: bare.name,
        arg: bare.value.arg,
        wrapped: bare.wrapped,
        ...(bare.table === undefined ? {} : { table: bare.table }),
      });
      continue;
    }
    const guarded = guardedSet(statement, sink, locals, param);
    if (guarded === undefined) return undefined;
    out.push(guarded);
  }
  return out;
}

/**
 * `renderTool`'s query branch, whole: the hoists, `const u = new URL(<pathExpr>)`, the query
 * lines, and the `tail` the caller names — see the header in `set-calls.ts` for the two forms and why
 * the caller chooses rather than this function trying both.
 *
 * The tail is verified precisely rather than accepted as "any return"; `isUrlTemplate` carries
 * the corpus measurement behind that. The emitter's choice of the absolute form is deliberate and
 * documented at the `` `${u}` `` line in each emitter.
 *
 * `args` is `recognizeArgs`'s result — the schema's declared types, before `mergeHoistedArgs` —
 * which is what the `String(...)` wrapper is held against; see the header in `set-calls.ts`.
 */
/**
 * The recognized query lines as spec `query` entries, cross-checked against the args they name.
 *
 * Its own function because it is the one part of `recognizeQueryBlock` that reads neither the URL
 * const, the tail, nor the hoists: given the lines and the args it is decidable on its own, and
 * inline it was the block's only nested region.
 */
export function toQueryEntries(
  lines: readonly QueryLine[],
  args: Readonly<Record<string, ArgFields>>,
): QueryEntry[] | undefined {
  const query: QueryEntry[] = [];
  for (const line of lines) {
    const arg = args[line.arg];
    if (arg === undefined) return undefined;
    const map = line.table === undefined ? undefined : mapFor(line.table, line.wrapped, arg);
    if (line.table !== undefined && map === undefined) return undefined;
    // src/emit/server/query.ts's `wrapsInString`: the wrapper is written iff the declared type
    // is not "string", regardless of guardedness. Checked rather than recorded — see the header in `set-calls.ts`.
    // A mapped entry's wrapper is `mapFor`'s to check instead.
    if (map === undefined && line.wrapped !== (arg.type !== "string")) return undefined;
    query.push({
      name: line.name,
      arg: line.arg,
      ...(line.omitWhen === undefined ? {} : { omitWhen: line.omitWhen }),
      ...(map === undefined ? {} : { map }),
    });
  }
  return query;
}

/**
 * A map's table as the spec's `map`, or undefined when it is not what `mappedExpr` writes: its
 * keys must be the arg's `values` IN ORDER (the emitter writes them in that order, so any other
 * order is a module it did not write), and `String(...)` must be present iff some value is a
 * number — the emitter's rule, checked rather than recorded, as `wrapsInString`'s is.
 */
function mapFor(
  table: readonly [string, string | number][],
  wrapped: boolean,
  arg: ArgFields,
): Record<string, string | number> | undefined {
  const values = arg.values;
  if (values?.length !== table.length) return undefined;
  if (!table.every(([key], i) => key === values[i])) return undefined;
  if (wrapped !== table.some(([, v]) => typeof v === "number")) return undefined;
  return Object.fromEntries(table);
}
