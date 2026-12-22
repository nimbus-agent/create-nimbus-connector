/** The connector specs the runtime harness generates. */

/* ------------------------------------------------------------------------------------------ *
 * Specs
 * ------------------------------------------------------------------------------------------ */

/**
 * What every scenario's connector shares: it talks to the loopback fake API only, and its error
 * label is its display name.
 */
function loopbackConnector(
  name: string,
  displayName: string,
  description: string,
  style = "hand-rolled",
) {
  return {
    name,
    displayName,
    description,
    serviceLabel: displayName,
    style,
    network: ["127.0.0.1"],
    syncInterval: 300,
    minNimbusVersion: "0.2.0",
  };
}

/** A bearer-auth connector exercising path interpolation, bodies, booleans and errors. */
export function bearerSpec(base: string): unknown {
  return {
    ...loopbackConnector("rtbearer", "RtBearer", "Runtime acceptance connector."),
    env: [{ vars: ["RTBEARER_TOKEN"], local: "headers", bindings: ["t"], auth: "bearer" }],
    fetchHelper: { local: "rtGet", base, headers: "headers" },
    writeScope: { kinds: ["item"] },
    tools: [
      {
        name: "rt_list",
        description: "List items.",
        path: "/items?flag=${arg.flag|bool}",
        args: { flag: { type: "boolean", optional: true } },
      },
      {
        name: "rt_get",
        description: "Get one item.",
        path: "/items/${arg.id|enc}",
        args: { id: { type: "string" } },
      },
      {
        name: "rt_create",
        description: "Create an item.",
        path: "/items",
        method: "POST",
        effect: "write",
        mutates: "item.create",
        recoverable: true,
        scopeTarget: { kind: "item", arg: "title" },
        args: {
          title: { type: "string" },
          draft: { type: "boolean", optional: true },
          size: { type: "number", optional: true, default: 20 },
        },
      },
      {
        name: "rt_patch",
        description: "Patch an item.",
        path: "/items/${arg.id|enc}",
        method: "PATCH",
        effect: "write",
        mutates: "item.update",
        recoverable: false,
        scopeTarget: { kind: "item", arg: "id" },
        preState: { path: "/items/${arg.id|enc}" },
        args: { id: { type: "string" }, title: { type: "string" } },
      },
      {
        name: "rt_remove",
        description: "Remove an item.",
        path: "/items/${arg.id|enc}",
        method: "DELETE",
        effect: "delete",
        mutates: "item.delete",
        recoverable: false,
        scopeTarget: { kind: "item", arg: "id" },
        preState: { path: "/items/${arg.id|enc}" },
        args: { id: { type: "string" } },
      },
      { name: "rt_boom", description: "Trigger a 500.", path: "/boom" },
    ],
  };
}

/** A client-credentials connector, to observe the token exchange and its caching. */
export function ccSpec(base: string): unknown {
  return {
    ...loopbackConnector("rtcc", "RtCc", "Runtime acceptance client-credentials connector."),
    env: [
      {
        vars: ["RTCC_CLIENT_ID", "RTCC_CLIENT_SECRET"],
        local: "authHeaders",
        auth: "client-credentials",
        tokenUrl: `${base}/oauth/token`,
        credentialsIn: "body",
      },
    ],
    fetchHelper: { local: "ccGet", base, headers: "authHeaders" },
    tools: [{ name: "cc_list", description: "List.", path: "/items" }],
  };
}

/**
 * rest-kit, whose writes take a completely different route: makeRestToolRegistrar in the
 * SDK builds the request from a `buildInit` callback, so none of the hand-rolled fetch
 * helper's code runs. That path had never been executed either.
 */
export function restKitSpec(base: string): unknown {
  return {
    ...loopbackConnector("rtrest", "RtRest", "Runtime acceptance rest-kit connector.", "rest-kit"),
    env: [{ vars: ["RTREST_TOKEN"], local: "authHeaders", bindings: ["t"], auth: "bearer" }],
    fetchHelper: { local: "rtRestFetch", base },
    writeScope: { kinds: ["item"] },
    tools: [
      { name: "rr_list", description: "List.", path: "/items" },
      {
        name: "rr_create",
        description: "Create.",
        path: "/items",
        method: "POST",
        effect: "write",
        mutates: "item.create",
        recoverable: true,
        scopeTarget: { kind: "item", arg: "title" },
        args: { title: { type: "string" }, draft: { type: "boolean", optional: true } },
      },
      {
        name: "rr_patch",
        description: "Patch.",
        path: "/items/${arg.id|enc}",
        method: "PATCH",
        effect: "write",
        mutates: "item.update",
        recoverable: false,
        scopeTarget: { kind: "item", arg: "id" },
        preState: { path: "/items/${arg.id|enc}" },
        args: { id: { type: "string" }, title: { type: "string" } },
      },
    ],
  };
}

/**
 * A hand-rolled connector with one query-declaring GET tool, whose base has a path
 * component (`/v2`) — the shape every source-level check (compile, string assertion,
 * byte-diff) could pass while the actual request still doubled that path component onto
 * itself. Only a request actually made can prove it does not: buildPath/the handler return
 * an ABSOLUTE URL (`` `${u}` ``, tools-hand.ts/tools-rest.ts) to avoid the base being
 * prepended twice, and the fetch helper has to recognise and pass that absolute form
 * through untouched (fetch-helper.ts's `hasQueryTool` gate) rather than treating it as a
 * bare path and prepending the base again.
 */
export function querySpec(base: string): unknown {
  return {
    ...loopbackConnector("rtquery", "RtQuery", "Runtime acceptance query-parameter connector."),
    env: [{ vars: ["RTQUERY_TOKEN"], local: "headers", bindings: ["t"], auth: "bearer" }],
    // The path component ("/v2") is the whole point: a base with no path (api.github.com)
    // cannot distinguish "doubled" from "correct" — the doubling has nothing to duplicate.
    fetchHelper: { local: "rtqGet", base: `${base}/v2`, headers: "headers" },
    tools: [
      {
        name: "rtq_list",
        description: "List items, filtered.",
        path: "/items",
        args: {
          limit: { type: "number", optional: true, default: 10 },
          after: { type: "string", optional: true },
        },
        query: [
          { name: "limit", arg: "limit" },
          { name: "after", arg: "after", omitWhen: "empty" },
        ],
      },
    ],
  };
}

/** auth: "headers" — a named header rather than Authorization: Bearer. */
export function headersSpec(base: string): unknown {
  return {
    ...loopbackConnector("rthdr", "RtHdr", "Runtime acceptance header-auth connector."),
    env: [
      {
        vars: ["RTHDR_KEY"],
        local: "headers",
        bindings: ["k"],
        auth: "headers",
        headerNames: ["X-Api-Key"],
      },
    ],
    fetchHelper: { local: "hdrGet", base, headers: "headers" },
    tools: [{ name: "hdr_list", description: "List.", path: "/items" }],
  };
}

/** Same as ccSpec, but its token endpoint mints a 2-second token. */
export function shortTokenSpec(base: string): unknown {
  const spec = ccSpec(base) as {
    name: string;
    displayName: string;
    serviceLabel: string;
    env: Array<{ tokenUrl: string; local: string }>;
    fetchHelper: { local: string; headers: string };
  };
  return {
    ...spec,
    name: "rtshort",
    displayName: "RtShort",
    serviceLabel: "RtShort",
    // credentialsIn: "basic" here and "body" in ccSpec, so both placements are executed
    // without a fourth install.
    env: [{ ...spec.env[0]!, tokenUrl: `${base}/oauth/token?short`, credentialsIn: "basic" }],
    fetchHelper: { ...spec.fetchHelper, local: "shortGet" },
  };
}
