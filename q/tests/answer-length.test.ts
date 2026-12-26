// Numeric limits and real HTTP/Portal revision: success, failure, tool refusal, usage, no replay.

import { expect, test } from "bun:test";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { answerWords, wordBudget } from "../src/answer-length.ts";
import { runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord } from "./wire-fixture.ts";

test("explicit budgets count visible words and ignore quoted code", () => {
  expect(wordBudget("about 100 words")).toEqual({ min: 90, max: 110 });
  expect(wordBudget("under 60 words")).toEqual({ min: 0, max: 59 });
  expect(wordBudget("at most 60 words")).toEqual({ min: 0, max: 60 });
  expect(wordBudget("exactly 5 words")).toEqual({ min: 5, max: 5 });
  expect(wordBudget("Be concise")).toBeUndefined();
  expect(wordBudget("```about 100 words```")).toBeUndefined();
  expect(
    answerWords("**Done** [source link](https://example.test/a) · ✓"),
  ).toBe(3);
});
test.each([
  "success",
  "long",
  "tool",
  "failure",
  "within",
  "none",
])("length revision %s is bounded, accounted and cannot execute tools", async (mode) => {
  const f = runtimeFixture();
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests.push(readJsonRecord(await req.json()));
      if (requests.length === 2 && mode === "failure")
        return new Response("unavailable", { status: 503 });
      return Response.json({
        usage: { prompt_tokens: 10, completion_tokens: 5 },
        choices: [
          {
            finish_reason: "stop",
            message: (() => {
              const output = {
                role: "assistant",
                content:
                  mode === "within" ||
                  (requests.length === 2 && mode === "success")
                    ? "Known findings; coverage partial."
                    : "One two three four five six seven eight nine ten eleven twelve.",
              };
              if (requests.length === 2 && mode === "tool")
                Object.assign(output, {
                  tool_calls: [
                    {
                      id: "unsafe",
                      type: "function",
                      function: {
                        name: "execute_code",
                        arguments: '{"code":"return 1"}',
                      },
                    },
                  ],
                });
              return output;
            })(),
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Test",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: f.runtime,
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
    const out = await session.promptAndWait(
      mode === "none" ? "Answer normally." : "Answer in at most 5 words.",
    );
    const revised = !["none", "within"].includes(mode);
    expect(requests).toHaveLength(revised ? (mode === "tool" ? 3 : 2) : 1);
    expect(f.state.writes).toEqual([]);
    expect(
      session.log.filter((e) => e.payload.type === "toolCall"),
    ).toHaveLength(0);
    if (revised) {
      expect(requests[1].tools).toEqual(requests[0].tools);
      expect(requests[1].tool_choice).toBe("none");
    }
    if (["none", "within", "success"].includes(mode)) {
      expect(out.turnEnd.stopReason).toBe("endTurn");
      expect(out.turnEnd.usage?.inputTokens).toBe(revised ? 20 : 10);
    } else {
      expect(out.turnEnd.stopReason).not.toBe("endTurn");
      expect(out.text).toContain("Incomplete answer");
      expect(out.text).toContain("One two three");
    }
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    f.server.stop(true);
  }
});
