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
import { LOCAL_TITLE, localRecords } from "../src/local-records";
// A chat with no usable working brief must not make its first turn wait for the whole backlog (real chats: 23-28 sequential memory requests, 4-6 minutes).
import { isString } from "../src/runtime-value.ts";
import { SavedResults } from "../src/saved-results";
import {
  digest,
  type MemorySources,
  prepareCompaction,
  SYNC_MAX_MS,
  SYNC_MAX_REQUESTS,
  type WorkingBrief,
} from "../src/turn-memory";
import { memoryReply } from "./memory-fixture";
import { runtimeFixture } from "./runtime-fixture";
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

const CONSTRAINT = "Never write under /tmp/q-forbidden";
/** `n` ended turns of `calls` tool calls; turn 0 states a constraint and turn 1 has an approval-style receipt call that must stay retrievable. */
function history(
  n: number,
  opts: { calls?: number; bulk?: number; first?: number } = {},
): AgentEvent[] {
  const { calls = 16, bulk = 6000, first = bulk } = opts;
  const events: AgentEvent[] = [];
  const add = (payload: AgentEvent["payload"], user = false) =>
    events.push(
      (() => {
        const options = { sessionId: "sync", sequence: events.length + 1 };
        if (user) Object.assign(options, { commandId: `p${events.length}` });
        const optionsWithDetails = Object.assign(options, {
          sender: { kind: user ? "user" : "agent" },
          payload,
        });
        return optionsWithDetails;
      })(),
    );
  for (let i = 0; i < n; i++) {
    add(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: `t${i}`,
          content: [
            {
              type: "text",
              text:
                `PROMPT-${i} ${i === 0 ? CONSTRAINT + " " : ""}` +
                "d".repeat(i === 0 ? first : bulk),
            },
          ],
        },
      },
      true,
    );
    for (let c = 0; c < calls; c++)
      add({
        type: "toolCall",
        turnId: `t${i}`,
        toolCallId: `r${i}-${c}`,
        toolName: "write",
        status: "completed",
        output: { runtimeOutcome: { text: `receipt ${i}.${c}` } },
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
const ok = <T>(content: T) => ({
  choices: [
    {
      finish_reason: "stop",
      message: { role: "assistant", content: JSON.stringify(content) },
    },
  ],
  usage: { prompt_tokens: 10, completion_tokens: 10 },
});
/** Each reply states the constraint again (as a real summary would carry it), citing the first turn of its group. */
const valid = (body: JsonObject) =>
  ok(
    memoryReply(body, {
      objective: "Handoff",
      constraints: [CONSTRAINT],
      decisions: ["decided"],
      openIssues: [],
      nextActions: ["go on"],
    }),
  );

/** One Portal turn over a restored chat. The fake memory model counts requests, adds `latencyMs` to each, and records when each started. */
async function chatTurn(
  events: AgentEvent[],
  latencyMs: number,
  syncBound?: { requests?: number; ms?: number },
  failFirst = false,
) {
  const memoryInputs: any[] = [],
    memoryStarts: number[] = [],
    work: { chars: number; at: number }[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (body.model === "memory-model") {
        memoryInputs.push(
          JSON.parse(String(readJsonRecords(body.messages)[1]!.content)),
        );
        memoryStarts.push(Date.now());
        await Bun.sleep(latencyMs);
        if (failFirst && memoryInputs.length === 1) {
          const bad = readWire(
            memoryReply(body, {
              objective: "Handoff",
              constraints: [CONSTRAINT],
              decisions: ["decided"],
              openIssues: [],
              nextActions: ["go on"],
            }),
            z.looseObject({
              evidence: z.array(z.looseObject({ field: z.string() })),
            }),
          );
          bad.evidence = bad.evidence.filter((e) => e.field !== "constraints");
          return Response.json(ok(bad));
        } // a constraint with no evidence: a validation failure the summarizer retries once
        return Response.json(valid(body));
      }
      work.push({ chars: JSON.stringify(body).length, at: Date.now() });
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
    name: "Sync",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: access("work-model"),
        memoryModel: access("memory-model"),
        syncBound,
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("sync", events);
  try {
    const t0 = Date.now();
    await chat.promptAndWait("Continue");
    const wallMs = Date.now() - t0;
    const log = structuredClone(chat.log);
    const records = (k: string) =>
      localRecords(log).filter((r) => r.kind === k);
    return {
      memoryInputs,
      memoryStarts,
      work,
      wallMs,
      log,
      records,
      committed: records("workingBrief")
        .filter((r) => !r.fallback)
        .map((r) =>
          readWire(r.turns, z.array(z.looseObject({ id: z.string() }))).map(
            (t) => t.id,
          ),
        )
        .filter((t) => t.length),
      pointerCovered: records("workingBrief")
        .filter((r) => r.fallback)
        .flatMap((r) =>
          readWire(r.turns, z.array(z.looseObject({ id: z.string() }))).map(
            (t) => t.id,
          ),
        ),
      briefs: records("workingBrief").map((r) => readWorkingBrief(r.brief)),
    };
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}

const BACKLOG = 40,
  LATENCY = 200;

test("a 40-turn backlog with no brief costs at most SYNC_MAX_REQUESTS memory requests and bounded time before the main request, and the request fits", async () => {
  const r = await chatTurn(history(BACKLOG), LATENCY);
  // bounded count: one request per group, never more than the fixed number (no failures or retries in this run)
  expect(r.memoryInputs.length).toBeGreaterThan(0);
  expect(r.memoryInputs.length).toBeLessThanOrEqual(SYNC_MAX_REQUESTS);
  expect(r.committed.length).toBe(r.memoryInputs.length);
  // bounded time: the memory requests are sequential, so the wait is count x latency (plus small overhead), far under the 30 s target
  const mainAt = r.work[0]!.at,
    firstMemory = r.memoryStarts[0]!;
  expect(mainAt - firstMemory).toBeLessThan(
    SYNC_MAX_REQUESTS * (LATENCY + 400),
  );
  expect(mainAt - firstMemory).toBeLessThan(SYNC_MAX_MS);
  // not everything was summarized by the model: oldest first; what the request could not carry is covered by the no-model pointer brief, in code
  const summarized = r.committed.flat();
  expect(summarized.length).toBeLessThan(BACKLOG - 3);
  expect(summarized[0]).toBe("t0");
  expect(summarized).toEqual(summarized.map((_, i) => `t${i}`)); // a contiguous oldest-first prefix
  expect(r.pointerCovered.length + summarized.length).toBeLessThanOrEqual(
    BACKLOG - 2,
  ); // the newest prompts stay verbatim
  expect(r.pointerCovered.some((id) => summarized.includes(id))).toBe(false);
  const skipped = r
    .records("compactionProgress")
    .filter((p) => p.reason === "sync_bound");
  expect(skipped).toHaveLength(1);
  expect(readJsonNumber(skipped[0]!.pendingTurns)).toBeGreaterThan(0);
  // the request still fits the budget (the rest of the backlog is cut by the projector, not sent whole)
  expect(r.work[0]!.chars).toBeLessThanOrEqual(contextBudget(120000).maxChars);
  expect(r.work[0]!.chars).toBeLessThanOrEqual(limits.contextChars);
  expect(r.records("compactionFailure")).toEqual([]);
}, 60000);

test("the constraint survives in the committed brief, and every turn and receipt stays retrievable", async () => {
  const r = await chatTurn(history(BACKLOG), 20);
  const last = r.briefs.at(-1)!;
  expect(last.constraints).toContain(CONSTRAINT);
  // turn 0 (the constraint's source) is among the summarized turns and is cited by the brief's evidence
  expect(r.committed.flat()).toContain("t0");
  expect(
    last.evidence.some(
      (e) => e.field === "constraints" && e.refs.includes("turn:t0"),
    ),
  ).toBe(true);
  // nothing was dropped from the audit: every turn id of the backlog is still in the log, and the leftover turns still carry their receipts
  const ids = new Set(
    r.log.flatMap((e) =>
      "turnId" in e.payload && isString(e.payload.turnId)
        ? [e.payload.turnId]
        : [],
    ),
  );
  for (let i = 0; i < BACKLOG; i++) expect(ids.has(`t${i}`)).toBe(true);
  const receipts = r.log.filter(
    (e) =>
      e.payload.type === "toolCall" &&
      String(e.payload.toolCallId).startsWith("r") &&
      e.payload.toolName === "write",
  );
  expect(receipts.length).toBe(BACKLOG * 16);
}, 60000);

test("the next turn continues with the next groups (nothing is abandoned)", async () => {
  const first = await chatTurn(history(BACKLOG), 5);
  const done = first.committed.flat().length;
  // a second turn over the first turn's log: it carries the committed briefs and summarizes further turns
  const second = await chatTurn(
    first.log.filter((e) => e.payload.type !== "turnEnd" || true),
    5,
  );
  expect(second.committed.flat().length).toBeGreaterThan(0);
  expect(
    first.committed.flat().length + second.committed.flat().length,
  ).toBeGreaterThan(done);
  expect(second.memoryInputs.length).toBeLessThanOrEqual(SYNC_MAX_REQUESTS);
}, 60000);

/** An injected small time bound: a slow memory model stops the loop by time, not only by count. */
test("a time bound stops new groups once it has passed, even under the group count", async () => {
  // 300 ms per request, 500 ms bound: requests start at about 0 and 300 ms; the check before the third (about 600 ms) stops. Without it the count cap would allow 4.
  const r = await chatTurn(history(BACKLOG), 300, { requests: 100, ms: 500 });
  expect(r.memoryInputs.length).toBe(2);
  expect(
    r
      .records("compactionProgress")
      .some(
        (p) => p.reason === "sync_bound" && readJsonNumber(p.elapsedMs) >= 500,
      ),
  ).toBe(true);
  expect(r.work[0]!.chars).toBeLessThanOrEqual(limits.contextChars);
}, 30000);

/** Diagnosis guard: a version 3 record whose full-event digest no longer matches after a resume is dropped, and the whole backlog is pending again. */
test("a v3 brief record is dropped when the events are re-serialized on resume (why the backlog is rebuilt)", async () => {
  const events = history(8, { calls: 1, bulk: 10 });
  const ids = ["t0", "t1", "t2"];
  const brief = {
    objective: "O",
    constraints: [],
    decisions: [],
    openIssues: [],
    nextActions: ["n"],
    evidence: [
      { field: "objective", index: 0, refs: ["turn:t0"], status: "current" },
      { field: "nextActions", index: 0, refs: ["turn:t0"], status: "current" },
    ],
    archives: ids.map((id) => ({ id: `turn:${id}`, label: "t", terms: [] })),
  };
  const wrap = (rec: JsonObject, at: number): AgentEvent => ({
    sessionId: "sync",
    sequence: at,
    sender: { kind: "agent" },
    payload: {
      type: "toolCall",
      turnId: "t7",
      toolCallId: `rec${at}`,
      toolName: "q",
      title: LOCAL_TITLE + "compact completed turn",
      status: "completed",
      output: { qLocal: rec },
    },
  });
  const resume = async (log: AgentEvent[]) => {
    let covered = -1;
    const digests: Record<string, string> = {};
    const agent = createAgentServer({
      name: "x",
      runTurn: async (ctx) => {
        covered = prepareCompaction(ctx, new SavedResults(ctx.history)).view
          .covered;
        for (const id of ids)
          digests[id] = digest(
            ctx.history.filter(
              (e) =>
                (e.payload.type === "echoCommand" &&
                e.payload.command.type === "prompt"
                  ? e.payload.command.turnId
                  : "turnId" in e.payload
                    ? e.payload.turnId
                    : undefined) === id,
            ),
            true,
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
    }).resumeSession("sync", log);
    try {
      await chat.promptAndWait("Continue");
    } finally {
      await chat.close();
      server.stop(true);
    }
    return { covered, digests };
  };
  const record = (d: Record<string, string>, at = events.length + 1) =>
    wrap(
      {
        kind: "workingBrief",
        version: 3,
        turns: ids.map((id) => ({ id, digest: d[id]! })),
        parent: null,
        brief,
      },
      at,
    );
  const first = await resume(events); // the digests as the log looks when the record is written
  expect(first.covered).toBe(0);
  expect((await resume([...events, record(first.digests)])).covered).toBe(3); // same log: accepted
  // the same turns with other sequence numbers (a resumed log re-serializes events): the record no longer verifies
  const shifted = events.map((e) => ({ ...e, sequence: e.sequence! + 1000 }));
  expect(
    (await resume([...shifted, record(first.digests, 1041)])).covered,
  ).toBe(0);
});

/** A learned small piece size, as a chat that once hit the output cap carries it (the real c7 chat): a split record the next turn reads back. */
const smallPiece = (chars: number): AgentEvent => ({
  sessionId: "sync",
  sequence: 0,
  sender: { kind: "agent" },
  payload: {
    type: "toolCall",
    turnId: "t0",
    toolCallId: "learned-split",
    toolName: "q",
    title: LOCAL_TITLE + "compaction split",
    status: "completed",
    output: {
      qLocal: {
        kind: "compactionSplit",
        reason: "output_limit",
        parentKey: "null",
        turnId: "earlier",
        turns: ["t0"],
        groupChars: chars * 2,
        nextGroupChars: chars,
        nextReplyChars: 2000,
      },
    },
  },
});

test("one large turn that the learned piece size would cut into 8 pieces costs at most SYNC_MAX_REQUESTS memory requests: the bound counts requests, not groups", async () => {
  // 170k chars of one turn at a learned 24k piece = 8 sequential requests of ONE group (the real c7 chat: 8 requests, 93-99 s, the 4-group bound never consulted).
  const r = await chatTurn(
    [
      smallPiece(24000),
      ...history(6, { calls: 1, bulk: 200, first: 170000 }),
    ].map((e, i) => ({ ...e, sequence: i + 1 })),
    20,
  );
  expect(r.memoryInputs.length).toBeGreaterThan(0);
  expect(r.memoryInputs.length).toBeLessThanOrEqual(SYNC_MAX_REQUESTS);
  expect(r.committed.flat()).toContain("t0"); // the large turn was still summarized, in larger pieces
  expect(r.records("compactionFailure")).toEqual([]);
  expect(r.work[0]!.chars).toBeLessThanOrEqual(limits.contextChars);
}, 60000);

test("a turn whose pieces cannot fit the request allowance even at the largest piece is not started: no request is paid for work that cannot commit", async () => {
  const r = await chatTurn(
    history(6, { calls: 1, bulk: 200, first: 400000 }),
    20,
  );
  expect(r.memoryInputs.length).toBe(0);
  const bound = r
    .records("compactionProgress")
    .find((p) => p.reason === "sync_bound");
  expect(bound).toBeDefined();
  expect(readJsonNumber(bound!.requestsNeeded)).toBeGreaterThan(
    SYNC_MAX_REQUESTS,
  );
  expect(r.work[0]!.chars).toBeLessThanOrEqual(limits.contextChars); // the turn still runs: the request is cut by the projector, the turn stays retrievable
}, 60000);

test("the allowance counts every memory request: a validation retry spends one, so the next group is not started", async () => {
  // Two requests allowed. The first reply is invalid, so group 1 costs a request and its retry; without counting retries a second group would follow (3 requests).
  const counted = await chatTurn(history(BACKLOG), 5, { requests: 2 }, true);
  expect(counted.memoryInputs.length).toBe(2);
  expect(counted.committed.length).toBe(1);
  const uncapped = await chatTurn(history(BACKLOG), 5, { requests: 3 }, true);
  expect(uncapped.memoryInputs.length).toBe(3); // the retry and a second group: the allowance, not the group count, was what stopped the run above
}, 60000);
