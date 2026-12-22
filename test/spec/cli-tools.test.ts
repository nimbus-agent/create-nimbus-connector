/** parseSpec's rules for `impl: cli` tools and the connector's `cli` block. */

import { describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseSpec } from "../../src/spec.ts";

describe("cli tools — impl: cli, the cli block, command, flags and preState.command", () => {
  const FIXTURES_DIR = join(import.meta.dir, "..", "..", "fixtures");
  const base = (name: "zzcli" | "zzcliwrite" | "zzcliproject"): Record<string, unknown> =>
    JSON.parse(readFileSync(join(FIXTURES_DIR, `${name}.spec.json`), "utf8")) as Record<
      string,
      unknown
    >;
  /** zzcli with its first tool (zzcli_list) replaced by `edit`'s result. */
  const withListTool = (edit: (t: Record<string, unknown>) => Record<string, unknown>) => {
    const s = base("zzcli");
    const [first, ...rest] = s["tools"] as Record<string, unknown>[];
    return { ...s, tools: [edit(first!), ...rest] };
  };
  /** zzcli with its second tool (zzcli_get: one required string arg, widgetId) replaced. */
  const withGetTool = (edit: (t: Record<string, unknown>) => Record<string, unknown>) => {
    const s = base("zzcli");
    const [first, second] = s["tools"] as Record<string, unknown>[];
    return { ...s, tools: [first, edit(second!)] };
  };

  it("accepts both fixtures", () => {
    expect(() => parseSpec(base("zzcli"))).not.toThrow();
    expect(() => parseSpec(base("zzcliwrite"))).not.toThrow();
  });

  it("requires the cli block exactly when a tool is a cli one", () => {
    const { cli: _cli, ...noBlock } = base("zzcli");
    expect(() => parseSpec(noBlock)).toThrow(/"cli" is required when any tool has "impl": "cli"/);
    const noCliTool = {
      ...base("zzcli"),
      fetchHelper: { local: "zzGet", base: "https://zz.example.test", inlineHeaders: {} },
      tools: [{ name: "zz_status", description: "Status.", path: "/v1/status", args: {} }],
    };
    expect(() => parseSpec(noCliTool)).toThrow(/"cli" is only valid on a connector with/);
  });

  it("makes fetchHelper optional only while no tool fetches over HTTP", () => {
    const withRest = {
      ...base("zzcli"),
      tools: [
        ...(base("zzcli")["tools"] as unknown[]),
        { name: "zz_status", description: "Status.", path: "/v1/status", args: {} },
      ],
    };
    expect(() => parseSpec(withRest)).toThrow(
      /"fetchHelper" is required while a tool fetches over HTTP \(zz_status\)/,
    );
  });

  it("refuses cli on rest-kit", () => {
    expect(() => parseSpec({ ...base("zzcli"), style: "rest-kit" })).toThrow(
      /style "rest-kit" cannot declare "cli"/,
    );
  });

  it("refuses an HTTP field or a non-GET method on a cli tool", () => {
    for (const field of ["path", "body"] as const) {
      const value = field === "path" ? "/v1/x" : { a: "a" };
      expect(() => parseSpec(withGetTool((t) => ({ ...t, [field]: value })))).toThrow(
        new RegExp(`"${field}" describes an HTTP request`),
      );
    }
    expect(() => parseSpec(withGetTool((t) => ({ ...t, method: "POST" })))).toThrow(
      /"method" describes an HTTP request/,
    );
  });

  it("requires command on a cli tool, and refuses command and flags elsewhere", () => {
    expect(() => parseSpec(withGetTool(({ command: _c, ...t }) => t))).toThrow(
      /a "cli" tool must declare "command"/,
    );
    const rest = {
      ...base("zzcli"),
      fetchHelper: { local: "zzGet", base: "https://zz.example.test", inlineHeaders: {} },
      tools: [
        ...(base("zzcli")["tools"] as unknown[]),
        { name: "zz_status", description: "Status.", path: "/v1/status", args: {}, command: ["x"] },
      ],
    };
    expect(() => parseSpec(rest)).toThrow(/"command" is only valid on a tool with "impl": "cli"/);
  });

  it("refuses preState.command on a tool that is not a cli tool", () => {
    const rest = {
      ...base("zzcli"),
      fetchHelper: { local: "zzGet", base: "https://zz.example.test", inlineHeaders: {} },
      tools: [
        ...(base("zzcli")["tools"] as unknown[]),
        {
          name: "zz_status",
          description: "Status.",
          path: "/v1/status",
          args: {},
          preState: { command: ["x"] },
        },
      ],
    };
    expect(() => parseSpec(rest)).toThrow(/"preState.command" is only valid on a "cli" tool/);
  });

  it("holds each ${arg.X} command element to a whole, declared, required, non-boolean arg", () => {
    const cmd = (command: string[], args?: Record<string, unknown>) =>
      withGetTool((t) => ({ ...t, command, ...(args === undefined ? {} : { args }) }));
    expect(() => parseSpec(cmd(["describe-widget", "--id=${arg.widgetId}"]))).toThrow(
      /opens an interpolation that is not a whole element/,
    );
    expect(() => parseSpec(cmd(["describe-widget", "${arg.nope}"]))).toThrow(
      /names an arg the tool does not declare/,
    );
    expect(() =>
      parseSpec(
        cmd(["describe-widget", "${arg.widgetId}"], {
          widgetId: { type: "string", optional: true },
        }),
      ),
    ).toThrow(/names an arg that can be undefined/);
    expect(() =>
      parseSpec(cmd(["describe-widget", "${arg.all}"], { all: { type: "boolean" } })),
    ).toThrow(/names a "boolean" arg/);
    expect(() => parseSpec(cmd(["describe-widget", ""]))).toThrow(
      /a command element cannot be empty/,
    );
  });

  it("refuses an arg reference in cli.command or cli.suffix", () => {
    const s = base("zzcli");
    const cli = s["cli"] as Record<string, unknown>;
    expect(() =>
      parseSpec({ ...s, cli: { ...cli, command: ["zzctl", "${arg.widgetId}"] } }),
    ).toThrow(/"cli.command" is the same for every tool/);
    expect(() => parseSpec({ ...s, cli: { ...cli, suffix: ["${arg.widgetId}"] } })).toThrow(
      /"cli.suffix" is the same for every tool/,
    );
  });

  it("holds flags to query's rules, plus a leading '-' on the name and none on a mapped value", () => {
    const flags = (f: unknown[]) => withListTool((t) => ({ ...t, flags: f }));
    expect(() =>
      parseSpec(flags([{ name: "name-prefix", arg: "prefix", omitWhen: "absent" }])),
    ).toThrow(/must begin with "-"/);
    expect(() => parseSpec(flags([{ name: "--name-prefix", arg: "prefix" }]))).toThrow(
      /"flags" entry/,
    );
    expect(() =>
      parseSpec(
        flags([
          {
            name: "--state",
            arg: "state",
            omitWhen: "absent",
            map: { open: "-OPEN", closed: "CLOSED" },
          },
        ]),
      ),
    ).toThrow(/begins with "-"/);
  });

  it("closes the two ways round the argument guard: a '-' enum member and a number with no non-negative min", () => {
    expect(() =>
      parseSpec(
        withListTool((t) => ({
          ...t,
          args: {
            ...(t["args"] as object),
            state: { type: "string", optional: true, values: ["-open", "closed"] },
          },
          flags: [{ name: "--state", arg: "state", omitWhen: "absent" }],
        })),
      ),
    ).toThrow(/lists "-open", which begins with "-"/);
    expect(() =>
      parseSpec(
        withListTool((t) => ({
          ...t,
          args: { ...(t["args"] as object), pageSize: { type: "number", int: true, default: 25 } },
        })),
      ),
    ).toThrow(/must declare a "min" of 0 or more/);
  });

  it("pairs preState.command with cli and preState.path with everything else, one of the two", () => {
    const s = base("zzcliwrite");
    const tools = s["tools"] as Record<string, unknown>[];
    const del = tools.find((t) => t["name"] === "zzcliwrite_delete")!;
    const withDelete = (preState: unknown) => ({
      ...s,
      tools: tools.map((t) => (t === del ? { ...del, preState } : t)),
    });
    expect(() => parseSpec(withDelete({ path: "/v1/x" }))).toThrow(
      /reads its before-state with "preState.command", not "path"/,
    );
    expect(() => parseSpec(withDelete({ path: "/v1/x", command: ["x"] }))).toThrow(
      /declares exactly one of "path"/,
    );
    expect(() =>
      parseSpec(withDelete({ command: ["instances", "describe", "${arg.nope}"] })),
    ).toThrow(/names an arg the tool does not declare/);
  });
  /** zzcliwrite with `edit` applied to the tool named `name`. */
  const writeWith = (
    name: string,
    edit: (t: Record<string, unknown>) => Record<string, unknown>,
  ) => {
    const s = base("zzcliwrite");
    const tools = (s["tools"] as Record<string, unknown>[]).map((t) =>
      t["name"] === name ? edit(t) : t,
    );
    return { ...s, tools };
  };

  it("requires a cli write's scope target to reach its command line and its before-state read", () => {
    // No --project flag: the write would act on whatever project gcloud is configured for.
    expect(() =>
      parseSpec(
        writeWith("zzcliwrite_restart", (t) => ({
          ...t,
          flags: (t["flags"] as unknown[]).slice(1),
        })),
      ),
    ).toThrow(/"scopeTarget.arg" "project" never reaches the command line/);
    // A flag that can be left out does not bind it either.
    expect(() =>
      parseSpec(
        writeWith("zzcliwrite_restart", (t) => ({
          ...t,
          args: { ...(t["args"] as object), project: { type: "string", optional: true } },
          flags: [
            { name: "--project", arg: "project", omitWhen: "absent" },
            { name: "--zone", arg: "zone", omitWhen: "absent" },
          ],
        })),
      ),
    ).toThrow(/never reaches the command line/);
    expect(() =>
      parseSpec(
        writeWith("zzcliwrite_delete", (t) => ({
          ...t,
          preState: { command: ["instances", "describe", "${arg.instance}"] },
        })),
      ),
    ).toThrow(/"preState.command" must read the scope it captures/);
  });

  it("refuses a map on the flag that carries a cli write's scope target", () => {
    expect(() =>
      parseSpec(
        writeWith("zzcliwrite_restart", (t) => ({
          ...t,
          args: { ...(t["args"] as object), project: { type: "string", values: ["a", "b"] } },
          flags: [
            { name: "--project", arg: "project", map: { a: "b", b: "a" } },
            { name: "--zone", arg: "zone", omitWhen: "absent" },
          ],
        })),
      ),
    ).toThrow(/maps "scopeTarget.arg" "project"/);
  });

  it("refuses projectArgs beside a cli write, which it would point at the configured project", () => {
    const s = base("zzcliwrite");
    expect(() =>
      parseSpec({ ...s, cli: { ...(s["cli"] as object), projectArgs: "gcloud" } }),
    ).toThrow(/"cli.projectArgs" appends the configured project to every command/);
    expect(() => parseSpec(base("zzcliproject"))).not.toThrow();
  });

  it("refuses a numeric map value whose argv form begins with '-'", () => {
    const flags = (map: Record<string, unknown>) =>
      withListTool((t) => ({
        ...t,
        flags: [{ name: "--state", arg: "state", omitWhen: "absent", map }],
      }));
    expect(() => parseSpec(flags({ open: -1, closed: 1 }))).toThrow(
      /sends -1, which begins with "-"/,
    );
    expect(() => parseSpec(flags({ open: 0, closed: 1 }))).not.toThrow();
  });

  it("holds a cli arg's default to what the guard and the bounds demand of a caller", () => {
    const withArg = (arg: Record<string, unknown>) =>
      withListTool((t) => ({ ...t, args: { ...(t["args"] as object), region: arg } }));
    for (const d of ["--help", "", "file:///etc/passwd", "@secrets", "a\u0007b", "x=@y"]) {
      expect(() => parseSpec(withArg({ type: "string", optional: true, default: d }))).toThrow(
        /reaches the command without passing the argument guard/,
      );
    }
    expect(() =>
      parseSpec(withArg({ type: "string", optional: true, max: 3, default: "abcd" })),
    ).toThrow(/within its "min"\/"max" length/);
    expect(() =>
      parseSpec(withArg({ type: "string", optional: true, default: "us-east1-b" })),
    ).not.toThrow();
    const pageSize = (d: number) =>
      withListTool((t) => ({
        ...t,
        args: {
          ...(t["args"] as object),
          pageSize: { type: "number", int: true, min: 1, max: 100, optional: true, default: d },
        },
      }));
    expect(() => parseSpec(pageSize(0))).toThrow(/reaches the command without passing its schema/);
    expect(() => parseSpec(pageSize(500))).toThrow(
      /reaches the command without passing its schema/,
    );
    expect(() => parseSpec(pageSize(1.5))).toThrow(
      /reaches the command without passing its schema/,
    );
    expect(() => parseSpec(pageSize(25))).not.toThrow();
  });

  it("refuses any '${' in cli.command or cli.suffix, partial references included", () => {
    const s = base("zzcli");
    const cli = s["cli"] as Record<string, unknown>;
    expect(() => parseSpec({ ...s, cli: { ...cli, suffix: ["--region=${arg.region}"] } })).toThrow(
      /"cli.suffix" is the same for every tool and is passed literally/,
    );
    expect(() => parseSpec({ ...s, cli: { ...cli, command: ["zzctl", "--x=${arg.y}"] } })).toThrow(
      /"cli.command" is the same for every tool and is passed literally/,
    );
  });

  it("requires fetchHelper for a stub write's HTTP before-state read", () => {
    const s = base("zzcli");
    const spec = {
      ...s,
      writeScope: { kinds: ["widget"] },
      tools: [
        ...(s["tools"] as unknown[]),
        {
          name: "zzcli_purge",
          description: "Purge a widget.",
          impl: "stub",
          effect: "delete",
          mutates: "zzcli.widget.purge",
          recoverable: false,
          scopeTarget: { kind: "widget", arg: "widgetId" },
          preState: { path: "/v1/widgets/${arg.widgetId|enc}" },
          args: { widgetId: { type: "string" } },
        },
      ],
    };
    expect(() => parseSpec(spec)).toThrow(
      /"fetchHelper" is required while a tool fetches over HTTP \(zzcli_purge\)/,
    );
  });
});
