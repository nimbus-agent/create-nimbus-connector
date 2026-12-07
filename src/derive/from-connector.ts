import { existsSync } from "node:fs";
import { join } from "node:path";
import { parseSpec, WRITE_SAFETY_PLACEHOLDER } from "../spec.ts";
import { validateSpec } from "../validate.ts";
import { type AstNode, parseModule } from "./ast.ts";
import type { Blocker } from "./blockers.ts";
import { deriveSpec, targetOf } from "./index.ts";

export type FromConnectorResult =
  | {
      ok: true;
      spec: Record<string, unknown>;
      target: "servers" | "standalone";
      /** Things the user must verify by hand — e.g. an ambiguous `effect` attribution. */
      notes: readonly string[];
    }
  | { ok: false; blockers: readonly Blocker[] };

/** A missing input is a blocker like any other, so one report shape covers every failure. */
function missing(path: string): Blocker {
  return { kind: `missing-file:${path}`, detail: `${path} was not found`, line: 0 };
}

/**
 * An input that EXISTS but cannot be read — a directory where the file should be, or no read
 * permission. `existsSync` says yes to both, so without this the read threw the runtime's own
 * error straight through main's top-level catch, the one failure the report shape did not cover.
 */
function unreadable(path: string, err: unknown): Blocker {
  const reason = err instanceof Error ? err.message : String(err);
  return {
    kind: `unreadable-file:${path}`,
    detail: `${path} could not be read: ${reason}`,
    line: 0,
  };
}

/** `relative` read from `dir` as text, or the blocker that names why it could not be. */
async function readInput(dir: string, relative: string): Promise<string | Blocker> {
  try {
    return await Bun.file(join(dir, ...relative.split("/"))).text();
  } catch (err) {
    return unreadable(relative, err);
  }
}

/**
 * The note shown for one effect assigned to more than one tool. A named top-level function
 * rather than an inline `.map()` callback so it can be unit-tested directly: no fixture in this
 * repo's corpus derives with an ambiguous effect. The three write fixtures all round-trip
 * (test/derive/round-trip.test.ts), and none has a stub or gives one effect to two tools — the two
 * conditions `attributeEffects` flags — so an inline lambda here would be an uncalled function on
 * every real run this repo can exercise.
 */
export function ambiguityNote(effect: string): string {
  return (
    `more than one tool was assigned effect "${effect}". The emitted manifest is correct ` +
    "either way, but at most one of them may actually be one — confirm each before generating."
  );
}

/**
 * The note shown when README.md did not confirm the title (deriveSpec's `withReadmeTitle`).
 * Every other place a title reaches is an identifier with everything but `[A-Za-z0-9]` stripped,
 * so "Google Meet" and "GoogleMeet" read back alike — and the README is where the difference shows.
 */
export function titleNote(title: string): string {
  return (
    `the title resolves to "${title}", read back from identifiers that drop spaces and ` +
    "punctuation, and README.md's heading did not confirm it. The regenerated README opens " +
    `"# ${title} Connector" — set "title" by hand if the original differs.`
  );
}

/**
 * `ConnectorSpecSchema` is a z.strictObject, so a top-level key it does not define is a hard
 * rejection — a partial draft carrying this key cannot be generated until a human deletes it.
 * The rejection is structural rather than a convention someone could forget to check: a
 * partial spec that DID validate would silently emit a connector missing tools, which is the
 * accepted-then-discarded failure this repo has already removed twice (src/spec.ts's
 * omitWhen and search/query refinements narrate both).
 */
export const PARTIAL_MARKER = "$partial";

/**
 * The `--partial` shape, shared by every failure source below (a `deriveSpec` blocker, a
 * post-derivation validation rejection, and a standalone write connector's missing write safety)
 * so a caller sees one draft format regardless of which stage produced it. `draft` is the part of
 * the spec that could be recovered, when there is one; the marker key is always present, so the
 * draft still cannot reach `generate()` until a human resolves it.
 */
function partialResult(
  target: "servers" | "standalone",
  blockers: readonly Blocker[],
  draft: Record<string, unknown> = {},
  notes: readonly string[] = [],
): FromConnectorResult {
  return {
    ok: true,
    target,
    notes: [
      "this spec is PARTIAL and will not validate until the marker key is resolved.",
      ...notes,
    ],
    spec: {
      [PARTIAL_MARKER]: {
        note: "Derived partially. Resolve each blocker, then delete this key.",
        blockers: blockers.map((b) => b.kind),
      },
      ...draft,
    },
  };
}

/**
 * The blocker kind for a standalone write connector. Standalone output carries no write-safety
 * fields — they are validated but not emitted (docs/SPEC-RULES.md) — so a spec read back from one
 * can never say what a write mutates, whether it is recoverable, or which scope it touches, and
 * `parseSpec` requires all of it. Its own kind rather than `rejected-by-validate`, because the
 * cause is known and the fix is not a construct: the author has to state those facts by hand.
 */
export const STANDALONE_WRITE_SAFETY = "standalone-write-safety";

const WRITE_EFFECTS: ReadonlySet<unknown> = new Set(["write", "delete"]);

/**
 * Each write-safety field a derived spec lacks, as `writeScope.kinds` or `<tool>: <fields>` — the
 * list both the blocker detail and the `--partial` note print, so the two never disagree.
 * `preState` is named with its condition: it is required only when `recoverable` is false, and
 * refused when it is true.
 */
function missingWriteSafety(spec: Record<string, unknown>): string[] {
  const tools = Array.isArray(spec.tools) ? (spec.tools as Record<string, unknown>[]) : [];
  const writes = tools.filter((t) => WRITE_EFFECTS.has(t.effect));
  if (writes.length === 0) return [];
  const missing = spec.writeScope === undefined ? ["writeScope.kinds"] : [];
  for (const tool of writes) {
    const fields = [
      ...(["mutates", "recoverable", "scopeTarget"] as const).filter((f) => tool[f] === undefined),
      ...(tool.preState === undefined && tool.recoverable !== true
        ? ["preState (only if recoverable is false)"]
        : []),
    ];
    if (fields.length > 0) missing.push(`${String(tool.name)}: ${fields.join(", ")}`);
  }
  return missing;
}

/**
 * The derived spec with a {@link WRITE_SAFETY_PLACEHOLDER} value in every write-safety field it
 * lacks — the same placeholders `--from-openapi` prints, and refused by `parseSpec` for the same
 * reason (see that constant). Only an absent field is filled, so nothing the read recovered is
 * overwritten.
 */
function withWriteSafetyPlaceholders(spec: Record<string, unknown>): Record<string, unknown> {
  const tools = Array.isArray(spec.tools) ? (spec.tools as Record<string, unknown>[]) : [];
  return {
    ...spec,
    tools: tools.map((tool) =>
      WRITE_EFFECTS.has(tool.effect)
        ? {
            ...tool,
            mutates: tool.mutates ?? WRITE_SAFETY_PLACEHOLDER.mutates,
            recoverable: tool.recoverable ?? WRITE_SAFETY_PLACEHOLDER.recoverable,
            scopeTarget: tool.scopeTarget ?? {
              kind: WRITE_SAFETY_PLACEHOLDER.scopeKind,
              arg: WRITE_SAFETY_PLACEHOLDER.scopeArg,
            },
            ...(tool.recoverable === true
              ? {}
              : { preState: tool.preState ?? { path: WRITE_SAFETY_PLACEHOLDER.preStatePath } }),
          }
        : tool,
    ),
    writeScope: spec.writeScope ?? { kinds: [WRITE_SAFETY_PLACEHOLDER.writeScopeKind] },
  };
}

/**
 * `deriveSpec`'s own `ok: true` means every AST construct it read was recognized — it
 * says nothing about whether the RECOVERED spec is one this generator can actually regenerate.
 * The retired reach measurement treated `parseSpec` + `validateSpec` as the real `emits`-tier
 * boundary: a spec that trips `RESERVED_IDENTIFIERS` (e.g. a hand-authored connector whose fetch
 * helper happens to be named "token", one of ~30 reserved names) is `rejected-by-validate` there,
 * not success. `deriveFromDirectory` used to skip that boundary entirely and report success —
 * exit 0, spec on stdout — for a spec `--spec` would then refuse outright. Same blocker `kind` as
 * the retired reach measurement used, so this is one vocabulary, not a second shape invented
 * for the same failure.
 */
function rejectedByValidate(spec: Record<string, unknown>): Blocker | undefined {
  try {
    validateSpec(parseSpec(spec));
    return undefined;
  } catch (err) {
    return {
      kind: "rejected-by-validate",
      detail: err instanceof Error ? err.message : String(err),
      line: 0,
    };
  }
}

type ConnectorTarget = "servers" | "standalone";

/**
 * What `deriveSpec` reads, or the missing or unreadable file that stops the read before it starts.
 *
 * **Refused under `--partial` too, deliberately.** Every other blocker downgrades to a draft there,
 * because the draft carries what was recovered; with an input absent or unreadable nothing was,
 * and an exit-0 draft holding only the marker key would read as progress.
 */
type ConnectorSources =
  | { ok: true; target: ConnectorTarget; files: Parameters<typeof deriveSpec>[0] }
  | { ok: false; blockers: readonly Blocker[] };

/** Read the connector directory's files and decide its target, as `deriveSpec` will route it. */
async function readConnectorSources(dir: string): Promise<ConnectorSources> {
  const serverPath = join(dir, "src", "server.ts");
  const manifestPath = join(dir, "nimbus.extension.json");
  const filterPath = join(dir, "src", "search-filter.ts");
  const readmePath = join(dir, "README.md");
  const absent = [
    ...(existsSync(serverPath) ? [] : [missing("src/server.ts")]),
    ...(existsSync(manifestPath) ? [] : [missing("nimbus.extension.json")]),
  ];
  if (absent.length > 0) return { ok: false, blockers: absent };

  const serverRead = await readInput(dir, "src/server.ts");
  const manifestRead = await readInput(dir, "nimbus.extension.json");
  // Optional, unlike the two above: a connector with no search tool never has this file, and
  // that is not by itself a blocker — deriveSpec is what decides whether its absence matters
  // (a recognized search tool with no filter file IS one; see deriveSharedStyleSpec). One that is
  // PRESENT but unreadable is a blocker all the same: treating it as absent would derive a spec
  // that silently drops the filter.
  const filterRead = existsSync(filterPath)
    ? await readInput(dir, "src/search-filter.ts")
    : undefined;
  // Optional too, and read only for its title heading (deriveSpec's `withReadmeTitle`); absent,
  // the derived title is reported as unconfirmed. Present but unreadable is a blocker, for the
  // filter's reason: present is not absent.
  const readmeRead = existsSync(readmePath) ? await readInput(dir, "README.md") : undefined;
  const unread = [serverRead, manifestRead, filterRead, readmeRead].filter(
    (r): r is Blocker => r !== undefined && typeof r !== "string",
  );
  if (unread.length > 0) return { ok: false, blockers: unread };
  const server = serverRead as string;
  const manifest = manifestRead as string;
  const filter = filterRead as string | undefined;
  const readme = readmeRead as string | undefined;
  // The target is a generate() option rather than a spec field, so it is reported separately.
  // Decided by `targetOf`, as deriveSpec routes. An unparseable server is reported by deriveSpec
  // as a parse error; until then it is taken as the default target, which needs tools.ts.
  let target: ConnectorTarget;
  let serverStatements: AstNode[] | undefined;
  try {
    serverStatements = parseModule(server);
    target = targetOf(serverStatements);
  } catch {
    target = "servers";
  }
  // Required on the servers target, where src/server.ts is only the bootstrap and every tool lives
  // in src/tools.ts; the standalone target is one file and never has it.
  const toolsPath = join(dir, "src", "tools.ts");
  if (target === "servers" && !existsSync(toolsPath)) {
    return { ok: false, blockers: [missing("src/tools.ts")] };
  }
  const toolsRead = target === "servers" ? await readInput(dir, "src/tools.ts") : undefined;
  if (toolsRead !== undefined && typeof toolsRead !== "string") {
    return { ok: false, blockers: [toolsRead] };
  }
  const tools = toolsRead;
  return {
    ok: true,
    target,
    files: {
      server,
      manifest,
      filter,
      tools,
      readme,
      ...(serverStatements === undefined ? {} : { serverStatements }),
    },
  };
}

/**
 * A standalone write connector's derived spec cannot carry its write-safety fields. Undefined when
 * the spec is not that, or states every field; otherwise the blocker, or under `--partial` the
 * draft with each field a placeholder.
 */
function standaloneWriteSafetyResult(
  target: ConnectorTarget,
  spec: Record<string, unknown>,
  partial: boolean,
): FromConnectorResult | undefined {
  if (target !== "standalone") return undefined;
  const unstated = missingWriteSafety(spec);
  if (unstated.length === 0) return undefined;
  const blocker: Blocker = {
    kind: STANDALONE_WRITE_SAFETY,
    detail:
      "a standalone package does not emit its write-safety fields, so they cannot be read " +
      `back. State each in the spec by hand: ${unstated.join("; ")}.`,
    line: 0,
  };
  if (!partial) return { ok: false, blockers: [blocker] };
  return partialResult(target, [blocker], withWriteSafetyPlaceholders(spec), [
    'a standalone package does not emit its write-safety fields, so each is a "TODO:" ' +
      `placeholder parseSpec refuses until you replace it: ${unstated.join("; ")}. Delete ` +
      '"preState" from a tool you mark recoverable.',
  ]);
}

/** Read, derive, then refuse what the generator cannot regenerate, each phase in turn. */
export async function deriveFromDirectory(
  dir: string,
  options: { partial?: boolean } = {},
): Promise<FromConnectorResult> {
  const partial = options.partial === true;
  const sources = await readConnectorSources(dir);
  if (!sources.ok) return { ok: false, blockers: sources.blockers };
  const { target } = sources;
  // A failure: refused outright, or under `--partial` the marker-keyed draft.
  const blocked = (blockers: readonly Blocker[]): FromConnectorResult =>
    partial ? partialResult(target, blockers) : { ok: false, blockers };

  const derivation = deriveSpec(sources.files);
  if (!derivation.ok) return blocked(derivation.blockers);

  const writeSafety = standaloneWriteSafetyResult(target, derivation.spec, partial);
  if (writeSafety !== undefined) return writeSafety;

  const rejection = rejectedByValidate(derivation.spec);
  if (rejection !== undefined) return blocked([rejection]);

  // Task 5 attaches the ambiguity as a SIBLING on Derivation, never inside `spec` — so there is
  // nothing to strip. That placement is forced, not stylistic: ConnectorSpecSchema is a
  // z.strictObject, and test/derive/round-trip.test.ts calls
  // parseSpec(derivation.spec) unconditionally, so a key nested inside `spec` would throw on
  // every ambiguous derivation. It is absent entirely when there is no ambiguity.
  const ambiguous = derivation.$effectAmbiguity ?? [];
  const unconfirmed = derivation.$titleUnconfirmed;
  return {
    ok: true,
    spec: derivation.spec,
    target,
    notes: [
      ...ambiguous.map(ambiguityNote),
      ...(unconfirmed === undefined ? [] : [titleNote(unconfirmed)]),
    ],
  };
}

/**
 * `blocked` is a RESULT, not an error. The user learns which construct stopped the read, in the
 * same vocabulary the since-retired `reach --verbose` printed — which is also the report that says
 * which recognizer to write next.
 */
export function renderBlockers(dir: string, blockers: readonly Blocker[]): string {
  const lines = blockers.map((b) => {
    // `file` is omitted for src/server.ts, which is where every blocker came from until the
    // deriver learned to read a second file — so the un-prefixed form stays byte-identical and
    // only a foreign blocker gains a qualifier.
    const at = b.file === undefined ? `line ${String(b.line)}` : `${b.file} line ${String(b.line)}`;
    const where = b.line > 0 ? `  (${at})` : "";
    // The detail is what makes a blocker actionable — the source the construct was read from, or
    // the fields a rejected spec lacks — so it is printed under its label, indented to stay
    // visibly part of it.
    const detail = b.detail
      .split("\n")
      .map((line) => `      ${line}`)
      .join("\n");
    return `  ${b.kind}${where}\n${detail}`;
  });
  return (
    `cannot read ${dir} into a spec. What stopped it:\n\n` +
    `${lines.join("\n")}\n\n` +
    "Each label names what stopped the read, most often a construct this generator's spec\n" +
    "language does not model. See docs/ROADMAP.md's Known limitations for the ones that are\n" +
    "permanent."
  );
}
