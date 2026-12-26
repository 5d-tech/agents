// Separate process durability check using Q's actual checkpoint implementation.
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { operationReceipts } from "../../src/recovery";
import { SavedResults } from "../../src/saved-results";
import { prepareCompaction } from "../../src/turn-memory";
import { seed } from "./overlap-history";

const mode = process.argv[2];
const agent = createAgentServer({
  name: "Checkpoint restart",
  runTurn: async (ctx) => {
    const saved = new SavedResults(ctx.history),
      plan = prepareCompaction(ctx, saved);
    if (mode === "restore") {
      ctx.message().text(
        JSON.stringify({
          covered: plan.view.covered,
          brief: plan.view.brief,
          detail: saved.call("search", { id: "turn:t1", query: "EAST-7227" })
            .text,
          receipts: operationReceipts(ctx.history),
        }),
      );
      return;
    }
    const memory = plan.compact(
      async (_previous, _events, _source, sources) => {
        if (mode === "pending") await new Promise(() => {});
        return JSON.stringify({
          objective: "Finish handoff",
          constraints: ["No external writes"],
          decisions: ["Jon replaces Mira"],
          openIssues: ["Label unknown; mail denied"],
          nextActions: ["Finish"],
          evidence: [
            "objective",
            "constraints",
            "decisions",
            "openIssues",
            "nextActions",
          ].map((field) => ({
            field,
            index: 0,
            refs: [sources.turns[0]!.id],
            status: "current",
          })),
          archives: sources.turns.map((t) => ({
            id: t.id,
            label: "Handoff evidence",
            terms: ["inventory"],
          })),
        });
      },
    );
    if (mode === "saved") await memory;
    const m = ctx.message();
    m.text("answer");
    m.end();
    await memory;
  },
});
const server = Bun.serve({
  hostname: "127.0.0.1",
  port: 0,
  fetch: agent.fetch,
});
const client = new AgentClient({ baseUrl: `http://127.0.0.1:${server.port}` });
const input =
  mode === "restore" ? JSON.parse(await Bun.stdin.text()) : { events: seed() };
const chat = await client.resumeSession("recovery-acceptance", input.events);
if (mode === "restore") {
  const out = await chat.promptAndWait("recover");
  console.log(JSON.stringify({ pid: process.pid, ...JSON.parse(out.text) }));
  await chat.close();
  server.stop(true);
} else {
  for await (const e of chat.prompt("Finish"))
    if (e.payload.type === "messageEnd") break;
  console.log(JSON.stringify({ pid: process.pid, events: chat.log }));
  process.exit(0);
}
