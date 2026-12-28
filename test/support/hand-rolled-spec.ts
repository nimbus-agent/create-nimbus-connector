/** A minimal hand-rolled connector around whatever tools a test is about. */
import type { ConnectorSpec } from "../../src/spec.ts";
import { parseSpecSansWriteSafety } from "./write-safety.ts";

export function handRolledSpec(tools: unknown[]): ConnectorSpec {
  return parseSpecSansWriteSafety({
    name: "zz",
    title: "Zz",
    displayName: "Zz",
    description: "d.",
    serviceLabel: "Zz",
    style: "hand-rolled",
    network: ["api.zz.test"],
    syncInterval: 300,
    minNimbusVersion: "0.2.0",
    env: [{ vars: ["ZZ_TOKEN"], local: "headers", bindings: ["t"], auth: "bearer" }],
    fetchHelper: { local: "zzGet", base: "https://api.zz.test", headers: "headers" },
    tools,
  });
}
