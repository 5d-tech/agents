// Real Portal history and workspace persistence; no model or connector calls.
// Compaction diagnostics cannot consume the durable task/evidence quota.
import { expect, test } from "bun:test";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { recordLocal } from "../src/local-records";
import { SavedResults } from "../src/saved-results";
import { Workspace } from "../src/workspace";

test("compaction diagnostics leave room for durable task checkpoints on later turns", async () => {
  const agent = createAgentServer({
    name: "Checkpoint quota",
    runTurn: async (ctx) => {
      const text = ctx.prompt
        .filter((b) => b.type === "text")
        .map((b) => b.text)
        .join("");
      if (text === "seed") {
        for (let i = 0; i < 130; i++)
          recordLocal(ctx, "compaction attempt", {
            kind: "compactionAttempt",
            key: `batch-${i}`,
          });
        ctx.message().text("seeded");
        return;
      }
      const workspace = new Workspace(ctx, new SavedResults(ctx.history));
      await workspace.call("task_save", {
        name: "handoff",
        revision: 0,
        objective: "Finish handoff",
        constraints: ["Permission denied"],
        completed: [],
        pending: ["Reconcile uncertain action"],
        sources: [],
      });
      ctx.message().text(JSON.stringify(workspace.recoveryReferences()));
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "test" });
  try {
    await chat.promptAndWait("seed");
    const result = await chat.promptAndWait("save");
    expect(result.turnEnd.stopReason).toBe("endTurn");
    expect(JSON.parse(result.text)).toEqual([
      {
        name: "handoff",
        revision: 1,
        status: "active",
        turn: `turn:${result.turnEnd.turnId}`,
      },
    ]);
    expect(JSON.stringify(chat.log)).toContain("Reconcile uncertain action");
  } finally {
    await chat.close();
    server.stop(true);
  }
});
