import { z } from "zod";
import {
  cliArg,
  createCliJsonRunner,
  gcloudEnv,
  gcloudProjectArgs,
} from "../../../shared/cli-json-kit.ts";
import { type ConsentServer, createWriteToolRegistrar } from "../../../shared/consent-kit.ts";
import {
  createRegisterSimpleTool,
  createZodToolRegistrar,
  mcpJsonResult as jsonResult,
} from "../../../shared/mcp-tool-kit.ts";
import { nimbusSpawn } from "../../../shared/nimbus-spawn.ts";
import { runCliOkThrowing } from "../../../shared/run-cli-json.ts";

const zzgcloud = createCliJsonRunner(
  {
    argv: (args) => ["gcloud", "zzservice", ...args, ...gcloudProjectArgs(), "--format", "json"],
    label: "ZZCliWrite",
    emptyResult: [],
    env: gcloudEnv,
  },
  nimbusSpawn,
);

export const ZZCLIWRITE_TOOL_NAMES = [
  "zzcliwrite_list",
  "zzcliwrite_restart",
  "zzcliwrite_delete",
] as const;

export function registerZzcliwriteTools(
  server: ConsentServer & { tool: (...args: never) => unknown },
): void {
  const reg = createZodToolRegistrar(createRegisterSimpleTool(server));
  const registerWriteTool = createWriteToolRegistrar(server, {
    connector: "zzcliwrite",
    scopeEnv: "NIMBUS_MCP_ZZCLIWRITE_WRITE_SCOPE",
    scopeKinds: ["project"],
  });

  reg("zzcliwrite_list", "List instances.", z.object({}), async () => {
    const args = ["instances", "list"];
    return jsonResult(await zzgcloud(args));
  });

  registerWriteTool(
    "zzcliwrite_restart",
    {
      mutates: "zzcliwrite.instance.restart",
      recoverable: true,
      scopeTargetOf: (args) => ({ kind: "project", value: args.project }),
    },
    "Restart an instance.",
    z.object({ project: cliArg, instance: cliArg, zone: cliArg.optional() }),
    async (p) => {
      const args = ["instances", "restart", p.instance];
      if (p.zone !== undefined) {
        args.push("--zone", p.zone);
      }
      await runCliOkThrowing(
        ["gcloud", "zzservice", ...args, ...gcloudProjectArgs(), "--format", "json"],
        gcloudEnv(),
      );
      return jsonResult({ ok: true });
    },
  );

  registerWriteTool(
    "zzcliwrite_delete",
    {
      mutates: "zzcliwrite.instance.delete",
      recoverable: false,
      scopeTargetOf: (args) => ({ kind: "project", value: args.project }),
      capturePreState: async (args) => ({
        before: await zzgcloud(["instances", "describe", args.instance]),
      }),
    },
    "Delete an instance.",
    z.object({ project: cliArg, instance: cliArg }),
    async (p) => {
      const args = ["instances", "delete", p.instance, "--quiet"];
      await runCliOkThrowing(
        ["gcloud", "zzservice", ...args, ...gcloudProjectArgs(), "--format", "json"],
        gcloudEnv(),
      );
      return jsonResult({ ok: true });
    },
  );
}
