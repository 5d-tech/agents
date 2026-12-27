// A provider's error text must not reach the user's answer, the audit or the scene: the stream error carries fixed text (and at most a validated code).
import { expect, test } from "bun:test";
import type { JsonValue } from "@portal-protocol/core/v1";
import { AgentClient, createAgentServer } from "@portal-protocol/core/v1";
import { runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";

const SECRET = "SECRET-PROVIDER-TEXT alice@example.com";
const frame = <T>(o: T) => `data: ${JSON.stringify(o)}\n\n`;
test("a provider error mid-stream never appears in the incomplete-answer note, the thrown error or any durable event", async () => {
  const fixture = runtimeFixture();
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch() {
      const body =
        frame({
          id: "c",
          model: "m",
          choices: [{ index: 0, delta: { content: "Partial answer. " } }],
        }) + frame({ error: { message: SECRET, code: "overloaded_error" } });
      return new Response(body, {
        headers: { "content-type": "text/event-stream" },
      });
    },
  });
  const agent = createAgentServer({
    name: "T",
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
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "test" });
  try {
    const out = await chat.promptAndWait("Answer.");
    const everything = JSON.stringify(chat.log) + JSON.stringify(out);
    expect(everything).not.toContain("SECRET-PROVIDER-TEXT");
    expect(everything).not.toContain("alice@example.com");
    expect(everything).toContain("Incomplete answer");
    expect(everything).toContain(
      "the model service reported an error while streaming (overloaded_error)",
    );
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});
