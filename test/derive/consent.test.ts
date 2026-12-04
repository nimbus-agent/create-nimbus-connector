/**
 * The write-safety declarations read back from the consent registrar (src/derive/server/consent.ts),
 * the inverse of src/emit/server/consent.ts.
 *
 * Two halves. The first round-trips write SHAPES the three write fixtures do not reach — a
 * read-only-kit write, an all-write read-only-kit (`_reg`), write stubs in both registration
 * styles, an all-write rest-kit connector, and before-state paths with a defaulted arg, a boolean
 * arg, a `|num` wrapper, an env accessor and a static path — each through the REAL `parseSpec`, so
 * every spec here is one the emitter can be handed. The second takes the emitter's own output and
 * changes one write-safety element to a form the emitter never writes, and requires a named
 * blocker rather than a spec: the recognizers are exact, all or nothing, and a variant is never a
 * guess.
 */
import { beforeAll, describe, expect, it } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { initParser } from "../../src/derive/ast.ts";
import { type Derivation, deriveSpec } from "../../src/derive/index.ts";
import { generate } from "../../src/emit/index.ts";
import { formatAll, initFormatter } from "../../src/format.ts";
import { parseSpec, WRITE_SAFETY_TOOL_FIELDS } from "../../src/spec.ts";
import { displayPath } from "../../src/types.ts";

beforeAll(async () => {
  await initFormatter();
  await initParser();
});

const FIXTURES = join(import.meta.dir, "..", "..", "fixtures");

function fixture(name: string): Record<string, unknown> {
  return JSON.parse(readFileSync(join(FIXTURES, `${name}.spec.json`), "utf8")) as Record<
    string,
    unknown
  >;
}

function emit(raw: unknown): Map<string, string> {
  return new Map(formatAll(generate(parseSpec(raw))).map((f) => [displayPath(f.path), f.content]));
}

function derive(files: Map<string, string>, tools = files.get("src/tools.ts")): Derivation {
  return deriveSpec({
    server: files.get("src/server.ts") ?? "",
    manifest: files.get("nimbus.extension.json") ?? "",
    filter: files.get("src/search-filter.ts"),
    tools,
  });
}

function writeSafety(raw: unknown): Record<string, unknown> {
  const spec = parseSpec(raw);
  return {
    writeScope: spec.writeScope,
    tools: spec.tools.map((t) => ({
      name: t.name,
      effect: t.effect,
      ...Object.fromEntries(WRITE_SAFETY_TOOL_FIELDS.map((f) => [f, t[f]])),
    })),
  };
}

/** Emit -> derive -> the same write-safety declarations, and every file re-emitted byte-identical. */
function roundTrip(raw: unknown): void {
  const files = emit(raw);
  const derivation = derive(files);
  if (!derivation.ok) {
    throw new Error(`did not derive: ${derivation.blockers.map((b) => b.kind).join(", ")}`);
  }
  expect(writeSafety(derivation.spec)).toEqual(writeSafety(raw));
  const again = emit(derivation.spec);
  expect([...again.keys()].sort()).toEqual([...files.keys()].sort());
  for (const [path, content] of files) expect(again.get(path)).toBe(content);
}

/** The blocker kinds `tools.ts`, edited by `edit`, derives to. The edit must change something. */
function blockersAfter(raw: unknown, edit: (tools: string) => string): string[] {
  const files = emit(raw);
  const tools = files.get("src/tools.ts") ?? "";
  const edited = edit(tools);
  expect(edited).not.toBe(tools);
  const derivation = derive(files, edited);
  expect(derivation.ok).toBe(false);
  return derivation.ok ? [] : derivation.blockers.map((b) => b.kind);
}

/** A read-only-kit connector with one read tool and one write tool, or with `tools`. */
function readOnlyKitWrite(tools?: unknown[]): Record<string, unknown> {
  return {
    name: "zzrok",
    displayName: "Zz Rok",
    description: "d.",
    serviceLabel: "Zz Rok",
    style: "read-only-kit",
    network: ["api.zzrok.test"],
    fetchHelper: {
      local: "zzrokGet",
      base: "https://api.zzrok.test",
      inlineHeaders: { Accept: "application/json" },
    },
    writeScope: { kinds: ["board"] },
    tools: tools ?? [
      { name: "zzrok_board_list", description: "List boards.", path: "/v1/boards" },
      ARCHIVE,
    ],
  };
}

const ARCHIVE = {
  name: "zzrok_board_archive",
  description: "Archive a board.",
  method: "POST",
  effect: "write",
  mutates: "board.archive",
  recoverable: true,
  scopeTarget: { kind: "board", arg: "boardId" },
  args: { boardId: { type: "string", min: 1 } },
  path: "/v1/boards/${arg.boardId|enc}/archive",
};

/** A write stub — no method, no path: `effect` is the only thing that makes it a write. */
function stub(prefix: string, effect: "write" | "delete"): Record<string, unknown> {
  return {
    name: `${prefix}_item_purge`,
    description: "Purge.",
    impl: "stub",
    effect,
    mutates: "item.purge",
    recoverable: true,
    scopeTarget: { kind: "item", arg: "itemId" },
    args: { itemId: { type: "string" } },
  };
}

/** An unrecoverable write whose before-state path is `preState`, with `args`. */
function unrecoverable(
  prefix: string,
  preState: string,
  args: Record<string, unknown>,
): Record<string, unknown> {
  return {
    name: `${prefix}_item_wipe`,
    description: "Wipe an item.",
    method: "DELETE",
    effect: "delete",
    mutates: "item.wipe",
    recoverable: false,
    scopeTarget: { kind: "item", arg: "itemId" },
    preState: { path: preState },
    args: { itemId: { type: "string", min: 1 }, ...args },
    path: "/v1/items/${arg.itemId|enc}",
  };
}

describe("recovers the write-safety fields of shapes no fixture carries", () => {
  it("a read-only-kit connector with a read and a write tool", () => {
    roundTrip(readOnlyKitWrite());
  });

  it("an all-write read-only-kit connector, whose unread registrar is `_reg`", () => {
    roundTrip(readOnlyKitWrite([ARCHIVE]));
  });

  it("a read-only-kit unrecoverable write, its before-state read through the read helper", () => {
    roundTrip(
      readOnlyKitWrite([
        { name: "zzrok_board_list", description: "List boards.", path: "/v1/boards" },
        {
          ...ARCHIVE,
          recoverable: false,
          preState: { path: "/v1/boards/${arg.boardId|enc}" },
        },
      ]),
    );
  });

  it("a hand-rolled write stub beside the zzwrite tools", () => {
    const raw = fixture("zzwrite");
    roundTrip({ ...raw, tools: [...(raw.tools as unknown[]), stub("zzwrite", "write")] });
  });

  it("a rest-kit write stub beside the zzwriterest tools", () => {
    const raw = fixture("zzwriterest");
    roundTrip({ ...raw, tools: [...(raw.tools as unknown[]), stub("zzwriterest", "write")] });
  });

  it("an all-write rest-kit connector, which builds no read factory", () => {
    const raw = fixture("zzwriterest");
    roundTrip({ ...raw, tools: (raw.tools as unknown[]).slice(1) });
  });

  it("a scope arg's default that only the config shows — a stub's handler reads no arg", () => {
    // The schema text never carries a default and the stub hoists nothing, so `?? "all"` in
    // scopeTargetOf is the one place this default exists in the module.
    const raw = fixture("zzwrite");
    const purge = {
      ...stub("zzwrite", "write"),
      args: { itemId: { type: "string", optional: true, default: "all" } },
    };
    roundTrip({ ...raw, tools: [...(raw.tools as unknown[]), purge] });
  });

  it("a delete stub beside reads only, which takes the one effect the manifest wants", () => {
    const raw = fixture("zzwrite");
    roundTrip({ ...raw, tools: [(raw.tools as unknown[])[0], stub("zzwrite", "delete")] });
  });

  it("before-state paths reading a defaulted arg, a boolean arg and a |num wrapper", () => {
    const raw = fixture("zzwrite");
    const args = {
      region: { type: "string", optional: true, default: "eu" },
      deep: { type: "boolean", optional: true },
      rev: { type: "number", optional: true, default: 3 },
    };
    const path =
      "/v1/${arg.region}/items/${arg.itemId|enc}?deep=${arg.deep|bool}&rev=${arg.rev|num}";
    roundTrip({
      ...raw,
      tools: [...(raw.tools as unknown[]), unrecoverable("zzwrite", path, args)],
    });
  });

  it("the same before-state path on rest-kit, whose read checks res.ok itself", () => {
    const raw = fixture("zzwriterest");
    const args = { region: { type: "string", optional: true, default: "eu" } };
    const path = "/v1/${arg.region}/items/${arg.itemId|enc}";
    // The tool's own path reads `region` too. A rest-kit init callback inlines a body-only default
    // that server/body.ts deliberately does not recover (it has no second source to check it
    // against), so a body-only defaulted arg is a pre-existing rest-kit refusal, not this one.
    const tool = { ...unrecoverable("zzwriterest", path, args), path };
    roundTrip({ ...raw, tools: [...(raw.tools as unknown[]), tool] });
  });

  it("a static before-state path, read with no parameter, quoted or as a template", () => {
    const raw = fixture("zzwrite");
    const tools = [...(raw.tools as unknown[]), unrecoverable("zzwrite", "/v1/items/latest", {})];
    roundTrip({ ...raw, tools });
    // The template form is the connector's staticPathStyle, which the static before-state path is
    // evidence of exactly as a static tool path is.
    roundTrip({
      ...raw,
      fetchHelper: { ...(raw.fetchHelper as object), staticPathStyle: "template" },
      tools,
    });
  });

  it("a before-state path naming an env accessor", () => {
    const raw = fixture("zzwriteonly");
    const env = [
      ...(raw.env as unknown[]),
      { vars: ["ZZWRITEONLY_TENANT"], local: "tenant", bindings: ["t"], required: true },
    ];
    const tools = [unrecoverable("zzwriteonly", "/v1/${env.tenant}/items/${arg.itemId|enc}", {})];
    roundTrip({ ...raw, env, tools: [...(raw.tools as unknown[]), ...tools] });
  });
});

describe("refuses every write-safety element in a form the emitter does not write", () => {
  const ZZWRITE_CALLS = ["call:reg", "call:registerWriteTool", "call:registerWriteTool"];
  const ZZWRITEREST_CALLS = ["call:registerZzwriterestTool", "call:registerZzwriterestWriteTool"];

  it("a scopeTargetOf that reads its arg through anything but the bare member", () => {
    const kinds = blockersAfter(fixture("zzwrite"), (t) =>
      t.replace("value: args.itemId })", "value: String(args.itemId) })"),
    );
    expect(kinds).toEqual(ZZWRITE_CALLS);
  });

  it("a scopeTargetOf whose parameter is not `args`", () => {
    const kinds = blockersAfter(fixture("zzwrite"), (t) =>
      t.replace(
        'scopeTargetOf: (args) => ({ kind: "item", value: args.itemId })',
        'scopeTargetOf: (a) => ({ kind: "item", value: a.itemId })',
      ),
    );
    expect(kinds).toEqual(ZZWRITE_CALLS);
  });

  it("a scopeTargetOf that drops its arg's default, or names another one", () => {
    // Dropped: the declared default is `"all"`, so the emitter writes `?? "all"` — reading the bare
    // member would re-emit the default this module does not carry.
    expect(
      blockersAfter(fixture("zzwrite"), (t) => t.replace('args.scope ?? "all"', "args.scope")),
    ).toEqual(ZZWRITE_CALLS);
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace('args.scope ?? "all"', 'args.scope ?? "none"'),
      ),
    ).toEqual(ZZWRITE_CALLS);
  });

  it("a scopeTargetOf default on an arg the handler reads without one", () => {
    // `title` goes into the request body bare, so it has no default; a default the config alone
    // claims would re-emit a hoist the handler does not have.
    expect(
      blockersAfter(fixture("zzwriteonly"), (t) =>
        t.replace("value: args.title })", 'value: args.title ?? "x" })'),
      ),
    ).toEqual(["call:registerWriteTool"]);
    // And a default `scopeValue` cannot write: a non-string one, on an arg no handler reads.
    const raw = fixture("zzwrite");
    const purge = {
      ...stub("zzwrite", "write"),
      args: { itemId: { type: "string", optional: true, default: "all" } },
    };
    const kinds = blockersAfter({ ...raw, tools: [...(raw.tools as unknown[]), purge] }, (t) =>
      t.replace('value: args.itemId ?? "all"', "value: args.itemId ?? 3"),
    );
    expect(kinds).toEqual([...ZZWRITE_CALLS, "call:registerWriteTool"]);
  });

  it("a before-state path placeholder in no form renderPath writes", () => {
    const kinds = blockersAfter(fixture("zzwrite"), (t) =>
      t.replace(
        "zzwriteGet(`/v1/items/${encodeURIComponent(args.itemId)}`)",
        "zzwriteGet(`/v1/items/${escape(args.itemId)}`)",
      ),
    );
    expect(kinds).toEqual(ZZWRITE_CALLS);
  });

  it("a configured write the manifest gives no effect", () => {
    // The manifest declares only "delete", so the configured POST has no effect to take — and
    // beside a consent registrar it cannot simply be left a read.
    const files = emit(fixture("zzwrite"));
    const manifest = JSON.parse(files.get("nimbus.extension.json") ?? "{}") as Record<
      string,
      unknown
    >;
    files.set("nimbus.extension.json", JSON.stringify({ ...manifest, hitlRequired: ["delete"] }));
    const derivation = derive(files);
    expect(derivation.ok ? [] : derivation.blockers.map((b) => b.kind)).toEqual([
      "manifest:unattributable-hitl",
    ]);
  });

  it("a scopeTargetOf with its two members swapped, or an extra one", () => {
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace(
          '({ kind: "item", value: args.itemId })',
          '({ value: args.itemId, kind: "item" })',
        ),
      ),
    ).toEqual(ZZWRITE_CALLS);
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace(
          '({ kind: "item", value: args.itemId })',
          '({ kind: "item", value: args.itemId, x: 1 })',
        ),
      ),
    ).toEqual(ZZWRITE_CALLS);
  });

  it("a config literal with an extra member", () => {
    const kinds = blockersAfter(fixture("zzwrite"), (t) =>
      t.replace("recoverable: true,", "recoverable: true,\n      audited: true,"),
    );
    expect(kinds).toEqual(ZZWRITE_CALLS);
  });

  it("a config literal with its members reordered", () => {
    const kinds = blockersAfter(fixture("zzwrite"), (t) =>
      t.replace(
        'mutates: "item.create",\n      recoverable: true,',
        'recoverable: true,\n      mutates: "item.create",',
      ),
    );
    expect(kinds).toEqual(ZZWRITE_CALLS);
  });

  it("a config literal with a quoted key", () => {
    const kinds = blockersAfter(fixture("zzwrite"), (t) =>
      t.replace('mutates: "item.create"', '"mutates": "item.create"'),
    );
    expect(kinds).toEqual(ZZWRITE_CALLS);
  });

  it("a recoverable write that captures a before-state, and an unrecoverable one that does not", () => {
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace("recoverable: false,", "recoverable: true,"),
      ),
    ).toEqual(ZZWRITE_CALLS);
    expect(
      blockersAfter(fixture("zzwriteonly"), (t) =>
        t.replace("recoverable: true,", "recoverable: false,"),
      ),
    ).toEqual(["call:registerWriteTool"]);
  });

  it("a hand-rolled capturePreState with a different body", () => {
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace("({\n        before:", "({\n        prior:"),
      ),
    ).toEqual(ZZWRITE_CALLS);
    // Not async, or through some function other than the read helper.
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace(
          "async (args) => ({\n        before: await zzwriteGet(",
          "(args) => ({\n        before: zzwriteGet(",
        ),
      ),
    ).toEqual(ZZWRITE_CALLS);
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace("before: await zzwriteGet(", "before: await zzwriteGetSend("),
      ),
    ).toEqual(ZZWRITE_CALLS);
  });

  it("a before-state path that reads a defaulted arg without its default", () => {
    const raw = fixture("zzwrite");
    const args = { region: { type: "string", optional: true, default: "eu" } };
    const tools = [
      ...(raw.tools as unknown[]),
      unrecoverable("zzwrite", "/v1/${arg.region}/items", args),
    ];
    const kinds = blockersAfter({ ...raw, tools }, (t) =>
      t.replace('${args.region ?? "eu"}', "${args.region}"),
    );
    expect(kinds).toEqual([...ZZWRITE_CALLS, "call:registerWriteTool"]);
  });

  it("a rest-kit capturePreState with a different body", () => {
    const raw = fixture("zzwriterest");
    // The error message cut at another length.
    expect(blockersAfter(raw, (t) => t.replace("slice(0, 300)", "slice(0, 400)"))).toEqual(
      ZZWRITEREST_CALLS,
    );
    // The token read from another variable than the factories'.
    expect(
      blockersAfter(raw, (t) =>
        t.replace('requireProcessEnv("ZZWRITEREST_TOKEN")', 'requireProcessEnv("OTHER_TOKEN")'),
      ),
    ).toEqual(ZZWRITEREST_CALLS);
    // A label other than the factories'.
    expect(
      blockersAfter(raw, (t) => t.replace("`ZZ Write Rest ${String", "`ZZ Rest ${String")),
    ).toEqual(ZZWRITEREST_CALLS);
    expect(
      blockersAfter(raw, (t) => t.replace("return { before: res.json };", "return { res };")),
    ).toEqual(ZZWRITEREST_CALLS);
  });

  it("a cast on a hand-rolled or rest-kit write connector's server", () => {
    for (const name of ["zzwrite", "zzwriterest"]) {
      expect(
        blockersAfter(fixture(name), (t) =>
          t.replace(
            "createWriteToolRegistrar(server, {",
            "createWriteToolRegistrar(server as ConsentServer, {",
          ),
        ),
      ).toEqual(["frame:write-registrar"]);
    }
  });

  it("no cast on a read-only-kit write connector's server", () => {
    expect(
      blockersAfter(readOnlyKitWrite(), (t) =>
        t.replace(
          "createWriteToolRegistrar(server as ConsentServer, {",
          "createWriteToolRegistrar(server, {",
        ),
      ),
    ).toEqual(["frame:write-registrar"]);
  });

  it("a write registrar whose connector or scope env is not the connector's own", () => {
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace('connector: "zzwrite"', 'connector: "other"'),
      ),
    ).toEqual(["frame:write-registrar"]);
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace("NIMBUS_MCP_ZZWRITE_WRITE_SCOPE", "ZZWRITE_WRITE_SCOPE"),
      ),
    ).toEqual(["frame:write-registrar"]);
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace('scopeKinds: ["item"],', 'scopeKinds: ["item"],\n    budget: 3,'),
      ),
    ).toEqual(["frame:write-registrar"]);
  });

  it("a server typed without ConsentServer beside a write registrar, and with it beside none", () => {
    expect(
      blockersAfter(fixture("zzwrite"), (t) => t.replace("server: ConsentServer & {", "server: {")),
    ).toEqual(["frame:register-signature"]);
    const readOnly = {
      ...fixture("zzwrite"),
      writeScope: undefined,
      tools: [{ name: "zzwrite_item_list", description: "List items.", path: "/v1/items" }],
    };
    expect(
      blockersAfter(readOnly, (t) =>
        t.replace("server: { tool:", "server: ConsentServer & { tool:"),
      ),
    ).toEqual(["frame:register-signature"]);
  });

  it("a write registrar with an empty or repeated scope kind", () => {
    // parseSpec refuses both ("at least one scope kind", "more than once"), so no spec emits them.
    for (const kinds of ["[]", '["item", "item"]']) {
      expect(
        blockersAfter(fixture("zzwrite"), (t) =>
          t.replace('scopeKinds: ["item"]', `scopeKinds: ${kinds}`),
        ),
      ).toEqual(["frame:write-registrar"]);
    }
  });

  it("a cast or a registrar type carrying type arguments", () => {
    // `typeAnnotationName` reads only the head of a reference; the emitter writes neither generic.
    expect(
      blockersAfter(readOnlyKitWrite(), (t) =>
        t.replace("server as ConsentServer,", "server as ConsentServer<never>,"),
      ),
    ).toEqual(["frame:write-registrar"]);
    expect(
      blockersAfter(readOnlyKitWrite(), (t) =>
        t.replace(
          "(reg: ZodToolRegistrar, server: unknown)",
          "(reg: ZodToolRegistrar<never>, server: unknown)",
        ),
      ),
    ).toEqual(["frame:register-signature"]);
  });

  it("a shared-kit import naming anything but what the tools call for", () => {
    // An extra name, a dropped `requireProcessEnv` (a before-state read still calls it), and the
    // registrar primitives on a connector that builds no plain registrar.
    expect(
      blockersAfter(fixture("zzwriterest"), (t) =>
        t.replace("makeRestWriteToolRegistrar,", "makeRestWriteToolRegistrar,\n  bogusExtra,"),
      ),
    ).toEqual(["kit-import-mismatch"]);
    expect(
      blockersAfter(fixture("zzwriterest"), (t) => t.replace(/requireProcessEnv,?\s*/, "")),
    ).toEqual(["kit-import-mismatch"]);
    expect(
      blockersAfter(fixture("zzwriteonly"), (t) =>
        t.replace(
          /import \{([^}]*)\} from "..\/..\/..\/shared\/mcp-tool-kit.ts"/,
          'import {$1, createZodToolRegistrar } from "../../../shared/mcp-tool-kit.ts"',
        ),
      ),
    ).toEqual(["kit-import-mismatch"]);
    // A name aliased differently, a kit imported as a type, or imported twice.
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace("mcpJsonResult as jsonResult,", "mcpJsonResult as json2,"),
      ),
    ).toContain("kit-import-mismatch");
    expect(
      blockersAfter(fixture("zzwriterest"), (t) =>
        t.replace("import {\n  makeRestToolRegistrar,", "import type {\n  makeRestToolRegistrar,"),
      ),
    ).toEqual(["kit-import-mismatch"]);
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace(
          'import { z } from "zod";',
          'import { z } from "zod";\nimport { requireProcessEnv } from "../../../shared/mcp-tool-kit.ts";',
        ),
      ),
    ).toEqual(["kit-import-mismatch"]);
  });

  it("a consent import with an extra name", () => {
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace(
          "import { type ConsentServer, createWriteToolRegistrar }",
          "import { type ConsentServer, createWriteToolRegistrar, other }",
        ),
      ),
    ).toEqual(["frame:consent-import"]);
  });

  it("a scopeTargetOf with a template-literal kind or value", () => {
    for (const [from, to] of [
      ['({ kind: "item", value: args.itemId })', "({ kind: `item`, value: args.itemId })"],
      ['({ kind: "item", value: args.itemId })', '({ kind: "item", value: `${args.itemId}` })'],
    ] as const) {
      expect(blockersAfter(fixture("zzwrite"), (t) => t.replace(from, to))).toEqual(ZZWRITE_CALLS);
    }
  });

  it("a capturePreState with an extra member, or a block body", () => {
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace(
          "before: await zzwriteGet(`/v1/items/${encodeURIComponent(args.itemId)}`),",
          "before: await zzwriteGet(`/v1/items/${encodeURIComponent(args.itemId)}`),\n        at: 1,",
        ),
      ),
    ).toEqual(ZZWRITE_CALLS);
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace(
          "capturePreState: async (args) => ({\n        before: await zzwriteGet(`/v1/items/${encodeURIComponent(args.itemId)}`),\n      }),",
          "capturePreState: async (args) => {\n        return { before: await zzwriteGet(`/v1/items/${encodeURIComponent(args.itemId)}`) };\n      },",
        ),
      ),
    ).toEqual(ZZWRITE_CALLS);
  });

  it("a consent import in any but the emitted form", () => {
    expect(
      blockersAfter(fixture("zzwrite"), (t) =>
        t.replace(
          "import { type ConsentServer, createWriteToolRegistrar }",
          "import { createWriteToolRegistrar, type ConsentServer }",
        ),
      ),
    ).toEqual(["frame:consent-import"]);
  });

  it("a read registrar no read tool uses, beside the write registrar", () => {
    const kinds = blockersAfter(fixture("zzwriteonly"), (t) =>
      t.replace(
        "  const registerWriteTool =",
        "  const reg = createZodToolRegistrar(createRegisterSimpleTool(server));\n  const registerWriteTool =",
      ),
    );
    expect(kinds).toEqual(["consent:read-registrar-mismatch"]);
  });

  it("a write registered through the plain registrar, which is a read in a consent module", () => {
    // zzwrite_item_create re-registered through `reg`, its config dropped: beside the consent
    // registrar, only a configured tool can carry a write effect, so the manifest's "write" has
    // nowhere to go.
    const kinds = blockersAfter(fixture("zzwrite"), (t) =>
      t.replace(
        /registerWriteTool\(\n\s+"zzwrite_item_create",\n\s+\{[\s\S]*?\n\s+\},\n/,
        'reg(\n    "zzwrite_item_create",\n',
      ),
    );
    expect(kinds).toEqual(["manifest:unattributable-hitl"]);
  });

  it("a consent registrar no write tool uses", () => {
    // A read-only connector given the consent import, the ConsentServer parameter and the
    // registrar: everything the frame wants, and nothing that calls it.
    const readOnly = {
      ...fixture("zzwrite"),
      writeScope: undefined,
      tools: [{ name: "zzwrite_item_list", description: "List items.", path: "/v1/items" }],
    };
    const kinds = blockersAfter(readOnly, (t) =>
      t
        .replace(
          'import { z } from "zod";',
          [
            'import { z } from "zod";',
            'import { type ConsentServer, createWriteToolRegistrar } from "../../../shared/consent-kit.ts";',
          ].join("\n"),
        )
        .replace("server: { tool:", "server: ConsentServer & { tool:")
        .replace(
          "createRegisterSimpleTool(server));",
          [
            "createRegisterSimpleTool(server));",
            "  const registerWriteTool = createWriteToolRegistrar(server, {",
            '    connector: "zzwrite",',
            '    scopeEnv: "NIMBUS_MCP_ZZWRITE_WRITE_SCOPE",',
            '    scopeKinds: ["item"],',
            "  });",
          ].join("\n"),
        ),
    );
    expect(kinds).toEqual(["consent:write-registrar-mismatch"]);
  });

  it("a read-only-kit register function whose registrar name disagrees with its tools", () => {
    // `_reg` beside a read tool: the emitter names it `reg` exactly when a read tool uses it.
    expect(
      blockersAfter(readOnlyKitWrite(), (t) =>
        t.replace(
          "(reg: ZodToolRegistrar, server: unknown)",
          "(_reg: ZodToolRegistrar, server: unknown)",
        ),
      ),
    ).toEqual(["consent:read-registrar-mismatch"]);
    // A server parameter typed anything but `unknown`, or missing while the bootstrap passes one.
    expect(
      blockersAfter(readOnlyKitWrite(), (t) =>
        t.replace("server: unknown)", "server: ConsentServer)"),
      ),
    ).toEqual(["frame:register-signature"]);
    expect(blockersAfter(readOnlyKitWrite(), (t) => t.replace(", server: unknown)", ")"))).toEqual([
      "frame:register-signature",
    ]);
  });

  it("a rest-kit write factory in any but the emitted form", () => {
    const raw = fixture("zzwriterest");
    // Longhand, rather than the shorthand the emitter writes.
    expect(
      blockersAfter(raw, (t) =>
        t.replace("    registerWriteTool,\n", "    registerWriteTool: registerWriteTool,\n"),
      ),
    ).toEqual(["const-call:makeRestWriteToolRegistrar", "call:registerZzwriterestWriteTool"]);
    // A token other than the read factory's. On a recoverable write, so no before-state read —
    // which takes the write factory's token itself — refuses it first.
    const recoverable = {
      ...raw,
      tools: (raw.tools as Record<string, unknown>[]).map(({ preState: _p, ...t }) =>
        t.name === "zzwriterest_item_update" ? { ...t, recoverable: true } : t,
      ),
    };
    expect(
      blockersAfter(recoverable, (t) =>
        t.replace(
          '    registerWriteTool,\n    tokenEnv: "ZZWRITEREST_TOKEN",',
          '    registerWriteTool,\n    tokenEnv: "OTHER_TOKEN",',
        ),
      ),
    ).toEqual(["rest-write-factory-mismatch"]);
  });

  it("a rest-kit write factory whose name no title reproduces beside the read one", () => {
    const raw = fixture("zzwriterest");
    const kinds = blockersAfter(raw, (t) =>
      t.replaceAll("registerZzwriterestWriteTool", "registerZzWriteTool"),
    );
    expect(kinds).toEqual(["unrecognized-registrar-name"]);
  });
});
