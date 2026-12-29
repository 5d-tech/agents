// When completed-turn compaction starts, against the main model's real context window (chat 8b100bb4: a 1,048,576-token model was
// summarized at the start of 6 of 11 turns with ~30K tokens of input, and lost its file anchors each time).
// Real: the harness and Portal server over real HTTP, the default "budget" trigger, the q.usage events the turn records. Fake: the model, an
// HTTP server that answers work requests with a long text (and, when asked, a reported prompt_tokens count) and memory requests with a valid
// brief (memory-fixture).
// Accepts: no summary on a 1M window while the chat's reported tokens are under its 200,000-token share (20%), or, with no reported count,
// while chars / 4 is; each main-model usage record carries its request's measured size; a summary at the 60,000-char default when the window is unknown; the summary request asks for the concrete work-state
// handoff; a short turn on a 64K window still answers; on 128K and 200K windows a summary once a pasted turn takes the request past 60,000
// chars, with no over-budget pointer and every planted fact still in the request. Rejects: a summary once the reported count reaches
// the share; a summary on a 1M window for the same pasted turns.
// Guard: every model-window request stays under 1.25x the trigger at chars / 4 (the per-request cap), because the window fit binds first.
import { expect, test } from "bun:test";
import {
  AgentClient,
  createAgentServer,
  isJsonObject,
  type JsonObject,
  type JsonValue,
} from "@portal-protocol/core/v1";
import {
  type ContextCapacity,
  contextBudget,
  windowTriggerTokens,
} from "../src/context-budget.ts";
import { runTurn } from "../src/harness.ts";
import { isNumber, isString } from "../src/runtime-value.ts";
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
const systemText = (content: JsonValue | undefined) =>
  isString(content) ? content : String(readJsonRecords(content)[0]?.text ?? "");

/** Four turns, each answered with nine tenths of `answerChars` ("evidence " repeated); with the default 24,000 the fourth request is about
 * 66,000 chars, past 60,000.
 * `promptTokens`, when set, is the prompt_tokens every work reply reports. */
async function chatOf(
  modelCapacity?: () => Promise<ContextCapacity>,
  steps = ["Fork croaker", "Find the persona", "Show the line", "Patch it"],
  {
    answerChars = 24_000,
    promptTokens,
  }: {
    answerChars?: number;
    promptTokens?: number | ((requestChars: number) => number);
  } = {},
) {
  const work: number[] = [];
  const memory: string[] = [];
  let lastWork = "";
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      const system = systemText(readJsonRecords(body.messages)[0]?.content);
      if (system.startsWith(MEMORY)) {
        memory.push(system);
        // The brief keeps every planted fact the memory request carried, as a real summarizer is asked to.
        const facts = [
          ...new Set(JSON.stringify(body).match(/FACT-[A-Z0-9-]+/g) ?? []),
        ];
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: JSON.stringify(
                  memoryReply(body, {
                    ...notes,
                    decisions: [
                      ...notes.decisions,
                      ...facts.map((f) => "The user planted " + f),
                    ],
                  }),
                ),
              },
            },
          ],
        });
      }
      const requestText = JSON.stringify(body);
      const requestChars = requestText.length;
      work.push(requestChars);
      lastWork = requestText;
      const reply: JsonObject = {
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: `Read dist/agent.js around line 12345. ${"evidence ".repeat(answerChars / 10)}`,
            },
          },
        ],
      };
      if (promptTokens !== undefined)
        reply.usage = {
          prompt_tokens: isNumber(promptTokens)
            ? promptTokens
            : promptTokens(requestChars),
          completion_tokens: 100,
        };
      return Response.json(reply);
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
        modelCapacity,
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
    for (const step of steps) await chat.promptAndWait(step);
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
  const usage = chat.log.flatMap((e) =>
    e.payload.type === "custom" &&
    e.payload.name === "q.usage" &&
    isJsonObject(e.payload.data) &&
    isJsonObject(e.payload.data.record)
      ? [e.payload.data.record]
      : [],
  );
  // Turns the over-budget path covered with a code-written pointer instead of a summary.
  const fallbacks = chat.log.filter(
    (e) =>
      e.payload.type === "toolCall" &&
      isJsonObject(e.payload.output) &&
      isJsonObject(e.payload.output.qLocal) &&
      e.payload.output.qLocal.kind === "compactionFallback",
  ).length;
  return { work, memory, usage, lastWork, fallbacks };
}

test("a 1M-token model is not summarized while its request is far under its token share", async () => {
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

test("a short turn on a 65,536-token window with a 32,768-token output reserve still answers", async () => {
  // Regression: that window minus the reserve left a ~12,288-char budget, under the old 120,000-char default, and a normal turn
  // failed with the floor-overflow error.
  const { work, memory } = await chatOf(
    async () => ({ contextWindow: 65_536, maxTokens: 32_768 }),
    ["Fork croaker"],
  );
  expect(work).toHaveLength(1);
  expect(memory).toEqual([]);
}, 30_000);

test("the model-window budget never drops below the 120,000-char default, while the experimental ceiling still shrinks", () => {
  const small = { contextWindow: 65_536, maxTokens: 32_768 };
  expect(contextBudget("window", small).maxChars).toBe(120_000);
  expect(contextBudget("window", { contextWindow: 8_000 }).maxBytes).toBe(
    120_000,
  );
  expect(contextBudget(500_000, { contextWindow: 8_000 }).maxChars).toBe(0);
  // No fixed 500,000-char ceiling on a known large window: the budget is the window less the reserve.
  const large = contextBudget("window", {
    contextWindow: 1_048_576,
    maxTokens: 65_536,
  });
  expect(large.maxChars).toBe(1_048_576 - 32_768 - 16_384 - 4_096);
});

test("every model-window request stays under 1.25x the compaction trigger at chars / 4, and the window fit is the bound that applies", () => {
  // Guard for the per-request cap that replaced 0.2.64's 500,000-char ceiling: the cap converts at chars / 4, so the window fit (one byte per
  // token) is always tighter. Fails if the fit limit is ever counted at more than one char per token.
  const cases = [
    { contextWindow: 128_000, cap: 80_000, maxChars: 120_000 },
    { contextWindow: 200_000, cap: 80_000, maxChars: 146_752 },
    { contextWindow: 1_000_000, cap: 250_000, maxChars: 946_752 },
    { contextWindow: 1_048_576, cap: 262_143, maxChars: 995_328 },
  ];
  for (const { contextWindow, cap, maxChars } of cases) {
    const budget = contextBudget("window", { contextWindow });
    expect(Math.floor(windowTriggerTokens(contextWindow) * 1.25)).toBe(cap);
    expect(budget.maxChars).toBe(maxChars);
    expect(budget.maxChars / 4).toBeLessThanOrEqual(cap);
  }
});

const MILLION = async () => ({ contextWindow: 1_000_000, maxTokens: 65_536 });
const LONG = { answerChars: 130_000 }; // ~117,000-char answers: a fourth request of about 256,000 chars, about 64K tokens at chars / 4

// Each work reply reports prompt tokens in proportion to its request, about 1.4 chars per token (denser than chars / 4), so the count
// scales the way a real provider's does as the chat grows.
const dense = (perToken: number) => (requestChars: number) =>
  Math.floor(requestChars / perToken);

test("a 1M-token model whose reported tokens stay under its 200,000-token share is not summarized", async () => {
  const { work, memory } = await chatOf(MILLION, undefined, {
    ...LONG,
    promptTokens: dense(1.4),
  });
  expect(memory).toEqual([]);
  expect(work).toHaveLength(4);
  expect(work[3]).toBeGreaterThan(200_000);
}, 30_000);

test("a 1M-token model is summarized once its reported tokens reach its 200,000-token share", async () => {
  const { work, memory } = await chatOf(MILLION, undefined, {
    ...LONG,
    promptTokens: dense(1.25),
  });
  expect(memory.length).toBeGreaterThan(0);
  expect(work).toHaveLength(4);
}, 30_000);

test("with no reported tokens a 1M-token model counts chars / 4: 256,000 chars stay under the share", async () => {
  // Regression: under 0.2.64 the 500,000-char ceiling put this trigger at 250,000 chars, about 60K tokens on a 1M window.
  const { work, memory } = await chatOf(MILLION, undefined, LONG);
  expect(memory).toEqual([]);
  expect(work[3]).toBeGreaterThan(200_000);
}, 30_000);

test("each main-model usage record carries the measured size of its request, and memory requests carry none", async () => {
  const { work, usage } = await chatOf(MILLION, undefined, {
    ...LONG,
    promptTokens: dense(1.25),
  });
  const settled = usage.filter((r) => r.status === "received");
  const main = settled.filter((r) => r.phase !== "memory");
  // The fake model receives the wire body, which adds the stream flag and stream options (a constant 69 chars here).
  expect(main.map((r) => r.requestChars)).toEqual(work.map((n) => n - 69));
  expect(settled.some((r) => r.phase === "memory")).toBe(true);
  for (const r of settled.filter((r) => r.phase === "memory"))
    expect(r.requestChars).toBeUndefined();
}, 30_000);

test("a huge new prompt is counted at once: the scaled count reaches the share although the last report was far under it", async () => {
  // The fourth prompt is about 500,000 chars, and the third request's count scaled by that growth passes the share.
  const { work, memory } = await chatOf(
    MILLION,
    [
      "Fork croaker",
      "Find the persona",
      "Show the line",
      "Patch it. " + "pasted log line\n".repeat(28_000),
    ],
    { ...LONG, promptTokens: dense(1.4) },
  );
  // The third request's report is under the share, and the fourth request stays under 800,000 chars, where chars / 4 alone would
  // reach it: only the scaled count can start the summary.
  expect(Math.floor(work[2]! / 1.4)).toBeLessThan(200_000);
  expect(work[3]).toBeLessThan(800_000);
  expect(Math.floor(work[3]! / 1.4)).toBeGreaterThan(200_000);
  expect(memory.length).toBeGreaterThan(0);
}, 30_000);

/** Three short turns that plant facts, one pasted turn of about 66,000 chars that plants another, and two short follow-ups. */
const pasted = [
  "FACT-CODENAME-17 is my project codename. Please just acknowledge.",
  "FACT-TEAM-HERON is my team name.",
  "Thanks, short answer please.",
  `Paste: FACT-P1 is this chunk's checksum.\n${"alpha bravo charlie ".repeat(3_300)}`,
  "What were my codename and team name?",
  "One more follow-up.",
];
const PLANTED = ["FACT-CODENAME-17", "FACT-TEAM-HERON", "FACT-P1"];

// Regression (0.2.65 end-to-end run): on 128K and 200K windows the 64K token share sits past the fit limit (120,000 and 146,752 chars), and
// with only one work batch (16,384 chars) of room a request of about 89,000 chars after a paste was not summarized. The next pasted turn then
// overflowed the fit limit, and the over-budget path covered recent turns with a pointer, so a planted fact left the request. The 60,000-char
// fit headroom summarizes on the paste turn instead, at 60,000 chars as 0.2.64 did. Fails with `compactHeadroom` set back to one work batch.
for (const contextWindow of [128_000, 200_000]) {
  test(`a ${contextWindow / 1000}K model summarizes once a paste takes the request past 60,000 chars, and every planted fact stays in the request`, async () => {
    const budget = contextBudget("window", {
      contextWindow,
      maxTokens: 65_536,
    });
    const { work, memory, lastWork, fallbacks } = await chatOf(
      async () => ({ contextWindow, maxTokens: 65_536 }),
      pasted,
      { answerChars: 100 },
    );
    // The paste turn's request is past the headroom start but fits with one work batch to spare: the old rule waited.
    expect(work[3]! + budget.compactHeadroom).toBeGreaterThan(budget.maxChars);
    expect(work[3]! + budget.workReserve).toBeLessThan(budget.maxChars);
    expect(memory.length).toBeGreaterThan(0);
    expect(fallbacks).toBe(0);
    expect(work).toHaveLength(6);
    for (const fact of PLANTED) expect(lastWork).toContain(fact);
  }, 30_000);
}

test("a 1M model with the same turns is not summarized: the fit headroom does not move its token share", async () => {
  const { memory, fallbacks, lastWork } = await chatOf(MILLION, pasted, {
    answerChars: 100,
  });
  expect(memory).toEqual([]);
  expect(fallbacks).toBe(0);
  for (const fact of PLANTED) expect(lastWork).toContain(fact);
}, 30_000);
