// The memory model streams too, but only as progress: partial summary text is never shown or kept, validation stays whole-reply,
// and the scene gets a throttled character count while the user waits on a synchronous summary.

import { expect, test } from "bun:test";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { runTurn } from "../src/harness.ts";
import { localRecords } from "../src/local-records.ts";
import { useCountTrigger } from "./count-trigger";
import { seed } from "./fixtures/overlap-history.ts";
import { memoryReply } from "./memory-fixture.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import { jsonBody, sseText } from "./sse-fixture.ts";
import { foldedUsage } from "./usage-fold.ts";
import { readJsonRecord, readJsonRecords, readWire } from "./wire-fixture.ts";

useCountTrigger();

const notes = {
  objective: "Handoff",
  constraints: ["No external writes", "Keep it unfinished"],
  decisions: ["Jon replaces Mira"],
  openIssues: ["Label uncertain; send denied"],
  nextActions: ["Finish"],
};
const MARK = "ZZ-PARTIAL-SUMMARY-MARKER";

interface Options {
  /** SSE for memory replies; false serves the plain JSON body. */
  stream?: boolean;
  /** Rewrites the n-th memory reply. */
  corrupt?: (n: number, reply: ReturnType<typeof memoryReply>) => JsonObject;
  usage?: boolean;
  gapMs?: number;
  pieceDelayMs?: number;
  /** How many chunks the memory reply arrives in. */
  pieces?: number;
  /** Opt-in concurrent compaction: nobody is waiting, so no progress is reported. */
  window?: boolean;
  /** The memory endpoint answers HTTP 400 to stream:true, like an endpoint without streaming. */
  rejectStream?: boolean;
  reasoning?: boolean;
  /** SSE only: provider reasoning deltas before the text, this many, each after pieceDelayMs. */
  thinkFrames?: number;
  /** SSE only: the text arrives as its first 14 characters and then all the rest in one frame, with no delay (pilot 14). */
  burst?: boolean;
  /** SSE only: after the reasoning frames a frame that is not JSON, so the stream breaks before any text and the same request is repeated plain. */
  badFrame?: boolean;
}

async function run(options: Options = {}) {
  const {
    stream = true,
    corrupt = (_n, r) => r,
    usage = true,
    gapMs = 0,
    pieceDelayMs = 0,
    pieces: pieceCount = 12,
    window = false,
    rejectStream = false,
    reasoning = false,
    thinkFrames = 0,
    burst = false,
    badFrame = false,
  } = options;
  const memoryBodies: JsonObject[] = [];
  let memoryCount = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (body.model !== "memory-model")
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { role: "assistant", content: "Done; no writes." },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 5 },
        });
      memoryBodies.push(body);
      if (rejectStream && body.stream === true)
        return new Response('{"error":{"message":"stream is not supported"}}', {
          status: 400,
        });
      const n = memoryCount++;
      const content = JSON.stringify(corrupt(n, memoryReply(body, notes)));
      // Cut the reply into pieces; the model-service wire form is the only thing that varies.
      const size = Math.ceil(content.length / pieceCount);
      const pieces = burst
        ? [content.slice(0, 14), content.slice(14)]
        : Array.from({ length: Math.ceil(content.length / size) }, (_v, i) =>
            content.slice(i * size, (i + 1) * size),
          );
      const entry = { pieces, finish: "stop" };
      if (usage)
        Object.assign(entry, {
          usage: { prompt_tokens: 10, completion_tokens: 10 },
        });
      const reply = entry;
      if (!stream || body.stream !== true)
        return Response.json(jsonBody(reply));
      const frames = sseText(reply);
      // Reasoning arrives after the role frame and before any text, as a reasoning model streams it.
      frames.splice(
        2,
        0,
        ...Array.from(
          { length: thinkFrames },
          () =>
            `data: ${JSON.stringify({ id: "cmpl-1", choices: [{ index: 0, delta: { reasoning: "r".repeat(300) } }] })}\n\n`,
        ),
      );
      if (badFrame)
        frames.splice(2 + thinkFrames, frames.length, "data: {not json\n\n");
      const encoder = new TextEncoder();
      let i = 0;
      return new Response(
        new ReadableStream<Uint8Array>({
          async pull(controller) {
            if (i >= frames.length) return controller.close();
            if (pieceDelayMs && !(burst && i >= 2 + thinkFrames))
              await Bun.sleep(pieceDelayMs);
            controller.enqueue(encoder.encode(frames[i++]!));
          },
        }),
        { headers: { "content-type": "text/event-stream" } },
      );
    },
  });
  const fixture = runtimeFixture();
  const access = (name: string) => ({
    completionsUrl: `http://127.0.0.1:${model.port}`,
    bearer: "synthetic",
    model: name,
    via: "direct" as const,
    aliases: {},
  });
  const agent = createAgentServer({
    name: "Summary stream",
    runTurn: (ctx) =>
      runTurn(
        ctx,
        (() => {
          const entry = {
            runtime: fixture.runtime,
            model: access("work-model"),
            memoryModel: access("memory-model"),
            summaryProgressMs: gapMs,
          };
          if (reasoning)
            Object.assign(entry, { memoryReasoning: "low" as const });
          if (window)
            Object.assign(entry, {
              compactionMode: "window" as const,
              compactionGraceMs: 5000,
            });
          return entry;
        })(),
      ),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const history = seed().filter(
    (e) =>
      e.payload.type !== "toolCall" ||
      !e.payload.toolCallId.startsWith("distractor-"),
  );
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("summary-stream", history);
  try {
    const events: AgentEvent[] = [];
    for await (const event of chat.prompt("Finish")) events.push(event);
    const turnEnd = readWire(
      events.find((e) => e.payload.type === "turnEnd")!.payload,
      z.looseObject({
        usage: z.record(z.string(), z.json()).optional(),
        stopReason: z.string(),
      }),
    );
    const progress = events.flatMap((e) =>
      e.payload.type === "custom" && e.payload.name === "q.summaryProgress"
        ? [
            readWire(
              e.payload.data,
              z.looseObject({
                request: z.number(),
                chars: z.number(),
                reasoningChars: z.number(),
              }),
            ),
          ]
        : [],
    );
    const order = events.flatMap((e) =>
      e.payload.type === "custom" && e.payload.name === "q.summaryProgress"
        ? ["progress"]
        : e.payload.type === "toolCall" &&
            e.payload.status === "completed" &&
            (e.payload.toolName === "compaction wait started" ||
              e.payload.toolName === "compaction wait ended")
          ? [e.payload.toolName]
          : [],
    );
    const usageRecords = events.flatMap((e) =>
      e.payload.type === "custom" && e.payload.name === "q.usage"
        ? [readJsonRecord(e.payload.data)]
        : [],
    );
    return {
      memoryBodies,
      events,
      turnEnd,
      progress,
      order,
      memoryCount,
      records: localRecords(chat.log),
      usageRecords,
    };
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}

test("a synchronous summary wait reports a throttled, growing character count between its start and end records", async () => {
  const r = await run({ pieceDelayMs: 40, gapMs: 90 });
  expect(r.turnEnd.stopReason).toBe("endTurn");
  expect(r.progress.length).toBeGreaterThanOrEqual(2);
  // Throttled: far fewer records than the ~12 chunks the reply arrived in.
  expect(r.progress.length).toBeLessThan(10);
  const chars = r.progress.map((p) => p.chars);
  expect(chars).toEqual([...chars].sort((a, b) => a - b));
  // The first record can be the opening chunk, before any text.
  expect(chars.at(-1)).toBeGreaterThan(0);
  // Every progress record sits inside the wait.
  const first = r.order.indexOf("progress"),
    last = r.order.lastIndexOf("progress");
  expect(r.order[first - 1]).toBe("compaction wait started");
  expect(r.order[last + 1]).toBe("compaction wait ended");
  expect(r.order.filter((x) => x === "compaction wait ended")).toHaveLength(1);
});

test("progress records are capped however long the summary streams", async () => {
  // 150 chunks with no time throttle: only the cap keeps the log small, but a retry still restarts the visible count after the cap.
  const r = await run({
    gapMs: 0,
    pieces: 150,
    corrupt: (n, reply) =>
      n === 0
        ? {
            ...reply,
            evidence: reply.evidence.filter(
              (e: { field: string; index: number }) =>
                !(e.field === "constraints" && e.index === 0),
            ),
          }
        : reply,
  });
  expect(r.progress.filter((p) => p.request === 1)).toHaveLength(40);
  // A new request reports once on opening and once when its text starts.
  expect(r.progress.filter((p) => p.request === 2)).toHaveLength(2);
  expect(r.progress.at(-1)!.request).toBe(2);
});

test("partial summary text is never shown, and a rejected reply never reaches an event", async () => {
  // The first reply is invalid (a constraint without evidence: code cannot repair it) and carries a marker; the second is valid.
  const r = await run({
    pieceDelayMs: 5,
    corrupt: (n, reply) =>
      n === 0
        ? {
            ...reply,
            objective: `Handoff ${MARK}`,
            evidence: reply.evidence.filter(
              (e: { field: string; index: number }) =>
                !(e.field === "constraints" && e.index === 0),
            ),
          }
        : reply,
  });
  expect(r.memoryCount).toBe(2);
  expect(r.records.filter((x) => x.kind === "compactionRetry")).toHaveLength(1);
  // The only text streamed is the work model's answer, never summary content.
  expect(
    r.events
      .flatMap((e) => (e.payload.type === "textDelta" ? [e.payload.text] : []))
      .join(""),
  ).toBe("Done; no writes.");
  expect(JSON.stringify(r.events)).not.toContain(MARK);
  // The valid second reply still commits whole.
  expect(r.records.filter((x) => x.kind === "workingBrief")).toHaveLength(1);
});

test("a validation retry restarts the count at its own request number", async () => {
  const r = await run({
    pieceDelayMs: 5,
    corrupt: (n, reply) =>
      n === 0
        ? {
            ...reply,
            evidence: reply.evidence.filter(
              (e: { field: string; index: number }) =>
                !(e.field === "constraints" && e.index === 0),
            ),
          }
        : reply,
  });
  expect([...new Set(r.progress.map((p) => p.request))]).toEqual([1, 2]);
  const one = r.progress.filter((p) => p.request === 1),
    two = r.progress.filter((p) => p.request === 2);
  expect(two[0]!.chars).toBeLessThan(one.at(-1)!.chars);
  expect(two[0]!.chars).toBeLessThan(two.at(-1)!.chars + 1);
});

test("memory usage is the same whether the summary streamed or not, and missing usage stays unknown", async () => {
  const streamed = await run({ stream: true });
  const plain = await run({ stream: false });
  expect(streamed.turnEnd.usage).toBeDefined();
  expect(streamed.turnEnd.usage).toEqual(plain.turnEnd.usage);
  const phases = (r: typeof streamed) =>
    readJsonRecords(foldedUsage(r.events).records).map((x) => ({
      phase: x.phase,
      input: x.inputTokens,
      output: x.outputTokens,
    }));
  expect(phases(streamed)).toEqual(phases(plain));
  expect(
    phases(streamed).some((x) => x.phase === "memory" && x.input === 10),
  ).toBe(true);
  const missing = await run({ stream: true, usage: false });
  const missingPlain = await run({ stream: false, usage: false });
  expect(missing.turnEnd.usage).toBeUndefined();
  expect(missingPlain.turnEnd.usage).toBeUndefined();
  expect(
    readJsonRecords(foldedUsage(missing.events).records).find(
      (x) => x.phase === "memory",
    )!.inputTokens,
  ).toBeUndefined();
});

test("a provider that does not stream still completes the summary, with no progress records", async () => {
  const r = await run({ stream: false });
  expect(r.turnEnd.stopReason).toBe("endTurn");
  expect(r.progress).toEqual([]);
  expect(r.records.filter((x) => x.kind === "workingBrief")).toHaveLength(1);
});

test("a concurrent (window) summary streams without any progress record, because nobody is waiting on it", async () => {
  const r = await run({ window: true, pieceDelayMs: 5 });
  expect(r.turnEnd.stopReason).toBe("endTurn");
  expect(r.progress).toEqual([]);
  expect(r.order).toEqual([]);
  expect(
    r.records.filter((x) => x.kind === "workingBrief").length,
  ).toBeGreaterThan(0);
});

test("a memory endpoint that refuses streaming gets one plain retry, and the refusal is not mistaken for a reasoning rejection", async () => {
  const r = await run({ rejectStream: true, reasoning: true });
  expect(r.turnEnd.stopReason).toBe("endTurn");
  expect(r.records.filter((x) => x.kind === "workingBrief")).toHaveLength(1);
  expect(r.progress).toEqual([]);
  // Streamed attempt, then the same request plain; reasoning stayed on both times.
  expect(r.memoryBodies.map((b) => b.stream === true)).toEqual([true, false]);
  expect(r.memoryBodies.every((b) => b.reasoning !== undefined)).toBe(true);
});

test("the first character of the summary text is reported at once, whatever the throttle", async () => {
  // A throttle far longer than the whole wait: only the opening record, the thinking-to-writing change and the closing
  // count (what the throttle held back, sent when the stream ends) can get through.
  const r = await run({ gapMs: 600000, pieceDelayMs: 5 });
  expect(r.progress.map((p) => p.request)).toEqual([1, 1, 1]);
  expect(r.progress[0]!.chars).toBe(0);
  expect(r.progress[1]!.chars).toBeGreaterThan(0);
  expect(r.progress[2]!.chars).toBeGreaterThan(r.progress[1]!.chars);
});

test("a summary that reasons for a long time and then writes fast keeps reporting while it writes, and reports the reasoning count first", async () => {
  // Default pacing (2 s between records while thinking). The text phase here is about a second: before the fix its first
  // record, the first character, was also its last.
  const r = await run({
    gapMs: 2000,
    pieceDelayMs: 100,
    pieces: 12,
    thinkFrames: 5,
  });
  expect(r.turnEnd.stopReason).toBe("endTurn");
  const first = r.progress.findIndex((p) => p.chars > 0);
  expect(first).toBeGreaterThanOrEqual(0);
  expect(r.progress[first]!.reasoningChars).toBeGreaterThan(0); // thinking was counted before the first character
  expect(r.progress.slice(0, first).every((p) => p.chars === 0)).toBe(true);
  const later = r.progress
    .slice(first + 1)
    .filter((p) => p.request === r.progress[first]!.request);
  expect(later.length).toBeGreaterThanOrEqual(1);
  expect(Math.max(...later.map((p) => p.chars))).toBeGreaterThan(
    r.progress[first]!.chars,
  );
  // Still bounded: about one record per 400 ms of writing, not one per chunk.
  expect(r.progress.length).toBeLessThan(12);
});

test("a summary that arrives as 14 characters and then all the rest at once still reports its full size before the wait ends", async () => {
  // The pilot-14 shape: reasoning counts for a while, a first sliver of text, then the remainder inside the 400 ms gap.
  const r = await run({
    gapMs: 2000,
    pieceDelayMs: 60,
    thinkFrames: 5,
    burst: true,
  });
  expect(r.turnEnd.stopReason).toBe("endTurn");
  const first = r.progress.find((p) => p.chars > 0)!;
  expect(first.chars).toBe(14);
  const last = r.progress.at(-1)!;
  expect(last.chars).toBeGreaterThan(14);
  // The last record is the reply as received: its whole length, not a throttled sample of it.
  const reply = JSON.stringify(memoryReply(r.memoryBodies[0]!, notes)).length;
  expect(last.chars).toBe(reply);
  expect(r.order.lastIndexOf("progress")).toBeLessThan(
    r.order.lastIndexOf("compaction wait ended"),
  );
  // And it is one extra record, not a stream of them.
  expect(r.progress.length).toBeLessThan(12);
});

test("the closing record is not repeated when the last streamed count was already reported", async () => {
  // The whole text arrives in one frame: its first character reports the full count at once, so the closing count adds nothing.
  const r = await run({ gapMs: 600000, pieces: 1 });
  expect(r.turnEnd.stopReason).toBe("endTurn");
  const reply = JSON.stringify(memoryReply(r.memoryBodies[0]!, notes)).length;
  expect(r.progress.filter((p) => p.chars > 0).map((p) => p.chars)).toEqual([
    reply,
  ]);
});

test("after a stream breaks and the request is repeated plain, the closing record is the reply's length, not the stale stream count", async () => {
  const r = await run({
    gapMs: 0,
    pieceDelayMs: 5,
    thinkFrames: 3,
    badFrame: true,
  });
  expect(r.turnEnd.stopReason).toBe("endTurn");
  // The broken stream reported only reasoning (0 characters); the repeated reply arrived whole.
  expect(r.progress.some((p) => p.chars === 0 && p.reasoningChars > 0)).toBe(
    true,
  );
  const reply = JSON.stringify(
    memoryReply(r.memoryBodies.at(-1)!, notes),
  ).length;
  expect(r.progress.at(-1)!.chars).toBe(reply);
});
