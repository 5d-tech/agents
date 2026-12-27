// Real Portal server/model HTTP and Bun bridge. Synthetic provider responses test usage on failure, missing response, and code-theme persistence.

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { runTurn } from "../src/harness.ts";
import { isObjectValue } from "../src/runtime-value.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { foldedUsage } from "./usage-fold.ts";

test.each([
  "failed-answer",
  "network",
  "missing",
  "theme",
])("the runtime retains honest usage for %s", async (mode) => {
  const fixture = runtimeFixture();
  let requests = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      requests++;
      if (mode === "network" && requests === 2)
        return new Response("unavailable", { status: 503 });
      const usage =
        mode === "missing"
          ? {}
          : { usage: { prompt_tokens: 10, completion_tokens: 2 } };
      if (mode === "theme" && requests === 1)
        return Response.json({
          ...usage,
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                tool_calls: [
                  {
                    id: "theme",
                    type: "function",
                    function: {
                      name: "execute_code",
                      arguments: JSON.stringify({
                        code: 'return await ui.setTheme({font:"mono",accent:"#794c72"})',
                      }),
                    },
                  },
                ],
              },
            },
          ],
        });
      return Response.json({
        ...usage,
        choices: [
          {
            finish_reason:
              mode === "network" && requests === 1 ? "length" : "stop",
            message: {
              role: "assistant",
              content: mode === "failed-answer" ? "" : "Finished.",
            },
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
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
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
      "Change this chat to aubergine and monospace.",
    );
    expect(out.turnEnd.stopReason).toBe(
      mode === "failed-answer" || mode === "network" ? "error" : "endTurn",
    );
    expect(out.turnEnd.usage).toEqual(
      mode === "network" || mode === "missing"
        ? undefined
        : {
            inputTokens: mode === "theme" ? 20 : 10,
            outputTokens: mode === "theme" ? 4 : 2,
          },
    );
    const snapshots = session.log.filter(
      (e) => e.payload.type === "custom" && e.payload.name === "q.usage",
    );
    expect(snapshots.length).toBeGreaterThan(0);
    if (mode !== "network" && mode !== "missing") {
      const records = foldedUsage(session.log).records;
      expect(Array.isArray(records)).toBe(true);
      if (Array.isArray(records)) {
        expect(
          records.reduce<number>(
            (sum, r) =>
              sum +
              Number(
                r && isObjectValue(r) && !Array.isArray(r) ? r.inputTokens : 0,
              ),
            0,
          ),
        ).toBe(Number(out.turnEnd.usage?.inputTokens));
        expect(
          records.reduce<number>(
            (sum, r) =>
              sum +
              Number(
                r && isObjectValue(r) && !Array.isArray(r) ? r.outputTokens : 0,
              ),
            0,
          ),
        ).toBe(Number(out.turnEnd.usage?.outputTokens));
      }
    }
    if (mode === "theme") {
      const event = session.log.find(
        (e) => e.payload.type === "custom" && e.payload.name === "q.theme",
      );
      expect(event?.payload.type === "custom" && event.payload.data).toEqual({
        background: "#f5f1e8",
        surface: "#ebe6db",
        text: "#26394b",
        muted: "#56616a",
        accent: "#794c72",
        font: "mono",
      });
      expect(
        session.log.some(
          (e) =>
            e.payload.type === "custom" && e.payload.name === "q.cellUsage",
        ),
      ).toBe(true);
      if (process.env.Q_THEME_ARTIFACT)
        await Bun.write(
          process.env.Q_THEME_ARTIFACT,
          JSON.stringify(session.log),
        );
    }
  } finally {
    await session.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});
