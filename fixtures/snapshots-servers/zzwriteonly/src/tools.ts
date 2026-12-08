import { z } from "zod";
import { type ConsentServer, createWriteToolRegistrar } from "../../../shared/consent-kit.ts";
import { createJsonSender } from "../../../shared/env-json-api.ts";
import { mcpJsonResult as jsonResult } from "../../../shared/mcp-tool-kit.ts";

function headers(): Record<string, string> {
  const t = process.env["ZZWRITEONLY_TOKEN"]?.trim();
  if (t === undefined || t === "") {
    throw new Error("ZZWRITEONLY_TOKEN is not set");
  }
  return { Authorization: `Bearer ${t}`, Accept: "application/json" };
}

const zzGetSend = createJsonSender({
  base: "https://api.zzwriteonly.test",
  label: "ZZ Write Only",
  headers,
});

export const ZZWRITEONLY_TOOL_NAMES = ["zzwriteonly_item_create"] as const;

export function registerZzwriteonlyTools(
  server: ConsentServer & { tool: (...args: never) => unknown },
): void {
  const registerWriteTool = createWriteToolRegistrar(server, {
    connector: "zzwriteonly",
    scopeEnv: "NIMBUS_MCP_ZZWRITEONLY_WRITE_SCOPE",
    scopeKinds: ["item"],
  });

  registerWriteTool(
    "zzwriteonly_item_create",
    {
      mutates: "item.create",
      recoverable: true,
      scopeTargetOf: (args) => ({ kind: "item", value: args.title }),
    },
    "Create an item.",
    z.object({ title: z.string().min(1), draft: z.boolean().optional() }),
    async (p) => {
      return jsonResult(await zzGetSend("POST", "/v1/items", { title: p.title, draft: p.draft }));
    },
  );
}
