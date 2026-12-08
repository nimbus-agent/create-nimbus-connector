import { createConnectorServer } from "../../../shared/connector-server.ts";
import { registerZzcliwriteTools } from "./tools.ts";

const { server, start } = createConnectorServer({ name: "nimbus-zzcliwrite", version: "0.1.0" });

registerZzcliwriteTools(server);

await start();
