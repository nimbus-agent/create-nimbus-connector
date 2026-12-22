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
import { initParser } from "../../src/derive/ast.ts";
import { initFormatter } from "../../src/format.ts";
import { parseSpec, WRITE_SAFETY_TOOL_FIELDS } from "../../src/spec.ts";
import {
  ARCHIVE,
  blockersAfter,
  derive,
  emit,
  fixture,
  readOnlyKitWrite,
} from "./consent/consent-derivation.ts";

beforeAll(async () => {
  await initFormatter();
  await initParser();
});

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
});
