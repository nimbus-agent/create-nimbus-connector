import { z } from "zod";
import { type ConsentServer, createWriteToolRegistrar } from "../../../shared/consent-kit.ts";
import {
  createRegisterSimpleTool,
  createZodToolRegistrar,
  requireProcessEnv,
} from "../../../shared/mcp-tool-kit.ts";
import {
  makeRestToolRegistrar,
  makeRestWriteToolRegistrar,
} from "../../../shared/rest-tool-kit.ts";

async function zzwriteRestFetch(
  token: string,
  path: string,
  init?: RequestInit,
): Promise<{ ok: boolean; status: number; json: unknown; text: string }> {
  const url = path.startsWith("http") ? path : `https://api.zzwriterest.test${path}`;
  const res = await fetch(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      ...(init?.headers as Record<string, string> | undefined),
    },
  });
  const text = await res.text();
  let json: unknown;
  try {
    json = JSON.parse(text) as unknown;
  } catch {
    json = null;
  }
  return { ok: res.ok, status: res.status, json, text };
}

export const ZZWRITEREST_TOOL_NAMES = ["zzwriterest_item_list", "zzwriterest_item_update"] as const;

export function registerZzwriterestTools(
  server: ConsentServer & { tool: (...args: never) => unknown },
): void {
  const reg = createZodToolRegistrar(createRegisterSimpleTool(server));
  const registerWriteTool = createWriteToolRegistrar(server, {
    connector: "zzwriterest",
    scopeEnv: "NIMBUS_MCP_ZZWRITEREST_WRITE_SCOPE",
    scopeKinds: ["item"],
  });

  const registerZzwriterestTool = makeRestToolRegistrar({
    registrar: reg,
    tokenEnv: "ZZWRITEREST_TOKEN",
    serviceLabel: "ZZ Write Rest",
    fetch: zzwriteRestFetch,
  });

  const registerZzwriterestWriteTool = makeRestWriteToolRegistrar({
    registerWriteTool,
    tokenEnv: "ZZWRITEREST_TOKEN",
    serviceLabel: "ZZ Write Rest",
    fetch: zzwriteRestFetch,
  });

  registerZzwriterestTool("zzwriterest_item_list", "List items.", z.object({}), () => "/v1/items");

  registerZzwriterestWriteTool(
    "zzwriterest_item_update",
    {
      mutates: "item.update",
      recoverable: false,
      scopeTargetOf: (args) => ({ kind: "item", value: args.itemId }),
      capturePreState: async (args) => {
        const res = await zzwriteRestFetch(
          requireProcessEnv("ZZWRITEREST_TOKEN"),
          `/v1/items/${encodeURIComponent(args.itemId)}`,
        );
        if (!res.ok) {
          throw new Error(`ZZ Write Rest ${String(res.status)}: ${res.text.slice(0, 300)}`);
        }
        return { before: res.json };
      },
    },
    "Update an item's title.",
    z.object({
      itemId: z.string().min(1),
      title: z.string().min(1),
      mode: z.string().optional(),
      notify: z.boolean().optional(),
    }),
    (parsed) => {
      const mode = parsed.mode ?? "merge";
      return `/v1/items/${encodeURIComponent(parsed.itemId)}?mode=${mode}`;
    },
    (parsed) => ({
      method: "PATCH",
      body: JSON.stringify({
        title: parsed.title,
        mode: parsed.mode ?? "merge",
        notify: parsed.notify,
      }),
    }),
  );
}
