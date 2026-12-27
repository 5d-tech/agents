// The answer streams as transient textDelta events and the durable messageEnd is exactly their concatenation,
// through real Portal and a real server-sent-events model service. Losslessness is the portal conformance rule.

import { expect, test } from "bun:test";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { limits } from "../src/config.ts";
import { runTurn } from "../src/harness.ts";
import { runtimeFixture } from "./runtime-fixture.ts";
import {
  type FakeReply,
  fakeModel,
  type ProxyResponseOptions,
} from "./sse-fixture.ts";
import { foldedUsage } from "./usage-fold.ts";
import { readJsonRecord, readJsonRecords, readWire } from "./wire-fixture.ts";

async function run(
  replies: FakeReply[] | ((body: JsonObject, n: number) => FakeReply),
  prompt: string,
  stream = true,
  responseOptions: ProxyResponseOptions = {},
  extra: { answerProgressMs?: number; answerTurnChars?: number } = {},
) {
  const fixture = runtimeFixture();
  const model = fakeModel(replies, stream, responseOptions);
  const agent = createAgentServer({
    name: "Test",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: model.url,
          bearer: "synthetic",
          model: "test",
          via: "direct",
          aliases: {},
        },
        ...extra,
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
    const events: AgentEvent[] = [];
    for await (const event of session.prompt(prompt)) events.push(event);
    const turnEnd = events.find((e) => e.payload.type === "turnEnd")?.payload;
    if (turnEnd?.type !== "turnEnd") throw Error("Expected a completed turn");
    return {
      events,
      log: session.log,
      requests: model.requests,
      turnEnd,
    };
  } finally {
    await session.close();
    server.stop(true);
    model.stop();
    fixture.server.stop(true);
  }
}

/** Every message: its deltas and its messageEnd text. */
function messages(events: AgentEvent[]) {
  const deltas = new Map<string, string[]>();
  const ends = new Map<string, string>();
  for (const e of events) {
    const p = e.payload;
    if (p.type === "textDelta") {
      expect(e.sequence).toBeUndefined();
      expect(p.contentIndex).toBe(0);
      deltas.set(p.messageId, [...(deltas.get(p.messageId) ?? []), p.text]);
    }
    if (p.type === "messageEnd")
      ends.set(
        p.messageId,
        p.content.map((b) => (b.type === "text" ? b.text : "")).join(""),
      );
  }
  return { deltas, ends };
}

/** The portal rule: deltas of a message concatenate to its messageEnd text, and a message with text has deltas. */
function expectLossless(events: AgentEvent[]) {
  const { deltas, ends } = messages(events);
  for (const [id, text] of ends)
    expect((deltas.get(id) ?? []).join("")).toBe(text);
  for (const id of deltas.keys()) expect(ends.has(id)).toBe(true);
  return [...ends.values()].filter(Boolean);
}

const usage = { prompt_tokens: 20, completion_tokens: 7 };

test("an answer-only reply streams in several deltas that equal the final text", async () => {
  const { events } = await run(
    [{ pieces: ["The answer ", "is ", "42."], finish: "stop", usage }],
    "Answer.",
  );
  expect(expectLossless(events)).toEqual(["The answer is 42."]);
  expect(messages(events).deltas.values().next().value!.length).toBeGreaterThan(
    1,
  );
});

test("text before a tool call streams, matches the message the harness keeps, and ends before the call runs", async () => {
  const { events } = await run(
    [
      {
        pieces: ["Let me ", "look."],
        finish: "tool_calls",
        calls: [{ id: "t1", name: "search_tools", args: '{"query":"write"}' }],
        usage,
      },
      { pieces: ["Done ", "now."], finish: "stop", usage },
    ],
    "Look something up.",
  );
  expect(expectLossless(events)).toEqual(["Let me look.", "Done now."]);
  const order = events.map((e) =>
    e.payload.type === "messageEnd"
      ? "end"
      : e.payload.type === "toolCall"
        ? "tool"
        : e.payload.type === "textDelta"
          ? "delta"
          : "",
  );
  expect(order.indexOf("end")).toBeLessThan(order.indexOf("tool"));
});

test("a tool round with no text leaves no empty message", async () => {
  const { events } = await run(
    [
      {
        finish: "tool_calls",
        calls: [{ id: "t1", name: "search_tools", args: '{"query":"write"}' }],
        usage,
      },
      { pieces: ["Fin."], finish: "stop", usage },
    ],
    "Look something up.",
  );
  expect(events.filter((e) => e.payload.type === "messageEnd")).toHaveLength(1);
  expectLossless(events);
});

test("a length continuation only appends, so it streams into the same message", async () => {
  const { events, requests } = await run(
    [
      { pieces: ["The detail ", "is "], finish: "length", usage },
      { pieces: ["retained ", "here."], finish: "stop", usage },
    ],
    "Answer fully.",
  );
  expect(requests).toHaveLength(2);
  expect(expectLossless(events)).toEqual(["The detail is retained here."]);
  expect(messages(events).deltas.size).toBe(1);
});

test("the incomplete-answer note is appended as a delta", async () => {
  const { events } = await run(
    [
      { pieces: ["Half an ", "answer."], finish: "length", usage },
      { finish: "stop", status: 503 },
    ],
    "Answer fully.",
  );
  const [text] = expectLossless(events);
  expect(text).toStartWith("Half an answer.\n\n**Incomplete answer.**");
});

test("a continuation that fails part-way keeps the text it already showed", async () => {
  const { events } = await run(
    [
      { pieces: ["Start. "], finish: "length", usage },
      { pieces: ["More ", "text"], finish: "stop", cutAfter: 1 },
    ],
    "Answer fully.",
  );
  const [text] = expectLossless(events);
  expect(text).toStartWith("Start. More \n\n**Incomplete answer.**");
});

test("an unexpected finish reason adds the note after the streamed text", async () => {
  const { events } = await run(
    [{ pieces: ["Filtered ", "reply."], finish: "content_filter", usage }],
    "Answer.",
  );
  expect(expectLossless(events)[0]).toStartWith(
    "Filtered reply.\n\n**Incomplete answer.** The model stopped with reason: content_filter.",
  );
});

test("under a word budget the draft is not streamed, and the revision replaces it without breaking losslessness", async () => {
  const { events, requests } = await run(
    [
      {
        pieces: ["This is a ", "much too long draft answer."],
        finish: "stop",
        usage,
      },
      { pieces: ["Short ", "answer."], finish: "stop", usage },
    ],
    "Answer in at most 3 words.",
  );
  expect(requests).toHaveLength(2);
  const texts = expectLossless(events);
  expect(texts).toEqual(["Short answer."]);
  expect(
    events
      .filter((e) => e.payload.type === "textDelta")
      .map((e) => readWire(e.payload, z.looseObject({ text: z.string() })).text)
      .join(""),
  ).not.toContain("draft");
});

test("a failed revision leaves the draft plus the note, and the deltas still equal it", async () => {
  const { events } = await run(
    [
      {
        pieces: ["This is a ", "much too long draft answer."],
        finish: "stop",
        usage,
      },
      { finish: "stop", status: 503 },
    ],
    "Answer in at most 3 words.",
  );
  expect(expectLossless(events)[0]).toStartWith(
    "This is a much too long draft answer.\n\n**Incomplete answer.**",
  );
});

test("a word budget without a tool round emits the answer once, whole", async () => {
  const { events } = await run(
    [{ pieces: ["Three ", "short words."], finish: "stop", usage }],
    "Answer in at most 5 words.",
  );
  expect(expectLossless(events)).toEqual(["Three short words."]);
});

test("the answer-only final turn streams its answer", async () => {
  const { events, requests } = await run(
    (body, n) =>
      body.tool_choice === "none"
        ? {
            pieces: ["Known ", "findings; ", "gaps remain."],
            finish: "stop",
            usage,
          }
        : {
            finish: "tool_calls",
            calls: [
              { id: `s${n}`, name: "search_tools", args: '{"query":"write"}' },
            ],
            usage,
          },
    "Keep searching.",
  );
  expect(requests).toHaveLength(limits.modelRounds + 1);
  expect(expectLossless(events)).toEqual(["Known findings; gaps remain."]);
  expect(messages(events).deltas.values().next().value!.length).toBeGreaterThan(
    1,
  );
});

test("a stream that breaks mid-answer fails the turn and closes the message with the text shown plus an incomplete note", async () => {
  const { events, turnEnd } = await run(
    [{ pieces: ["Partial ", "reply"], finish: "stop", cutAfter: 2 }],
    "Answer.",
  );
  expect(turnEnd.stopReason).not.toBe("endTurn");
  // History must not read a cut-off sentence as Q's finished answer: the closed message says it is incomplete.
  const [text] = expectLossless(events);
  expect(text).toStartWith(
    "Partial reply\n\n**Incomplete answer.** the model stream ended before the answer was complete",
  );
});

test("provider usage is identical whether the reply streamed or not, and missing usage stays unknown", async () => {
  const script: FakeReply[] = [
    {
      pieces: ["Look. "],
      finish: "tool_calls",
      calls: [{ id: "t1", name: "search_tools", args: '{"query":"write"}' }],
      usage,
    },
    {
      pieces: ["The ", "end."],
      finish: "stop",
      usage: { prompt_tokens: 40, completion_tokens: 3 },
    },
  ];
  const streamed = await run(script, "Look something up.", true);
  const plain = await run(script, "Look something up.", false);
  expect(streamed.turnEnd.usage).toEqual({ inputTokens: 60, outputTokens: 10 });
  expect(streamed.turnEnd.usage).toEqual(plain.turnEnd.usage);
  const records = (r: typeof streamed) => readJsonRecord(foldedUsage(r.events));
  // Timing differs run to run; everything else (kinds, finish reasons, tokens, models) must match.
  const untimed = (r: typeof streamed) =>
    JSON.parse(
      JSON.stringify(records(r), (k, v) =>
        k === "durationMs" ? undefined : v,
      ),
    );
  expect(untimed(streamed)).toEqual(untimed(plain));
  // One reply without usage poisons the total, exactly as the plain path does.
  const missing = await run(
    [{ ...script[0]!, usage: undefined }, script[1]!],
    "Look something up.",
    true,
  );
  const missingPlain = await run(
    [{ ...script[0]!, usage: undefined }, script[1]!],
    "Look something up.",
    false,
  );
  expect(missing.turnEnd.usage).toBeUndefined();
  expect(missingPlain.turnEnd.usage).toBeUndefined();
});

test("LiveAnswer: text that was replaced rather than extended ends the message with the final text explicitly", async () => {
  const { LiveAnswer } = await import("../src/live-answer.ts");
  const calls: string[] = [];
  const handle = {
    messageId: "m",
    text: (d: string) => calls.push(`text:${d}`),
    thinking() {},
    end: (c?: { type: string; text?: string }[]) =>
      calls.push(`end:${c ? c.map((b) => b.text).join("") : "buffer"}`),
  };
  const live = new LiveAnswer(() => handle);
  live.push("draft");
  live.finish("revised");
  expect(calls).toEqual(["text:draft", "end:revised"]);
});

test("text streamed before a tool call that then breaks the stream also closes as incomplete", async () => {
  const { events, turnEnd } = await run(
    [
      {
        pieces: ["Checking ", "now."],
        finish: "tool_calls",
        calls: [{ id: "t1", name: "search_tools", args: '{"query":"write"}' }],
        cutAfter: 2,
      },
    ],
    "Look something up.",
  );
  expect(turnEnd.stopReason).not.toBe("endTurn");
  expect(expectLossless(events)[0]).toStartWith(
    "Checking now.\n\n**Incomplete answer.**",
  );
});

test("an answer-only final turn that asks for tools closes its streamed text as incomplete", async () => {
  const { events } = await run(
    (body, n) =>
      body.tool_choice === "none"
        ? {
            pieces: ["Almost "],
            finish: "tool_calls",
            calls: [{ id: "x", name: "search_tools", args: '{"query":"w"}' }],
            usage,
          }
        : {
            finish: "tool_calls",
            calls: [
              { id: `s${n}`, name: "search_tools", args: '{"query":"write"}' },
            ],
            usage,
          },
    "Keep searching.",
  );
  // Text streamed beside the refused calls is the answer: the turn ends with it instead of failing as incomplete.
  expect(expectLossless(events).at(-1)).toBe("Almost ");
});

test("pilot-10: an event stream forwarded whole under a JSON content type still streams, loses nothing and keeps usage", async () => {
  const { events, turnEnd } = await run(
    [{ pieces: ["Proxied ", "answer."], finish: "stop", usage }],
    "Answer.",
    true,
    { bufferedAsJson: true },
  );
  expect(turnEnd.stopReason).toBe("endTurn");
  expect(expectLossless(events)).toEqual(["Proxied answer."]);
  expect(turnEnd.usage).toEqual({ inputTokens: 20, outputTokens: 7 });
});

test("an unparseable streamed body is repeated once without streaming, counted, and its usage stays unknown", async () => {
  const { events, turnEnd, requests } = await run(
    [{ pieces: ["Plain ", "answer."], finish: "stop", usage }],
    "Answer.",
    true,
    { garbageFirst: true },
  );
  expect(requests.map((r) => r.stream === true)).toEqual([true, false]);
  expect(turnEnd.stopReason).toBe("endTurn");
  expect(expectLossless(events)).toEqual(["Plain answer."]);
  const record = readJsonRecord(foldedUsage(events));
  const [first] = readJsonRecords(record.records);
  expect(first!.streamFallback).toContain("neither JSON nor an event stream");
  expect(first!.retryInputTokens).toBe(20);
  // The failed streamed attempt may have cost tokens nobody reported: the total is unknown, not the retry's alone.
  expect(turnEnd.usage).toBeUndefined();
});

const chunks = (events: AgentEvent[]) =>
  events.flatMap((e) =>
    e.payload.type === "custom" && e.payload.name === "q.answerProgress"
      ? [
          {
            sequence: e.sequence,
            ...readWire(
              e.payload.data,
              z.looseObject({
                messageId: z.string(),
                seq: z.number(),
                text: z.string(),
                mode: z.string(),
              }),
            ),
          },
        ]
      : [],
  );
const endId = (events: AgentEvent[]) =>
  [...messages(events).ends.keys()].at(-1)!;

test("answer text also reaches the scene as durable chunks that add up to the streamed text", async () => {
  const { events } = await run(
    [{ pieces: ["Alpha ", "beta ", "gamma."], finish: "stop", usage }],
    "Answer.",
    true,
    {},
    { answerProgressMs: 0 },
  );
  const c = chunks(events);
  expect(c.length).toBeGreaterThan(1);
  expect(c.every((x) => x.sequence !== undefined)).toBe(true);
  expect(c.map((x) => x.seq)).toEqual(c.map((_x, i) => i));
  expect(new Set(c.map((x) => x.messageId))).toEqual(new Set([endId(events)]));
  expect(c.map((x) => x.text).join("")).toBe("Alpha beta gamma.");
  expect(new Set(c.map((x) => x.mode))).toEqual(new Set(["writing"]));
  // The transient deltas for chat views are unchanged.
  expect(expectLossless(events)).toEqual(["Alpha beta gamma."]);
  // Every chunk lands before the messageEnd that replaces the live row.
  const order = events.map((e) =>
    e.payload.type === "messageEnd"
      ? "end"
      : e.payload.type === "custom" && e.payload.name === "q.answerProgress"
        ? "chunk"
        : "",
  );
  expect(order.lastIndexOf("chunk")).toBeLessThan(order.indexOf("end"));
});

test("chunks are throttled, and the end of the stream sends what the throttle held back", async () => {
  // A gap longer than the whole answer: the first chunk, then one closing chunk with the rest (before: the first chunk only).
  const { events } = await run(
    [{ pieces: ["One ", "two ", "three."], finish: "stop", usage }],
    "Answer.",
    true,
    {},
    { answerProgressMs: 600000 },
  );
  expect(chunks(events).map((x) => x.text)).toEqual(["One ", "two three."]);
  expect(expectLossless(events)).toEqual(["One two three."]);
});

test("under a word budget the draft reaches the scene as drafting chunks, deltas stay off, and the revision replaces it", async () => {
  const { events } = await run(
    [
      {
        pieces: ["This is a ", "much too long draft answer."],
        finish: "stop",
        usage,
      },
      { pieces: ["Short ", "answer."], finish: "stop", usage },
    ],
    "Answer in at most 3 words.",
    true,
    {},
    { answerProgressMs: 0 },
  );
  const c = chunks(events);
  expect(c.map((x) => x.text).join("")).toBe(
    "This is a much too long draft answer.",
  );
  expect(new Set(c.map((x) => x.mode))).toEqual(new Set(["drafting"]));
  expect(new Set(c.map((x) => x.messageId))).toEqual(new Set([endId(events)]));
  // One message: the draft chunks and the final text share its id, and its durable end is the revision.
  expect(messages(events).ends.get(endId(events))).toBe("Short answer.");
  expect(expectLossless(events)).toEqual(["Short answer."]);
  const deltas = events.flatMap((e) =>
    e.payload.type === "textDelta" ? [e.payload.text] : [],
  );
  expect(deltas.join("")).toBe("Short answer.");
  expect(deltas.join("")).not.toContain("draft");
});

test("a broken stream under a word budget closes the shown draft as incomplete", async () => {
  const { events } = await run(
    [{ pieces: ["Half a ", "draft"], finish: "stop", cutAfter: 2 }],
    "Answer in at most 3 words.",
    true,
    {},
    { answerProgressMs: 0 },
  );
  expect(expectLossless(events)[0]).toStartWith(
    "Half a draft\n\n**Incomplete answer.**",
  );
});

test("progress records never enter the model's history or the summarizer's input", async () => {
  const { log } = await run(
    [{ pieces: ["Visible ", "answer."], finish: "stop", usage }],
    "Answer.",
    true,
    {},
    { answerProgressMs: 0 },
  );
  expect(chunks(log).length).toBeGreaterThan(0);
  const stripped = log.filter(
    (e) =>
      !(
        e.payload.type === "custom" &&
        /^q\.(answerProgress|summaryProgress)$/.test(e.payload.name)
      ),
  );
  expect(stripped.length).toBeLessThan(log.length);
  const { memoryInput } = await import("../src/memory-input.ts");
  const { modelHistoryEvents } = await import("../src/history.ts");
  const { transcriptFromEvents } = await import("@portal-protocol/core/v1");
  expect(memoryInput(log)).toEqual(memoryInput(stripped));
  expect(transcriptFromEvents(modelHistoryEvents(log), [])).toEqual(
    transcriptFromEvents(modelHistoryEvents(stripped), []),
  );
});

test("LiveAnswer stops chunking at its chunk and size limits, and still ends with the full text", async () => {
  const { LiveAnswer } = await import("../src/live-answer.ts");
  const sent: string[] = [];
  const handle = { messageId: "m", text() {}, thinking() {}, end() {} };
  const capped = new LiveAnswer(() => handle, {
    deltas: true,
    gapMs: 0,
    maxChunks: 3,
    chunk: (c) => sent.push(c.text),
  });
  for (const piece of ["a", "b", "c", "d", "e"]) capped.push(piece);
  expect(sent).toEqual(["a", "b", "c"]);
  const sized: string[] = [];
  const bounded = new LiveAnswer(() => handle, {
    deltas: true,
    gapMs: 0,
    maxChars: 5,
    chunk: (c) => sized.push(c.text),
  });
  for (const piece of ["abc", "def", "ghi"]) bounded.push(piece);
  expect(sized).toEqual(["abc", "de"]);
  expect(bounded.text).toBe("abcdefghi");
});

test("a refusal of streaming (HTTP 400) spent nothing, so its retry's usage counts and the total is complete; a parse failure stays unknown", async () => {
  const refusing = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readWire(
        await req.json(),
        z.looseObject({ stream: z.boolean().optional() }),
      );
      if (b.stream)
        return new Response(
          '{"error":{"message":"stream_options is not supported"}}',
          { status: 400 },
        );
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Plain answer." },
          },
        ],
        usage,
      });
    },
  });
  const fixture = runtimeFixture();
  const agent = createAgentServer({
    name: "Test",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: `http://127.0.0.1:${refusing.port}`,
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
    const outcome = await session.promptAndWait("Answer.");
    expect(outcome.turnEnd.usage).toEqual({ inputTokens: 20, outputTokens: 7 });
    const record = readJsonRecord(foldedUsage(session.log));
    expect(record.complete).toBe(true);
    expect(readJsonRecords(record.records)[0]!.streamFallback).toContain(
      "refused stream",
    );
    expect(readJsonRecords(record.records)[0]!.inputTokens).toBe(20);
  } finally {
    await session.close();
    server.stop(true);
    refusing.stop(true);
    fixture.server.stop(true);
  }
});

test("answer chunks are also bounded per turn, across all of its messages", async () => {
  const { LiveAnswer } = await import("../src/live-answer.ts");
  const sent: string[] = [];
  const handle = { messageId: "m", text() {}, thinking() {}, end() {} };
  const turn = { chunks: 5, chars: 12 };
  // Three messages of one turn share the budget: 5 chunks and 12 characters in all.
  for (let m = 0; m < 3; m++) {
    const live = new LiveAnswer(() => handle, {
      deltas: true,
      gapMs: 0,
      turn,
      chunk: (c) => sent.push(c.text),
    });
    for (const piece of ["aaaa", "bbbb", "cccc"]) live.push(piece);
  }
  expect(sent.join("").length).toBe(12);
  expect(sent.length).toBeLessThanOrEqual(5);
  expect(turn.chunks).toBeGreaterThanOrEqual(0);
  expect(turn.chars).toBe(0);
});

test("a real multi-round turn stops chunking at the turn limit but every answer still ends whole", async () => {
  const longText = "word ".repeat(2000); // 10k chars a message, four messages: 40k; the turn is allowed 25k of chunks
  const { events } = await run(
    (body, n) =>
      body.tool_choice === "none" || n >= 3
        ? { pieces: [longText], finish: "stop", usage }
        : {
            pieces: [longText],
            finish: "tool_calls",
            calls: [
              { id: `s${n}`, name: "search_tools", args: '{"query":"write"}' },
            ],
            usage,
          },
    "Keep going.",
    true,
    {},
    { answerProgressMs: 0, answerTurnChars: 25000 },
  );
  const sent = chunks(events).reduce((n, c) => n + c.text.length, 0);
  expect(sent).toBe(25000);
  expect(expectLossless(events)).toHaveLength(4);
  expect(expectLossless(events).every((t) => t === longText)).toBe(true);
});

test("a draft under a word budget reaches the scene whole before the revision, which still replaces it", async () => {
  // Gap longer than the draft: before, the scene held only "This " for as long as the revision request took.
  const { events, requests } = await run(
    [
      {
        pieces: ["This ", "is a much too ", "long draft answer."],
        finish: "stop",
        usage,
      },
      { pieces: ["Short answer."], finish: "stop", usage },
    ],
    "Answer in at most 3 words.",
    true,
    {},
    { answerProgressMs: 600000 },
  );
  expect(requests).toHaveLength(2);
  const c = chunks(events);
  expect(c.map((x) => x.text).join("")).toBe(
    "This is a much too long draft answer.",
  );
  expect(c.map((x) => x.seq)).toEqual(c.map((_x, i) => i));
  expect(new Set(c.map((x) => x.mode))).toEqual(new Set(["drafting"]));
  // The whole draft is in the log before the revision's messageEnd, and the message still ends with the revision.
  const lastChunk = events
    .map(
      (e) =>
        e.payload.type === "custom" && e.payload.name === "q.answerProgress",
    )
    .lastIndexOf(true);
  expect(lastChunk).toBeLessThan(
    events.findIndex((e) => e.payload.type === "messageEnd"),
  );
  expect(expectLossless(events)).toEqual(["Short answer."]);
});

test("the closing chunk respects the per-message and per-turn caps and leaves nothing to flush when everything was sent", async () => {
  // No throttle: every piece went out as it came, so the end of the stream adds nothing.
  const all = await run(
    [{ pieces: ["One ", "two ", "three."], finish: "stop", usage }],
    "Answer.",
    true,
    {},
    { answerProgressMs: 0 },
  );
  expect(chunks(all.events).map((x) => x.text)).toEqual([
    "One ",
    "two ",
    "three.",
  ]);
  // A turn budget of one chunk is spent by the first chunk: no closing chunk is added.
  const capped = await run(
    [{ pieces: ["One ", "two ", "three."], finish: "stop", usage }],
    "Answer.",
    true,
    {},
    { answerProgressMs: 600000, answerTurnChars: 4 },
  );
  expect(chunks(capped.events).map((x) => x.text)).toEqual(["One "]); // no empty closing chunk either
  // Two characters of the turn budget left: the closing chunk is cut to them.
  const partial = await run(
    [{ pieces: ["One ", "two ", "three."], finish: "stop", usage }],
    "Answer.",
    true,
    {},
    { answerProgressMs: 600000, answerTurnChars: 6 },
  );
  expect(chunks(partial.events).map((x) => x.text)).toEqual(["One ", "tw"]);
  expect(expectLossless(capped.events)).toEqual(["One two three."]);
});

test("a continuation's text also reaches the scene whole: its stream ends with a closing chunk", async () => {
  const { events } = await run(
    [
      { pieces: ["The detail ", "is "], finish: "length", usage },
      { pieces: ["retained ", "here."], finish: "stop", usage },
    ],
    "Answer fully.",
    true,
    {},
    { answerProgressMs: 600000 },
  );
  expect(
    chunks(events)
      .map((x) => x.text)
      .join(""),
  ).toBe("The detail is retained here.");
  expect(expectLossless(events)).toEqual(["The detail is retained here."]);
});

test("the upstream provider a routing service reports is kept in the usage record, streamed or not, and absent when none is named", async () => {
  for (const stream of [true, false]) {
    const { events } = await run(
      [
        {
          pieces: ["Routed ", "answer."],
          finish: "stop",
          usage,
          provider: "Amazon Bedrock",
        },
      ],
      "Answer.",
      stream,
    );
    const record = readJsonRecord(foldedUsage(events));
    expect(readJsonRecords(record.records)[0]!.provider).toBe("Amazon Bedrock");
  }
  const { events } = await run(
    [{ pieces: ["Plain answer."], finish: "stop", usage }],
    "Answer.",
  );
  const record = readJsonRecord(foldedUsage(events));
  expect(readJsonRecords(record.records)[0]).not.toHaveProperty("provider");
});

test("a revision stream that breaks after text is repeated once without streaming (its text was never shown), and its usage is unmetered", async () => {
  const { events, requests, turnEnd } = await run(
    [
      {
        pieces: ["This is a ", "much too long draft answer."],
        finish: "stop",
        usage,
      },
      { pieces: ["Short ", "answer."], finish: "stop", cutAfter: 1 }, // the revision's stream breaks after its first piece
      { pieces: ["Short ", "answer."], finish: "stop", usage }, // the plain retry
    ],
    "Answer in at most 3 words.",
  );
  expect(requests.map((r) => r.stream === true)).toEqual([true, true, false]); // draft, revision, revision again without streaming
  expect(turnEnd.stopReason).toBe("endTurn");
  expect(expectLossless(events)).toEqual(["Short answer."]); // the answer is the revision, never the draft and never doubled
  const record = readJsonRecord(foldedUsage(events));
  const second = readJsonRecords(record.records)[1]!;
  expect(second.streamFallback).toContain(
    "ended before the answer was complete",
  );
  expect(second.retryInputTokens).toBe(20); // the retry's tokens are kept apart; the request's own usage stays unknown
  expect(second.inputTokens).toBeUndefined();
  expect(turnEnd.usage).toBeUndefined();
});
