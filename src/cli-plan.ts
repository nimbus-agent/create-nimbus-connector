/**
 * What the CLI decides before and after it touches the disk: where a run writes, what it refuses,
 * what it reports and in what words.
 *
 * Split out of src/cli.ts for the reason src/cli-args.ts was. src/cli.ts is excluded from the
 * coverage metric because `main()` is driven through the real binary in a subprocess, which Bun
 * does not instrument (bunfig.toml has the reasoning). None of this needs a subprocess: each
 * function takes its inputs, reads at most a directory a test can build, and returns text or
 * throws. What stays in src/cli.ts is the dispatch, the writes and the `console` calls — and every
 * line printed there is a line returned from here, unchanged.
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import type { CliOptions } from "./cli-args.ts";
import { generate } from "./emit/index.ts";
import { emitWiring, renderWiringInstructions } from "./emit/wiring.ts";
import { formatAll } from "./format.ts";
import {
  biomeFormatTs,
  genericNextSteps,
  type PlanOptions,
  planNextSteps,
  renderNextSteps,
} from "./next-steps.ts";
import {
  addExportEntry,
  type DependencyRanges,
  NIMBUS_GATEWAY_MARKER,
  NIMBUS_GATEWAY_PACKAGE,
  samePath,
} from "./servers-root.ts";
import { type ConnectorSpec, parseSpec } from "./spec.ts";
import { displayPath, type GeneratedFile } from "./types.ts";

export function renderTree(files: readonly GeneratedFile[]): string {
  return files
    .map((f) => `  ${displayPath(f.path).padEnd(28)} ${Buffer.byteLength(f.content)} bytes`)
    .join("\n");
}

/**
 * Fix round 1, CRITICAL 2: writeFiles() overwrites unconditionally, and re-running
 * --gateway-wiring reused it — silently reverting a hand-filled mapping back to a throwing
 * stub, or worse, destroying a real hand-authored connector: Nimbus already ships
 * newrelic-sync.ts and datadog-sync.ts, with a completely different shape, so
 * --gateway-wiring on a connector named "newrelic" would have overwritten one. That is
 * exactly the "silent bad patch to a file this project does not own" risk that is this
 * feature's own reason for refusing to edit the registration files — writeFiles() must not
 * reintroduce it for the two files it DOES write. Checked, not caught: existsSync is
 * synchronous, so this runs to completion (and can throw) before any write begins.
 */
export function assertWiringTargetsAbsent(
  dir: string,
  files: readonly GeneratedFile[],
  force: boolean,
): void {
  if (force) return;
  for (const f of files) {
    const target = join(dir, ...f.path);
    if (existsSync(target)) {
      throw new Error(
        `${target} already exists. --gateway-wiring refuses to overwrite a file it did not ` +
          "create — it may be a hand-authored real connector, or Gateway wiring already " +
          "filled in. Pass --force to overwrite it anyway, or remove --gateway-wiring to skip " +
          "this output.",
      );
    }
  }
}

/**
 * --gateway-wiring's argument is a path into someone else's repository, and nothing checked
 * it was that repository. A typo, or the wrong checkout, silently scaffolded
 * `packages/gateway/src/connectors/` inside whatever directory was named — creating a
 * plausible-looking tree in the wrong place and reporting success.
 *
 * This is the same rule the feature already applies to individual files (it refuses to
 * overwrite one it did not create), extended to the destination itself. NIMBUS_GATEWAY_MARKER is
 * the same path `wiring:conformance` uses to decide what counts as a Nimbus checkout, so the two
 * agree on the question by construction.
 */
export function assertNimbusRoot(root: string): string {
  if (
    existsSync(join(root, NIMBUS_GATEWAY_MARKER)) &&
    existsSync(join(root, NIMBUS_GATEWAY_PACKAGE))
  ) {
    return root;
  }
  throw new Error(
    `--gateway-wiring: ${root} does not look like a Nimbus checkout (expected ` +
      `${NIMBUS_GATEWAY_MARKER} and ${NIMBUS_GATEWAY_PACKAGE} inside it). Wiring files are ` +
      `written into <root>/packages/gateway/src/connectors/, so pointing this at the wrong ` +
      `directory would scaffold a Gateway tree where none belongs. Pass the root of your ` +
      `Nimbus checkout.`,
  );
}

/**
 * Usage text. Every flag here is one this CLI actually parses — parseFlags is the source of
 * truth, and test/cli.test.ts asserts the two agree, so a flag added without a line here is
 * a failing test rather than an undocumented feature.
 */
export const USAGE = `create-nimbus-connector — scaffold a Nimbus MCP connector package

Usage:
  bunx create-nimbus-connector <name>              interactive, nimbus-mcp-servers target
  bunx create-nimbus-connector --spec <file>       from a connector spec JSON

Flags:
  --spec <file>            read the connector spec from <file> instead of prompting
  --out-dir <dir>          where to write (default: <name>/ standalone, otherwise
                           connectors/<name>/ in the nimbus-mcp-servers checkout
                           found from the current directory, or under it if none)
  --standalone             emit a self-contained package importing @nimbus-dev/sdk
  --license <id>           SPDX licence for --standalone output (default: UNLICENSED)
  --gateway-wiring <root>  also emit Nimbus Gateway sync/mapping skeletons (servers target only)
  --force                  allow overwriting: a non-empty connector directory (servers
                           target, with or without a checkout), an existing root
                           package.json export, and --gateway-wiring target files
  --from-connector <dir>   read an existing connector directory and print its spec
  --partial                with --from-connector, emit a DRAFT spec instead of a blocker report
  --from-openapi <doc>     read an OpenAPI 3 document (JSON or YAML) and print a spec
  --list-operations        with --from-openapi, print each operationId, method and path
  --op <operationId>       with --from-openapi, select an operation to become a tool;
                           repeatable, and one is required (the tool set is yours to choose)
  --dry-run                print what would be written, write nothing
  --version                print the version
  --help                   show this message

Path templates interpolate \${arg.NAME} and \${env.NAME}, with an optional
|raw, |enc, |num or |bool mode. OpenAPI's {id} and Express's /:id are rejected
rather than emitted literally.`;

/**
 * Reads the spec file, turning the two failure modes a user actually hits into messages
 * that name the flag and the file. Before this, a missing file surfaced Node's raw
 * `ENOENT: no such file or directory, open 'nope.json'` and malformed JSON surfaced
 * `JSON Parse error: Expected '}'` with no indication of WHICH file was being parsed.
 */
export async function readSpecFile(specPath: string): Promise<unknown> {
  let text: string;
  try {
    text = await Bun.file(specPath).text();
  } catch {
    throw new Error(`--spec: cannot read ${specPath}. Check the path exists and is readable.`);
  }
  try {
    return JSON.parse(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`--spec: ${specPath} is not valid JSON (${detail}).`);
  }
}

/**
 * `parseSpec` for a spec FILE, with one sentence about the published JSON Schema appended when
 * it refuses.
 *
 * The schema is generated from `ConnectorSpecSchema` and cannot carry its refinements — JSON
 * Schema has no way to express them — so a spec an editor calls valid can still be refused here.
 * That limit is stated in the schema document's own `description`, in docs/SPEC-RULES.md's
 * *Editor support* section (README.md's until the spec prose moved out of it) and in ROADMAP-LIMITATIONS, and
 * all three require the reader to already be looking. This is where they are not: they are looking
 * at a CLI that just refused a file their editor called clean, and nothing in `parseSpec`'s message
 * mentions a schema at all.
 *
 * Appended HERE rather than inside `parseSpec`, on purpose. That message is one line per issue
 * and `test/spec.test.ts` asserts the exact line count, so a sentence added there would either
 * break the test or be excused by widening it. It also does not belong there: `parseSpec` is
 * called by `--from-connector`, `--from-openapi` and the interactive prompts, none of which
 * involve a file a user hand-edited against the schema.
 */
export async function parseSpecFile(specPath: string): Promise<ConnectorSpec> {
  const input = await readSpecFile(specPath);
  try {
    return parseSpec(input);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(
      `${message}\n\nThe published JSON Schema checks STRUCTURE only — the cross-field rules, ` +
        "reserved identifiers and style requirements above are refinements it cannot express, " +
        "so an editor can call this file valid while this command refuses it. See " +
        '"Editor support: the published JSON Schema, and what it cannot check" in ' +
        "docs/SPEC-RULES.md.",
    );
  }
}

/** Where to write, when --out-dir did not say. */
export function resolveOutDir(opts: CliOptions, name: string, root: string | undefined): string {
  if (opts.outDir !== undefined) return opts.outDir;
  if (opts.standalone) return name;
  return root === undefined ? join("connectors", name) : join(root, "connectors", name);
}

/** What registering the connector in a nimbus-mcp-servers root package.json comes to. */
export type RootEdit = {
  readonly root: string;
  readonly pkgPath: string;
  readonly text: string;
  readonly line: string;
  /** The `exports` key already existed and was replaced (only possible with --force). */
  readonly replaced: boolean;
};

/**
 * The target-side edits `bun run check` needs beside the new connector, computed from the spec and
 * the checkout's own files (src/next-steps.ts). Printed, never made: each file exists to fail when
 * the connector set changes unnoticed, and a generator that edited them would defeat that.
 */
export function renderRootSteps(spec: ConnectorSpec, root: string, options: PlanOptions): string {
  const read = (rel: string): string | undefined => {
    try {
      return readFileSync(join(root, ...rel.split("/")), "utf8");
    } catch {
      return undefined;
    }
  };
  return renderNextSteps(planNextSteps(spec, read, biomeFormatTs, options));
}

/**
 * The steps for a checkout that was found while `--out-dir` is somewhere other than
 * `<root>/connectors/<name>`, where the export is not registered. A directory directly under
 * `<root>/connectors/` is still a connector of that checkout — its count moves — so it gets the
 * exact steps, with the import pointed at the directory it is really in. Anywhere else the
 * connector is not in the checkout yet, so the steps are the generic ones to make once it is.
 */
export function renderMisplacedSteps(
  spec: ConnectorSpec,
  root: string,
  outDir: string,
  replacing: boolean,
): string {
  const dir = basename(resolve(outDir));
  if (samePath(dirname(resolve(outDir)), join(root, "connectors"))) {
    return [
      `Register "./${dir}": "./connectors/${dir}/src/server.ts" in the root package.json exports ` +
        "by hand.",
      renderRootSteps(spec, root, { replacing, dir }),
    ].join("\n");
  }
  return [
    `Once it is in ${join(root, "connectors")}, register it in the root package.json exports and ` +
      "make these edits in the checkout:",
    ...genericNextSteps(spec, biomeFormatTs).map((l) => `  - ${l}`),
  ].join("\n");
}

/** The root package.json, or a clear refusal: it is read first so this error outranks any note. */
export function readRootPackage(root: string): string {
  const pkgPath = join(root, "package.json");
  try {
    return readFileSync(pkgPath, "utf8");
  } catch (err) {
    throw new Error(
      `${pkgPath} could not be read (${err instanceof Error ? err.message : String(err)}), so ` +
        "the connector cannot be registered in it. Nothing was written.",
    );
  }
}

/**
 * A servers-target connector directory that already holds files is somebody's connector: refuse
 * before any write unless --force. An empty one is fine. Standalone behaviour is unchanged.
 */
export function assertOutDirReplaceable(outDir: string, force: boolean): void {
  if (!existsSync(outDir)) return;
  if (!statSync(outDir).isDirectory()) {
    throw new Error(`${outDir} exists and is not a directory. Nothing was written.`);
  }
  if (force || readdirSync(outDir).length === 0) return;
  throw new Error(
    `${outDir} already exists and is not empty, so generating into it would overwrite files. ` +
      "Pass --force to overwrite it anyway. Nothing was written.",
  );
}

/** Whether `outDir` already holds a connector: a non-empty directory, as assertOutDirReplaceable. */
export function holdsFiles(outDir: string): boolean {
  return existsSync(outDir) && statSync(outDir).isDirectory() && readdirSync(outDir).length > 0;
}

/** Said once, when a servers-target run found no checkout to read or edit. */
export function noRootNote(spec: ConnectorSpec): string {
  return [
    "note: no nimbus-mcp-servers checkout found (a directory with shared/connector-server.ts " +
      "and connectors/ above here): root edits skipped, default dependency ranges used. Register " +
      "the connector in the root package.json exports, then make these edits in the checkout:",
    ...genericNextSteps(spec, biomeFormatTs).map((l) => `  - ${l}`),
  ].join("\n");
}

/**
 * The --gateway-wiring output, or undefined when the flag was not passed.
 *
 * Directory and files travel together in one optional object because they are one decision:
 * previously they were two `undefined`-able locals that were always both set or both unset,
 * and all three use sites had to re-assert that with `a !== undefined && b !== undefined`
 * purely to convince the type checker of something the code already guaranteed.
 */
export type WiringOutput = { readonly dir: string; readonly files: readonly GeneratedFile[] };

/** Where a run writes and what it found there, all settled before anything is generated. */
export type GenerationPlan = {
  readonly root: string | undefined;
  readonly outDir: string;
  readonly dirExisted: boolean;
  readonly ranges: DependencyRanges | undefined;
  readonly rootEdit: RootEdit | undefined;
  readonly wiringDir: string | undefined;
};

/** Said when a checkout was found but its package.json does not declare the three ranges. */
export function rangesNote(root: string): string {
  return (
    `note: ${join(root, "package.json")} does not declare all of @modelcontextprotocol/sdk, ` +
    "@nimbus-dev/sdk and zod under dependencies (or could not be parsed), so the pinned " +
    "default ranges are used and may not match the root's lockfile."
  );
}

/**
 * The root package.json edit for a servers-target run, computed before anything is written so a
 * key that already exists (without --force) fails the whole run rather than half of it. `edit` is
 * undefined when there is no root, or the connector is not going to `<root>/connectors/<name>`,
 * where the export path would not point at it; in the second case `note` says why, for the caller
 * to print at the point this used to print it.
 */
export function planRootEdit(
  opts: CliOptions,
  name: string,
  checkout: { readonly root: string; readonly pkgText: string } | undefined,
  outDir: string,
): { readonly edit: RootEdit | undefined; readonly note?: string } {
  if (checkout === undefined) return { edit: undefined };
  const { root, pkgText: rootPkgText } = checkout;
  if (!samePath(outDir, join(root, "connectors", name))) {
    return {
      edit: undefined,
      note:
        `note: ${outDir} is not ${join(root, "connectors", name)}, so the export in ` +
        `${join(root, "package.json")} was not registered.`,
    };
  }
  const pkgPath = join(root, "package.json");
  const edit = addExportEntry(rootPkgText, name, opts.force);
  return {
    edit: {
      root,
      pkgPath,
      text: edit.text,
      line: `"./${name}": "./connectors/${name}/src/server.ts"`,
      replaced: edit.replaced,
    },
  };
}

/** The wiring directory under a Nimbus checkout, or undefined when --gateway-wiring was not passed. */
export function resolveWiringDir(gatewayWiring: string | undefined): string | undefined {
  return gatewayWiring === undefined
    ? undefined
    : join(assertNimbusRoot(gatewayWiring), "packages", "gateway", "src", "connectors");
}

/** Tell the user how to format by hand — the text of the note, for when we could not do it for them. */
export function unformattedNote(outDir: string, reason: string | undefined): string {
  return (
    `note: ${reason ?? "the formatter is unavailable."}\n` +
    "      to format the output afterwards:\n\n" +
    `        cd ${outDir} && bunx @biomejs/biome format --write .\n`
  );
}

/** The package's files and, with --gateway-wiring, the wiring's — both computed, neither written. */
export function buildOutput(
  opts: CliOptions,
  spec: ConnectorSpec,
  plan: GenerationPlan,
): { files: GeneratedFile[]; wiring: WiringOutput | undefined } {
  const { ranges, wiringDir } = plan;
  // generate() and formatAll() are synchronous — do not await them.
  // exactOptionalPropertyTypes: spread rather than pass `license: undefined`, which would
  // trip generate()'s servers-target guard on `!== undefined`.
  const files = formatAll(
    generate(spec, {
      target: opts.standalone ? "standalone" : "servers",
      ...(opts.license === undefined ? {} : { license: opts.license }),
      ...(ranges === undefined ? {} : { ranges }),
    }),
  );
  // emitWiring() throws when the spec has no tool named "*_list". Computed alongside the
  // main package, before either is written, so a spec that cannot be wired fails loudly
  // rather than leaving the connector package written and its wiring silently skipped.
  const wiring: WiringOutput | undefined =
    wiringDir === undefined ? undefined : { dir: wiringDir, files: formatAll(emitWiring(spec)) };
  // Checked before dry-run too, so a preview accurately reports what a real run would do.
  if (wiring !== undefined) assertWiringTargetsAbsent(wiring.dir, wiring.files, opts.force);
  return { files, wiring };
}

/** --dry-run: every line a preview prints, in order, one `console.log` argument each. */
export function dryRunLines(
  opts: CliOptions,
  spec: ConnectorSpec,
  plan: GenerationPlan,
  files: readonly GeneratedFile[],
  wiring: WiringOutput | undefined,
): string[] {
  const { root, outDir, dirExisted, rootEdit } = plan;
  const lines = [`Would write ${files.length} files to ${outDir}/\n`, renderTree(files)];
  if (rootEdit !== undefined) {
    lines.push(
      `\nWould add ${rootEdit.line} to ${rootEdit.pkgPath}`,
      renderRootSteps(spec, rootEdit.root, { replacing: dirExisted || rootEdit.replaced }),
    );
  } else if (!opts.standalone && root !== undefined) {
    lines.push(`\n${renderMisplacedSteps(spec, root, outDir, dirExisted)}`);
  }
  if (!opts.standalone && root === undefined) lines.push(`\n${noRootNote(spec)}`);
  if (wiring !== undefined) {
    lines.push(
      `\nWould write ${wiring.files.length} Gateway wiring file(s) to ${wiring.dir}/\n`,
      renderTree(wiring.files),
      `\n${renderWiringInstructions(spec)}`,
    );
  }
  return lines;
}

/**
 * What a real run prints about the root package.json when it did NOT register an export: the
 * no-checkout note or the misplaced-connector steps. Undefined for a standalone run, which prints
 * nothing here.
 */
export function unregisteredSteps(
  opts: CliOptions,
  spec: ConnectorSpec,
  plan: GenerationPlan,
): string | undefined {
  const { root, outDir, dirExisted } = plan;
  if (opts.standalone) return undefined;
  if (root === undefined) return noRootNote(spec);
  return renderMisplacedSteps(spec, root, outDir, dirExisted);
}

/** What a real run prints once the wiring files are written. */
export function wiringWrittenLines(spec: ConnectorSpec, wiring: WiringOutput): string[] {
  return [
    `\nWrote Gateway wiring for ${spec.name} to ${wiring.dir}/`,
    `\n${renderWiringInstructions(spec)}`,
  ];
}
