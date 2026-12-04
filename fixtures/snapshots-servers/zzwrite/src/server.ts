import { createConnectorServer } from "../../../shared/connector-server.ts";
import { registerZzwriteTools } from "./tools.ts";

const { server, start } = createConnectorServer({ name: "nimbus-zzwrite", version: "0.1.0" });

registerZzwriteTools(server);

await start();
