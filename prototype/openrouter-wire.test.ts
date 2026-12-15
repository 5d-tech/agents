// Focused tests for the prototype agent's untrusted OpenRouter SSE boundary.

import { describe, expect, test } from "bun:test";

import { parseCompletionChunk } from "./openrouter-wire.ts";

describe("OpenRouter wire decoder", () => {
  test("nullable text fields do not hide tool-call deltas", () => {
    const chunk = parseCompletionChunk(
      JSON.stringify({
        choices: [
          {
            delta: {
              content: null,
              reasoning: null,
              tool_calls: [
                {
                  index: 0,
                  id: "call-1",
                  function: { name: "calculate", arguments: '{"x":1}' },
                },
              ],
            },
          },
        ],
      }),
    );

    expect(chunk?.choices?.[0]?.delta?.content).toBeUndefined();
    expect(chunk?.choices?.[0]?.delta?.tool_calls).toEqual([
      {
        index: 0,
        id: "call-1",
        function: { name: "calculate", arguments: '{"x":1}' },
      },
    ]);
  });
});
