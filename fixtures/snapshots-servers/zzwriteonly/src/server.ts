import { createConnectorServer } from "../../../shared/connector-server.ts";
import { registerZzwriteonlyTools } from "./tools.ts";

const { server, start } = createConnectorServer({ name: "nimbus-zzwriteonly" });

registerZzwriteonlyTools(server);

await start();
