// Test-only real Portal process and worker. Prompts are snippets; any external tool call fails.

import { fileURLToPath } from "node:url";
import { createAgentServer } from "@portal-protocol/core/v1";
import { execute } from "../../src/execute.ts";
import { SavedResults } from "../../src/saved-results.ts";
import { Workspace } from "../../src/workspace.ts";
import { FilesRootStore } from "../../vendor/axe-kit/files-store.ts";

const agent = createAgentServer({
  name: "Workspace test",
  files: { store: new FilesRootStore(process.argv[2]!) },
  runTurn: async (ctx) => {
    const command = ctx.history.findLast(
      (e) =>
        e.payload.type === "echoCommand" && e.payload.command.type === "prompt",
    )?.payload;
    if (command?.type !== "echoCommand" || command.command.type !== "prompt")
      throw Error("Missing prompt");
    const code = command.command.content
      .filter((b) => b.type === "text")
      .map((b) => b.text)
      .join("\n");
    const workspace = new Workspace(ctx, new SavedResults(ctx.history));
    const result = await execute(code, {
      signal: ctx.signal,
      workerPath: fileURLToPath(new URL("../../src/child.ts", import.meta.url)),
      invoke: async () => {
        throw Error("Provider dispatch forbidden in local helper test");
      },
      retrieve: (name, args) => workspace.call(name, args),
    });
    ctx.message().text(JSON.stringify(result));
  },
});
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: agent.fetch,
});
console.log(server.port);
