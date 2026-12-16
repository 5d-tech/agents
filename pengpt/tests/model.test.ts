// The thinking model's call, against a model service that answers one
// scripted chat completion.

import { expect, test } from "bun:test";
import { isRecord } from "@5d-tech/agent-core";
import { parseJsonText } from "@portal-protocol/core/v1";
import { createComplete, toolDefinitions } from "../src/model.ts";

test("the model is offered exactly two tools", () => {
  const names = toolDefinitions(1192).map((tool) =>
    isRecord(tool.function) ? tool.function.name : undefined,
  );
  expect(names).toEqual(["pengpt", "clear"]);
});

test("a completion's tool calls, text and usage are read from the wire", async () => {
  const sent: string[] = [];
  const complete = createComplete(
    {
      completionsUrl: "http://broker.test/chat/completions",
      bearer: "secret",
      model: "default",
      via: "broker",
      aliases: {},
    },
    {
      hands: 1192,
      fetcher: async (_url, init) => {
        sent.push(String(init.body));
        return Response.json({
          choices: [
            {
              message: {
                role: "assistant",
                content: "On it.",
                tool_calls: [
                  {
                    id: "call_1",
                    type: "function",
                    function: {
                      name: "pengpt",
                      arguments: '{"mode":"draw","text":"a cat"}',
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 900, completion_tokens: 20 },
        });
      },
    },
  );
  const reply = await complete(
    [{ role: "user", content: "draw a cat" }],
    new AbortController().signal,
  );
  expect(reply.calls).toEqual([
    { callId: "call_1", name: "pengpt", args: { mode: "draw", text: "a cat" } },
  ]);
  expect(reply.echo).toMatchObject({ role: "assistant", content: "On it." });
  expect(reply.text).toBe("On it.");
  expect(reply.inputTokens).toBe(900);
  expect(reply.outputTokens).toBe(20);
  // The request names the alias and carries both tools.
  const body = parseJsonText(sent[0] ?? "");
  expect(body).toMatchObject({ model: "default", tool_choice: "auto" });
  expect(isRecord(body) && Array.isArray(body.tools) && body.tools.length).toBe(
    2,
  );
});
