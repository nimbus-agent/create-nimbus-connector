import { createConnectorServer } from "../../../shared/connector-server.ts";
import { registerZzwriterestTools } from "./tools.ts";

const { server, start } = createConnectorServer({ name: "nimbus-zzwriterest" });

registerZzwriterestTools(server);

await start();
