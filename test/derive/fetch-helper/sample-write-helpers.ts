/** A read and write helper pair sharing one connector, and the recognizer run over the write one. */

import { parseModule } from "../../../src/derive/ast.ts";
import { createClaimSet } from "../../../src/derive/claims.ts";
import {
  type FetchHelperFields,
  recognizeWriteHelper,
} from "../../../src/derive/server/fetch-helper.ts";

// ---------------------------------------------------------------------------
// The write helper — renderWriteHelper. Emitted IFF some tool is non-GET, and carrying no spec
// field of its own: every line is derived from `fetchHelper`, `serviceLabel` and that fact. So it
// is claimed-and-verified whenever a read helper stands beside it, and is the module's ONLY
// source of those fields when one does not (a connector whose every tool is a write emits no read
// helper at all — see renderReadHelper).
// ---------------------------------------------------------------------------

/**
 * The two helpers a spec with one GET and one POST emits, hand-written here and PINNED against
 * real emitter output by the first test below — so a formatting or shape change in
 * renderWriteHelper fails loudly rather than leaving these constants quietly describing a shape
 * the emitter stopped writing.
 */
export const ZZ_BOTH_READ = [
  "async function zzGet(path: string): Promise<unknown> {",
  "  const res = await fetch(`https://api.zzboth.test${path}`, { headers: headers() });",
  "  const text = await res.text();",
  "  if (!res.ok) {",
  "    throw new Error(`ZZ Both ${String(res.status)}: ${text.slice(0, 400)}`);",
  "  }",
  "  return JSON.parse(text) as unknown;",
  "}",
].join("\n");

export const ZZ_BOTH_WRITE = [
  "async function zzGetSend(path: string, method: string, body: string | undefined): Promise<unknown> {",
  "  const res = await fetch(`https://api.zzboth.test${path}`, {",
  "    method,",
  '    headers: { ...headers(), "Content-Type": "application/json" },',
  "    ...(body === undefined ? {} : { body }),",
  "  });",
  "  const text = await res.text();",
  "  if (!res.ok) {",
  "    throw new Error(`ZZ Both ${String(res.status)}: ${text.slice(0, 400)}`);",
  "  }",
  "  try {",
  "    return JSON.parse(text) as unknown;",
  "  } catch {",
  "    return null;",
  "  }",
  "}",
].join("\n");

/** One GET and one POST, so renderReadHelper and renderWriteHelper both fire. */
export const ZZ_BOTH_SPEC = {
  name: "zzboth",
  displayName: "ZZ Both",
  description: "Fixture for a module carrying both fetch helpers.",
  serviceLabel: "ZZ Both",
  style: "hand-rolled",
  env: [{ vars: ["ZZBOTH_TOKEN"], local: "headers", auth: "bearer" }],
  // The hand-written helpers the write tests read (`handWritten`): on the servers target a spec like this
  // one otherwise fetches through the shared JSON client — see json-api.test.ts.
  fetchHelper: {
    local: "zzGet",
    base: "https://api.zzboth.test",
    headers: "headers",
    handWritten: true,
  },
  tools: [
    { name: "zzboth_item_list", description: "List items.", path: "/v1/items", args: {} },
    {
      name: "zzboth_item_create",
      description: "Create an item.",
      method: "POST",
      effect: "write",
      args: { title: { type: "string", min: 1 } },
      path: "/v1/items",
    },
  ],
};

export function runWrite(source: string, readHelper?: FetchHelperFields) {
  const statements = parseModule(source);
  const claims = createClaimSet();
  const matched = recognizeWriteHelper(statements, claims, readHelper);
  return {
    fields: matched?.fields,
    passthrough: matched?.passthrough,
    awaitedHeaders: matched?.awaitedHeaders,
    claims,
    statements,
  };
}
