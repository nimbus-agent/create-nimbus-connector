import { z } from "zod";
import { type ConsentServer, createWriteToolRegistrar } from "../../../shared/consent-kit.ts";
import { mcpJsonResult as jsonResult } from "../../../shared/mcp-tool-kit.ts";

function headers(): Record<string, string> {
  const t = process.env["ZZWRITEONLY_TOKEN"]?.trim();
  if (t === undefined || t === "") {
    throw new Error("ZZWRITEONLY_TOKEN is not set");
  }
  return { Authorization: `Bearer ${t}`, Accept: "application/json" };
}

async function zzGetSend(path: string, method: string, body: string | undefined): Promise<unknown> {
  const res = await fetch(`https://api.zzwriteonly.test${path}`, {
    method,
    headers: { ...headers(), "Content-Type": "application/json" },
    ...(body === undefined ? {} : { body }),
  });
  const text = await res.text();
  if (!res.ok) {
    throw new Error(`ZZ Write Only ${String(res.status)}: ${text.slice(0, 400)}`);
  }
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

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
      return jsonResult(
        await zzGetSend("/v1/items", "POST", JSON.stringify({ title: p.title, draft: p.draft })),
      );
    },
  );
}
