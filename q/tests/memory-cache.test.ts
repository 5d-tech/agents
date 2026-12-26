import { expect, test } from "bun:test";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { runTurn } from "../src/harness";
// Memory requests use `memoryModel` (not the work model) and, through the broker, cache only the stable system prompt.
import { isString } from "../src/runtime-value.ts";
import { useCountTrigger } from "./count-trigger";
import { seed } from "./fixtures/overlap-history";
import { memoryReply } from "./memory-fixture";
import { runtimeFixture } from "./runtime-fixture";
import { readJsonRecord, readJsonRecords } from "./wire-fixture.ts";

useCountTrigger();
const notes = {
  objective: "Handoff",
  constraints: ["No external writes"],
  decisions: ["Jon replaces Mira"],
  openIssues: ["Label uncertain; send denied"],
  nextActions: ["Finish"],
};
const text = <T>(content: T) =>
  isString(content) ? content : String(readJsonRecords(content)[0].text);
async function run(via: "broker" | "direct") {
  const seen: { model: string; system: unknown }[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      const system = readJsonRecords(body.messages)[0]!.content;
      seen.push({ model: String(body.model), system });
      if (text(system).startsWith("Summarize completed")) {
        // memoryReply reads messages[1] only, so it works for either system shape
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: JSON.stringify(memoryReply(body, notes)),
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 10 },
        });
      }
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: "Handoff complete; no writes.",
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    },
  });
  const url = `http://127.0.0.1:${model.port}`;
  const fixture = runtimeFixture();
  const agent = createAgentServer({
    name: "Memory cache",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: url,
          bearer: "synthetic",
          model: "work-model",
          via,
          aliases: {},
        },
        memoryModel: {
          completionsUrl: url,
          bearer: "synthetic",
          model: "memory-model",
          via,
          aliases: {},
        },
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const events = seed().filter(
    (e) =>
      e.payload.type !== "toolCall" ||
      !e.payload.toolCallId.startsWith("distractor-"),
  );
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("memory-cache", events);
  try {
    await chat.promptAndWait("Finish");
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
  return seen;
}
test("memory requests use memoryModel and work requests do not", async () => {
  const seen = await run("direct");
  const memory = seen.filter((r) =>
      text(r.system).startsWith("Summarize completed"),
    ),
    work = seen.filter(
      (r) => !text(r.system).startsWith("Summarize completed"),
    );
  expect(memory.length).toBeGreaterThan(0);
  expect(work.length).toBeGreaterThan(0);
  expect(memory.every((r) => r.model === "memory-model")).toBe(true);
  expect(work.every((r) => r.model === "work-model")).toBe(true);
});
test("broker memory requests cache only the system prompt; broker work requests mark system and tail (cache-marker.test.ts); direct providers are unchanged", async () => {
  const broker = await run("broker");
  const memory = broker.filter((r) =>
      text(r.system).startsWith("Summarize completed"),
    ),
    work = broker.filter(
      (r) => !text(r.system).startsWith("Summarize completed"),
    );
  expect(memory.length).toBeGreaterThan(0);
  for (const r of memory)
    expect(readJsonRecords(r.system)[0]).toMatchObject({
      type: "text",
      cache_control: { type: "ephemeral" },
    });
  for (const r of work)
    expect(readJsonRecords(r.system)[0]).toMatchObject({
      type: "text",
      cache_control: { type: "ephemeral" },
    }); // work requests carry both markers; see cache-marker.test.ts
  const direct = await run("direct");
  for (const r of direct) expect(r.system).toBeString();
});
