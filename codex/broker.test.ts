// Verifies the isolated Responses provider against the standard axe broker route.
import { expect, test } from "bun:test";
import {
  type JsonObject,
  parseJsonObjectText,
  parseSseStream,
} from "@portal-protocol/core/v1";
import { startBroker } from "./broker";

test("the Codex provider streams broker text and translates tool calls and results", async () => {
  const requests: JsonObject[] = [];
  const broker = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      expect(new URL(req.url).pathname).toBe("/broker/chat/completions");
      expect(req.headers.get("authorization")).toBe("Bearer test-run-token");
      const body = parseJsonObjectText(await req.text());
      if (!body) return new Response(null, { status: 400 });
      requests.push(body);
      const chunks =
        requests.length === 1
          ? [
              {
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        {
                          index: 0,
                          id: "call_1",
                          function: {
                            name: "workspace__read",
                            arguments: '{"path":',
                          },
                        },
                      ],
                    },
                  },
                ],
              },
              {
                choices: [
                  {
                    delta: {
                      tool_calls: [
                        { index: 0, function: { arguments: '"README.md"}' } },
                      ],
                    },
                    finish_reason: "tool_calls",
                  },
                ],
              },
            ]
          : [
              {
                choices: [
                  { delta: { content: "Read it." }, finish_reason: "stop" },
                ],
              },
            ];
      const usage = {
        choices: [],
        usage: { prompt_tokens: 9, completion_tokens: 3 },
      };
      const stream = [...chunks, usage].map(
        (chunk) => `data: ${JSON.stringify(chunk)}\n\n`,
      );
      return new Response(`${stream.join("")}data: [DONE]\n\n`, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  const provider = startBroker(
    `${broker.url.origin}/broker/`,
    "test-run-token",
    "default",
  );
  try {
    const line = provider.args.find((arg) =>
      arg.startsWith("model_providers.axe.base_url="),
    );
    const base = line?.match(/"([^"]+)"/)?.[1];
    if (!base) throw new Error("No provider URL");
    const key = provider.env.CODEX_AXE_PROXY_KEY;
    expect(key).not.toBe("test-run-token");
    const endpoint = `${base}/responses`;
    expect((await fetch(endpoint, { method: "POST" })).status).toBe(401);

    /** Reads a Responses stream as Codex would receive it. */
    async function send(input: JsonObject[]) {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: {
          authorization: `Bearer ${key}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          model: "ignored",
          stream: true,
          input,
          tools: [
            {
              type: "namespace",
              name: "workspace",
              tools: [
                {
                  type: "function",
                  name: "read",
                  parameters: { type: "object" },
                },
              ],
            },
          ],
        }),
      });
      if (!response.ok || !response.body)
        throw new Error(await response.text());
      const events: JsonObject[] = [];
      for await (const frame of parseSseStream(response.body)) {
        const event = parseJsonObjectText(frame.data);
        if (event) events.push(event);
      }
      return events;
    }

    const prompt = {
      type: "message",
      role: "user",
      content: [{ type: "input_text", text: "Read README.md" }],
    };
    const events = await send([prompt]);
    const completed = events.find(
      (event) => event.type === "response.output_item.done",
    );
    expect(completed?.item).toMatchObject({
      type: "function_call",
      name: "read",
      namespace: "workspace",
      call_id: "call_1",
      arguments: '{"path":"README.md"}',
    });
    const next = await send([
      prompt,
      {
        type: "function_call",
        name: "read",
        namespace: "workspace",
        call_id: "call_1",
        arguments: '{"path":"README.md"}',
      },
      { type: "function_call_output", call_id: "call_1", output: "intro" },
    ]);
    expect(requests[0]).toMatchObject({
      model: "default",
      stream: true,
      stream_options: { include_usage: true },
    });
    expect(requests[1]?.messages).toEqual([
      { role: "user", content: "Read README.md" },
      {
        role: "assistant",
        content: "",
        tool_calls: [
          {
            type: "function",
            id: "call_1",
            function: {
              name: "workspace__read",
              arguments: '{"path":"README.md"}',
            },
          },
        ],
      },
      { role: "tool", tool_call_id: "call_1", content: "intro" },
    ]);
    expect(next.map((event) => event.type)).toEqual([
      "response.output_item.added",
      "response.output_text.delta",
      "response.output_item.done",
      "response.completed",
    ]);
    expect(next[1]?.delta).toBe("Read it.");
    expect(next.at(-1)?.response).toMatchObject({
      usage: { input_tokens: 9, output_tokens: 3 },
    });
  } finally {
    provider.stop();
    broker.stop(true);
  }
});
