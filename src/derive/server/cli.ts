import type { AstNode } from "../ast.ts";
import type { ClaimSet } from "../claims.ts";
import {
  arrayElements,
  arrayElementsWithSpreads,
  arrowFn,
  awaited,
  bareKeyedProps,
  blockBody,
  boolLit,
  callArgs,
  calleeOf,
  callTo,
  constDecl,
  constDeclIsStringArray,
  expressionOf,
  functionName,
  identName,
  isIdent,
  memberName,
  memberObject,
  memberOn,
  objectExpressionProperties,
  returnArgument,
  spreadArgument,
  stringLit,
} from "../read.ts";
import type { ArgFields } from "./args.ts";
import { mergeHoistedArgs, splitHoists } from "./hoists.ts";
import { type QueryEntry, recognizeEntryLines, toQueryEntries } from "./query.ts";

/**
 * The inverse of src/emit/server/cli.ts: a `cli` connector's JSON runner and AWS env builder at
 * module scope, and each `cli` tool's handler — its argv, its flag lines and its tail.
 *
 * The names are restated rather than imported from the emitter, as everywhere in this deriver;
 * the round trip holds the two equal.
 */

export const CLI_JSON_KIT = "../../../shared/cli-json-kit.ts";
export const NIMBUS_SPAWN = "../../../shared/nimbus-spawn.ts";
export const RUN_CLI_JSON = "../../../shared/run-cli-json.ts";

const AWS_CLI_ENV = "awsCliEnv";
const ARGV = "args";
const PARAM = "p";

export type CliEnv = "process" | "aws" | "gcloud";

/** The argv around a tool's own words, as `argvAround` writes it. */
export type CliArgv = {
  readonly command: string[];
  readonly suffix: string[];
  readonly projectArgs?: "gcloud";
};

export type CliRunner = CliArgv & {
  readonly local: string;
  /** The runner's `label` — the connector's serviceLabel. */
  readonly label: string;
  readonly empty: "object" | "array";
  readonly env: CliEnv;
};

/**
 * `[<words>, ...<middle>, ...gcloudProjectArgs()?, <words>]` -> the words on each side, with the
 * middle spread pinned to `middle`. Every word is a string literal; the one optional call is the
 * only other spread `argvAround` writes.
 */
function argvAround(node: AstNode | undefined, middle: string): CliArgv | undefined {
  const elements = arrayElementsWithSpreads(node);
  if (elements === undefined) return undefined;
  const at = elements.findIndex((e) => isIdent(spreadArgument(e), middle));
  if (at === -1) return undefined;
  const words = (list: readonly AstNode[]): string[] | undefined => {
    const out: string[] = [];
    for (const e of list) {
      const w = literalWord(e);
      if (w === undefined) return undefined;
      out.push(w);
    }
    return out;
  };
  const command = words(elements.slice(0, at));
  let rest = elements.slice(at + 1);
  const project = callTo(spreadArgument(rest[0]), "gcloudProjectArgs", 0) !== undefined;
  if (project) rest = rest.slice(1);
  const suffix = words(rest);
  if (command === undefined || command.length === 0 || suffix === undefined) return undefined;
  return { command, suffix, ...(project ? { projectArgs: "gcloud" as const } : {}) };
}

/**
 * A string literal argv word — refused when it contains `${`, which no literal word of a spec can:
 * `checkCommand` and `CliSchema` refuse it, and a whole `${arg.X}` literal would read back as a
 * REFERENCE, which re-emits as the arg's value instead of the text. Exported for consent.ts's
 * before-state reader, which holds its words to the same rule.
 */
export function literalWord(node: AstNode | undefined): string | undefined {
  const word = stringLit(node);
  return word === undefined || word.includes("${") ? undefined : word;
}

/** Whether two argv shapes are the same — a write's against the runner's, or two writes'. */
export function sameArgv(a: CliArgv, b: CliArgv): boolean {
  const eq = (x: readonly string[], y: readonly string[]): boolean =>
    x.length === y.length && x.every((w, i) => w === y[i]);
  return eq(a.command, b.command) && eq(a.suffix, b.suffix) && a.projectArgs === b.projectArgs;
}

/** `{}` / `[]` — the two empty results `renderCliRunner` writes. */
function emptyResult(node: AstNode | undefined): "object" | "array" | undefined {
  if (objectExpressionProperties(node)?.length === 0) return "object";
  if (arrayElements(node)?.length === 0) return "array";
  return undefined;
}

/**
 * `const <local> = createCliJsonRunner({ argv, label, emptyResult[, env] }, nimbusSpawn);` —
 * claimed and read into the connector's `cli` fields, or undefined when the module has none.
 * Exactly those keys, in that order: anything else is a runner this emitter did not write.
 */
export function recognizeCliRunner(
  statements: readonly AstNode[],
  claims: ClaimSet,
): CliRunner | undefined {
  for (const statement of statements) {
    const decl = constDecl(statement);
    const args = callTo(decl?.init, "createCliJsonRunner", 2);
    if (decl === undefined || args === undefined) continue;
    const runner = readRunnerConfig(args, decl.name);
    if (runner === undefined) return undefined;
    claims.claim([statement], "cli-runner");
    return runner;
  }
  return undefined;
}

/** The `env:` entry of a runner config, or undefined for an expression the emitter never writes. */
function runnerEnv(envProp: { key: string; value: AstNode } | undefined): CliEnv | undefined {
  if (envProp === undefined) return "process";
  if (envProp.key !== "env") return undefined;
  if (isIdent(envProp.value, AWS_CLI_ENV)) return "aws";
  if (isIdent(envProp.value, "gcloudEnv")) return "gcloud";
  return undefined;
}

/** One `createCliJsonRunner(<config>, nimbusSpawn)` call read into a `CliRunner`, or refused. */
function readRunnerConfig(args: readonly AstNode[], local: string): CliRunner | undefined {
  if (!isIdent(args[1], "nimbusSpawn")) return undefined;
  const props = bareKeyedProps(args[0]);
  if (props === undefined || (props.length !== 3 && props.length !== 4)) return undefined;
  const [argvProp, labelProp, emptyProp, envProp] = props;
  if (argvProp?.key !== "argv" || labelProp?.key !== "label") return undefined;
  if (emptyProp?.key !== "emptyResult") return undefined;
  const arrow = arrowFn(argvProp.value);
  if (arrow === undefined || arrow.isAsync || arrow.isBlock) return undefined;
  if (arrow.params.length !== 1 || !isIdent(arrow.params[0], ARGV)) return undefined;
  const argv = argvAround(arrow.body, ARGV);
  const label = stringLit(labelProp.value);
  const empty = emptyResult(emptyProp.value);
  const env = runnerEnv(envProp);
  if (argv === undefined || label === undefined || empty === undefined) return undefined;
  if (env === undefined) return undefined;
  return { ...argv, local, label, empty, env };
}

/**
 * The AWS env builder `renderAwsEnv` writes, as text. A fixed function with no spec-supplied
 * part, so it is matched on its source, whitespace and trailing commas set aside — the two things
 * Biome decides — rather than node by node. The comparison `server/bootstrap.ts` already makes
 * for a type annotation, for the same reason: there is exactly one acceptable spelling.
 */
const AWS_CLI_ENV_SOURCE = `function awsCliEnv(): Record<string, string | undefined> {
  const env: Record<string, string | undefined> = {};
  for (const name of ["AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "AWS_DEFAULT_REGION", "AWS_PROFILE"]) {
    const value = process.env[name]?.trim();
    if (value !== undefined && value !== "") {
      env[name] = value;
    }
  }
  return env;
}`;

/**
 * `text` with the two things Biome decides taken out — layout whitespace and trailing commas —
 * and nothing else: a string literal is copied verbatim (whitespace inside `"AWS_PROFILE"` is part
 * of the value), and whitespace between two word characters is kept as one space, so `const value`
 * stays two tokens rather than reading like `constvalue`.
 */
export function normalizedSource(text: string): string {
  const word = /[A-Za-z0-9_$]/;
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i] as string;
    if (c === '"' || c === "'" || c === "`") {
      const end = quotedEnd(text, i);
      out += text.slice(i, end + 1);
      i = end + 1;
    } else if (/\s/.test(c)) {
      const next = spaceEnd(text, i);
      if (word.test(out.at(-1) ?? "") && word.test(text[next] ?? "")) out += " ";
      i = next;
    } else if (c === "," && /^\s*[\])}]/.test(text.slice(i + 1))) {
      i++;
    } else {
      out += c;
      i++;
    }
  }
  return out;
}

/** The index of the quote closing the literal opened at `start` (the end of `text` if unclosed). */
function quotedEnd(text: string, start: number): number {
  const quote = text[start];
  let j = start + 1;
  while (j < text.length && text[j] !== quote) j += text[j] === "\\" ? 2 : 1;
  return j;
}

/** The index of the first non-whitespace character at or after `start`. */
function spaceEnd(text: string, start: number): number {
  let j = start;
  while (j < text.length && /\s/.test(text[j] as string)) j++;
  return j;
}

/** Claims `function awsCliEnv()` when it is exactly the emitted builder; reports whether it was. */
export function recognizeAwsEnv(
  statements: readonly AstNode[],
  claims: ClaimSet,
  source: string,
): boolean {
  const node = statements.find((s) => functionName(s) === AWS_CLI_ENV);
  if (node?.start == null || node.end == null) return false;
  if (
    normalizedSource(source.slice(node.start, node.end)) !== normalizedSource(AWS_CLI_ENV_SOURCE)
  ) {
    return false;
  }
  claims.claim([node], "cli-env");
  return true;
}

/**
 * One argv element back into the command language: a string literal is a word; an arg's value —
 * `<param>.<x>`, a hoisted const, or either under `String(...)` for a number — is `${arg.x}`.
 * `String(...)` is required on a number and refused on anything else, the emitter's rule.
 */
function commandElement(
  node: AstNode,
  args: Readonly<Record<string, ArgFields>>,
  param: string,
  locals: ReadonlyMap<string, { arg: string }>,
): string | undefined {
  const word = literalWord(node);
  if (word !== undefined) return word;
  const wrapped = callTo(node, "String", 1);
  const inner = wrapped === undefined ? node : wrapped[0];
  const local = identName(inner);
  const arg = local === undefined ? memberOn(inner, param) : locals.get(local)?.arg;
  if (arg === undefined || !Object.hasOwn(args, arg)) return undefined;
  // An arg with a hoist is read through it: `commandElements` (src/emit/server/cli.ts) takes the
  // hoisted name whenever there is one, so `p.<arg>` beside it is a module it did not write.
  if (local === undefined && [...locals.values()].some((l) => l.arg === arg)) return undefined;
  if ((wrapped !== undefined) !== (args[arg]!.type === "number")) return undefined;
  return `\${arg.${arg}}`;
}

function commandElements(
  node: AstNode | undefined,
  args: Readonly<Record<string, ArgFields>>,
  param: string,
  locals: ReadonlyMap<string, { arg: string }>,
): string[] | undefined {
  const elements = arrayElements(node);
  if (elements === undefined || elements.length === 0) return undefined;
  const out: string[] = [];
  for (const e of elements) {
    const word = commandElement(e, args, param, locals);
    if (word === undefined) return undefined;
    out.push(word);
  }
  return out;
}

/** `args.push` — a `cli` tool's flag sink, for the shared entry-line reader. */
function isArgvPush(callee: AstNode | undefined): boolean {
  return memberName(callee) === "push" && isIdent(memberObject(callee), ARGV);
}

/** The environment expression a write's spawn passes: `{}`, `awsCliEnv()` or `gcloudEnv()`. */
function writeEnv(node: AstNode | undefined): CliEnv | undefined {
  if (objectExpressionProperties(node)?.length === 0) return "process";
  if (callTo(node, AWS_CLI_ENV, 0) !== undefined) return "aws";
  if (callTo(node, "gcloudEnv", 0) !== undefined) return "gcloud";
  return undefined;
}

/** `return jsonResult({ ok: true });` — a `cli` write's result. */
function isOkResult(statement: AstNode | undefined): boolean {
  const call = callTo(returnArgument(statement), "jsonResult", 1);
  const props = bareKeyedProps(call?.[0]);
  return props?.length === 1 && props[0]?.key === "ok" && boolLit(props[0].value) === true;
}

/** What one `cli` handler yields: the tool's fields, and the runner or argv it ran through. */
export type CliHandler = {
  readonly command: string[];
  readonly flags?: QueryEntry[];
  readonly args: Record<string, ArgFields>;
  /** A read's runner local — held against the module's one runner by the caller. */
  readonly runner?: string;
  /** A write's full argv and environment — held against the runner's by the caller. */
  readonly write?: { readonly argv: CliArgv; readonly env: CliEnv };
};

/**
 * A `cli` tool's handler: hoists, `const args = [<command>];`, the flag lines, and the tail — a
 * read's `return jsonResult(await <runner>(args));` or a write's spawn and `{ ok: true }`.
 */
export function recognizeCliHandler(
  handler: AstNode,
  args: Record<string, ArgFields>,
  write: boolean,
): CliHandler | undefined {
  const arrow = arrowFn(handler);
  if (arrow === undefined || !arrow.isAsync || !arrow.isBlock) return undefined;
  if (arrow.params.length > 1) return undefined;
  if (arrow.params.length === 1 && !isIdent(arrow.params[0], PARAM)) return undefined;
  const statements = blockBody(arrow.body);
  if (statements === undefined) return undefined;
  const section = splitHoists(statements, PARAM);
  const tailLength = write ? 2 : 1;
  if (section.rest.length < 1 + tailLength) return undefined;

  const argvDecl = constDecl(section.rest[0]);
  if (argvDecl?.name !== ARGV || !constDeclIsStringArray(section.rest[0])) return undefined;
  const command = commandElements(argvDecl.init, args, PARAM, section.locals);
  if (command === undefined) return undefined;

  const lines = recognizeEntryLines(
    section.rest.slice(1, -tailLength),
    isArgvPush,
    section.locals,
    PARAM,
  );
  const flags = lines === undefined ? undefined : toQueryEntries(lines, args);
  if (flags === undefined) return undefined;

  const merged = mergeHoistedArgs(args, section.hoistMeta);
  if (merged === undefined) return undefined;

  // The parameter is written exactly when something reads it — `renderCliTool`'s `needsParam`.
  const reads =
    section.locals.size > 0 || flags.length > 0 || command.some((w) => w.includes("${"));
  if (reads !== (arrow.params.length === 1)) return undefined;

  const fields = { command, ...(flags.length === 0 ? {} : { flags }), args: merged };
  const tail = section.rest.slice(-tailLength);
  return write ? readWriteTail(fields, tail) : readReadTail(fields, tail[0]);
}

/** A read's tail: `return jsonResult(await <runner>(args));`. */
function readReadTail<F extends object>(fields: F, statement: AstNode | undefined) {
  const call = awaited(callTo(returnArgument(statement), "jsonResult", 1)?.[0]);
  const runnerArgs = callArgs(call);
  const runner = identName(calleeOf(call));
  if (runner === undefined || runnerArgs?.length !== 1 || !isIdent(runnerArgs[0], ARGV)) {
    return undefined;
  }
  return { ...fields, runner };
}

/** A write's tail: the `runCliOkThrowing(argv, env)` spawn and `return jsonResult({ ok: true });`. */
function readWriteTail<F extends object>(fields: F, tail: readonly (AstNode | undefined)[]) {
  const spawn = callTo(awaited(expressionOf(tail[0])), "runCliOkThrowing", 2);
  const argv = argvAround(spawn?.[0], ARGV);
  const env = writeEnv(spawn?.[1]);
  if (argv === undefined || env === undefined || !isOkResult(tail[1])) return undefined;
  return { ...fields, write: { argv, env } };
}

/** The evidence one `cli` tool carries for the connector's `cli` block (tools-hand.ts). */
type ToolCliEvidence = {
  readonly runner?: string;
  readonly write?: { readonly argv: CliArgv; readonly env: CliEnv };
  readonly guard?: "generic" | "aws" | "az";
};

/**
 * The connector's `cli` block, assembled from the runner, the AWS env builder and every `cli`
 * tool's evidence — or the refusal naming what disagrees. Each recognizer saw part of one spec
 * field, so the checks are the wrong-claim class: every part claimed, the whole not reproduced.
 *
 * A connector whose every `cli` tool is a recoverable write emits no runner, so nothing in it
 * names `cli.local` or `cli.empty`. Neither changes a byte of that connector, so the deriver writes
 * a fixed `local` and leaves `empty` at its default — the same choice `effect` attribution makes
 * for a fact the output does not carry.
 */
export function assembleCliBlock(facts: {
  readonly runner: CliRunner | undefined;
  readonly awsEnv: boolean;
  readonly evidence: readonly ToolCliEvidence[];
  readonly preStateReads: boolean;
}):
  | { readonly cli: Record<string, unknown> }
  | { readonly refused: string; readonly detail: string } {
  const { runner, awsEnv, evidence } = facts;
  const refuse = (kind: string, detail: string) => ({ refused: `cli:${kind}`, detail });

  const reads = evidence.filter((e) => e.runner !== undefined);
  if ((runner !== undefined) !== (reads.length > 0 || facts.preStateReads)) {
    return refuse(
      "runner-mismatch",
      runner === undefined
        ? "a cli tool reads through a runner this module does not declare"
        : "this module declares a cli runner no tool reads",
    );
  }
  if (runner !== undefined && reads.some((e) => e.runner !== runner.local)) {
    return refuse(
      "runner-mismatch",
      `a cli tool reads through a runner other than ${runner.local}`,
    );
  }

  const writes = evidence.flatMap((e) => (e.write === undefined ? [] : [e.write]));
  const argv: CliArgv | undefined = runner ?? writes[0]?.argv;
  const env: CliEnv | undefined = runner?.env ?? writes[0]?.env;
  if (argv === undefined || env === undefined) {
    return refuse("no-command", "no cli tool was recognized");
  }
  if (writes.some((w) => !sameArgv(w.argv, argv) || w.env !== env)) {
    return refuse("argv-mismatch", "a cli write spawns a command line the runner does not");
  }
  if (awsEnv !== (env === "aws")) {
    return refuse("env-mismatch", "the AWS env builder does not match the cli tools' environment");
  }

  const guards = new Set(evidence.flatMap((e) => (e.guard === undefined ? [] : [e.guard])));
  if (guards.size > 1) {
    return refuse("guard-mismatch", "cli tools disagree on their argument guard");
  }
  const [guard] = guards;

  return {
    cli: {
      local: runner?.local ?? "cliRunner",
      command: argv.command,
      ...(argv.suffix.length === 0 ? {} : { suffix: argv.suffix }),
      ...(runner?.empty === "array" ? { empty: "array" } : {}),
      ...(guard === undefined || guard === "generic" ? {} : { argGuard: guard }),
      ...(env === "process" ? {} : { env }),
      ...(argv.projectArgs === undefined ? {} : { projectArgs: argv.projectArgs }),
    },
  };
}
