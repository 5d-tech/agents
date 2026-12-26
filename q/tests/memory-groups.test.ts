// A synchronous summary commits whole turns in groups, oldest first, so a group that fails never discards the groups that worked
// (a hosted chat on 0.2.40: two valid pieces were thrown away every turn because a third hit the memory model's 6,000-token output cap).
// Fake memory model over HTTP: it answers `length` for a fragment over a chosen size, like a reasoning-heavy Haiku on a large piece.

import { expect, test } from "bun:test";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import system from "../prompts/system.md" with { type: "text" };
import { runTurn } from "../src/harness";
import { localRecords } from "../src/local-records";
import { SavedResults } from "../src/saved-results";
import {
  BRIEF_MAX_CHARS,
  learnedGroupChars,
  MAX_TURN_SUMMARY_FAILURES_PER_TURN,
  MEMORY_OUTPUT_TOKENS,
  MEMORY_PIECE_CHARS,
  type MemorySources,
  prepareCompaction,
  TURN_BRIEF_OUTPUT_CHARS,
} from "../src/turn-memory";
import { memoryReply } from "./memory-fixture";
import { runtimeFixture } from "./runtime-fixture";
import {
  readJsonNumber,
  readJsonRecord,
  readJsonRecords,
  readJsonText,
  readWire,
  readWireArray,
} from "./wire-fixture.ts";

/** `n` ended turns, each with `bulk` chars in the user's prompt (the request shows older answers cut to a pointer, so bulk there would not fill it; a prompt is never cut);
 * the prompt text names the turn so a request can be searched for it. */
function history(n: number, bulk: number, from = 0): AgentEvent[] {
  const events: AgentEvent[] = [];
  const add = (payload: AgentEvent["payload"], user = false) =>
    events.push(
      (() => {
        const event = { sessionId: "groups", sequence: events.length + 1 };
        if (user) Object.assign(event, { commandId: `p${events.length}` });
        const eventWithDetails = Object.assign(event, {
          sender: { kind: user ? "user" : "agent" },
          payload,
        });
        return eventWithDetails;
      })(),
    );
  for (let i = from; i < from + n; i++) {
    add(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: `t${i}`,
          content: [{ type: "text", text: `PROMPT-${i} ` + "d".repeat(bulk) }],
        },
      },
      true,
    );
    add({
      type: "toolCall",
      turnId: `t${i}`,
      toolCallId: `r${i}`,
      toolName: "read",
      status: "completed",
      output: { runtimeOutcome: { text: `detail ${i}` } },
    });
    add({ type: "messageStart", turnId: `t${i}`, messageId: `m${i}` });
    add({
      type: "messageEnd",
      turnId: `t${i}`,
      messageId: `m${i}`,
      content: [{ type: "text", text: `answer ${i}` }],
    });
    add({ type: "turnEnd", turnId: `t${i}`, stopReason: "endTurn" });
  }
  return events;
}
type Verdict = "ok" | "length" | "error";
/** These tests exercise group splitting over whole backlogs; the per-turn bound (SYNC_MAX_REQUESTS) is covered in sync-bound.test.ts. */
const UNBOUNDED = { requests: Infinity, ms: Infinity };
async function run(opts: {
  turns: number;
  bulk: number;
  verdict: (n: number, fragment: number) => Verdict;
  extra?: number;
}) {
  const memory: {
    fragment: number;
    parts: number;
    verdict: Verdict;
    text: string;
  }[] = [];
  const work: string[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (body.model === "memory-model") {
        const input = JSON.parse(
          String(readJsonRecords(body.messages)[1]!.content),
        );
        const verdict = opts.verdict(memory.length, input.fragment.length);
        memory.push({
          fragment: input.fragment.length,
          parts: input.parts,
          verdict,
          text: input.fragment,
        });
        if (verdict === "length")
          return Response.json({
            choices: [
              {
                finish_reason: "length",
                message: { role: "assistant", content: '{"objective":' },
              },
            ],
            usage: { prompt_tokens: 10, completion_tokens: 6000 },
          });
        if (verdict === "error")
          return new Response("memory unavailable", { status: 500 });
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: JSON.stringify(
                  memoryReply(body, {
                    objective: "Handoff",
                    constraints: [],
                    decisions: ["decision " + memory.length],
                    openIssues: [],
                    nextActions: ["go on"],
                  }),
                ),
              },
            },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 10 },
        });
      }
      work.push(JSON.stringify(body.messages));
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
    name: "Memory groups",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: access("work-model"),
        memoryModel: access("memory-model"),
        syncBound: UNBOUNDED,
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("memory-groups", history(opts.turns, opts.bulk));
  try {
    await chat.promptAndWait("Finish");
    const first = structuredClone(chat.log);
    const records = (k: string) =>
      localRecords(first).filter((r) => r.kind === k);
    const out = {
      memory: [...memory],
      work: [...work],
      records,
      committed: records("workingBrief").map((r) =>
        readWire(r.turns, z.array(z.looseObject({ id: z.string() }))).map(
          (t) => t.id,
        ),
      ),
      failures: records("compactionFailure").map((r) => r.category),
      splits: records("compactionSplit"),
    };
    // A second turn in the same chat: a fresh turn id, so the per-turn failure allowance starts again.
    const before = memory.length;
    if (opts.extra !== undefined) {
      await chat.promptAndWait("Continue");
      const log = structuredClone(chat.log);
      return {
        ...out,
        second: {
          log,
          memory: memory.slice(before),
          committed: localRecords(log)
            .filter((r) => r.kind === "workingBrief")
            .map((r) =>
              readWire(r.turns, z.array(z.looseObject({ id: z.string() }))).map(
                (t) => t.id,
              ),
            ),
          work: work.at(-1)!,
        },
      };
    }
    return { ...out, second: undefined };
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}
// 14 turns of ~6k chars: the three most recent prompts stay verbatim (the new one is among them), so 12 turns are eligible, ~73k chars in all.
const HISTORY_SIZE = { turns: 14, bulk: 6000 };

test("a group that hits the output cap is split by turns; the groups that worked are committed, nothing is recorded as a failure", async () => {
  // Like the real model: a fragment of 30k chars or less fits, a larger one runs out of output tokens.
  const r = await run({
    ...HISTORY_SIZE,
    verdict: (_n, f) => (f > 30000 ? "length" : "ok"),
  });
  expect(r.memory[0]).toMatchObject({ verdict: "length" });
  expect(r.memory[0]!.fragment).toBeGreaterThan(30000);
  expect(r.memory[0]!.fragment).toBeLessThanOrEqual(MEMORY_PIECE_CHARS);
  expect(
    r.memory.slice(1).every((m) => m.verdict === "ok" && m.fragment <= 30000),
  ).toBe(true);
  expect(r.failures).toEqual([]);
  expect(r.splits).toHaveLength(1);
  // Every eligible turn is covered, oldest first, each exactly once, in several records.
  const flat = r.committed.flat();
  expect(r.committed.length).toBeGreaterThan(2);
  expect(flat).toEqual(Array.from({ length: 12 }, (_, i) => `t${i}`));
  // The request for the work itself carries the notes and none of the covered turns; the three recent prompts stay.
  const request = r.work[0]!;
  expect(request).toContain("workingBrief");
  for (let i = 0; i < 12; i++) expect(request).not.toContain(`PROMPT-${i}"`);
  for (const i of [12, 13]) expect(request).toContain(`PROMPT-${i}`);
});

test("a later group that fails keeps the earlier groups committed; the next turn continues from them", async () => {
  // The first two memory requests work; the third one fails with HTTP 500; the second turn works again.
  const r = await run({
    turns: 22,
    bulk: 6000,
    extra: 1,
    verdict: (n) => (n === 2 ? "error" : "ok"),
  });
  expect(r.memory.slice(0, 2).every((m) => m.verdict === "ok")).toBe(true);
  expect(r.memory[2]!.verdict).toBe("error");
  // Two groups were committed before the failure and stay committed; the failure covers only the group that failed.
  expect(r.committed).toHaveLength(2);
  expect(r.failures).toEqual(["transport_or_internal_error"]);
  const firstRequest = r.work[0]!;
  expect(firstRequest).toContain("workingBrief");
  const covered = r.committed.flat();
  for (const id of covered)
    expect(firstRequest).not.toContain(`PROMPT-${id.slice(1)}"`);
  // Turns that were not covered are still in the request whole: nothing leaves it without a committed summary.
  const rest = Array.from({ length: 20 }, (_, i) => `t${i}`).filter(
    (id) => !covered.includes(id),
  );
  expect(rest.length).toBeGreaterThan(0);
  for (const id of rest)
    expect(firstRequest).toContain(`PROMPT-${id.slice(1)}`);
  // The second turn does not summarize the committed turns again: its first fragment starts after them and the chain validates on reload.
  expect(r.second!.committed.flat().slice(0, covered.length)).toEqual(covered);
  expect(r.second!.committed.flat().length).toBeGreaterThan(covered.length);
  // A record whose parent does not match is ignored on reload, so a broken chain would send those turns to the model again.
  expect(r.second!.memory.length).toBeGreaterThan(0);
  for (const id of covered)
    for (const m of r.second!.memory)
      expect(m.text).not.toContain(`answer ${id.slice(1)} `);
});

test("splitting is bounded by the per-turn failure allowance: a model that never fits costs at most that many requests and commits nothing", async () => {
  // 14 eligible turns of ~2.5k chars are one group of ~35k: without a bound, halving would go 14, 7, 3 and 1 turns (four failed requests).
  const r = await run({ turns: 17, bulk: 2500, verdict: () => "length" });
  expect(r.memory.length).toBe(MAX_TURN_SUMMARY_FAILURES_PER_TURN);
  expect(r.memory.map((m) => m.fragment)).toEqual(
    [...r.memory.map((m) => m.fragment)].sort((a, b) => b - a),
  ); // each retry is smaller
  expect(r.memory[0]!.fragment).toBeLessThan(MEMORY_PIECE_CHARS);
  expect(r.committed).toEqual([]);
  expect(r.failures).toEqual(["output_limit"]);
  // Originals stay in the request: no note, every turn still present.
  expect(r.work[0]).not.toContain("workingBrief");
  for (let i = 0; i < 17; i++) expect(r.work[0]).toContain(`PROMPT-${i}`);
});

test("a single turn too large for the cap is cut into smaller pieces, within the allowance, and the turns behind it still commit", async () => {
  // Five eligible turns of ~30k chars. A turn cannot be split by turns, so its pieces shrink: 30k, then 15k (both over 14k), then 7.5k.
  const r = await run({
    turns: 7,
    bulk: 30000,
    verdict: (_n, f) => (f > 14000 ? "length" : "ok"),
  });
  expect(r.memory.slice(0, 2).map((m) => m.verdict)).toEqual([
    "length",
    "length",
  ]);
  expect(
    r.memory.slice(2).every((m) => m.verdict === "ok" && m.fragment <= 14000),
  ).toBe(true);
  expect(r.failures).toEqual([]);
  expect(r.committed).toEqual([["t0"], ["t1"], ["t2"], ["t3"], ["t4"]]);
  // The size that worked is kept for the turns behind it: the two failed requests are not repeated for each turn (4 pieces each).
  expect(r.memory.length).toBe(2 + 5 * 4);
});

// 6 turns of 6,000 chars sat just over the 60,000-character compaction trigger with the 24,897-byte system prompt; with the prompt shortened to ~16.4 KB (Dec 4, 2026) the request was under it and nothing compacted.
// The bulk now adds back the prompt's shortfall, so the request still starts just over the trigger whatever the prompt's length (the 3 eligible turns stay far below one 48,000-char piece).
test("a backlog that fits one request is one request and one record, exactly as before", async () => {
  const bulk =
    6000 + Math.ceil(Math.max(0, 24897 - Buffer.byteLength(system)) / 6);
  const r = await run({ turns: 6, bulk, verdict: () => "ok" });
  expect(r.memory).toHaveLength(1);
  expect(r.committed).toHaveLength(1);
  expect(r.splits).toEqual([]);
});

test("a reply that is not an output-cap failure is not split: one failed request, committed groups kept", async () => {
  // Invalid JSON is a validation-shaped failure, not a size one: more requests on smaller groups cannot fix it.
  const events = history(14, 8000);
  let calls = 0;
  let covered = 0;
  const agent = createAgentServer({
    name: "No split",
    runTurn: async (ctx) => {
      const view = await prepareCompaction(
        ctx,
        new SavedResults(ctx.history),
      ).compact(async (_p, _e, _s, sources) => {
        calls++;
        if (calls === 1) return JSON.stringify(replyFor(sources));
        throw Error("boom");
      });
      covered = view.covered;
      ctx.message().text("ok");
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("no-split", events);
  try {
    await chat.promptAndWait("Finish");
    const records = localRecords(chat.log);
    expect(calls).toBe(2);
    expect(records.filter((r) => r.kind === "compactionSplit")).toHaveLength(0);
    expect(records.filter((r) => r.kind === "workingBrief")).toHaveLength(1);
    expect(covered).toBe(
      readWireArray(records.find((r) => r.kind === "workingBrief")!.turns)
        .length,
    );
    expect(
      records
        .filter((r) => r.kind === "compactionFailure")
        .map((r) => r.category),
    ).toEqual(["transport_or_internal_error"]);
  } finally {
    await chat.close();
    server.stop(true);
  }
});
const replyFor = (sources: MemorySources) => ({
  objective: "Handoff",
  constraints: [],
  decisions: ["d"],
  openIssues: [],
  nextActions: [],
  evidence: [
    {
      field: "objective",
      index: 0,
      refs: [sources.turns[0]!.id],
      status: "current",
    },
    {
      field: "decisions",
      index: 0,
      refs: [sources.turns[0]!.id],
      status: "current",
    },
  ],
  archives: sources.turns.map((t) => ({ id: t.id, label: "turn", terms: [] })),
});

test("optional (window/overlap) work is still one group: no splitting, one record for the whole bounded backlog", async () => {
  let calls = 0;
  const seen: number[] = [];
  const agent = createAgentServer({
    name: "Optional",
    runTurn: async (ctx) => {
      await prepareCompaction(ctx, new SavedResults(ctx.history)).compact(
        async (_p, _e, _s, sources) => {
          calls++;
          seen.push(sources.turns.length);
          return JSON.stringify(replyFor(sources));
        },
        { skipUnchanged: true },
      );
      ctx.message().text("ok");
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("optional", history(14, 8000));
  try {
    await chat.promptAndWait("Finish");
    expect(calls).toBe(1);
    expect(
      localRecords(chat.log).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(1);
  } finally {
    await chat.close();
    server.stop(true);
  }
});

test("the group size learned from an output-cap split is what the next turn starts at, not 48,000 again", async () => {
  // Turn 1: every request hits the cap (3 failed requests, size halving each time). Turn 2 has a fresh failure allowance and a model that now answers.
  const r = await run({
    turns: 17,
    bulk: 2500,
    extra: 1,
    verdict: (n) => (n < MAX_TURN_SUMMARY_FAILURES_PER_TURN ? "length" : "ok"),
  });
  const learned = readJsonNumber(r.splits.at(-1)!.nextGroupChars);
  expect(r.memory.map((m) => m.verdict)).toEqual([
    "length",
    "length",
    "length",
  ]);
  expect(learned).toBeLessThan(MEMORY_PIECE_CHARS / 2);
  const first = r.second!.memory[0]!;
  // The fragment is the group's JSON, a few chars over the sum of its turns; it must not approach the size turn 1 started at.
  expect(first.fragment).toBeLessThanOrEqual(learned + 8);
  expect(first.fragment).toBeLessThan(r.memory[0]!.fragment / 2);
  expect(r.second!.committed.length).toBeGreaterThan(1);
});

test("the learned size grows back after a turn that succeeded at it, capped at the piece size", async () => {
  const r = await run({
    turns: 17,
    bulk: 2500,
    extra: 1,
    verdict: (n) => (n < MAX_TURN_SUMMARY_FAILURES_PER_TURN ? "length" : "ok"),
  });
  const learned = readJsonNumber(r.splits.at(-1)!.nextGroupChars);
  // Turn 2 committed at the reduced size with no split or failure of its own, so a third turn starts at double it.
  expect(learnedGroupChars(localRecords(r.second!.log), "t-next")).toBe(
    Math.min(MEMORY_PIECE_CHARS, learned * 2),
  );
  // The same chain seen from turn 2 itself: its own commits do not grow its limit.
  const turn2 = readJsonText(
    localRecords(r.second!.log).find(
      (x) => x.kind === "compactionProgress" && x.outcome === "committed",
    )!.turnId,
  );
  expect(learnedGroupChars(localRecords(r.second!.log), turn2)).toBe(learned);
  // Synthetic chain: repeated clean turns double back to, and stop at, the piece size; a turn with a failure does not grow it.
  const split = { kind: "compactionSplit", turnId: "a", nextGroupChars: 6000 };
  const ok = (t: string) => ({
    kind: "compactionProgress",
    outcome: "committed",
    turnId: t,
  });
  expect(learnedGroupChars([split], "x")).toBe(6000);
  expect(learnedGroupChars([split, ok("b"), ok("b"), ok("c")], "x")).toBe(
    24000,
  );
  expect(
    learnedGroupChars(
      [split, ok("b"), ok("c"), ok("d"), ok("e"), ok("f")],
      "x",
    ),
  ).toBe(MEMORY_PIECE_CHARS);
  expect(
    learnedGroupChars(
      [split, { kind: "compactionFailure", turnId: "b" }, ok("b")],
      "x",
    ),
  ).toBe(6000);
  expect(learnedGroupChars([], "x")).toBe(MEMORY_PIECE_CHARS);
});

test("the output ceiling and the bound derived from it stay in step", () => {
  expect(MEMORY_OUTPUT_TOKENS).toBe(8192);
  expect(TURN_BRIEF_OUTPUT_CHARS).toBe(
    Math.min(BRIEF_MAX_CHARS, Math.floor(MEMORY_OUTPUT_TOKENS * 1.8)),
  );
  expect(TURN_BRIEF_OUTPUT_CHARS).toBeLessThanOrEqual(BRIEF_MAX_CHARS);
});
