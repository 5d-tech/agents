import { expect, test } from "bun:test";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { aliasTable, repairRef } from "../src/brief-delta";
import {
  closeTruncatedJson,
  noRepairs,
  parseLoose,
  repairBriefReply,
  repairReply,
} from "../src/brief-repair";
import { limits } from "../src/config";
import { runTurn } from "../src/harness";
import { localRecords } from "../src/local-records";
import {
  type MemorySources,
  parseBrief,
  validateBrief,
} from "../src/turn-memory";
import { runtimeFixture } from "./runtime-fixture";
// Repair in code instead of rejecting (a hosted chat: rotating validation errors rejected whole updates for one bad ref). Pure functions, then the
// HTTP boundary through the real harness with a fake memory model. A repair never touches a constraint's evidence and records counts only.
import {
  readJsonRecord,
  readJsonRecords,
  readWorkingBrief,
} from "./wire-fixture.ts";

const sources: MemorySources = {
  turns: [{ id: "turn:t1", order: 0, artifacts: ["c1"] }],
  refs: ["turn:t1", "c1", "old1", "old2"],
};
const brief = (over: JsonObject = {}) => ({
  objective: "Goal",
  constraints: ["Never send mail"],
  decisions: ["d0", "d1"],
  openIssues: [],
  nextActions: ["n0"],
  evidence: [
    { field: "objective", index: 0, refs: ["turn:t1"], status: "current" },
    {
      field: "constraints",
      index: 0,
      refs: ["turn:t1", "old1"],
      status: "current",
    },
    { field: "decisions", index: 0, refs: ["c1"], status: "current" },
    { field: "decisions", index: 1, refs: ["c1"], status: "current" },
    { field: "nextActions", index: 0, refs: ["turn:t1"], status: "current" },
  ],
  archives: [{ id: "turn:t1", label: "Turn one", terms: ["a"] }],
  ...over,
});
const repair = (value: JsonValue | undefined, archives = true) => {
  const counts = noRepairs();
  const out = repairBriefReply(value, sources, { archives }, counts);
  return { out: readJsonRecord(out), counts };
};

test("unknown refs, unknown fields and out-of-range indexes are dropped; a claim left without evidence is dropped and later indexes shift", () => {
  const { out, counts } = repair(
    brief({
      evidence: [
        { field: "objective", index: 0, refs: ["turn:t1"], status: "current" },
        {
          field: "constraints",
          index: 0,
          refs: ["turn:t1", "old1"],
          status: "current",
        },
        {
          field: "decisions",
          index: 0,
          refs: ["invented-1"],
          status: "current",
        },
        {
          field: "decisions",
          index: 1,
          refs: ["c1", "invented-2"],
          status: "current",
        },
        {
          field: "nextActions",
          index: 0,
          refs: ["turn:t1"],
          status: "current",
        },
        { field: "weird", index: 0, refs: ["c1"], status: "current" },
        { field: "decisions", index: 7, refs: ["c1"], status: "current" },
      ],
    }),
  );
  expect(out.decisions).toEqual(["d1"]); // d0 had only an invented ref
  expect(
    readJsonRecords(out.evidence).find((e: any) => e.field === "decisions"),
  ).toEqual({
    field: "decisions",
    index: 0,
    refs: ["c1"],
    status: "current",
  }); // index shifted down
  expect(counts).toMatchObject({
    refsDropped: 2,
    evidenceDropped: 3,
    claimsDropped: 1,
  });
  expect(() =>
    validateBrief(parseBrief(JSON.stringify(out)), sources),
  ).not.toThrow();
});

test("duplicate evidence entries and repeated refs are deduplicated", () => {
  const { out, counts } = repair(
    brief({
      evidence: [
        ...brief().evidence,
        { field: "decisions", index: 0, refs: ["c1"], status: "current" },
        {
          field: "nextActions",
          index: 0,
          refs: ["turn:t1", "turn:t1"],
          status: "current",
        },
      ],
    }),
  );
  expect(
    readJsonRecords(out.evidence).filter(
      (e: any) => e.field === "decisions" && e.index === 0,
    ),
  ).toHaveLength(1);
  expect(counts.evidenceDeduped).toBe(2); // the repeated decisions[0] entry and the repeated nextActions[0] entry
  expect(() =>
    validateBrief(parseBrief(JSON.stringify(out)), sources),
  ).not.toThrow();
});

test("obviously wrong shapes are coerced: a string for an array, a number for a claim, a string index, a capitalised status, a single ref string, missing archives", () => {
  const { out, counts } = repair({
    objective: "Goal",
    constraints: "Never send mail",
    decisions: [7],
    openIssues: [],
    nextActions: ["n0"],
    evidence: [
      { field: "objective", index: "0", refs: "turn:t1", status: "Current" },
      { field: "constraints", index: 0, refs: ["turn:t1"], status: "current" },
      { field: "decisions", index: 0, refs: ["c1"], status: "current" },
      { field: "nextActions", index: 0, refs: ["turn:t1"], status: "current" },
    ],
    archives: [],
  });
  expect(out.constraints).toEqual(["Never send mail"]);
  expect(out.decisions).toEqual(["7"]);
  expect(readJsonRecords(out.evidence)[0]).toEqual({
    field: "objective",
    index: 0,
    refs: ["turn:t1"],
    status: "current",
  });
  expect(out.archives).toEqual([
    { id: "turn:t1", label: "Conversation turn 0", terms: [] },
  ]);
  expect(counts.coerced).toBeGreaterThanOrEqual(5);
  expect(counts.archivesFixed).toBe(1);
  expect(() =>
    validateBrief(parseBrief(JSON.stringify(out)), sources),
  ).not.toThrow();
});

test("a constraint without valid evidence is NOT repaired: it stays invalid and validation rejects it", () => {
  const noRefs = repair(
    brief({
      evidence: brief().evidence.map((e) =>
        e.field === "constraints"
          ? { ...e, refs: ["invented", "invented-2"] }
          : e,
      ),
    }),
  );
  expect(noRefs.out.constraints).toEqual(["Never send mail"]); // not dropped
  expect(() =>
    validateBrief(parseBrief(JSON.stringify(noRefs.out)), sources),
  ).toThrow("Missing claim provenance");
  // a constraint's refs are never cut to fit the 12-ref bound either: the reply fails instead
  const many = Array.from({ length: 13 }, (_, i) => `r${i}`);
  const wide = { ...sources, refs: [...sources.refs, ...many] };
  const counts = noRepairs();
  const out = readJsonRecord(
    repairBriefReply(
      brief({
        evidence: brief().evidence.map((e) =>
          e.field === "constraints" ? { ...e, refs: many } : e,
        ),
      }),
      wide,
      { archives: true },
      counts,
    ),
  );
  expect(
    readJsonRecords(out.evidence).find((e) => e.field === "constraints")?.refs,
  ).toHaveLength(13);
  expect(() => validateBrief(parseBrief(JSON.stringify(out)), wide)).toThrow(
    "Invalid memory evidence reference",
  );
});

test("an objective without evidence is not repaired in a full brief; a delta may drop its own objective", () => {
  const { out } = repair(
    brief({
      evidence: brief().evidence.filter((e) => e.field !== "objective"),
    }),
  );
  expect(out.objective).toBe("Goal");
  expect(() => validateBrief(parseBrief(JSON.stringify(out)), sources)).toThrow(
    "Missing claim provenance",
  );
  const table = aliasTable(sources);
  const counts = noRepairs();
  const delta = readJsonRecord(
    repairReply(
      {
        delta: true,
        objective: "New",
        decisions: ["x"],
        evidence: [
          { field: "decisions", index: 0, refs: ["@1"], status: "current" },
        ],
        archives: [],
      },
      {
        resolve: (r) => {
          const id = table.from.get(r) ?? repairRef(r, table);
          return sources.refs.includes(id) ? id : undefined;
        },
        delta: true,
        hasPrevious: true,
      },
      counts,
    ),
  );
  expect("objective" in delta).toBe(false);
  expect(counts.claimsDropped).toBe(1);
  expect(readJsonRecords(delta.evidence)[0]?.refs).toEqual(["turn:t1"]);
});

test("a supersede whose replacement claim was dropped is dropped with it; one whose replacement moved follows it", () => {
  const table = aliasTable(sources);
  const counts = noRepairs();
  const out = readJsonRecord(
    repairReply(
      {
        delta: true,
        decisions: ["bad", "good"],
        supersede: [
          {
            field: "decisions",
            index: 0,
            by: { field: "decisions", index: 0 },
          },
          {
            field: "decisions",
            index: 1,
            by: { field: "decisions", index: 1 },
          },
        ],
        evidence: [
          { field: "decisions", index: 0, refs: ["nope"], status: "current" },
          { field: "decisions", index: 1, refs: ["@2"], status: "current" },
        ],
        archives: [],
      },
      {
        resolve: (r) => {
          const id = table.from.get(r) ?? r;
          return sources.refs.includes(id) ? id : undefined;
        },
        delta: true,
        hasPrevious: true,
      },
      counts,
    ),
  );
  expect(out.decisions).toEqual(["good"]);
  expect(out.supersede).toEqual([
    { field: "decisions", index: 1, by: { field: "decisions", index: 0 } },
  ]);
});

test("a reply cut off mid-structure is closed at the last complete element; anything else stays a syntax error", () => {
  const full = JSON.stringify(brief());
  const cut = full.slice(0, full.indexOf('"archives"') + 25); // inside the archives array's first object
  const closed = closeTruncatedJson(cut);
  expect(closed).not.toBeNull();
  expect(JSON.parse(closed!).nextActions).toEqual(["n0"]);
  const counts = noRepairs();
  expect(readJsonRecord(parseLoose(cut, counts)).objective).toBe("Goal");
  expect(counts.tailStripped).toBe(1);
  expect(() => parseLoose("not json at all", noRepairs())).toThrow(SyntaxError);
  expect(closeTruncatedJson('{"a":1}')).toBeNull(); // complete: nothing was cut
  expect(closeTruncatedJson('{"a":"unterminated')).toBeNull(); // no complete element to fall back on
  expect(closeTruncatedJson('{"a":[1,2,}')).toBeNull(); // not a cut tail
  // a cut that lands before a constraint's evidence leaves the constraint without evidence: still rejected after repair
  const early = full.slice(0, full.indexOf('"evidence"') + 14);
  const { out } = repair(parseLoose(early, noRepairs()));
  expect(() => validateBrief(parseBrief(JSON.stringify(out)), sources)).toThrow(
    "Missing claim provenance",
  );
});

// ---- HTTP boundary: the real harness, a fake memory model ----
type Verdict = (n: number, input: JsonObject) => JsonValue;
function history(turns: number): AgentEvent[] {
  const events: AgentEvent[] = [];
  const add = (payload: AgentEvent["payload"], user = false) =>
    events.push(
      (() => {
        const event = { sessionId: "repair", sequence: events.length + 1 };
        if (user) Object.assign(event, { commandId: `p${events.length}` });
        const eventWithDetails = Object.assign(event, {
          sender: { kind: user ? "user" : "agent" },
          payload,
        });
        return eventWithDetails;
      })(),
    );
  for (let i = 0; i < turns; i++) {
    add(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: `t${i}`,
          content: [{ type: "text", text: `PROMPT-${i}` }],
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
async function run(
  reply: Verdict,
  opts: { raw?: (n: number, text: string) => string } = {},
) {
  const before = limits.compactionTrigger;
  limits.compactionTrigger = "count";
  const memory: any[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (body.model === "memory-model") {
        const input = JSON.parse(
          String(readJsonRecords(body.messages)[1]!.content),
        );
        const n = memory.length;
        memory.push({ input, messages: body.messages });
        const text = JSON.stringify(reply(n, input));
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: {
                role: "assistant",
                content: opts.raw ? opts.raw(n, text) : text,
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
            message: { role: "assistant", content: "Done." },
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
    name: "Repair",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: access("work-model"),
        memoryModel: access("memory-model"),
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("repair", history(8));
  try {
    await chat.promptAndWait("Continue");
    const records = localRecords(chat.log);
    return {
      memory,
      briefs: records.filter((r) => r.kind === "workingBrief"),
      progress: records.filter((r) => r.kind === "compactionProgress"),
      failures: records.filter((r) => r.kind === "compactionFailure"),
      retries: records.filter((r) => r.kind === "compactionRetry"),
    };
  } finally {
    limits.compactionTrigger = before;
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}
/** A full first brief with 44 claims (objective, 2 constraints, 15 decisions, 13 open issues, 13 next actions), each with one evidence ref; `bad` replaces one ref. */
function bigReply(
  input: any,
  bad?: { field: string; index: number; ref: string },
): any {
  const ref = input.sources.turns[0].id;
  const arrays = {
    constraints: ["Never send mail", "Keep it unfinished"],
    decisions: Array.from({ length: 15 }, (_, i) => `decision ${i}`),
    openIssues: Array.from({ length: 13 }, (_, i) => `issue ${i}`),
    nextActions: Array.from({ length: 13 }, (_, i) => `action ${i}`),
  };
  const evidence = [
    { field: "objective", index: 0, refs: [ref], status: "current" },
    ...Object.entries(arrays).flatMap(([field, list]) =>
      list.map((_, index) => ({
        field,
        index,
        refs: [
          bad && bad.field === field && bad.index === index ? bad.ref : ref,
        ],
        status: "current",
      })),
    ),
  ];
  return {
    objective: "Handoff",
    ...arrays,
    evidence,
    archives: input.sources.turns.map((t: { id: string }) => ({
      id: t.id,
      label: "turn",
      terms: [],
    })),
  };
}

test("1 bad ref and 43 good ones: the reply commits after repair, with counts only", async () => {
  expect(44).toBe(1 + 2 + 15 + 13 + 13);
  const r = await run((_n, input) =>
    bigReply(input, {
      field: "decisions",
      index: 3,
      ref: "turn:invented-0000",
    }),
  );
  expect(r.memory.length).toBe(1);
  expect(r.retries).toEqual([]);
  expect(r.failures).toEqual([]);
  expect(r.briefs.length).toBe(1);
  const brief = readWorkingBrief(r.briefs[0]!.brief);
  expect(brief.decisions).toHaveLength(14);
  expect(brief.decisions).not.toContain("decision 3");
  expect(brief.constraints).toHaveLength(2);
  const committed = r.progress.find((p) => p.outcome === "committed")!;
  expect(committed.repaired).toEqual({
    refsDropped: 1,
    evidenceDropped: 1,
    evidenceDeduped: 0,
    claimsDropped: 1,
    coerced: 0,
    archivesFixed: 0,
    tailStripped: 0,
  });
  expect(JSON.stringify(r.progress)).not.toContain("invented-0000"); // counts only, never content
});

test("a reply whose constraint loses all its evidence still fails: one retry, no commit, nothing repaired into place", async () => {
  const r = await run((_n, input) =>
    bigReply(input, {
      field: "constraints",
      index: 1,
      ref: "turn:invented-0000",
    }),
  );
  expect(r.memory.length).toBe(2); // the first reply and the one validation-detail retry
  expect(r.briefs).toEqual([]);
  expect(r.failures.map((f) => f.validation)).toEqual([
    "missing_claim_provenance",
  ]);
  expect(r.memory[1].messages.at(-1).content).toContain(
    "constraints[1] has no evidence entry",
  );
});

test("a reply cut off at the end (finish stop, archives half written) commits after the tail is closed", async () => {
  const r = await run((_n, input) => bigReply(input), {
    raw: (_n, text) => text.slice(0, text.indexOf('"archives"') + 22),
  });
  expect(r.memory.length).toBe(1);
  expect(r.briefs.length).toBe(1);
  const committed = readJsonRecord(
    r.progress.find((p) => p.outcome === "committed")?.repaired,
  );
  expect(committed.tailStripped).toBe(1);
  expect(committed.archivesFixed).toBeGreaterThanOrEqual(1);
});

test("a reply that is not JSON is still a malformed_json failure: the tail repair needs a cut structure to close", async () => {
  const r = await run(() => ({}), { raw: () => "not json at all" });
  expect(r.briefs).toEqual([]);
  expect(r.failures.map((f) => f.category)).toContain("malformed_json");
});
