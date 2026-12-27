import { createConnectorServer } from "../../../shared/connector-server.ts";
import { registerZzcliwriteTools } from "./tools.ts";

const { server, start } = createConnectorServer({ name: "nimbus-zzcliwrite" });

registerZzcliwriteTools(server);

await start();
