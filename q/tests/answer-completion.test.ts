// Real Portal and model HTTP; stateful synthetic responses pin continuation and rejection without tool replay.

import { expect, test } from "bun:test";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { limits } from "../src/config.ts";
import { runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord } from "./wire-fixture.ts";

test.each([
  "complete",
  "length",
  "tool",
  "failure",
  "truncated-tool",
  "empty",
  "rounds",
  "rounds-complete",
  "rounds-empty",
  "rounds-length",
])("an interrupted answer handles %s without executing tools", async (mode) => {
  const fixture = runtimeFixture();
  const requests: JsonObject[] = [];
  const tool = {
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
      if (requests.length === 2 && mode === "failure")
        return new Response("unavailable", { status: 503 });
      const first = requests.length === 1;
      if (mode === "empty")
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { role: "assistant", content: "" },
            },
          ],
        });
      if (
        mode.startsWith("rounds") &&
        requests.length > 16 &&
        mode !== "rounds"
      )
        return Response.json({
          choices: [
            {
              finish_reason:
                mode === "rounds-length" && requests.length === 17
                  ? "length"
                  : "stop",
              message: {
                role: "assistant",
                content:
                  mode === "rounds-empty"
                    ? ""
                    : requests.length === 17
                      ? "Known findings; gaps remain."
                      : " Tail.",
              },
            },
          ],
        });
      if (mode.startsWith("rounds"))
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                content: null,
                tool_calls: [
                  {
                    id: `search-${requests.length}`,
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
      const cutTwice = mode === "truncated-tool" && requests.length <= 2; // a call cut off twice in a row: one recovery (tests/tool-cutoff.test.ts), then the turn ends
      return Response.json({
        choices: [
          {
            finish_reason:
              first || cutTwice || mode === "length"
                ? "length"
                : mode === "tool"
                  ? "tool_calls"
                  : "stop",
            message: (() => {
              const output = {
                role: "assistant",
                content: first ? "The important detail is " : "retained.",
              };
              if (cutTwice || (!first && mode === "tool"))
                Object.assign(output, { tool_calls: [tool] });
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
    expect(fixture.state.writes).toEqual([]);
    if (!mode.startsWith("rounds"))
      expect(
        session.log.filter((e) => e.payload.type === "toolCall"),
      ).toHaveLength(0);
    // A model that returns a call despite tool_choice none gets one more request with tools: [] (never executed);
    // if that returns only calls too, one text-only request follows before the explicit fallback answer.
    expect(requests).toHaveLength(
      mode.startsWith("rounds")
        ? mode === "rounds-length"
          ? 18
          : mode === "rounds"
            ? 19
            : 17
        : mode === "empty"
          ? 1
          : mode === "tool"
            ? 3
            : 2,
    );
    if (mode === "tool") {
      expect(requests.at(-1)!.tools).toEqual([]);
      expect(requests.at(-1)!.tool_choice).toBe("none");
      expect(requests.at(-2)!.tools).toEqual(requests[0].tools);
    }
    if (mode === "rounds") {
      expect(requests.at(-1)!.tools).toEqual([]);
      expect(requests.at(-2)!.tools).toEqual([]);
      expect(requests.at(-3)!.tools).toEqual(requests[0].tools);
      expect(requests.at(-3)!.tool_choice).toBe("none");
    }
    expect(requests[0].max_tokens).toBe(limits.modelOutputTokens);
    if (
      requests[1] &&
      !mode.startsWith("rounds") &&
      mode !== "truncated-tool"
    ) {
      expect(requests[1].tools).toEqual(requests[0].tools);
      expect(requests[1].tools).not.toEqual([]);
      expect(requests[1].tool_choice).toBe("none");
    }
    if (mode.startsWith("rounds")) {
      expect(JSON.stringify(requests[9].messages)).not.toContain(
        "Six tool rounds remain",
      );
      expect(JSON.stringify(requests[14].messages)).toContain(
        "Two tool rounds remain",
      );
      expect(requests[16].tools).toEqual(requests[0].tools);
      expect(requests[16].tool_choice).toBe("none");
      expect(
        session.log.filter(
          (e) =>
            e.payload.type === "toolCall" && e.payload.status === "pending",
        ),
      ).toHaveLength(16);
    }
    if (mode === "rounds-complete" || mode === "rounds-length") {
      expect(out.text).toBe(
        mode === "rounds-complete"
          ? "Known findings; gaps remain."
          : "Known findings; gaps remain. Tail.",
      );
      expect(out.turnEnd.stopReason).toBe("endTurn");
    } else if (mode === "complete") {
      expect(out.text).toBe("The important detail is retained.");
      expect(out.turnEnd.stopReason).toBe("endTurn");
    } else if (mode === "rounds") {
      expect(out.text).toContain("No additional calls were executed");
      expect(out.turnEnd.stopReason).toBe("endTurn");
    } // fallback answer instead of a failed turn
    else {
      if (mode !== "empty" && !mode.startsWith("rounds"))
        expect(out.text).toContain("Incomplete answer");
      expect(out.turnEnd.stopReason).not.toBe("endTurn");
    }
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});
