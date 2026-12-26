// Memory pieces run one after another, so each is a full round trip before work starts. A 24k-48k char backlog is one request;
// a memory model whose known context window cannot hold that keeps the old 24,000-char pieces.
// Since the grouped commit, the oversized turn t0 (padded below) and the four later turns are separate committed groups: t0 alone, then the rest
// (one extra record, and one extra request when the later turns did not fit the last piece of t0).

import { expect, test } from "bun:test";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { runTurn } from "../src/harness";
import { localRecords } from "../src/local-records";
import { useCountTrigger } from "./count-trigger";
import { seed } from "./fixtures/overlap-history";
import { memoryReply } from "./memory-fixture";
import { runtimeFixture } from "./runtime-fixture";
import {
  readJsonRecord,
  readJsonRecords,
  readWire,
  readWireArray,
} from "./wire-fixture.ts";

useCountTrigger();
async function run(opts: {
  capacity?: { contextWindow: number };
  pad: number;
  padText?: string;
  lengthOver?: number;
  laterWindow?: number;
}) {
  const requests: { part: number; parts: number; fragment: number }[] = [];
  let capacityCalls = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (body.model === "memory-model") {
        const input = JSON.parse(
          String(readJsonRecords(body.messages)[1]!.content),
        );
        requests.push({
          part: input.part,
          parts: input.parts,
          fragment: input.fragment.length,
        });
        // A reply that hit the output cap, for fragments over `lengthOver` chars.
        if (opts.lengthOver && input.fragment.length > opts.lengthOver)
          return Response.json({
            choices: [
              {
                finish_reason: "length",
                message: { role: "assistant", content: '{"objective":' },
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 6000 },
          });
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: JSON.stringify(
                  memoryReply(body, {
                    objective: "Handoff",
                    constraints: ["No external writes"],
                    decisions: ["Jon replaces Mira"],
                    openIssues: ["Label uncertain"],
                    nextActions: ["Finish"],
                  }),
                ),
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
            message: { role: "assistant", content: "Done; no writes." },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    },
  });
  const url = `http://127.0.0.1:${model.port}`,
    fixture = runtimeFixture();
  const access = (name: string) => ({
    completionsUrl: url,
    bearer: "synthetic",
    model: name,
    via: "direct" as const,
    aliases: {},
  });
  const agent = createAgentServer({
    name: "Memory pieces",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: access("work-model"),
        memoryModel: access("memory-model"),
        syncBound: { requests: Infinity, ms: Infinity },
        ...(opts.capacity
          ? { memoryContextCapacity: async () => opts.capacity }
          : opts.laterWindow
            ? {
                memoryContextCapacity: async () =>
                  ++capacityCalls === 1
                    ? { contextWindow: 200000 }
                    : { contextWindow: opts.laterWindow! },
              }
            : {}),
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
  for (const e of events)
    if (
      e.payload.type === "echoCommand" &&
      e.payload.command.type === "prompt" &&
      e.payload.command.turnId === "t0"
    )
      readWire(
        e.payload.command.content,
        z.array(z.looseObject({ type: z.literal("text"), text: z.string() })),
      ).push({
        type: "text",
        text: opts.padText
          ? opts.padText.repeat(Math.ceil(opts.pad / opts.padText.length))
          : "padding ".repeat(Math.ceil(opts.pad / 8)),
      });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("memory-pieces", events);
  try {
    await chat.promptAndWait("Finish");
    const records = localRecords(chat.log);
    return {
      requests,
      briefs: records.filter((r) => r.kind === "workingBrief").length,
      briefTurns: records
        .filter((r) => r.kind === "workingBrief")
        .map((r) => readWireArray(r.turns).length),
      failures: records
        .filter((r) => r.kind === "compactionFailure")
        .map((r) => r.category),
    };
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}
test("a 34k-char backlog is summarized in one memory request", async () => {
  const r = await run({ pad: 30000 });
  expect(r.requests.length).toBe(1);
  expect(r.requests[0]).toMatchObject({ part: 1, parts: 1 });
  expect(r.requests[0]!.fragment).toBeGreaterThan(24000);
  expect(r.briefs).toBe(1);
});
test("a memory model with a small known context window keeps 24,000-char pieces", async () => {
  const r = await run({ pad: 30000, capacity: { contextWindow: 80000 } });
  expect(r.requests.length).toBe(2);
  expect(r.requests.map((x) => x.parts)).toEqual([2, 2]);
  expect(r.requests.every((x) => x.fragment <= 24000)).toBe(true);
  expect(r.briefs).toBe(1);
});
test("a backlog over one piece is split and still commits", async () => {
  const r = await run({ pad: 100000 });
  expect(r.requests.length).toBeGreaterThanOrEqual(2);
  expect(r.requests.every((x) => x.fragment <= 48000)).toBe(true);
  expect(r.briefTurns).toEqual([1, 4]); // the oversized turn in three pieces, then the other four turns
});

// Review finding 1: the request is measured after the fragment is JSON-encoded three times, so a 48k fragment of CJK text (3 UTF-8 bytes
// a char) or of quote/backslash-dense text can be refused as too large although 24k pieces fit. It must re-split, not fail every turn.
test("CJK text that does not fit as a 48k piece is re-split and committed", async () => {
  const r = await run({ pad: 47000, padText: "日本語の文章 " });
  expect(r.failures).toEqual([]);
  expect(r.briefTurns).toEqual([1, 4]);
  expect(r.requests.length).toBeGreaterThanOrEqual(2);
  expect(r.requests.every((x) => x.fragment <= 24000)).toBe(true);
});
test("escape-dense text that does not fit as a 48k piece is re-split and committed", async () => {
  const r = await run({ pad: 46000, padText: '{"a":"\\"x\\""}' });
  expect(r.failures).toEqual([]);
  expect(r.briefTurns).toEqual([1, 4]);
  expect(r.requests.length).toBeGreaterThanOrEqual(2);
});
test("a 48k piece whose reply hits the output cap is redone with 24k pieces", async () => {
  const r = await run({ pad: 40000, lengthOver: 24000 });
  expect(r.requests[0]!.fragment).toBeGreaterThan(24000); // first attempt: one big piece, refused by the cap
  expect(r.requests.slice(1).every((x) => x.fragment <= 24000)).toBe(true);
  expect(r.failures).toEqual([]);
  expect(r.briefTurns).toEqual([1, 2, 2]); // the single oversized turn is redone in smaller pieces; the later turns follow in groups bounded by their expected reply size (GROUP_REPLY_CHARS)
});
test("a pre-call capacity refusal is recorded as memory_capacity, with no request sent", async () => {
  const r = await run({ pad: 1000, capacity: { contextWindow: 30000 } });
  expect(r.requests.length).toBe(0);
  expect(r.briefs).toBe(0);
  expect(r.failures).toEqual(["memory_capacity"]);
});

// Re-review nit a: a refused 48k attempt on a backlog of 24k chars or less must keep halving until the piece is below the text.
// The fake memory model reports a large window while the piece size is chosen (so the first attempt is 48k) and a small one on the
// requests themselves, which refuses a request carrying the whole 12k-24k backlog.
test("a capacity refusal on a 12k-24k char backlog commits after re-splitting", async () => {
  const r = await run({ pad: 14000, laterWindow: 50000 });
  expect(r.failures).toEqual([]);
  expect(r.briefs).toBe(1);
  expect(r.requests.length).toBeGreaterThanOrEqual(2);
  const total = r.requests.reduce((n, x) => n + x.fragment, 0);
  expect(total).toBeGreaterThan(12000);
  expect(total).toBeLessThanOrEqual(24000);
  expect(r.requests.every((x) => x.fragment <= 12000)).toBe(true);
});
