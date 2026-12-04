import { takeValue } from "../../src/cli-args.ts";

/** The two checkouts a gate here can be pointed at, by the flag that names each. */
export type RootFlag = "--nimbus-root" | "--servers-root";

/** What {@link parseRootArgs} returns: each root its flag named, absent when it was not given. */
export type Roots = { nimbusRoot?: string; serversRoot?: string };

const FIELD: Record<RootFlag, keyof Roots> = {
  "--nimbus-root": "nimbusRoot",
  "--servers-root": "serversRoot",
};

/**
 * The argument parser for commands whose whole command line is one or both root flags:
 * `bun run preflight` (both) and `bun run acceptance` (`--servers-root` only).
 *
 * An unrecognised argument is REFUSED rather than ignored, which is the whole reason this exists:
 * a typo such as `--nimbus_root` would otherwise parse as "no root given", and the command would
 * run a quieter job than the caller asked for while reporting success. So is a root flag the
 * command does not take, and so is a bare positional — `bun run acceptance <nimbus-root>` was the
 * acceptance gate's command line before it took `--servers-root`, and accepting that shape now
 * would point the gate at the wrong kind of checkout without a word.
 *
 * Lives in `_lib` rather than beside either `main()` because an entry point needs a checkout of
 * another repository and cannot be reached by a test, so parsing left there is parsing nothing
 * measures. `command` and `why` are what the callers differ on; they are joined into one sentence
 * here so the commands cannot start refusing in different shapes.
 */
export function parseRootArgs(
  argv: readonly string[],
  command: string,
  accepted: readonly RootFlag[],
  why: string,
): Roots {
  const roots: Roots = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i] as string;
    const flag = accepted.find((f) => f === a);
    if (flag === undefined) {
      throw new Error(`${command} accepts only ${accepted.join(" and ")}; got "${a}". ${why}`);
    }
    roots[FIELD[flag]] = takeValue(argv, ++i, flag);
  }
  return roots;
}
