import { createConnectorServer } from "../../../shared/connector-server.ts";
import { registerZzwriteonlyTools } from "./tools.ts";

const { server, start } = createConnectorServer({ name: "nimbus-zzwriteonly", version: "0.1.0" });

registerZzwriteonlyTools(server);

await start();
