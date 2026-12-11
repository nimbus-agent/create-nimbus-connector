#!/usr/bin/env bun
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { type CliOptions, parseCliArgs } from "./cli-args.ts";
import {
  DRAFT_SPEC_NOTE,
  operationListing,
  readDocumentFile,
  renderOpenapiRefusals,
  selectOperations,
  WRITE_PLACEHOLDER_NOTE,
} from "./cli-openapi.ts";
import {
  assertOutDirReplaceable,
  buildOutput,
  dryRunLines,
  type GenerationPlan,
  holdsFiles,
  parseSpecFile,
  planRootEdit,
  rangesNote,
  readRootPackage,
  renderRootSteps,
  resolveOutDir,
  resolveWiringDir,
  USAGE,
  unformattedNote,
  unregisteredSteps,
  type WiringOutput,
  wiringWrittenLines,
} from "./cli-plan.ts";
import { formatterAvailable, formatterUnavailableReason, initFormatter } from "./format.ts";
// Statically imported, unlike src/derive/, which is behind a dynamic import because it needs the
// optional @babel/parser. This reader's only dependency is zod, already in the graph via spec.ts.
import type { LoadedDocument } from "./openapi/document.ts";
import type { Refusal } from "./openapi/operation.ts";
import { assembleSpec } from "./openapi/spec.ts";
import { promptForSpec } from "./prompts.ts";
import { type DependencyRanges, findServersRoot, readDependencyRanges } from "./servers-root.ts";
import type { ConnectorSpec } from "./spec.ts";
import type { GeneratedFile } from "./types.ts";

// The decisions moved to src/cli-plan.ts so the coverage floor grades them; these names stay
// importable from here for the tests and harnesses that always imported them from this file.
export { assertNimbusRoot, assertWiringTargetsAbsent, renderTree, USAGE } from "./cli-plan.ts";

/**
 * Exported for scripts/acceptance.ts (Task 18) — must stay side-effect-free besides disk I/O.
 *
 * One file at a time, never Promise.all. A failed write stops the loop before the next file is
 * started, so a run that fails leaves every file before it whole and none after it begun.
 * Promise.all would leave the other writes in flight after the first rejection, and main()'s
 * `process.exit(1)` does not wait for them: it can end the process part-way through a file — one
 * that may sit in someone else's checkout, under --gateway-wiring.
 */
export async function writeFiles(files: readonly GeneratedFile[], outDir: string): Promise<void> {
  for (const f of files) {
    const target = join(outDir, ...f.path);
    await mkdir(dirname(target), { recursive: true }); // NOSONAR S9382: fail-fast — nothing after a failed write may start
    await writeFile(target, f.content, "utf8"); // NOSONAR S9382: fail-fast — process.exit(1) must not cut a write short
  }
}

/**
 * --help and --version. Handled before parseCliArgs, deliberately: both must work on their
 * own, and must not be refused by a flag-combination rule they have nothing to do with.
 *
 * Returns true when printing one of them WAS the whole job, so main can stop.
 */
async function handleInfoFlags(argv: readonly string[]): Promise<boolean> {
  if (argv.includes("--help") || argv.includes("-h")) {
    console.log(USAGE);
    return true;
  }
  if (argv.includes("--version") || argv.includes("-v")) {
    const pkg = await Bun.file(join(import.meta.dir, "..", "package.json")).json();
    console.log(pkg.version);
    return true;
  }
  return false;
}

/** Tell the user how to format by hand, but only when we could not do it for them. */
function warnIfUnformatted(outDir: string): void {
  if (formatterAvailable()) return;
  console.error(unformattedNote(outDir, formatterUnavailableReason()));
}

/** `--from-openapi <doc> --list-operations`: the listing, on the two streams it is split across. */
function listDocumentOperations(loaded: LoadedDocument, docPath: string): void {
  const { stdout, stderr } = operationListing(loaded, docPath);
  for (const line of stdout) console.log(line);
  for (const line of stderr) console.error(line);
}

/**
 * `--from-openapi <doc> --op <id>…`: the document and a selection of its operations as a spec.
 *
 * **The spec goes to stdout and everything else to stderr**, which is the reason this prints
 * rather than writing a file: `--from-openapi doc.yaml --op listWidgets > widgets.spec.json`
 * leaves a file that `--spec` reads directly, while the notes — each a to-do note recording
 * something the document could not state, or something the spec language could not carry
 * unchanged — stay on the terminal where the author will see them. A written file would have to
 * choose between putting the notes in it (and breaking the JSON) and dropping them (and losing
 * the record of what was assumed).
 */
function assembleDocumentSpec(loaded: LoadedDocument, docPath: string, ids: readonly string[]) {
  const selected = selectOperations(loaded.doc, ids);
  if (!selected.ok) return refuseDocument(docPath, selected.refusals);

  const assembled = assembleSpec(loaded.doc, selected.ops);
  if (!assembled.ok) return refuseDocument(docPath, assembled.refusals);

  console.log(JSON.stringify(assembled.spec, null, 2));
  console.error(
    `note: assembled ${selected.ops.length} operation(s) from ${loaded.source} ${docPath}`,
  );
  for (const note of assembled.notes) console.error(`note: ${note}`);
  // Not a note per placeholder: src/openapi/spec.ts marks every one of them in the spec itself,
  // so the printed file is the list. This says the file is a draft, which the file cannot.
  //
  // "style" and "syncInterval" are named separately rather than folded into the sentence: they
  // are placeholders too, but an enum and a positive integer cannot hold a to-do marker, so a
  // note claiming every placeholder is marked would be false for exactly those two.
  console.error(DRAFT_SPEC_NOTE);
  // Separate from the sentence above because these ARE marked, but marked to FAIL: a write
  // operation carries "mutates", "recoverable", "scopeTarget" and "preState" placeholders (and the
  // spec a "writeScope"), none of which parses. The spec cannot be generated until they are
  // replaced, which is the property that stops a placeholder shipping.
  console.error(WRITE_PLACEHOLDER_NOTE);
}

/** Printed, not thrown, so the report keeps its shape; the throw is only how main exits 1. */
function refuseDocument(docPath: string, refusals: readonly Refusal[]): never {
  console.error(renderOpenapiRefusals(docPath, refusals));
  throw new Error(`--from-openapi: ${docPath} could not be read into a spec.`);
}

/**
 * `--from-connector <dir>`: the connector as a spec on stdout, or its blockers on stderr.
 *
 * Its own function for the reason `assembleDocumentSpec` and `listDocumentOperations` are: main()
 * is the dispatch between the commands, and a command's body inside the dispatch hides which of
 * the two it is.
 */
async function printDerivedSpec(dir: string, partial: boolean): Promise<void> {
  // Lazy: a static import would pull @babel/parser into the module graph for every command,
  // so a consumer without the optionalDependency could not even run --dry-run. Task 3's
  // step 6 is the check that this stays true.
  const { initParser, parserAvailable, parserUnavailableReason } = await import("./derive/ast.ts");
  const { deriveFromDirectory, renderBlockers } = await import("./derive/from-connector.ts");
  await initParser();
  if (!parserAvailable())
    throw new Error(parserUnavailableReason() ?? "the parser is unavailable.");

  const result = await deriveFromDirectory(dir, { partial });
  if (!result.ok) {
    // Printed, not thrown. `blocked` is a RESULT — the top-level catcher formats a thrown
    // Error as one prefixed line, which would mangle a multi-line report and repeat the
    // program name. The throw below is only how this process exits non-zero.
    console.error(renderBlockers(dir, result.blockers));
    throw new Error(`--from-connector: ${dir} could not be read into a spec.`);
  }
  console.log(JSON.stringify(result.spec, null, 2));
  for (const note of result.notes) console.error(`note: ${note}`);
  if (result.target === "standalone") {
    console.error("note: read from a standalone package — generate with --standalone.");
  }
}

export async function main(argv: readonly string[]): Promise<void> {
  if (await handleInfoFlags(argv)) return;

  const opts = parseCliArgs(argv);

  if (opts.fromOpenapi !== undefined) {
    // One read for both commands. assertFlagCombination has already established that exactly one
    // of them was asked for, so this is a choice between two, not a fallthrough.
    const loaded = await readDocumentFile(opts.fromOpenapi);
    if (opts.listOperations) listDocumentOperations(loaded, opts.fromOpenapi);
    else assembleDocumentSpec(loaded, opts.fromOpenapi, opts.ops);
    return;
  }

  if (opts.fromConnector !== undefined) {
    await printDerivedSpec(opts.fromConnector, opts.partial);
    return;
  }

  await generatePackage(opts);
}

/** The default command: a spec (from `--spec` or the prompts) generated, previewed or written. */
async function generatePackage(opts: CliOptions): Promise<void> {
  const spec =
    opts.specPath !== undefined ? await parseSpecFile(opts.specPath) : promptForSpec(opts.name);
  const plan = planGeneration(opts, spec);

  await initFormatter();
  warnIfUnformatted(plan.outDir);

  const { files, wiring } = buildOutput(opts, spec, plan);
  if (opts.dryRun) printDryRun(opts, spec, plan, files, wiring);
  else await writeOutput(opts, spec, plan, files, wiring);
}

/**
 * Locate the output and read the checkout it lands in, refusing what cannot be written before any
 * generation work.
 */
function planGeneration(opts: CliOptions, spec: ConnectorSpec): GenerationPlan {
  // The servers target writes into a nimbus-mcp-servers checkout: found from --out-dir when given
  // (so --out-dir <root>/connectors/<name> still registers the export), otherwise from cwd.
  const root = opts.standalone ? undefined : findServersRoot(opts.outDir ?? process.cwd());
  const outDir = resolveOutDir(opts, spec.name, root);
  if (!opts.standalone) assertOutDirReplaceable(outDir, opts.force);
  // Read before anything is written: after writeFiles every target directory holds files.
  const dirExisted = !opts.standalone && holdsFiles(outDir);
  const checkout = root === undefined ? undefined : { root, pkgText: readRootPackage(root) };
  const ranges: DependencyRanges | undefined =
    root === undefined ? undefined : readDependencyRanges(root);
  if (root !== undefined && ranges === undefined) console.log(rangesNote(root));
  const { edit: rootEdit, note } = planRootEdit(opts, spec.name, checkout, outDir);
  if (note !== undefined) console.log(note);
  // Opt-in only: undefined unless --gateway-wiring was passed, so normal generation is
  // entirely unaffected — no new console output, no new disk writes, no new failure mode.
  // Resolved here rather than beside the files below so that a --gateway-wiring pointed at
  // the wrong directory still fails before any generation work, exactly as it used to.
  const wiringDir = resolveWiringDir(opts.gatewayWiring);
  return { root, outDir, dirExisted, ranges, rootEdit, wiringDir };
}

/** --dry-run: report what a real run would write and print, writing nothing. */
function printDryRun(
  opts: CliOptions,
  spec: ConnectorSpec,
  plan: GenerationPlan,
  files: readonly GeneratedFile[],
  wiring: WiringOutput | undefined,
): void {
  for (const line of dryRunLines(opts, spec, plan, files, wiring)) console.log(line);
}

/** A real run: the package, then the root export, then the wiring, each reported as written. */
async function writeOutput(
  opts: CliOptions,
  spec: ConnectorSpec,
  plan: GenerationPlan,
  files: readonly GeneratedFile[],
  wiring: WiringOutput | undefined,
): Promise<void> {
  const { outDir, dirExisted, rootEdit } = plan;
  await writeFiles(files, outDir);
  console.log(`Created ${outDir}/ (${files.length} files)`);
  // Last on purpose: every check that can fail (read, parse, duplicate key, entry shape) already
  // ran in planRootEdit, so a refused run has written nothing, and a failed write here leaves the
  // connector directory complete rather than a registered export pointing at nothing.
  if (rootEdit !== undefined) {
    await writeFile(rootEdit.pkgPath, rootEdit.text, "utf8");
    console.log(`Registered ${rootEdit.line} in ${rootEdit.pkgPath}`);
    console.log(
      renderRootSteps(spec, rootEdit.root, { replacing: dirExisted || rootEdit.replaced }),
    );
  } else {
    const steps = unregisteredSteps(opts, spec, plan);
    if (steps !== undefined) console.log(steps);
  }

  if (wiring !== undefined) {
    await writeFiles(wiring.files, wiring.dir);
    for (const line of wiringWrittenLines(spec, wiring)) console.log(line);
  }
}

// Guarded so Task 18's scripts/acceptance.ts can import writeFiles without side effects.
// main() itself keeps throwing (stays testable); only this top-level guard turns a thrown
// Error into a clean single-line stderr message instead of an uncaught stack trace.
if (import.meta.main) {
  try {
    await main(process.argv.slice(2));
  } catch (err) {
    console.error(`create-nimbus-connector: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
