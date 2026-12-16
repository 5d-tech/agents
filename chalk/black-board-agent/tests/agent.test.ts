// Drives the harness with the real SDK client over HTTP.
import { expect, test } from "bun:test";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { blackboardAgent, currentSceneId } from "../src/harness/agent.ts";

test("the opening turn installs the board with no model call", async () => {
  const agent = createAgentServer(
    blackboardAgent({ boardHtml: "<p>board</p>", debug: false }),
  );
  const server = Bun.serve({ port: 0, fetch: agent.fetch });
  const client = new AgentClient({
    baseUrl: `http://localhost:${server.port}`,
  });
  const session = await client.createSession();
  await session.connect();
  try {
    const deadline = Date.now() + 3000;
    while (!currentSceneId(session.log) && Date.now() < deadline)
      await Bun.sleep(10);
    expect(currentSceneId(session.log)).toBeDefined();
    await session.promptAndWait("draw a circle");
    // Still one installation: a prompt never reinstalls the board.
    expect(
      session.log.filter((e) => e.payload.type === "setScene"),
    ).toHaveLength(1);
  } finally {
    session.dispose();
    await server.stop(true);
  }
});
