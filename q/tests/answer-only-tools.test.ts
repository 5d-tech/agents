// The answer-only final round keeps the turn's tools array (so the provider's cached tools + system prompt survive) and
// forbids calls with tool_choice "none". A call returned anyway is refused, never executed.

import { expect, test } from "bun:test";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord, readJsonRecords } from "./wire-fixture.ts";

test("the answer-only round sends the same tools as every other round, and a call it returns is not executed", async () => {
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
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests.push(readJsonRecord(await req.json()));
      const n = requests.length;
      if (n <= 16)
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: `search-${n}`,
                    type: "function",
                    function: {
                      name: "search_tools",
                      arguments: '{"query":"write"}',
                    },
                  },
                ],
              },
            },
          ],
        });
      return Response.json({
        choices: [
          {
            finish_reason: "tool_calls",
            message: { role: "assistant", content: null, tool_calls: [unsafe] },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Test",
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
    const out = await session.promptAndWait("Answer fully.");
    expect(requests).toHaveLength(19); // the refused call gets one more request without tools, then one text-only request before the explicit fallback answer
    const first = requests[0]!;
    expect(readJsonRecords(first.tools).length).toBeGreaterThan(0);
    expect(requests[15]!.tools).toEqual(first.tools);
    expect(requests[16]!.tools).toEqual(first.tools); // the answer-only round
    expect(requests[16]!.tool_choice).toBe("none");
    expect(requests[17]!.tools).toEqual([]); // the one retry
    expect(fixture.state.writes).toEqual([]);
    expect(
      session.log.filter(
        (e) =>
          e.payload.type === "toolCall" &&
          e.payload.toolName === "execute_code",
      ),
    ).toHaveLength(0);
    expect(requests[18]!.tools).toEqual([]);
    expect(out.text).toContain("No additional calls were executed");
    expect(out.turnEnd.stopReason).toBe("endTurn"); // recovered: the turn no longer fails with no answer
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});

// A provider or model that ignores tool_choice "none" and calls a tool whenever tools are present, but answers when there are none.
type Where = "answer-only" | "continuation" | "revision";
async function stubborn(where: Where) {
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
      const hasTools = Array.isArray(body.tools) && body.tools.length > 0;
      if (where === "answer-only") {
        if (n <= 16)
          return reply(null, "tool_calls", [
            {
              id: `search-${n}`,
              type: "function",
              function: {
                name: "search_tools",
                arguments: '{"query":"write"}',
              },
            },
          ]);
        return hasTools
          ? reply(null, "tool_calls", [unsafe])
          : reply("The final answer.", "stop");
      }
      if (n === 1)
        return where === "continuation"
          ? reply("The important detail is ", "length")
          : reply("One two three four five six seven eight nine ten.", "stop");
      return hasTools
        ? reply(null, "tool_calls", [unsafe])
        : reply(
            where === "continuation" ? "retained." : "Short answer.",
            "stop",
          );
    },
  });
  const agent = createAgentServer({
    name: "Test",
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
      where === "revision" ? "Answer in at most 5 words." : "Answer fully.",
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
test.each([
  ["answer-only", "The final answer."],
  ["continuation", "The important detail is retained."],
  ["revision", "Short answer."],
] satisfies [
  Where,
  string,
][])("%s: a call returned despite tool_choice none is retried once with no tools, never executed, and the answer arrives", async (where, text) => {
  const { requests, out, writes, executed } = await stubborn(where);
  const last = requests.at(-1)!,
    before = requests.at(-2)!;
  expect(before.tool_choice).toBe("none");
  expect(readJsonRecords(before.tools).length).toBeGreaterThan(0);
  expect(last.tools).toEqual([]);
  expect(last.tool_choice).toBe("none");
  expect(last.messages).toEqual(before.messages); // the retry is the same request without the tools
  expect(writes).toEqual([]);
  expect(executed).toBe(0);
  expect(out.text).toBe(text);
  expect(out.turnEnd.stopReason).toBe("endTurn");
});
