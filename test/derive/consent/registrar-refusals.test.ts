/** Refusals of a write-safety element in the casts, imports, registrars and factories around the tools. */

import { beforeAll, describe, expect, it } from "bun:test";
import { initParser } from "../../../src/derive/ast.ts";
import { initFormatter } from "../../../src/format.ts";
import { rawFixture } from "../../support/fixtures.ts";
import { blockersAfter, readOnlyKitWrite } from "./consent-derivation.ts";

beforeAll(async () => {
  await initFormatter();
  await initParser();
});

describe("refuses every write-safety element in a form the emitter does not write", () => {
  const ZZWRITE_CALLS = ["call:reg", "call:registerWriteTool", "call:registerWriteTool"];

  it("a cast on a hand-rolled or rest-kit write connector's server", () => {
    for (const name of ["zzwrite", "zzwriterest"]) {
      expect(
        blockersAfter(rawFixture(name), (t) =>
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
      blockersAfter(rawFixture("zzwrite"), (t) =>
        t.replace('connector: "zzwrite"', 'connector: "other"'),
      ),
    ).toEqual(["frame:write-registrar"]);
    expect(
      blockersAfter(rawFixture("zzwrite"), (t) =>
        t.replace("NIMBUS_MCP_ZZWRITE_WRITE_SCOPE", "ZZWRITE_WRITE_SCOPE"),
      ),
    ).toEqual(["frame:write-registrar"]);
    expect(
      blockersAfter(rawFixture("zzwrite"), (t) =>
        t.replace('scopeKinds: ["item"],', 'scopeKinds: ["item"],\n    budget: 3,'),
      ),
    ).toEqual(["frame:write-registrar"]);
  });

  it("a server typed without ConsentServer beside a write registrar, and with it beside none", () => {
    expect(
      blockersAfter(rawFixture("zzwrite"), (t) =>
        t.replace("server: ConsentServer & {", "server: {"),
      ),
    ).toEqual(["frame:register-signature"]);
    const readOnly = {
      ...rawFixture("zzwrite"),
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
        blockersAfter(rawFixture("zzwrite"), (t) =>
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
      blockersAfter(rawFixture("zzwriterest"), (t) =>
        t.replace("makeRestWriteToolRegistrar,", "makeRestWriteToolRegistrar,\n  bogusExtra,"),
      ),
    ).toEqual(["kit-import-mismatch"]);
    expect(
      blockersAfter(rawFixture("zzwriterest"), (t) => t.replace(/requireProcessEnv,?\s*/, "")),
    ).toEqual(["kit-import-mismatch"]);
    expect(
      blockersAfter(rawFixture("zzwriteonly"), (t) =>
        t.replace(
          /import \{([^}]*)\} from "..\/..\/..\/shared\/mcp-tool-kit.ts"/,
          'import {$1, createZodToolRegistrar } from "../../../shared/mcp-tool-kit.ts"',
        ),
      ),
    ).toEqual(["kit-import-mismatch"]);
    // A name aliased differently, a kit imported as a type, or imported twice.
    expect(
      blockersAfter(rawFixture("zzwrite"), (t) =>
        t.replace("mcpJsonResult as jsonResult,", "mcpJsonResult as json2,"),
      ),
    ).toContain("kit-import-mismatch");
    expect(
      blockersAfter(rawFixture("zzwriterest"), (t) =>
        t.replace("import {\n  makeRestToolRegistrar,", "import type {\n  makeRestToolRegistrar,"),
      ),
    ).toEqual(["kit-import-mismatch"]);
    expect(
      blockersAfter(rawFixture("zzwrite"), (t) =>
        t.replace(
          'import { z } from "zod";',
          'import { z } from "zod";\nimport { requireProcessEnv } from "../../../shared/mcp-tool-kit.ts";',
        ),
      ),
    ).toEqual(["kit-import-mismatch"]);
  });

  it("a consent import with an extra name", () => {
    expect(
      blockersAfter(rawFixture("zzwrite"), (t) =>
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
      expect(blockersAfter(rawFixture("zzwrite"), (t) => t.replace(from, to))).toEqual(
        ZZWRITE_CALLS,
      );
    }
  });

  it("a capturePreState with an extra member, or a block body", () => {
    expect(
      blockersAfter(rawFixture("zzwrite"), (t) =>
        t.replace(
          "before: await zzwriteGet(`/v1/items/${encodeURIComponent(args.itemId)}`),",
          "before: await zzwriteGet(`/v1/items/${encodeURIComponent(args.itemId)}`),\n        at: 1,",
        ),
      ),
    ).toEqual(ZZWRITE_CALLS);
    expect(
      blockersAfter(rawFixture("zzwrite"), (t) =>
        t.replace(
          "capturePreState: async (args) => ({\n        before: await zzwriteGet(`/v1/items/${encodeURIComponent(args.itemId)}`),\n      }),",
          "capturePreState: async (args) => {\n        return { before: await zzwriteGet(`/v1/items/${encodeURIComponent(args.itemId)}`) };\n      },",
        ),
      ),
    ).toEqual(ZZWRITE_CALLS);
  });

  it("a consent import in any but the emitted form", () => {
    expect(
      blockersAfter(rawFixture("zzwrite"), (t) =>
        t.replace(
          "import { type ConsentServer, createWriteToolRegistrar }",
          "import { createWriteToolRegistrar, type ConsentServer }",
        ),
      ),
    ).toEqual(["frame:consent-import"]);
  });

  it("a read registrar no read tool uses, beside the write registrar", () => {
    const kinds = blockersAfter(rawFixture("zzwriteonly"), (t) =>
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
    const kinds = blockersAfter(rawFixture("zzwrite"), (t) =>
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
      ...rawFixture("zzwrite"),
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
    const raw = rawFixture("zzwriterest");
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
    const raw = rawFixture("zzwriterest");
    const kinds = blockersAfter(raw, (t) =>
      t.replaceAll("registerZzwriterestWriteTool", "registerZzWriteTool"),
    );
    expect(kinds).toEqual(["unrecognized-registrar-name"]);
  });
});
