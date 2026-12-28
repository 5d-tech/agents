// When completed-turn compaction starts, against the main model's real context window (chat 8b100bb4: a 1,048,576-token model was
// summarized at the start of 6 of 11 turns with ~30K tokens of input, and lost its file anchors each time).
// Real: the harness and Portal server over real HTTP, the default "budget" trigger. Fake: the model, an HTTP server that answers work
// requests with a long text and memory requests with a valid brief (memory-fixture).
// Accepts: no summary below half of a known 1M window; a summary at the 60,000-char default when the window is unknown; the summary
// request asks for the concrete work-state handoff. Rejects: none beyond the unknown-window case, which pins the old trigger as the fallback.
import { expect, test } from "bun:test";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import type { ContextCapacity } from "../src/context-budget.ts";
import { runTurn } from "../src/harness.ts";
import { isString } from "../src/runtime-value.ts";
import { memoryReply } from "./memory-fixture.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord, readJsonRecords } from "./wire-fixture.ts";

const MEMORY = "Summarize completed";
const notes = {
  objective: "Fork croaker",
  constraints: ["Private fork"],
  decisions: ["dist/agent.js:12345 holds the persona string"],
  openIssues: ["Persona not yet patched"],
  nextActions: ["Patch dist/agent.js:12345 persona to Evil Croaker"],
};
const systemText = (content: unknown) =>
  isString(content)
    ? content
    : String(readJsonRecords(content as JsonObject[])[0]?.text ?? "");

/** Four turns, each answered with 24,000 chars: about 100,000 chars of history before the fourth, past 60,000 and far under 500,000. */
async function chatOf(modelCapacity?: () => Promise<ContextCapacity>) {
  const work: number[] = [];
  const memory: string[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      const system = systemText(readJsonRecords(body.messages)[0]?.content);
      if (system.startsWith(MEMORY)) {
        memory.push(system);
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
        });
      }
      work.push(JSON.stringify(body).length);
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: `Read dist/agent.js around line 12345. ${"evidence ".repeat(2_400)}`,
            },
          },
        ],
      });
    },
  });
  const url = `http://127.0.0.1:${model.port}`;
  const fixture = runtimeFixture();
  const access = (name: string) => ({
    completionsUrl: url,
    bearer: "synthetic",
    model: name,
    via: "direct" as const,
    aliases: {},
  });
  const agent = createAgentServer({
    name: "Compaction window",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: access("work"),
        memoryModel: access("memory"),
        ...(modelCapacity ? { modelCapacity } : {}),
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession({ platform: "compaction-window" });
  try {
    for (const step of [
      "Fork croaker",
      "Find the persona",
      "Show the line",
      "Patch it",
    ])
      await chat.promptAndWait(step);
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
  return { work, memory };
}

test("a 1M-token model is not summarized while its request is far under half its window", async () => {
  const { work, memory } = await chatOf(async () => ({
    contextWindow: 1_048_576,
    maxTokens: 65_536,
  }));
  expect(memory).toEqual([]);
  expect(work).toHaveLength(4);
  // The last request carried every earlier answer whole, well past the old 60,000-char trigger.
  expect(work[3]).toBeGreaterThan(60_000);
}, 30_000);

test("an unknown window keeps the 60,000-char trigger, and the summary asks for anchors, applied edits and the next edit", async () => {
  const { work, memory } = await chatOf();
  expect(memory.length).toBeGreaterThan(0);
  expect(Math.max(...work)).toBeLessThan(120_000);
  // Guard: the summarizer must keep the concrete work state, or Q rereads the file after compacting.
  expect(memory[0]).toContain("path:line");
  expect(memory[0]).toContain("each edit already applied");
  expect(memory[0]).toContain("nextActions starts with the next concrete edit");
}, 30_000);
