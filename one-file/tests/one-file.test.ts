// Each one-file agent over real HTTP, with a fake model broker.

import { afterAll, beforeAll, expect, test } from "bun:test";
import { AgentClient } from "@portal-protocol/core/v1";
import { agent as chat } from "../chat.ts";
import { agent as echo } from "../echo.ts";
import { createAgent } from "../pi.ts";

/** A broker that answers every request with "Hi there.", streamed when
 * asked, and keeps the requests. */
const requests: {
  model: string;
  messages: { role: string; content: unknown }[];
}[] = [];
const broker = Bun.serve({
  port: 0,
  fetch: async (request) => {
    const body = await request.json();
    requests.push(body);
    const usage = { prompt_tokens: 10, completion_tokens: 3, total_tokens: 13 };
    if (!body.stream)
      return Response.json({
        choices: [
          { index: 0, message: { role: "assistant", content: "Hi there." } },
        ],
        usage,
      });
    const chunk = (
      delta: { role?: string; content?: string },
      finish: string | null,
    ) =>
      `data: ${JSON.stringify({
        id: "c",
        object: "chat.completion.chunk",
        created: 0,
        model: "m",
        choices: [{ index: 0, delta, finish_reason: finish }],
        usage,
      })}\n\n`;
    return new Response(
      chunk({ role: "assistant", content: "Hi there." }, null) +
        chunk({}, "stop") +
        "data: [DONE]\n\n",
      { headers: { "content-type": "text/event-stream" } },
    );
  },
});
const env = {
  TOKENS_URL: `http://localhost:${broker.port}/v1`,
  AGRT_AUTH_TOKEN: "test-token",
};
const saved = { ...process.env };
beforeAll(() => Object.assign(process.env, env));
afterAll(() => {
  process.env = saved;
  broker.stop(true);
});

/** Serves `fetch`, sends one prompt per text, and returns the answers. */
async function answers(
  fetch: (request: Request) => Response | Promise<Response>,
  prompts: string[],
): Promise<string[]> {
  const server = Bun.serve({ port: 0, fetch, idleTimeout: 60 });
  try {
    const session = await new AgentClient({
      baseUrl: `http://localhost:${server.port}`,
    }).createSession();
    const out: string[] = [];
    for (const prompt of prompts)
      out.push((await session.promptAndWait(prompt)).text);
    await session.close();
    return out;
  } finally {
    server.stop(true);
  }
}

test("echo says back what it was told", async () => {
  expect(await answers(echo.fetch, ["hello"])).toEqual(["You said: hello"]);
});

test("chat sends the conversation so far to the model", async () => {
  requests.length = 0;
  expect(await answers(chat.fetch, ["one", "two"])).toEqual([
    "Hi there.",
    "Hi there.",
  ]);
  expect(requests[1]?.messages.map((m) => [m.role, m.content])).toEqual([
    ["system", "You are a helpful assistant. Answer briefly."],
    ["user", "one"],
    ["assistant", "Hi there."],
    ["user", "two"],
  ]);
  // Through the broker the alias itself is the model.
  expect(requests[0]?.model).toBe("default");
});

test("the Pi agent answers through the broker", async () => {
  const agent = await createAgent({ ...process.env, ...env });
  expect(await answers(agent.fetch, ["hello"])).toEqual(["Hi there."]);
});
