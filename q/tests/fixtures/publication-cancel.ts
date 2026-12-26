import { fileURLToPath } from "node:url";
// Subprocess fixture: real Portal, harness, file store and publisher; synthetic model/runtime only.
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { agencyFileStore } from "../../src/agency-files.ts";
import { limits } from "../../src/config.ts";
import { runTurn } from "../../src/harness.ts";
import { runtimeFixture } from "../runtime-fixture.ts";

const root = process.env.Q_PUBLISH_ROOT!,
  ready = process.env.Q_READY!;
const runtime = runtimeFixture();
const deadlineMode = process.env.Q_DEADLINE === "true";
// Allow startup of the real execution worker and publisher before timing out the cell.
if (deadlineMode) limits.executionMs = 2000;
let requests = 0;
const model = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch() {
    if (requests++)
      return Response.json({
        choices: [
          { message: { role: "assistant", content: "Execution stopped." } },
        ],
      });
    return Response.json({
      choices: [
        {
          message: {
            role: "assistant",
            tool_calls: [
              {
                id: "write",
                type: "function",
                function: {
                  name: "execute_code",
                  arguments: JSON.stringify({
                    code: 'return await files.write({name:"report.md",text:"report"})',
                  }),
                },
              },
            ],
          },
        },
      ],
    });
  },
});
const agent = createAgentServer({
  name: "Test",
  files: { store: agencyFileStore(root) },
  runTurn: (ctx) =>
    runTurn(ctx, {
      runtime: runtime.runtime,
      workerPath: fileURLToPath(new URL("../../src/child.ts", import.meta.url)),
      model: {
        completionsUrl: `http://127.0.0.1:${model.port}`,
        bearer: "synthetic",
        model: "test",
        via: "direct",
        aliases: {},
      },
    }),
});
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: agent.fetch,
});
const session = await new AgentClient({
  baseUrl: `http://127.0.0.1:${server.port}`,
}).createSession({ platform: "test" });
try {
  const pending = session.promptAndWait("Create report");
  const deadline = Date.now() + 3000;
  while (!(await Bun.file(ready).exists())) {
    if (Date.now() > deadline) throw Error("publisher did not start");
    await Bun.sleep(5);
  }
  const prompt = session.log.findLast(
    (e) =>
      e.payload.type === "echoCommand" && e.payload.command.type === "prompt",
  );
  if (
    prompt?.payload.type !== "echoCommand" ||
    prompt.payload.command.type !== "prompt"
  )
    throw Error("no prompt");
  if (!deadlineMode) await session.cancel(prompt.payload.command.turnId);
  await pending;
  // Await publisher death independently before inspecting the completed turn audit.
  const pid = Number(await Bun.file(ready).text());
  while (true) {
    try {
      process.kill(pid, 0);
    } catch {
      break;
    }
    if (Date.now() > deadline) throw Error("publisher survived cancellation");
    await Bun.sleep(5);
  }
  console.log(
    JSON.stringify({
      files: session.log.filter((e) => e.payload.type === "fileAdded").length,
      ended: session.log.some((e) => e.payload.type === "turnEnd"),
    }),
  );
} finally {
  await session.close();
  server.stop(true);
  model.stop(true);
  runtime.server.stop(true);
}
