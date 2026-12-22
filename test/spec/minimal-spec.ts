/** The smallest spec parseSpec accepts, which the spec tests vary. */

export const MINIMAL = {
  name: "newrelic",
  displayName: "New Relic",
  description: "New Relic connector.",
  serviceLabel: "New Relic",
  style: "hand-rolled",
  network: ["api.newrelic.com"],
  env: [{ vars: ["NEW_RELIC_API_KEY"], local: "apiKey", bindings: ["k"], required: true }],
  fetchHelper: {
    local: "nrGet",
    base: "https://api.newrelic.com",
    inlineHeaders: { "X-Api-Key": "${env.apiKey}", Accept: "application/json" },
  },
  tools: [
    {
      name: "newrelic_application_list",
      description: "List APM applications.",
      path: "/v2/applications.json",
    },
  ],
};

export const stageCBase = {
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
};

export const stageCTool = (o: Record<string, unknown>) => ({
  ...stageCBase,
  tools: [{ name: "zz_a", description: "A.", ...o }],
});
