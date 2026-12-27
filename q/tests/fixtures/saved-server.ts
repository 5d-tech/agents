// Real disposable Q server process for the restart regression. Only localhost synthetic services are supplied.

import { fileURLToPath } from "node:url";
import { createAgentServer } from "@portal-protocol/core/v1";
import { runTurn } from "../../src/harness.ts";
import { createRuntimeTools } from "../../vendor/axe-kit/runtime-tools.ts";

const [modelUrl, runtimeUrl] = process.argv.slice(2);
const agent = createAgentServer({
  name: "Restart regression",
  runTurn: (ctx) =>
    runTurn(ctx, {
      runtime: createRuntimeTools({ mcpUrl: runtimeUrl!, bearer: "synthetic" }),
      model: {
        completionsUrl: modelUrl!,
        bearer: "synthetic",
        model: "test",
        via: "direct",
        aliases: {},
      },
      workerPath: fileURLToPath(new URL("../../src/child.ts", import.meta.url)),
    }),
});
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: agent.fetch,
});
console.log(server.port);
