import { createConnectorServer } from "../../../shared/connector-server.ts";
import { registerZzwriterestTools } from "./tools.ts";

const { server, start } = createConnectorServer({ name: "nimbus-zzwriterest", version: "0.1.0" });

registerZzwriterestTools(server);

await start();
