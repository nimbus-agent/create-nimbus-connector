import { createConnectorServer } from "../../../shared/connector-server.ts";
import { registerZzwriteTools } from "./tools.ts";

const { server, start } = createConnectorServer({ name: "nimbus-zzwrite" });

registerZzwriteTools(server);

await start();
