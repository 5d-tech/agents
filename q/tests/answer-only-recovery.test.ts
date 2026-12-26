// Live Q v2 chat 9754437d (Dec 23, 2026): after 16 tool rounds the answer-only request (tool_choice "none") and its retry
// (tools: []) both came back with tool calls and no text, and the turn failed with no answer:
// "The answer-only final turn requested tools; no additional calls were executed."
// The refused calls are still never executed, but the turn now ends with an answer.

import { expect, test } from "bun:test";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord } from "./wire-fixture.ts";

type Mode = "third-answers" | "always-calls" | "calls-with-text";
async function run(mode: Mode) {
  const fixture = runtimeFixture();
  const requests: JsonObject[] = [];
  const unsafe = {
    id: "unsafe",
    type: "function",
    function: {
      name: "execute_code",
      arguments: JSON.stringify({
        code: 'return await tools.call("fixture_write",{value:"bad"})',
      }),
    },
  };
  const reply = (
    content: string | null,
    finish: string,
    calls?: JsonObject[],
  ) =>
    Response.json({
      choices: [
        {
          finish_reason: finish,
          message: (() => {
            const output = { role: "assistant", content };
            if (calls) Object.assign(output, { tool_calls: calls });
            return output;
          })(),
        },
      ],
    });
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      requests.push(body);
      const n = requests.length;
      if (n <= 16)
        return reply(null, "tool_calls", [
          {
            id: "search-" + n,
            type: "function",
            function: { name: "search_tools", arguments: '{"query":"write"}' },
          },
        ]);
      if (mode === "calls-with-text")
        return reply(
          "Found 11 open issues; EXAMPLE-42 looks like the smallest fix.",
          "tool_calls",
          [unsafe],
        );
      if (mode === "third-answers" && n === 19)
        return reply(
          "I found 11 open issues. EXAMPLE-42 looks like the smallest fix.",
          "stop",
        );
      return reply(null, "tool_calls", [unsafe]);
    },
  });
  const agent = createAgentServer({
    name: "Test",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: "http://127.0.0.1:" + model.port,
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
    baseUrl: "http://127.0.0.1:" + server.port,
  }).createSession({ platform: "test" });
  try {
    const out = await session.promptAndWait(
      "look for one of my open linear issues that looks like a small fix",
    );
    return {
      requests,
      out,
      writes: fixture.state.writes,
      executed: session.log.filter(
        (e) =>
          e.payload.type === "toolCall" &&
          e.payload.toolName === "execute_code",
      ).length,
    };
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}

test("answer-only request and retry both return only tool calls: one more text-only request writes the answer", async () => {
  const { requests, out, writes, executed } = await run("third-answers");
  expect(requests).toHaveLength(19);
  expect(requests[16]!.tool_choice).toBe("none");
  expect(requests[17]!.tools).toEqual([]);
  expect(requests[18]!.tools).toEqual([]);
  expect(requests[18]!.tool_choice).toBe("none");
  expect(JSON.stringify(requests[18]!.messages)).toContain(
    "Write your final answer now as plain text",
  );
  expect(writes).toEqual([]);
  expect(executed).toBe(0);
  expect(out.text).toContain("EXAMPLE-42 looks like the smallest fix.");
  expect(out.turnEnd.stopReason).toBe("endTurn");
});

test("model keeps requesting tools even on the extra text-only request: the turn ends with an explicit incomplete answer, not a failure", async () => {
  const { requests, out, writes, executed } = await run("always-calls");
  expect(requests).toHaveLength(19);
  expect(writes).toEqual([]);
  expect(executed).toBe(0);
  expect(out.text).toContain("No additional calls were executed");
  expect(out.text).not.toContain("Incomplete answer");
  expect(out.turnEnd.stopReason).toBe("endTurn");
});

test("answer-only replies that request tools but also carry answer text: that text is the answer, with no extra request", async () => {
  const { requests, out, writes, executed } = await run("calls-with-text");
  expect(requests).toHaveLength(18);
  expect(writes).toEqual([]);
  expect(executed).toBe(0);
  expect(out.text).toContain("EXAMPLE-42 looks like the smallest fix.");
  expect(out.turnEnd.stopReason).toBe("endTurn");
});
