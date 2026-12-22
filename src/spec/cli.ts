/** The `cli` tool kind: its command, flags and argument rules. */

import { z } from "zod";
import type { ArgSchema } from "./args.ts";
import { identifierField } from "./identifiers.ts";
import {
  type AddQueryIssue,
  canOmitQueryValue,
  checkQueryEntries,
  type QueryParam,
} from "./query.ts";

/**
 * One element of a `cli` tool's `command` (or a `cli` preState's): a literal argv word, or exactly
 * `${arg.X}` — the whole element, never part of one — which passes that argument as its own argv
 * word. The emitter writes a literal through `JSON.stringify` and a reference as a parameter
 * read, so neither reaches the generated source raw; the shape is held here because a partial
 * reference (`--name=${arg.x}`) would otherwise be a literal containing `${`, sent verbatim.
 */
const CLI_ARG_REF = /^\$\{arg\.([A-Za-z_$][A-Za-z0-9_$]*)\}$/;

/** The arg a command element references, or undefined for a literal word. */
export function cliArgRef(element: string): string | undefined {
  return CLI_ARG_REF.exec(element)?.[1];
}

export const CliCommandSchema = z
  .array(z.string().min(1, "a command element cannot be empty"))
  .min(1);

/** The tool fields a `cli` tool may not carry, each because it describes an HTTP request. */
const NON_CLI_TOOL_FIELDS = ["path", "query", "pathWhen", "body", "rows", "filter"] as const;

/**
 * The rules a `cli` tool is held to that a REST tool is not, and the converse: `command` and
 * `flags` belong to `cli` alone.
 */
type CliCheckedTool = {
  name: string;
  impl: string;
  method: string;
  command?: string[];
  flags?: QueryParam[];
  preState?: { path?: string; command?: string[] };
  scopeTarget?: { kind: string; arg: string };
  args: Readonly<Record<string, z.infer<typeof ArgSchema>>>;
} & Partial<Record<(typeof NON_CLI_TOOL_FIELDS)[number], unknown>>;

/** What a tool that is NOT `cli` may not carry: the fields that belong to `cli` alone. */
function checkNonCliTool(t: CliCheckedTool, add: AddQueryIssue): void {
  for (const field of ["command", "flags"] as const) {
    if (t[field] !== undefined) {
      add({ path: [field], message: `"${field}" is only valid on a tool with "impl": "cli"` });
    }
  }
  if (t.preState?.command !== undefined) {
    add({
      path: ["preState", "command"],
      message: '"preState.command" is only valid on a "cli" tool — this tool reads through "path"',
    });
  }
}

export function checkCliTool(t: CliCheckedTool, add: AddQueryIssue): void {
  if (t.impl !== "cli") {
    checkNonCliTool(t, add);
    return;
  }
  for (const field of NON_CLI_TOOL_FIELDS) {
    if (t[field] !== undefined) {
      add({
        path: [field],
        message: `"${field}" describes an HTTP request, and a "cli" tool runs a command instead`,
      });
    }
  }
  if (t.method !== "GET") {
    add({
      path: ["method"],
      message:
        '"method" describes an HTTP request — a "cli" tool declares what it does through "effect"',
    });
  }
  if (t.command === undefined) {
    add({ path: ["command"], message: 'a "cli" tool must declare "command"' });
  } else {
    checkCommand(t.command, t.args, ["command"], add);
  }
  checkCliPreState(t, add);
  for (const [name, arg] of Object.entries(t.args)) checkCliArg(name, arg, add);
  if (t.scopeTarget !== undefined) checkCliScope(t, t.scopeTarget.arg, add);
  if (t.flags !== undefined) checkCliFlags(t.flags, t.args, add);
}

/** Every flag must be an option, and no mapped value may read as one either. */
function checkCliFlags(
  flags: QueryParam[],
  args: CliCheckedTool["args"],
  add: AddQueryIssue,
): void {
  checkQueryEntries(flags, args, ["flags"], add, undefined, "flags");
  for (const [i, f] of flags.entries()) {
    if (!f.name.startsWith("-")) {
      add({
        path: ["flags", i, "name"],
        message: `flag ${JSON.stringify(f.name)} must begin with "-" — it is passed as an option`,
      });
    }
    for (const v of Object.values(f.map ?? {})) {
      // The argv form, `String(v)`, for a number too: `-1` is as much an option as `"-x"`.
      if (String(v).startsWith("-")) {
        add({
          path: ["flags", i, "map"],
          message:
            `flag ${JSON.stringify(f.name)}'s "map" sends ${JSON.stringify(v)}, which begins ` +
            'with "-" and would be read as an option rather than as the value',
        });
      }
    }
  }
}

/** A `cli` tool's before-state is a command, never a path. */
function checkCliPreState(t: CliCheckedTool, add: AddQueryIssue): void {
  if (t.preState?.path !== undefined) {
    add({
      path: ["preState", "path"],
      message: 'a "cli" tool reads its before-state with "preState.command", not "path"',
    });
  } else if (t.preState?.command !== undefined) {
    checkCommand(t.preState.command, t.args, ["preState", "command"], add);
  }
}

/**
 * A `cli` write's scope target must be the value its command line acts on. The consent registrar
 * approves `scopeTarget.arg`; a command that never receives it acts on whatever the CLI is
 * configured for, so the approved scope and the changed resource can differ. The arg reaches the
 * argv as a whole `${arg.X}` word of `command`, or as a flag sent unconditionally, and — when the
 * write reads a before-state — as a word of `preState.command` too, which has no flags.
 */
function checkCliScope(
  t: { command?: string[]; flags?: QueryParam[]; preState?: { command?: string[] } },
  arg: string,
  add: AddQueryIssue,
): void {
  const names = (words: readonly string[] | undefined): boolean =>
    (words ?? []).some((w) => cliArgRef(w) === arg);
  const sent = names(t.command) || (t.flags ?? []).some((f) => f.arg === arg && !f.omitWhen);
  // A map sends a different value from the one `scopeTargetOf` approves.
  for (const [i, f] of (t.flags ?? []).entries()) {
    if (f.arg === arg && f.map !== undefined) {
      add({
        path: ["flags", i, "map"],
        message:
          `flag ${JSON.stringify(f.name)} maps "scopeTarget.arg" ${JSON.stringify(arg)}, so the ` +
          "command would act on a different value from the one the consent check approved",
      });
    }
  }
  if (!sent) {
    add({
      path: ["scopeTarget", "arg"],
      message:
        `"scopeTarget.arg" ${JSON.stringify(arg)} never reaches the command line, so the write ` +
        "would act on whatever the CLI is configured for rather than on the scope the consent " +
        `check approved — pass it as a "\${arg.${arg}}" word of "command", or as a flag with no "omitWhen"`,
    });
  }
  if (t.preState?.command !== undefined && !names(t.preState.command)) {
    add({
      path: ["preState", "command"],
      message:
        `"preState.command" must read the scope it captures: pass "scopeTarget.arg" ` +
        `${JSON.stringify(arg)} as a "\${arg.${arg}}" word`,
    });
  }
}

/**
 * A command's `${arg.X}` elements: each names a declared arg that is always present — a
 * positional word cannot be omitted the way a flag can — of a type with a string form.
 */
function checkCommand(
  command: readonly string[],
  args: Readonly<Record<string, z.infer<typeof ArgSchema>>>,
  at: readonly (string | number)[],
  add: AddQueryIssue,
): void {
  for (const [i, element] of command.entries()) checkCommandElement(element, [...at, i], args, add);
}

/** One command element: a literal word, or a `${arg.X}` reference held to the rules above. */
function checkCommandElement(
  element: string,
  path: (string | number)[],
  args: Readonly<Record<string, z.infer<typeof ArgSchema>>>,
  add: AddQueryIssue,
): void {
  const ref = cliArgRef(element);
  if (ref === undefined) {
    if (element.includes("${")) {
      add({
        path,
        message:
          `command element ${JSON.stringify(element)} opens an interpolation that is not a ` +
          "whole element — an arg is passed as its own argv word, `${arg.X}` and nothing else",
      });
    }
    return;
  }
  const arg = Object.hasOwn(args, ref) ? args[ref] : undefined;
  if (arg === undefined) {
    add({
      path,
      message: `command element ${JSON.stringify(element)} names an arg the tool does not declare`,
    });
  } else if (canOmitQueryValue(arg)) {
    add({
      path,
      message:
        `command element ${JSON.stringify(element)} names an arg that can be undefined — a ` +
        'positional word cannot be left out; make it required, give it a "default", or pass ' +
        'it through "flags" with an "omitWhen"',
    });
  } else if (arg.type === "boolean") {
    add({
      path,
      message: `command element ${JSON.stringify(element)} names a "boolean" arg, which has no argv word`,
    });
  }
}

/** A string default a `cli` arg may declare: one every CLI's argument guard accepts. */
const PLAIN_CLI_WORD = /^[A-Za-z0-9_.][A-Za-z0-9_.-]*$/;

/**
 * The argument rules of a `cli` tool. Every string argument is emitted through the connector's
 * `argGuard` schema, which refuses a leading `-`; these close the two ways around it a spec
 * could otherwise write: an enum member (emitted as `z.enum`, so the guard does not see it) and
 * a number (whose string form `-1` is a flag to most CLIs).
 */
function checkCliArg(name: string, arg: z.infer<typeof ArgSchema>, add: AddQueryIssue): void {
  checkCliStringDefault(name, arg, add);
  checkCliNumberDefault(name, arg, add);
  checkCliEnumValues(name, arg, add);
  checkCliNumberMin(name, arg, add);
}

/**
 * A string default reaches the command without the guard seeing it.
 *
 * A default is substituted after the schema has run, so the guard never sees it: it is held
 * here to what the guard and the bounds would have demanded of a caller's value.
 *
 * A plain string's guard is a nimbus-mcp-servers schema whose rules differ by CLI (`file://` for
 * aws, a leading `@` for az, control characters for all), and they live there. So a string
 * default is held to a plain-word alphabet every guard accepts by construction — letters,
 * digits, `.`, `_` and a `-` that does not lead — and to its own length bounds. An enum default
 * is already one of `values`, each checked by `checkCliEnumValues`.
 */
function checkCliStringDefault(
  name: string,
  arg: z.infer<typeof ArgSchema>,
  add: AddQueryIssue,
): void {
  if (typeof arg.default === "string" && arg.values === undefined) {
    const d = arg.default;
    const outOfBounds =
      (arg.min !== undefined && d.length < arg.min) ||
      (arg.max !== undefined && d.length > arg.max);
    if (!PLAIN_CLI_WORD.test(d) || outOfBounds) {
      add({
        path: ["args", name, "default"],
        message:
          `arg ${JSON.stringify(name)}'s default ${JSON.stringify(d)} reaches the command without ` +
          'passing the argument guard, so it must be a plain word (letters, digits, ".", "_" ' +
          'and a "-" that does not lead) within its "min"/"max" length',
      });
    }
  }
}

/** A number default is held to `min`, `max` and `int`, and may not begin with `-`. */
function checkCliNumberDefault(
  name: string,
  arg: z.infer<typeof ArgSchema>,
  add: AddQueryIssue,
): void {
  if (typeof arg.default === "number") {
    const d = arg.default;
    const outOfBounds =
      (arg.min !== undefined && d < arg.min) ||
      (arg.max !== undefined && d > arg.max) ||
      (arg.int === true && !Number.isInteger(d));
    if (String(d).startsWith("-") || outOfBounds) {
      add({
        path: ["args", name, "default"],
        message:
          `arg ${JSON.stringify(name)}'s default ${d} reaches the command without passing its ` +
          'schema — it must satisfy "min", "max" and "int" as a caller\'s value would',
      });
    }
  }
}

/** An enum member that begins with `-` would be read as an option. */
function checkCliEnumValues(
  name: string,
  arg: z.infer<typeof ArgSchema>,
  add: AddQueryIssue,
): void {
  for (const v of arg.values ?? []) {
    if (v.startsWith("-")) {
      add({
        path: ["args", name, "values"],
        message:
          `arg ${JSON.stringify(name)} lists ${JSON.stringify(v)}, which begins with "-" — ` +
          "passed to a command, it would be read as an option",
      });
    }
  }
}

/** A number arg needs a `min` of 0 or more, so its string form never begins with `-`. */
function checkCliNumberMin(name: string, arg: z.infer<typeof ArgSchema>, add: AddQueryIssue): void {
  if (arg.type === "number" && (arg.min === undefined || arg.min < 0)) {
    add({
      path: ["args", name, "min"],
      message:
        `number arg ${JSON.stringify(name)} on a "cli" tool must declare a "min" of 0 or more — ` +
        'a negative value\'s string form begins with "-" and would be read as an option',
    });
  }
}

/**
 * How a connector reaches its service through a command-line tool: the runner every `cli` tool
 * reads through, and the argv, environment and argument guard they share. Emitted as a
 * `createCliJsonRunner` const over the target's `nimbusSpawn` — the one place a connector in
 * nimbus-mcp-servers may start a process — so it has no standalone form (the SDK has no CLI kit).
 */
export const CliSchema = z.strictObject({
  /** The JSON runner's const name. */
  local: identifierField(),
  /** The binary and any fixed leading words: `["aws", "logs"]`. */
  command: CliCommandSchema.refine((c) => c.every((e) => !e.includes("${")), {
    message:
      '"cli.command" is the same for every tool and is passed literally, so it cannot contain "${"',
  }),
  /** Words appended after every tool's own: an output-format flag, `["--output", "json"]`. */
  suffix: z
    .array(z.string().min(1))
    .refine((c) => c.every((e) => !e.includes("${")), {
      message:
        '"cli.suffix" is the same for every tool and is passed literally, so it cannot contain "${"',
    })
    .default([]),
  /** What empty stdout means: `{}` (aws) or `[]` (gcloud) — what each CLI omits when empty. */
  empty: z.enum(["object", "array"]).default("object"),
  /**
   * Which shared schema every string argument of a `cli` tool goes through. `generic` refuses a
   * leading `-` and control characters; `aws` and `az` also refuse what makes that CLI load a
   * value from a file or a URL. There is no way to turn it off.
   */
  argGuard: z.enum(["generic", "aws", "az"]).default("generic"),
  /**
   * The spawn's environment, merged over the process's by `nimbusSpawn`. `process` adds
   * nothing; `aws` re-sets the four AWS credential variables to their trimmed values; `gcloud`
   * is the shared `gcloudEnv()`.
   */
  env: z.enum(["process", "aws", "gcloud"]).default("process"),
  /** `"gcloud"` appends the shared `gcloudProjectArgs()` — `--project` when one is set. */
  projectArgs: z.enum(["gcloud"]).optional(),
});

export type CliSpec = z.infer<typeof CliSchema>;
