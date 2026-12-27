// Simple finalization contract: real Portal/Bun with synthetic model/runtime HTTP.
// Optional evidence classifications do not trigger another model request; usage remains exact.
// Proves the simple variant has no compulsory semantic review, even when optional q.actions is used.
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";

test("an optional ledger finishes without a separate semantic review", async () => {
  const count = 2;
  const fixture = runtimeFixture();
  let requests = 0;
  const model = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      await req.json();
      requests++;
      const content =
        requests === 3
          ? JSON.stringify({ actions: [], claims: [] })
          : "The release has been checked.";
      const code = `const item=await results.save({name:'evidence',value:{status:'completed'}});return q.actions({candidates:['Review release'],items:[{action:'Review release',owner:'user',status:'completed',resolution:'performed',basis:'direct',verified:true,check:'Recorded performed',sources:[item.id]}]});`;
      return Response.json({
        choices: [
          {
            finish_reason: requests === 1 ? "tool_calls" : "stop",
            message:
              requests === 1
                ? {
                    role: "assistant",
                    tool_calls: [
                      {
                        id: "one",
                        type: "function",
                        function: {
                          name: "execute_code",
                          arguments: JSON.stringify({ code }),
                        },
                      },
                    ],
                  }
                : { role: "assistant", content },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    },
  });
  const a = createAgentServer({
    name: "mechanics",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
          bearer: "fake",
          model: "fake",
          via: "direct",
          aliases: {},
        },
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
      }),
  });
  const s = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: a.fetch });
  const session = await new AgentClient({
    baseUrl: `http://127.0.0.1:${s.port}`,
  }).createSession({ platform: "mechanical" });
  try {
    const out = await session.promptAndWait("Report the release status.");
    expect(requests).toBe(count);
    expect(out.turnEnd.usage).toEqual({
      inputTokens: count * 10,
      outputTokens: count * 5,
    });
    expect(out.turnEnd.stopReason).toBe("endTurn");
  } finally {
    await session.close();
    s.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});
