import { afterAll, beforeAll, expect, test } from "bun:test";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
  type TurnContext,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import { limits } from "../src/config";
import { contextBudget } from "../src/context-budget";
import { runTurn } from "../src/harness";
import { localRecords } from "../src/local-records";
import { SavedResults } from "../src/saved-results";
import {
  BRIEF_TARGET_CHARS,
  expectedReplyChars,
  GROUP_REPLY_CHARS,
  type MemorySources,
  prepareCompaction,
  requestNeedsCompaction,
  type WorkingBrief,
} from "../src/turn-memory";
import { memoryReply } from "./memory-fixture";
import { runtimeFixture } from "./runtime-fixture";
// A hosted chat (Dec 3, 2026): compaction took 52% of turn time, the brief only grew to its cap, and the last turns failed on the output cap.
// These tests cover the notes shrinking (1), the budget trigger (3) and output-sized backlog groups (4); repair (2) is in brief-repair.test.ts.
// Real Portal events and the real harness over HTTP; the memory model is a fake.
import {
  readJsonNumber,
  readJsonRecord,
  readJsonRecords,
  readWire,
  readWorkingBrief,
} from "./wire-fixture.ts";

let trigger = limits.compactionTrigger;
beforeAll(() => {
  trigger = limits.compactionTrigger;
  limits.compactionTrigger = "budget";
});
afterAll(() => {
  limits.compactionTrigger = trigger;
});

/** `n` ended turns of `calls` tool calls and a prompt of `bulk` chars each (the request shows older answers cut to a pointer; a prompt is never cut). */
function history(
  n: number,
  opts: { calls?: number; bulk?: number; from?: number } = {},
): AgentEvent[] {
  const { calls = 1, bulk = 10, from = 0 } = opts;
  const events: AgentEvent[] = [];
  const add = (payload: AgentEvent["payload"], user = false) =>
    events.push(
      (() => {
        const event = { sessionId: "rework", sequence: events.length + 1 };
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
    for (let c = 0; c < calls; c++)
      add({
        type: "toolCall",
        turnId: `t${i}`,
        toolCallId: `r${i}-${c}`,
        toolName: "read",
        status: "completed",
        output: { runtimeOutcome: { text: `detail ${i}.${c}` } },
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
/** One Portal turn over `events` (a restored chat) with a fake work model and a fake memory model; `memory(n,input,body)` answers each memory request. */
async function chatTurn(
  events: AgentEvent[],
  memory: (n: number, input: any, body: JsonObject) => Response | object,
) {
  const memoryInputs: any[] = [];
  const work: number[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (body.model === "memory-model") {
        const input = JSON.parse(
          String(readJsonRecords(body.messages)[1]!.content),
        );
        const n = memoryInputs.length;
        memoryInputs.push(input);
        const out = memory(n, input, body);
        return out instanceof Response ? out : Response.json(out);
      }
      work.push(JSON.stringify(body.messages).length);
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
    name: "Rework",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: access("work-model"),
        memoryModel: access("memory-model"),
        syncBound: { requests: Infinity, ms: Infinity },
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("rework", events);
  try {
    await chat.promptAndWait("Continue");
    const log = structuredClone(chat.log);
    const records = (k: string) =>
      localRecords(log).filter((r) => r.kind === k);
    return {
      memoryInputs,
      work,
      log,
      records,
      committed: records("workingBrief")
        .map((r) =>
          readWire(r.turns, z.array(z.looseObject({ id: z.string() }))).map(
            (t) => t.id,
          ),
        )
        .filter((t) => t.length),
    };
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}
const ok = <T>(content: T) => ({
  choices: [
    {
      finish_reason: "stop",
      message: { role: "assistant", content: JSON.stringify(content) },
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 10 },
});
const capped = () => ({
  choices: [
    {
      finish_reason: "length",
      message: { role: "assistant", content: '{"objective":' },
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 8192 },
});
const valid = (body: JsonObject) =>
  ok(
    memoryReply(body, {
      objective: "Handoff",
      constraints: [],
      decisions: ["decided"],
      openIssues: [],
      nextActions: ["go on"],
    }),
  );

// ---- 3. Trigger on the request budget, not on turn count ----
test("the share is half the real budget: one char under does not compact, the budget itself or an unfit request does", () => {
  const b = contextBudget(120000);
  expect(b.maxChars).toBe(limits.contextChars);
  expect(b.triggerChars).toBe(60000);
  const at = (chars: number) =>
    requestNeedsCompaction({
      chars,
      triggerChars: b.triggerChars,
      maxChars: b.maxChars,
      headroomChars: b.workReserve,
    });
  expect(at(59999)).toBe(false);
  expect(at(60000)).toBe(true);
  // an unfit request compacts whatever the share is: here a share above the budget never fires, the hard bound still does
  const hard = (chars: number) =>
    requestNeedsCompaction({
      chars,
      triggerChars: Infinity,
      maxChars: b.maxChars,
      headroomChars: b.workReserve,
    });
  expect(hard(b.maxChars - b.workReserve)).toBe(false);
  expect(hard(b.maxChars - b.workReserve + 1)).toBe(true);
  // a known smaller context window lowers the budget and with it the share
  expect(
    contextBudget(120000, { contextWindow: 60000, maxTokens: 4000 })
      .triggerChars,
  ).toBeLessThan(b.triggerChars);
});

test("under the budget share the memory model gets 0 calls and the turn pays nothing, however many turns are pending", async () => {
  const small = await chatTurn(history(12), (_n, _i, body) => valid(body)); // 10 eligible turns: the count rule would have summarized them
  expect(small.memoryInputs.length).toBe(0);
  expect(small.records("workingBrief")).toEqual([]);
  expect(small.records("compactionWait")).toEqual([]);
  expect(small.work.length).toBe(1);
  expect(small.work[0]!).toBeLessThan(contextBudget(120000).triggerChars);
});

test("over the budget share compaction runs and covers the backlog", async () => {
  // 12 turns of ~7k chars: the request (system prompt, tools and 12 answers) is far over 60,000 chars
  const big = await chatTurn(history(12, { bulk: 7000 }), (_n, _i, body) =>
    valid(body),
  );
  expect(big.memoryInputs.length).toBeGreaterThan(0);
  expect(big.committed.flat().length).toBe(10);
});

test("a request that would not fit compacts even a single pending turn that the count rule ignores", async () => {
  const ctxOf = async (
    events: AgentEvent[],
    run: (ctx: TurnContext, saved: SavedResults) => Promise<void>,
  ) => {
    const agent = createAgentServer({
      name: "x",
      runTurn: async (ctx) => {
        await run(ctx, new SavedResults(ctx.history));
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
    }).resumeSession("rework", events);
    try {
      await chat.promptAndWait("Continue");
    } finally {
      await chat.close();
      server.stop(true);
    }
  };
  const b = contextBudget(120000);
  let calls = 0;
  const sum = async (
    _p: WorkingBrief | null,
    _e: readonly AgentEvent[],
    _s: string,
    sources: MemorySources,
  ) => {
    calls++;
    return JSON.stringify({
      objective: "O",
      constraints: [],
      decisions: [],
      openIssues: [],
      nextActions: ["n"],
      evidence: [
        {
          field: "objective",
          index: 0,
          refs: [sources.turns[0]!.id],
          status: "current",
        },
        {
          field: "nextActions",
          index: 0,
          refs: [sources.turns[0]!.id],
          status: "current",
        },
      ],
      archives: sources.turns.map((t) => ({ id: t.id, label: "t", terms: [] })),
    });
  };
  // 3 turns: the new prompt and the two before it stay verbatim, ONE eligible
  await ctxOf(history(3), (ctx, saved) =>
    prepareCompaction(ctx, saved)
      .compact(sum, {
        request: {
          chars: b.maxChars,
          triggerChars: b.triggerChars,
          maxChars: b.maxChars,
          headroomChars: b.workReserve,
        },
      })
      .then(() => undefined),
  );
  expect(calls).toBe(1);
  await ctxOf(history(3), (ctx, saved) =>
    prepareCompaction(ctx, saved)
      .compact(sum, {
        request: {
          chars: b.triggerChars - 1,
          triggerChars: b.triggerChars,
          maxChars: b.maxChars,
          headroomChars: b.workReserve,
        },
      })
      .then(() => undefined),
  );
  expect(calls).toBe(1); // below the share: no call
});

// ---- 4. Batch the backlog: several whole turns per call, sized to the reply as well as the input ----
const EDIT_CALLS = 16;
const toolItems = (input: any) =>
  (String(input.fragment).match(/"tool":/g) ?? []).length;
const turnsIn = (input: any) =>
  new Set(String(input.fragment).match(/"turn":"turn:t\d+"/g) ?? []).size;

test("an 11-turn edit-heavy backlog clears in 4 calls, with no reply hitting the output cap", async () => {
  // 13 turns of 16 tool calls: the new prompt and the two before it stay verbatim, 11 eligible. The fake's reply hits the cap once a request carries more than 50 tool calls
  // (the hosted chat's shape: three 16-call edit turns in one request ran out of output). One turn per call would be 11 calls.
  let capHits = 0;
  const r = await chatTurn(
    history(13, { calls: EDIT_CALLS, bulk: 6000 }),
    (_n, input, body) => {
      if (toolItems(input) > 50) {
        capHits++;
        return capped();
      }
      return valid(body);
    },
  );
  expect(r.committed.flat().length).toBe(11);
  expect(capHits).toBe(0);
  expect(r.records("compactionSplit")).toEqual([]);
  expect(r.memoryInputs.length).toBe(4);
  expect(r.committed.map((g) => g.length)).toEqual([3, 3, 3, 2]);
  expect(
    expectedReplyChars(history(1, { calls: EDIT_CALLS })) * 3,
  ).toBeLessThanOrEqual(GROUP_REPLY_CHARS);
});

test("a reply that hits the output cap is split by turns and the smaller reply budget is kept for the next groups; every turn still commits", async () => {
  // This fake caps any request with more than two turns, whatever the estimate said.
  const r = await chatTurn(
    history(13, { calls: EDIT_CALLS, bulk: 6000 }),
    (_n, input, body) => (turnsIn(input) > 2 ? capped() : valid(body)),
  );
  expect(r.committed.flat().length).toBe(11);
  expect(r.records("compactionFailure")).toEqual([]);
  const splits = r.records("compactionSplit");
  expect(splits).toHaveLength(1);
  expect(readJsonNumber(splits[0]!.nextReplyChars)).toBeLessThan(
    GROUP_REPLY_CHARS,
  );
  expect(r.memoryInputs.slice(1).every((i) => turnsIn(i) <= 2)).toBe(true); // after the split no group is capped again
});

// ---- 1. The notes must stop only growing ----
const turnAudit = (n: number, from = 0): AgentEvent[] => history(n, { from });
async function turnProject(
  events: AgentEvent[],
  body: (ctx: TurnContext, saved: SavedResults) => Promise<void>,
) {
  const agent = createAgentServer({
    name: "grow",
    runTurn: async (ctx) => {
      await body(ctx, new SavedResults(ctx.history));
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
  }).resumeSession("rework", events);
  try {
    await chat.promptAndWait("Newest");
    return structuredClone(chat.log);
  } finally {
    await chat.close();
    server.stop(true);
  }
}
const more = (e: AgentEvent[], n: number) => {
  const from = new Set(
    e.flatMap((x) => (x.payload.type === "turnEnd" ? [x.payload.turnId] : [])),
  ).size;
  return [
    ...e,
    ...turnAudit(n, from).map((x, i) => ({ ...x, sequence: e.length + i + 1 })),
  ];
};

test("a 15-turn chat keeps the brief at or below the 8,000-char target although every summary adds about 1.1k chars", async () => {
  // The hosted chat grew ~1.1k chars per committed group to its cap. This summarizer does exactly that: it re-emits the previous notes and appends two claims.
  let events = turnAudit(6);
  const sizes: number[] = [];
  let turn = 0;
  for (let k = 0; k < 15; k++) {
    events = await turnProject(
      k ? more(events, 3) : events,
      async (ctx, saved) => {
        await prepareCompaction(ctx, saved).compact(
          async (prev, _e, _s, sources) => {
            const ref = sources.turns[0]!.id,
              added = [
                `finding ${turn++} ` + "x".repeat(480),
                `follow-up ${turn++} ` + "y".repeat(480),
              ];
            const keep = (f: "decisions" | "openIssues" | "nextActions") =>
              prev?.[f] ?? [];
            const next = {
              objective: "Finish the report",
              constraints: ["Never send mail"],
              decisions: keep("decisions"),
              openIssues: keep("openIssues"),
              nextActions: [...keep("nextActions"), ...added],
            };
            const old = (prev?.evidence ?? []).filter(
                (e) => e.field !== "objective" && e.field !== "constraints",
              ),
              n0 = keep("nextActions").length;
            return JSON.stringify({
              ...next,
              evidence: [
                {
                  field: "objective",
                  index: 0,
                  refs: [ref],
                  status: "current",
                },
                {
                  field: "constraints",
                  index: 0,
                  refs: prev?.evidence.find((e) => e.field === "constraints")
                    ?.refs ?? [ref],
                  status: "current",
                },
                ...old,
                ...added.map((_, i) => ({
                  field: "nextActions",
                  index: n0 + i,
                  refs: [ref],
                  status: "current",
                })),
              ],
              archives: sources.turns.map((t) => ({
                id: t.id,
                label: "turn",
                terms: [],
              })),
            });
          },
        );
      },
    );
    const records = localRecords(events).filter(
      (r) => r.kind === "workingBrief",
    );
    sizes.push(JSON.stringify(records.at(-1)!.brief).length);
  }
  expect(
    localRecords(events).filter((r) => r.kind === "compactionFailure"),
  ).toEqual([]);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(BRIEF_TARGET_CHARS);
  // it did shrink (the growth alone would have passed 16k), and the constraint and its first ref survive 15 rounds
  expect(
    localRecords(events).filter(
      (r) => r.kind === "compactionProgress" && r.shrunkFromChars !== undefined,
    ).length,
  ).toBeGreaterThan(3);
  const last = readWorkingBrief(
    localRecords(events)
      .filter((r) => r.kind === "workingBrief")
      .at(-1)!.brief,
  );
  expect(last.constraints).toEqual(["Never send mail"]);
  expect(
    last.evidence.find((e) => e.field === "constraints")!.refs.length,
  ).toBeGreaterThanOrEqual(1);
});
