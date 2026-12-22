/** Per-tool identifier rules: path placeholders, hoisted args, rows and extractors. */

import {
  type ConnectorSpec,
  needsExtractor,
  type PathSegment,
  parsePathTemplate,
} from "../spec.ts";
import { claim } from "./claims.ts";

type ToolLike = ConnectorSpec["tools"][number];
type ArgSegment = Extract<PathSegment, { kind: "arg" }>;
type EnvSegment = Extract<PathSegment, { kind: "env" }>;

/**
 * Only a hoisted argument declares a name of its own, so only a hoisted one is claimed — and into
 * the tool's OWN scope, not the connector's. `renderHoists` (src/emit/server/args.ts) declares each
 * one inside its tool's handler, so two tools hoisting the same name never collide; a shared map
 * refused that anyway, and `google-meet`'s fixture carried a `"local"` rename purely to dodge it.
 * The scope passed in is a copy of the module scope, so a hoist is still checked against every
 * module-scope name and RESERVED_IDENTIFIERS, and against the tool's other hoists.
 */
function claimHoistedArgs(seen: Map<string, string>, t: ToolLike): void {
  for (const [argName, arg] of Object.entries(t.args)) {
    const local = arg.local ?? argName;
    const hoisted = arg.default !== undefined || arg.type === "boolean";
    if (hoisted) {
      claim(seen, local, `the hoisted argument "${argName}" of tool ${t.name}`);
    }
  }
}

/**
 * `rows` names a const `renderSearchTool` declares inside ONE search handler, so it is checked
 * against every name already claimed and then deliberately NOT claimed itself.
 *
 * Not claimed, because two search tools may legitimately use the same `rows` — `zzextract`'s two
 * tools both say `"rows": "items"`, and each declaration is function-scoped to its own handler.
 * Claiming would reject that fixture.
 *
 * Checked, because everything in the enclosing module scope IS reachable from inside the handler
 * and a `const` there shadows it for the whole block. Three failures, each reproduced before this
 * check existed: `"root"` emits `const root = await zzGet(…)` immediately followed by
 * `const root = (root as …)` — a duplicate `const` in one block, which Biome formats happily;
 * `"p"` redeclares the handler parameter and then passes the rows array where the search params
 * belong; and the fetch helper's own name shadows the function the line above it just called.
 * `RESERVED_IDENTIFIERS` already lists `root` and `p` — with a comment on `root` citing this very
 * emitter — and `rows` was the one field that could collide with them and never reached the list.
 */
function checkRowsIdentifier(seen: Map<string, string>, t: ToolLike): void {
  if (t.rows === undefined) return;
  const prior = seen.get(t.rows);
  if (prior === undefined) return;
  throw new Error(
    `Identifier collision: tool ${t.name}'s "rows": "${t.rows}" names a const the search ` +
      `handler declares, and "${t.rows}" is already ${prior} — the declaration would shadow ` +
      `it inside the handler. Rename it, or plumb the response through a differently named key.`,
  );
}

/** Tool names are unique, and every name a tool contributes to module scope is claimed. */
export function validateTools(seen: Map<string, string>, spec: ConnectorSpec): void {
  const toolNames = new Set<string>();
  for (const t of spec.tools) {
    if (toolNames.has(t.name)) {
      throw new Error(`Duplicate tool name: "${t.name}".`);
    }
    toolNames.add(t.name);

    // server.ts does `import { <export> } from "./search-filter.ts"`, so the filter export
    // occupies server.ts's module scope too — not only search-filter.ts's. Claimed for EVERY tool
    // before any tool's handler scope is checked below: a later tool's import is visible inside an
    // earlier tool's handler.
    if (t.filter !== undefined) {
      claim(seen, t.filter.export, `the search filter for tool ${t.name}`);
    }
  }

  for (const t of spec.tools) {
    // The handler's scope: the whole module scope, plus what this one handler declares.
    const handlerScope = new Map(seen);
    claimHoistedArgs(handlerScope, t);
    // After this tool's hoisted args are claimed, so a collision with one of them is visible.
    checkRowsIdentifier(handlerScope, t);

    if (t.path !== undefined) {
      validateToolPath(spec, t, t.path);
    }
    // A guard path is the same DSL in a second position and src/emit/server/tools-hand.ts
    // renders it through the same code, so it must face the same checks. Unchecked, an
    // undeclared ${arg.X}/${env.X} reaches the author as TS2339/TS2304 against generated
    // source; worse, a |bool on a non-boolean arg falls back to a raw reference, which
    // compiles — the wrong URL is requested and nothing reports it. That silent case is the
    // whole reason validateArgSegment exists.
    for (const g of t.pathWhen ?? []) {
      validateToolPath(spec, t, g.path);
    }
    // The before-state read is the same DSL in a third position, so it faces the same checks:
    // an undeclared ${arg.X} there would be a request for a path the tool cannot build.
    if (t.preState?.path !== undefined) {
      validateToolPath(spec, t, t.preState.path);
    }
  }
}

/**
 * A connector may declare at most one search filter that takes the extractor branch:
 * extractorFilter (src/emit/search-filter.ts) hardcodes the name "fieldsOf", and
 * emitSearchFilter maps it over every tool taking that branch, so a second one emits a
 * second `function fieldsOf(...)` in the same module — TS2393 Duplicate function
 * implementation, and because both hoist, the second silently wins for both makeQueryFilter
 * calls. Corpus measurement: the only corpus connector with two extractors in one file is
 * readwise (`fieldsOf` and `bookFieldsOf`) — its field lists are otherwise expressible, so
 * this rule alone is what keeps it unreachable. Rejected rather than adding a spec field to
 * name the extractor or auto-suffixing it: one corpus connector does not justify spec surface,
 * and an auto-suffix would invent a name no corpus file contains — so the second extractor
 * could never byte-match anyway, which is the whole point of the field.
 */
export function validateSingleExtractor(spec: ConnectorSpec): void {
  const extractorTools = spec.tools.filter(
    (t) => t.filter !== undefined && needsExtractor(t.filter),
  );
  if (extractorTools.length > 1) {
    const names = extractorTools.map((t) => `"${t.name}"`).join(", ");
    throw new Error(
      `A connector may declare at most one search filter that needs a bespoke fieldsOf ` +
        `extractor, but ${names} all do — src/search-filter.ts would declare ` +
        '"function fieldsOf" more than once, and the second declaration silently wins for ' +
        "every makeQueryFilter call in the file. Reduce one tool's filter to plain string " +
        "fields (the fieldsFromKeys branch), or split it into its own connector.",
    );
  }
}

/** A `${arg.X}` reference must name an arg the tool declares, with a mode that fits its type. */
function validateArgSegment(t: ToolLike, seg: ArgSegment): void {
  const arg = t.args[seg.name];
  if (arg === undefined) {
    throw new Error(
      `Tool "${t.name}" path references "\${arg.${seg.name}}", but declares no arg named ` +
        `"${seg.name}".`,
    );
  }
  // |bool renders the hoisted boolean local (the "true"/"false" conversion comes from
  // the hoist itself, keyed on type === "boolean" — see renderHoists). Applied to any
  // other type it would silently fall back to a raw, non-hoisted reference.
  if (seg.mode === "bool" && arg.type !== "boolean") {
    throw new Error(
      `Tool "${t.name}" path references "\${arg.${seg.name}|bool}", but "${seg.name}" is ` +
        `declared as type "${arg.type}", not "boolean" — |bool only makes sense on a ` +
        "boolean argument.",
    );
  }
}

/** A `${env.X}` reference must name a declared env accessor, and rest-kit emits none. */
function validateEnvSegment(spec: ConnectorSpec, t: ToolLike, seg: EnvSegment): void {
  if (spec.style === "rest-kit") {
    throw new Error(
      `Tool "${t.name}" path references "\${env.${seg.name}}", but a rest-kit connector ` +
        "cannot reference ${env.X} in a tool path — rest-kit emits no env accessors, so " +
        "the call would be undefined.",
    );
  }
  if (!spec.env.some((e) => e.local === seg.name)) {
    throw new Error(
      `Tool "${t.name}" path references "\${env.${seg.name}}", but no env entry has ` +
        `local "${seg.name}".`,
    );
  }
}

/**
 * Resolve every `${arg.X}` / `${env.X}` placeholder in a tool's path against the spec
 * that declared it. `parsePathTemplate` only knows placeholder syntax; it has no notion
 * of which args a tool declares or which env locals a spec declares, so an undeclared
 * reference parses cleanly and fails only later, at `tsc`, with no clue which spec field
 * was responsible.
 */
function validateToolPath(spec: ConnectorSpec, t: ToolLike, path: string): void {
  for (const seg of parsePathTemplate(path)) {
    if (seg.kind === "arg") validateArgSegment(t, seg);
    if (seg.kind === "env") validateEnvSegment(spec, t, seg);
  }
}
