// Without an experimental contextCeiling a follow-up (word-budget revision, continuation) is held to the same criterion as the main request: characters.
// A non-ASCII conversation the main request passed was refused its revision because its UTF-8 bytes (3 per character) passed the byte limit.

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { contextBudget } from "../src/context-budget.ts";
import { runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { readJsonRecord } from "./wire-fixture.ts";

async function run(
  extraDeps: Partial<Parameters<typeof runTurn>[1]> = {},
  draft = "One two three four five six seven eight nine ten.",
  blocks = 5,
) {
  const fixture = runtimeFixture();
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      requests.push(readJsonRecord(await req.json()));
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: requests.length === 1 ? draft : "Short answer.",
            },
          },
        ],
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
        ...extraDeps,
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
    // five blocks of 8,000 CJK characters: 40,000 characters, about 120,000 UTF-8 bytes
    const out = await chat.promptAndWait(
      Array.from({ length: blocks }, () => "漢".repeat(8000)).join("\n") +
        "\nAnswer in at most 3 words.",
    );
    return { requests, out };
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}
test("a non-ASCII request that fits in characters gets its word-budget revision (budget 120,000 characters)", async () => {
  expect(contextBudget(120000).maxChars).toBe(120000);
  const { requests, out } = await run();
  const bytes = Buffer.byteLength(JSON.stringify(requests[0]));
  expect(JSON.stringify(requests[0]).length).toBeLessThan(120000);
  expect(bytes).toBeGreaterThan(120000); // fits in characters, not in bytes
  expect(requests).toHaveLength(2); // the revision was sent
  expect(out.text).toBe("Short answer.");
});

// With execution segments (midTurnCompaction) the main request's round measure counts bytes too, so the follow-up is held to bytes as well.
test("with execution segments the follow-up is held to bytes like the main request: a revision that would pass only on characters is not appended", async () => {
  // 4 blocks (was 3 until the system prompt was shortened to ~16.4 KB, Dec 4, 2026): about 112k bytes in the main request with the system prompt (fits); an 8,000-character CJK draft adds about 24k bytes and 8k characters: over 120,000 bytes, well under 120,000 characters.
  const { requests, out } = await run(
    {
      midTurnCompaction: true,
      workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
    },
    "漢".repeat(8000) + " one two three",
    4,
  );
  expect(Buffer.byteLength(JSON.stringify(requests[0]))).toBeLessThan(120000);
  expect(requests).toHaveLength(1); // no revision sent
  expect(out.text).toContain("did not meet the requested word budget");
});
