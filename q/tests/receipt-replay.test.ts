// Real Portal, HTTP and Bun; synthetic runtime writes verify replay preserves receipts without redispatch.

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord } from "./wire-fixture.ts";

test("a follow-up replays a receipt-heavy batch alongside many small results", async () => {
  const fixture = runtimeFixture();
  fixture.state.skipApproval = true;
  fixture.state.decision = "approved";
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests.push(readJsonRecord(await req.json()));
      const calls = Array.from({ length: 30 }, (_, i) => ({
        id: `search-${i}`,
        type: "function",
        function: { name: "search_tools", arguments: '{"query":"write"}' },
      }));
      calls.push({
        id: "batch",
        type: "function",
        function: {
          name: "execute_code",
          arguments: JSON.stringify({
            code: 'await Promise.all(Array.from({length:9},(_,i)=>tools.call("fixture_write",{value:"synthetic"})));return {padding:"X".repeat(40000)};',
          }),
        },
      });
      return Response.json({
        choices: [
          {
            finish_reason: requests.length === 1 ? "tool_calls" : "stop",
            message:
              requests.length === 1
                ? { role: "assistant", content: null, tool_calls: calls }
                : { role: "assistant", content: "The follow-up is complete." },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Receipt replay",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
          bearer: "synthetic",
          model: "test",
          via: "direct",
          aliases: {},
        },
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const session = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "synthetic" });
  try {
    expect(
      (await session.promptAndWait("Run the synthetic batch.")).turnEnd
        .stopReason,
    ).toBe("endTurn");
    expect(fixture.state.requests).toHaveLength(9);
    expect(fixture.state.writes).toHaveLength(1);
    expect(
      (await session.promptAndWait("Follow up without tools.")).turnEnd
        .stopReason,
    ).toBe("endTurn");
    expect(fixture.state.requests).toHaveLength(9);
    expect(fixture.state.writes).toHaveLength(1);
    const replay = JSON.stringify(requests.at(-1)!.messages);
    expect(replay.length).toBeLessThanOrEqual(120000);
    expect(replay).toContain("savedResults");
    expect(replay).toContain("fixture_write");
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});
