import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import type { JsonValue } from "@portal-protocol/core/v1";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import {
  ACTIVE_BUDGET_CHARS,
  ARCHIVE_FAN,
  ARCHIVE_PREFIX,
  type ArchiveField,
  boundBrief,
  CONSTRAINT_BUDGET_CHARS,
  INDEX_BUDGET_CHARS,
  POINTER_MAX_CHARS,
  readArchive,
} from "../src/brief-archive";
import { runTurn } from "../src/harness";
import { LOCAL_TITLE, localRecords } from "../src/local-records";
import { workingNotes } from "../src/memory-input";
import { SavedResults } from "../src/saved-results";
import {
  digest,
  keepsConstraints,
  type MemorySources,
  prepareCompaction,
  type WorkingBrief,
} from "../src/turn-memory";
import { useCountTrigger } from "./count-trigger";
import { runtimeFixture } from "./runtime-fixture";
import { fixtureTurn } from "./turn-fixture.ts";
// Bounded working notes (Dec 3, 2026). A hosted chat's brief only grew: constraints, refs and merged text never left it. The notes now have an active tier
// under a fixed budget and an archive tier (saved chunks, written by code), so no chat length can make compaction hit a limit.
// Real Portal events, real SavedResults and real chained `workingBrief` records; the memory model is a deterministic fake. The 250-turn test drives
// prepareCompaction with a minimal fake turn context that appends its local records to the history, exactly as a restart would read them.
import {
  readJsonRecord,
  readOptionalJsonRecord,
  readOptionalWorkingBrief,
  readWire,
  readWorkingBrief,
} from "./wire-fixture.ts";

useCountTrigger();

/** Hard bound on what the notes put in a request: the two tiers plus a few chars of JSON framing. */
const NOTES_BOUND = ACTIVE_BUDGET_CHARS + INDEX_BUDGET_CHARS + 300;
const notesChars = (b: WorkingBrief) => JSON.stringify(workingNotes(b)).length;
const refCount = (b: WorkingBrief) =>
  b.evidence.reduce((n, e) => n + e.refs.length, 0);

function turnEvents(from: number, n: number, start: number): AgentEvent[] {
  const out: AgentEvent[] = [];
  const add = (payload: AgentEvent["payload"], user = false) =>
    out.push(
      (() => {
        const options = {
          sessionId: "bound",
          sequence: start + out.length + 1,
        };
        if (user)
          Object.assign(options, { commandId: `p${from}-${out.length}` });
        const optionsWithDetails = Object.assign(options, {
          sender: { kind: user ? "user" : "agent" },
          payload,
        });
        return optionsWithDetails;
      })(),
    );
  for (let i = from; i < from + n; i++) {
    add(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: `t${i}`,
          content: [{ type: "text", text: `Prompt ${i}` }],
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
      output: { runtimeOutcome: { text: `detail ${i} ` + "d".repeat(9000) } },
    });
    add({ type: "turnEnd", turnId: `t${i}`, stopReason: "endTurn" });
  }
  return out;
}
/** A turn context just big enough for prepareCompaction: local records are appended to `history`, so the next call restores them. */
function fakeCtx(history: AgentEvent[], turnId: string) {
  let n = 0;
  return fixtureTurn({
    sessionId: "bound",
    history,
    turnId,
    signal: new AbortController().signal,
    toolCall(_name, _input, title) {
      const toolCallId = `local-${turnId}-${n++}`;
      return {
        toolCallId,
        inProgress() {},
        fail() {
          throw Error("Unexpected failed compaction record");
        },
        block() {
          throw Error("Unexpected blocked compaction record");
        },
        complete(output) {
          history.push({
            sessionId: "bound",
            sequence: history.length + 1,
            sender: { kind: "agent" },
            payload: {
              type: "toolCall",
              turnId,
              toolCallId,
              toolName: "local",
              title,
              status: "completed",
              output,
            },
          });
        },
      };
    },
  });
}
const briefRecords = (h: AgentEvent[]) =>
  localRecords(h).filter((r) => r.kind === "workingBrief");

interface Added {
  field: ArchiveField;
  text: string;
  refs: string[];
}
/** What a model re-emitting the whole brief does, every summary: keep every previous claim and its evidence, add new claims with refs. */
function chatModel(
  added: Added[],
  perTurn: (turn: number) => { field: ArchiveField; text: string }[],
) {
  return async (
    previous: WorkingBrief | null,
    _e: readonly AgentEvent[],
    _s: string,
    sources: MemorySources,
  ): Promise<string> => {
    const ids = sources.turns.map((t) => t.id);
    const next: WorkingBrief = previous
      ? structuredClone(previous)
      : {
          objective: "Finish the report",
          constraints: [],
          decisions: [],
          openIssues: [],
          nextActions: [],
          evidence: [
            {
              field: "objective",
              index: 0,
              refs: [ids[0]!],
              status: "current",
            },
          ],
          archives: [],
        };
    for (const id of ids) {
      const turn = Number(id.replace("turn:t", ""));
      for (const c of perTurn(turn)) {
        const refs = [id, `r${turn}`].filter((r) => sources.refs.includes(r));
        next[c.field].push(c.text);
        next.evidence.push({
          field: c.field,
          index: next[c.field].length - 1,
          refs,
          status: "current",
        });
        added.push({ field: c.field, text: c.text, refs });
      }
    }
    next.archives = sources.turns.map((t) => ({
      id: t.id,
      label: "turn",
      terms: [],
    }));
    return JSON.stringify(next);
  };
}
const pad = (s: string, n: number) => (s + " " + "x".repeat(n)).slice(0, n);

test("250 turns that add a constraint, a decision, an open issue and a next action each: the notes stay under the bound every turn with no failed summary", async () => {
  const added: Added[] = [];
  const model = chatModel(added, (t) => [
    {
      field: "constraints",
      text: pad(`CONSTRAINT-${t}: never touch resource ${t}`, 260),
    },
    { field: "decisions", text: pad(`DECISION-${t}: use approach ${t}`, 320) },
    { field: "openIssues", text: pad(`ISSUE-${t}: check item ${t}`, 300) },
    { field: "nextActions", text: pad(`NEXT-${t}: do step ${t}`, 280) },
  ]);
  let history: AgentEvent[] = [];
  const sizes: number[] = [],
    refs: number[] = [];
  for (let t = 0; t < 250; t += 3) {
    history = [...history, ...turnEvents(t, 3, history.length)];
    const ctx = fakeCtx(history, `now${t}`);
    await prepareCompaction(ctx, new SavedResults(history)).compact(model);
    history = ctx.history;
    const b = readOptionalWorkingBrief(briefRecords(history).at(-1)?.brief);
    if (b) {
      sizes.push(notesChars(b));
      refs.push(refCount(b));
    }
  }
  expect(sizes.length).toBeGreaterThan(50);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(NOTES_BOUND);
  expect(
    localRecords(history).filter((r) => r.kind === "compactionFailure"),
  ).toHaveLength(0);
  // Refs do not grow with chat length: the last 30 summaries hold no more refs than the 30 before them did at their peak, plus slack.
  const early = Math.max(...refs.slice(20, 50)),
    late = Math.max(...refs.slice(-30));
  expect(late).toBeLessThanOrEqual(early * 1.25);
  // Constraints: every one is either verbatim in the active tier or retrievable in full from the archive, and the pointer says they are binding.
  const last = readWorkingBrief(briefRecords(history).at(-1)!.brief);
  expect(
    last.constraints.some((c) =>
      c.startsWith("ARCHIVE constraints (STILL BINDING"),
    ),
  ).toBe(true);
  // The index tier: one pointer per field, all four together within their budget.
  const pointers = (
    ["constraints", "decisions", "openIssues", "nextActions"] as const
  ).flatMap((f) =>
    last.evidence
      .filter((e) => e.field === f && last[f][e.index]!.startsWith("ARCHIVE "))
      .map((e) => ({ text: last[f][e.index]!, refs: e.refs })),
  );
  expect(pointers).toHaveLength(4);
  expect(JSON.stringify(pointers).length).toBeLessThanOrEqual(
    INDEX_BUDGET_CHARS,
  );
  expect(
    pointers.every(
      (p) => p.text.length <= POINTER_MAX_CHARS && p.refs.length === 1,
    ),
  ).toBe(true);
  const restored = new SavedResults(history);
  const everything = (field: ArchiveField) => {
    const ptr = last.evidence.find(
      (e) => e.field === field && last[field][e.index]!.startsWith("ARCHIVE "),
    )?.refs[0];
    return [
      ...last[field],
      ...(ptr
        ? readArchive(ptr, (id) =>
            restored.has(id) ? restored.text(id) : undefined,
          ).map((c) => c.text)
        : []),
    ];
  };
  for (const field of [
    "constraints",
    "decisions",
    "openIssues",
    "nextActions",
  ] as const) {
    const have = new Set(everything(field));
    const mine = added.filter((a) => a.field === field);
    expect(mine.length).toBeGreaterThan(200);
    for (const a of mine)
      expect(
        have.has(a.text),
        `${field} claim lost: ${a.text.slice(0, 24)}`,
      ).toBe(true);
  }
}, 120000);

test("an evicted claim comes back from its archive chunk with its text unclipped and its refs intact, and the chain stays shallow", () => {
  const store = new Map<string, string>();
  let brief: WorkingBrief = {
    objective: "O",
    constraints: [],
    decisions: [],
    openIssues: [],
    nextActions: [],
    evidence: [
      { field: "objective", index: 0, refs: ["turn:a"], status: "current" },
    ],
    archives: [],
  };
  const all: { text: string; refs: string[] }[] = [];
  for (let i = 0; i < 400; i++) {
    const text = pad(`DEC-${i}`, 700 + (i % 5) * 40),
      refs = [`turn:${i}`, `call:${i}-a`, `call:${i}-b`];
    all.push({ text, refs });
    brief = {
      ...brief,
      decisions: [...brief.decisions, text],
      evidence: [
        ...brief.evidence,
        {
          field: "decisions",
          index: brief.decisions.length,
          refs,
          status: "current",
        },
      ],
    };
    const out = boundBrief(brief, (id) => store.get(id));
    for (const c of out.chunks) store.set(c.id, c.text);
    brief = out.brief;
    expect(notesChars(brief)).toBeLessThanOrEqual(NOTES_BOUND);
  }
  const ptr = brief.evidence.find(
    (e) =>
      e.field === "decisions" &&
      brief.decisions[e.index]!.startsWith("ARCHIVE decisions"),
  )!.refs[0]!;
  expect(ptr.startsWith(ARCHIVE_PREFIX)).toBe(true);
  const back = readArchive(ptr, (id) => store.get(id));
  const active = brief.decisions.filter((d) => !d.startsWith("ARCHIVE"));
  expect(back.length + active.length).toBe(400);
  expect([...back.map((c) => c.text), ...active]).toEqual(
    all.map((a) => a.text),
  ); // full text, original order
  for (const c of back) {
    const orig = all.find((a) => a.text === c.text)!;
    expect(c.refs).toEqual(orig.refs);
  }
  // Hops from the pointer along `previous` only: bounded by the fan-out, not by the number of evictions.
  let hops = 0;
  for (let id: string | null = ptr; id; hops++)
    id = readWire(
      JSON.parse(store.get(id)!),
      z.looseObject({ previous: z.union([z.string(), z.null()]) }),
    ).previous;
  expect(hops).toBeLessThanOrEqual(2 * ARCHIVE_FAN);
  expect([...store.values()].some((t) => JSON.parse(t).level >= 1)).toBe(true);
});

test("constraints stay verbatim up to their budget; past it the oldest move to a constraint archive and keepsConstraints accepts the pointer", () => {
  const store = new Map<string, string>();
  const cs = Array.from({ length: 12 }, (_, i) => pad(`C${i}`, 400));
  const prev: WorkingBrief = {
    objective: "O",
    constraints: cs,
    decisions: [],
    openIssues: [],
    nextActions: [],
    evidence: [
      { field: "objective", index: 0, refs: ["turn:o"], status: "current" },
      ...cs.map((_, index) => ({
        field: "constraints",
        index,
        refs: [`turn:c${index}`, `call:c${index}`],
        status: "current" as const,
      })),
    ],
    archives: [],
  };
  const out = boundBrief(prev, (id) => store.get(id));
  for (const c of out.chunks) store.set(c.id, c.text);
  const verbatim = out.brief.constraints.filter(
    (c) => !c.startsWith("ARCHIVE"),
  );
  expect(
    JSON.stringify([
      verbatim,
      out.brief.evidence.filter((e) => e.field === "constraints"),
    ]).length,
  ).toBeLessThanOrEqual(CONSTRAINT_BUDGET_CHARS + 400);
  expect(out.brief.constraints[0]).toMatch(
    /^ARCHIVE constraints \(STILL BINDING/,
  );
  expect(verbatim).toEqual(cs.slice(cs.length - verbatim.length)); // the newest stay, oldest first out
  const ptr = out.brief.evidence.find(
    (e) => e.field === "constraints" && e.index === 0,
  )!.refs[0]!;
  const moved = readArchive(ptr, (id) => store.get(id));
  expect(moved.map((c) => c.text)).toEqual(cs.slice(0, moved.length));
  expect(moved[0]!.refs).toEqual(["turn:c0", "call:c0"]);
  // Without the archive's reachable set the moved refs look lost; with it the brief counts as keeping every constraint.
  expect(keepsConstraints(prev, out.brief)).toBe(false);
  expect(keepsConstraints(prev, out.brief, out.reachable)).toBe(true);
  // A reply that drops the pointer on the next summary is still refused.
  const noPtr = {
    ...out.brief,
    constraints: out.brief.constraints.slice(1),
    evidence: out.brief.evidence
      .filter((e) => !(e.field === "constraints" && e.index === 0))
      .map((e) =>
        e.field === "constraints" ? { ...e, index: e.index - 1 } : e,
      ),
  };
  expect(keepsConstraints(out.brief, noPtr, new Set())).toBe(false);
});

test("a brief written by 0.2.41 (no archive, over budget, constraints over budget) restores and is bounded by one record with no memory request", async () => {
  const cs = Array.from({ length: 10 }, (_, i) => pad(`OLD-C${i}`, 520));
  let history = turnEvents(0, 6, 0);
  // The record 0.2.41 wrote: a v3 workingBrief with every constraint in place and no archive entries.
  const ids = ["t0", "t1", "t2"].map((t) => `turn:${t}`);
  const old: WorkingBrief = {
    objective: "Finish",
    constraints: cs,
    decisions: Array.from({ length: 10 }, (_, i) => pad(`OLD-D${i}`, 360)),
    openIssues: [],
    nextActions: [],
    evidence: [
      { field: "objective", index: 0, refs: [ids[0]!], status: "current" },
      ...cs.map((_, index) => ({
        field: "constraints",
        index,
        refs: [ids[0]!],
        status: "current" as const,
      })),
      ...Array.from({ length: 10 }, (_, index) => ({
        field: "decisions",
        index,
        refs: [ids[1]!],
        status: "current" as const,
      })),
    ],
    archives: ids.map((id) => ({ id, label: "turn", terms: [] })),
  };
  const seed = fakeCtx(history, "seed");
  // Write the legacy record through the same code path the old build used: a plain workingBrief record.
  const batch = ["t0", "t1", "t2"].map((id) => ({
    id,
    digest: digest(
      history.filter(
        (e) =>
          readJsonRecord(e.payload).turnId === id ||
          readOptionalJsonRecord(readJsonRecord(e.payload).command)?.turnId ===
            id,
      ),
    ),
  }));
  seed.toolCall("x", {}, LOCAL_TITLE + "compact completed turn").complete({
    qLocal: {
      kind: "workingBrief",
      version: 3,
      turns: batch,
      parent: null,
      brief: old,
    },
  });
  history = seed.history;
  expect(briefRecords(history)).toHaveLength(1);
  let calls = 0;
  const ctx = fakeCtx(history, "after");
  const plan = prepareCompaction(ctx, new SavedResults(history));
  expect(plan.view.brief!.constraints).toHaveLength(10); // restored as written
  await plan.compact(async () => {
    calls++;
    throw Error("no summary needed");
  });
  expect(calls).toBe(0);
  const after = briefRecords(ctx.history);
  expect(after.length).toBeGreaterThanOrEqual(2);
  const bounded = after.at(-1)!;
  expect(bounded.consolidates).toBe(true);
  const b = readWorkingBrief(bounded.brief);
  expect(notesChars(b)).toBeLessThanOrEqual(NOTES_BOUND);
  const restored = new SavedResults(ctx.history);
  const ptr = b.evidence.find(
    (e) =>
      e.field === "constraints" &&
      b.constraints[e.index]!.startsWith("ARCHIVE"),
  )!.refs[0]!;
  const got = [
    ...b.constraints.filter((c) => !c.startsWith("ARCHIVE")),
    ...readArchive(ptr, (id) =>
      restored.has(id) ? restored.text(id) : undefined,
    ).map((c) => c.text),
  ];
  expect(new Set(got)).toEqual(new Set(cs));
});

test("memory model down and the history over budget: the turn runs on a code-written pointer brief and every original stays retrievable", async () => {
  const fixture = runtimeFixture();
  let workRequests = 0,
    memoryRequests = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (body.model === "memory-model") {
        memoryRequests++;
        return new Response("down", { status: 500 });
      }
      workRequests++;
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: {
              role: "assistant",
              content: "Continuing from the archived turns.",
            },
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 5 },
      });
    },
  });
  const access = (m: string) => ({
    completionsUrl: model.url.href,
    bearer: "synthetic",
    model: m,
    via: "direct" as const,
    aliases: {},
  });
  const agent = createAgentServer({
    name: "Fallback",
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
  // 60 ended turns, each a 3.4k-char user prompt and a 1.6k-char answer: far over the 120k-char budget, and none of it can be cut by the projector.
  const events: AgentEvent[] = [];
  const add = (payload: AgentEvent["payload"], user = false) =>
    events.push(
      (() => {
        const options = { sessionId: "fallback", sequence: events.length + 1 };
        if (user) Object.assign(options, { commandId: `p${events.length}` });
        const optionsWithDetails = Object.assign(options, {
          sender: { kind: user ? "user" : "agent" },
          payload,
        });
        return optionsWithDetails;
      })(),
    );
  for (let i = 0; i < 60; i++) {
    add(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: `u${i}`,
          content: [{ type: "text", text: `Task ${i}: ` + "p".repeat(3400) }],
        },
      },
      true,
    );
    add({ type: "messageStart", turnId: `u${i}`, messageId: `m${i}` });
    add({
      type: "messageEnd",
      turnId: `u${i}`,
      messageId: `m${i}`,
      content: [{ type: "text", text: `answer ${i} ` + "a".repeat(1600) }],
    });
    add({ type: "turnEnd", turnId: `u${i}`, stopReason: "endTurn" });
  }
  const chat = await new AgentClient({
    baseUrl: server.url.href,
  }).resumeSession("fallback", events);
  try {
    await chat.promptAndWait("Continue");
    const log = structuredClone(chat.log);
    expect(workRequests).toBeGreaterThan(0);
    expect(memoryRequests).toBeGreaterThan(0); // the model was tried and failed: this is the no-model case
    expect(
      log.some(
        (e) =>
          e.payload.type === "turnEnd" &&
          e.payload.stopReason === "endTurn" &&
          e.payload.turnId !== "u59" &&
          !/^u\d+$/.test(e.payload.turnId),
      ),
    ).toBe(true);
    const fb = localRecords(log).filter((r) => r.kind === "compactionFallback");
    expect(fb.length).toBeGreaterThanOrEqual(1);
    expect(fb[0]!.reason).toBe("request_over_budget");
    const rec = briefRecords(log).find((r) => r.fallback);
    expect(rec).toBeDefined();
    expect(
      readWorkingBrief(rec!.brief).nextActions.some((a) =>
        a.startsWith("NOTE (no summary): "),
      ),
    ).toBe(true);
    // Nothing was deleted: every covered turn is retrievable in full, and a restart rebuilds the same brief.
    const saved = new SavedResults(log);
    const again = prepareCompaction(fakeCtx(log, "later"), saved);
    const covered = readWire(
      rec!.turns,
      z.array(z.looseObject({ id: z.string() })),
    ).map((t) => t.id);
    expect(covered.length).toBeGreaterThan(40);
    for (const id of covered)
      expect(saved.text(`turn:${id}`)).toContain('"type":"echoCommand"');
    expect(again.view.covered).toBeGreaterThanOrEqual(covered.length);
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}, 60000);

test("the fallback keeps a brief that is already full: its claims are bounded into the archive in the same record, with the archive refs valid", async () => {
  // A full 0.2.41-style brief (about 9k of claims) plus a fallback that must also add its NOTE claim: the bounding evicts, and the new chunk ids are refs of the record.
  let history = turnEvents(0, 10, 0);
  const ids = ["t0", "t1", "t2"].map((t) => `turn:${t}`);
  const decisions = Array.from({ length: 12 }, (_, i) => pad(`FB-D${i}`, 520));
  const old: WorkingBrief = {
    objective: "Finish",
    constraints: ["Never email"],
    decisions,
    openIssues: [],
    nextActions: [],
    evidence: [
      { field: "objective", index: 0, refs: [ids[0]!], status: "current" },
      { field: "constraints", index: 0, refs: [ids[0]!], status: "current" },
      ...decisions.map((_, index) => ({
        field: "decisions",
        index,
        refs: [ids[1]!],
        status: "current" as const,
      })),
    ],
    archives: ids.map((id) => ({ id, label: "turn", terms: [] })),
  };
  const seed = fakeCtx(history, "seed");
  const batch = ["t0", "t1", "t2"].map((id) => ({
    id,
    digest: digest(
      history.filter(
        (e) =>
          readJsonRecord(e.payload).turnId === id ||
          readOptionalJsonRecord(readJsonRecord(e.payload).command)?.turnId ===
            id,
      ),
    ),
  }));
  seed.toolCall("x", {}, LOCAL_TITLE + "compact completed turn").complete({
    qLocal: {
      kind: "workingBrief",
      version: 3,
      turns: batch,
      parent: null,
      brief: old,
    },
  });
  history = seed.history;
  const ctx = fakeCtx(history, "now");
  const saved = new SavedResults(history);
  const plan = prepareCompaction(ctx, saved);
  expect(plan.commitFallback(false).covered).toBeGreaterThan(3);
  const rec = briefRecords(ctx.history).at(-1)!;
  const b = readWorkingBrief(rec.brief);
  expect(notesChars(b)).toBeLessThanOrEqual(NOTES_BOUND);
  expect(b.nextActions.some((a) => a.startsWith("NOTE (no summary)"))).toBe(
    true,
  );
  expect(b.constraints).toEqual(["Never email"]);
  expect(
    localRecords(ctx.history).filter((r) => r.kind === "briefArchive").length,
  ).toBeGreaterThan(0);
  // and it restores: a fresh plan over the same log sees the same brief
  const again = prepareCompaction(
    fakeCtx(ctx.history, "later"),
    new SavedResults(ctx.history),
  );
  expect(again.view.brief).toEqual(b);
});

test("one call that summarizes a long backlog in many groups keeps committing after its own first eviction: later groups may cite the archive the earlier one made", async () => {
  const added: Added[] = [];
  // One ~250-char claim per turn (a group of 11 turns adds ~4k, what the reply budget expects), rotating through three fields.
  const model = chatModel(added, (t) => [
    {
      field: (["constraints", "decisions", "nextActions"] as const)[t % 3]!,
      text: pad(`B-${t}`, 250),
    },
  ]);
  const history = turnEvents(0, 120, 0);
  const ctx = fakeCtx(history, "backlog");
  await prepareCompaction(ctx, new SavedResults(history)).compact(model, {
    syncBound: { requests: Infinity, ms: Infinity },
  }); // the per-turn bound is covered in sync-bound.test.ts
  expect(
    localRecords(ctx.history).filter((r) => r.kind === "compactionFailure"),
  ).toHaveLength(0);
  const records = briefRecords(ctx.history);
  expect(records.length).toBeGreaterThan(5); // many groups in one call
  expect(
    localRecords(ctx.history).filter((r) => r.kind === "briefArchive").length,
  ).toBeGreaterThan(0);
  for (const r of records)
    expect(notesChars(readWorkingBrief(r.brief))).toBeLessThanOrEqual(
      NOTES_BOUND,
    );
  // the whole chain restores
  expect(
    prepareCompaction(
      fakeCtx(ctx.history, "later"),
      new SavedResults(ctx.history),
    ).view.covered,
  ).toBeGreaterThan(100);
});

/** A restored 0.2.41-style brief of about `chars` chars (claims of 380 chars each in nextActions) over the first three turns. */
function seedBrief(history: AgentEvent[], chars: number, claimLen = 380) {
  const ids = ["t0", "t1", "t2"].map((t) => `turn:${t}`);
  const n = Math.floor((chars - 600) / (claimLen + 110));
  const next = Array.from({ length: n }, (_, i) => pad(`SEED-${i}`, claimLen));
  const brief: WorkingBrief = {
    objective: "Finish",
    constraints: ["Never email"],
    decisions: [],
    openIssues: [],
    nextActions: next,
    evidence: [
      { field: "objective", index: 0, refs: [ids[0]!], status: "current" },
      { field: "constraints", index: 0, refs: [ids[0]!], status: "current" },
      ...next.map((_, index) => ({
        field: "nextActions",
        index,
        refs: [ids[1]!],
        status: "current" as const,
      })),
    ],
    archives: ids.map((id) => ({ id, label: "turn", terms: [] })),
  };
  const seed = fakeCtx(history, "seed");
  const batch = ["t0", "t1", "t2"].map((id) => ({
    id,
    digest: digest(
      history.filter(
        (e) =>
          readJsonRecord(e.payload).turnId === id ||
          readOptionalJsonRecord(readJsonRecord(e.payload).command)?.turnId ===
            id,
      ),
    ),
  }));
  seed.toolCall("x", {}, LOCAL_TITLE + "compact completed turn").complete({
    qLocal: {
      kind: "workingBrief",
      version: 3,
      turns: batch,
      parent: null,
      brief,
    },
  });
  return { history: seed.history, brief };
}

test("a ~10k parent brief plus a 3k summary commits: the size cap applies to the bounded result, not to the reply (a hosted chat failed this twice)", async () => {
  const { history, brief: parent } = seedBrief(turnEvents(0, 9, 0), 10400);
  expect(JSON.stringify(parent).length).toBeGreaterThan(9400);
  expect(JSON.stringify(parent).length).toBeLessThan(10600);
  // The optional (window) path commits no bounding step of its own first, so the parent reaches the summarizer as it is.
  const ctx = fakeCtx(history, "merge");
  const plan = prepareCompaction(ctx, new SavedResults(history));
  let seen = 0;
  await plan.compact(
    async (prev, _e, _s, sources) => {
      seen = JSON.stringify(prev).length;
      const add = Array.from({ length: 3 }, (_, i) => pad(`NEW-${i}`, 900));
      const next = structuredClone(prev!);
      for (const a of add) {
        next.nextActions.push(a);
        next.evidence.push({
          field: "nextActions",
          index: next.nextActions.length - 1,
          refs: [sources.turns[0]!.id],
          status: "current",
        });
      }
      next.archives = sources.turns.map((t) => ({
        id: t.id,
        label: "turn",
        terms: [],
      }));
      return JSON.stringify(next);
    },
    { skipUnchanged: true },
  );
  expect(seen + 3 * (900 + 110)).toBeGreaterThan(12000); // the parent was not bounded before the call, so the reply really is over the 12,000 cap
  expect(
    localRecords(ctx.history).filter((r) => r.kind === "compactionFailure"),
  ).toHaveLength(0);
  const rec = briefRecords(ctx.history).at(-1)!;
  expect(rec.turns).not.toEqual([]);
  const b = readWorkingBrief(rec.brief);
  expect(notesChars(b)).toBeLessThanOrEqual(NOTES_BOUND);
  expect(b.nextActions.some((a) => a.startsWith("NEW-0"))).toBe(true);
  expect(b.nextActions.some((a) => a.startsWith("ARCHIVE nextActions"))).toBe(
    true,
  );
});

test("a reply with more than 30 entries in a field commits too: the entry cap applies after bounding", async () => {
  const history = turnEvents(0, 9, 0);
  const ctx = fakeCtx(history, "entries");
  await prepareCompaction(ctx, new SavedResults(history)).compact(
    async (_p, _e, _s, sources) => {
      const next: WorkingBrief = {
        objective: "Finish",
        constraints: [],
        decisions: [],
        openIssues: [],
        nextActions: Array.from({ length: 40 }, (_, i) => `tiny ${i}`),
        evidence: [
          {
            field: "objective",
            index: 0,
            refs: [sources.turns[0]!.id],
            status: "current",
          },
        ],
        archives: sources.turns.map((t) => ({
          id: t.id,
          label: "turn",
          terms: [],
        })),
      };
      next.nextActions.forEach((_, index) => {
        next.evidence.push({
          field: "nextActions",
          index,
          refs: [sources.turns[0]!.id],
          status: "current",
        });
      });
      return JSON.stringify(next);
    },
  );
  expect(
    localRecords(ctx.history).filter((r) => r.kind === "compactionFailure"),
  ).toHaveLength(0);
  const b = readWorkingBrief(briefRecords(ctx.history).at(-1)!.brief);
  expect(b.nextActions.length).toBeLessThanOrEqual(30);
  const restored = new SavedResults(ctx.history);
  const ptr = b.evidence.find(
    (e) =>
      e.field === "nextActions" &&
      b.nextActions[e.index]!.startsWith("ARCHIVE"),
  )!.refs[0]!;
  const all = [
    ...b.nextActions.filter((a) => !a.startsWith("ARCHIVE")),
    ...readArchive(ptr, (id) =>
      restored.has(id) ? restored.text(id) : undefined,
    ).map((c) => c.text),
  ];
  expect(new Set(all)).toEqual(
    new Set(Array.from({ length: 40 }, (_, i) => `tiny ${i}`)),
  );
});

/** Turn 0 of an approval chat: a call that blocked on an approval and was unblocked (that event carries no turnId), plus scene records and a failed call. */
function approvalTurn(start: number): AgentEvent[] {
  const out: AgentEvent[] = [];
  const add = (payload: any, extra: JsonObject = {}) =>
    out.push({
      sessionId: "bound",
      sequence: start + out.length + 1,
      createdAt: `2026-12-03T07:5${out.length % 10}:00.000Z`,
      sender: { kind: "agent" },
      payload,
      ...extra,
    });
  add(
    {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: "t0",
        content: [{ type: "text", text: "Update the dashboard" }],
      },
    },
    { sender: { kind: "user" }, commandId: "p0" },
  );
  add({ type: "turnStart", turnId: "t0" });
  add({
    type: "toolCall",
    turnId: "t0",
    toolCallId: "ap1",
    toolName: "mcp_3p_posthog_exec",
    status: "pending",
    input: { command: "call dashboard-update" },
  });
  add({
    type: "toolCall",
    turnId: "t0",
    toolCallId: "ap1",
    toolName: "mcp_3p_posthog_exec",
    status: "inProgress",
    input: { command: "call dashboard-update" },
  });
  add({
    type: "blocked",
    blockId: "b1",
    kind: "approval",
    turnId: "t0",
    toolCallId: "ap1",
    toolName: "mcp_3p_posthog_exec",
    payload: { card: { text: "Approve dashboard update?" } },
  });
  add({
    type: "custom",
    turnId: "t0",
    name: "q.usage",
    data: { inputTokens: 10 },
  });
  add({
    type: "unblocked",
    blockId: "b1",
    kind: "approval",
    outcome: "completed",
    toolCallId: "ap1",
    toolName: "mcp_3p_posthog_exec",
    result: {
      output: { runtimeOutcome: { text: "informational " + "r".repeat(3000) } },
    },
  });
  add({
    type: "toolCall",
    turnId: "t0",
    toolCallId: "r0",
    toolName: "read",
    status: "failed",
    output: { runtimeOutcome: { text: "detail " + "d".repeat(9000) } },
    isError: true,
  });
  add({ type: "messageStart", turnId: "t0", messageId: "m0" });
  add({
    type: "messageEnd",
    turnId: "t0",
    messageId: "m0",
    content: [{ type: "text", text: "Done." }],
  });
  add({ type: "turnEnd", turnId: "t0", stopReason: "endTurn" });
  return out;
}
/** What a resume does to a stored turn: scene records and the approval's result are gone, timestamps and sequence numbers are renumbered, large outputs are cut, in-progress states vanish. */
function resumed(history: AgentEvent[]): AgentEvent[] {
  return history.flatMap((e, i) => {
    const p = e.payload;
    if (p.type === "custom" || p.type === "unblocked") return [];
    if (
      p.type === "toolCall" &&
      (p.status === "pending" || p.status === "inProgress") &&
      p.toolCallId === "ap1" &&
      p.status === "pending"
    )
      return [];
    const { createdAt: _c, ...rest } = e;
    const out = structuredClone(rest);
    out.sequence = i + 1000;
    if (out.payload.type === "toolCall" && out.payload.output)
      out.payload.output = { runtimeOutcome: { text: "[truncated]" } };
    return [out];
  });
}

test("a chain over a turn with an approval restores after a resume that renumbers and trims its events, and a changed prompt or answer still breaks it", async () => {
  const first = approvalTurn(0);
  let history: AgentEvent[] = [...first, ...turnEvents(1, 7, first.length)];
  const ctx = fakeCtx(history, "before");
  await prepareCompaction(ctx, new SavedResults(history)).compact(
    chatModel([], (t) => [
      { field: "decisions", text: pad(`APPROVAL-D${t}`, 200) },
    ]),
  );
  history = ctx.history;
  const recs = briefRecords(history);
  expect(recs.length).toBeGreaterThan(0);
  expect(
    readWire(recs[0]!.turns, z.array(z.looseObject({ id: z.string() }))).map(
      (t) => t.id,
    ),
  ).toContain("t0"); // the approval turn is covered by the first record
  const before = prepareCompaction(
    fakeCtx(history, "x"),
    new SavedResults(history),
  ).view;
  expect(before.covered).toBeGreaterThan(3);
  // Resume: the brief and archive records themselves are kept as written; the turns' own events change as above.
  const keep = history.filter((e) =>
    String(readJsonRecord(e.payload).title ?? "").startsWith(LOCAL_TITLE),
  );
  const own = history.filter(
    (e) =>
      !String(readJsonRecord(e.payload).title ?? "").startsWith(LOCAL_TITLE) &&
      !keep.some(
        (k) =>
          readJsonRecord(k.payload).toolCallId ===
            readJsonRecord(e.payload).toolCallId &&
          String(readJsonRecord(e.payload).toolCallId ?? "").startsWith(
            "local-",
          ),
      ),
  );
  const after = [...resumed(own), ...keep];
  const view = prepareCompaction(
    fakeCtx(after, "y"),
    new SavedResults(after),
  ).view;
  expect(view.covered).toBe(before.covered);
  expect(view.brief).toEqual(before.brief);
  // Tamper protection: another user prompt, or another answer, drops the chain.
  const edit = (f: (p: AgentEvent["payload"]) => void) =>
    after.map((e) => {
      const c = structuredClone(e);
      f(c.payload);
      return c;
    });
  const otherPrompt = edit((p) => {
    if (
      p.type === "echoCommand" &&
      p.command.type === "prompt" &&
      p.command.turnId === "t0"
    )
      p.command.content = [{ type: "text", text: "Delete the dashboard" }];
  });
  expect(
    prepareCompaction(fakeCtx(otherPrompt, "z"), new SavedResults(otherPrompt))
      .view.covered,
  ).toBe(0);
  const otherAnswer = edit((p) => {
    if (p.type === "messageEnd" && p.turnId === "t0")
      p.content = [{ type: "text", text: "Nothing changed." }];
  });
  expect(
    prepareCompaction(fakeCtx(otherAnswer, "w"), new SavedResults(otherAnswer))
      .view.covered,
  ).toBe(0);
});

test("the no-model fallback also fires in the middle of a turn: the floor overflows in a later round, five earlier turns are covered, and the turn goes on", async () => {
  const fixture = runtimeFixture();
  let work = 0,
    memory = 0;
  const seen: number[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    idleTimeout: 60,
    async fetch(req) {
      const body = readJsonRecord(await req.json());
      if (body.model === "memory-model") {
        memory++;
        return new Response("down", { status: 500 });
      }
      seen.push(JSON.stringify(body.messages).length);
      const round = work++;
      // Each round says 9k chars of prose before its call: assistant text is never cut, so the floor grows by that much per round.
      if (round < 7)
        return Response.json({
          choices: [
            {
              finish_reason: "tool_calls",
              message: {
                role: "assistant",
                content: "step ".repeat(1800),
                tool_calls: [
                  {
                    id: `call_${round}_`.padEnd(40, "0"),
                    type: "function",
                    function: {
                      name: "execute_code",
                      arguments: JSON.stringify({ code: 'return "ok"' }),
                    },
                  },
                ],
              },
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1 },
        });
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "All done." },
          },
        ],
        usage: { prompt_tokens: 1, completion_tokens: 1 },
      });
    },
  });
  const access = (m: string) => ({
    completionsUrl: model.url.href,
    bearer: "synthetic",
    model: m,
    via: "direct" as const,
    aliases: {},
  });
  const agent = createAgentServer({
    name: "MidTurn",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
        model: access("work-model"),
        memoryModel: access("memory-model"),
      }),
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  // History near the floor: ended turns of a 2k prompt and a 1.5k answer. The first request fits; the turn's own prose does not.
  const events: AgentEvent[] = [];
  const add = (payload: AgentEvent["payload"], user = false) =>
    events.push(
      (() => {
        const options = { sessionId: "mid", sequence: events.length + 1 };
        if (user) Object.assign(options, { commandId: `p${events.length}` });
        const optionsWithDetails = Object.assign(options, {
          sender: { kind: user ? "user" : "agent" },
          payload,
        });
        return optionsWithDetails;
      })(),
    );
  const N = Number(process.env.MID_TURNS ?? 22);
  for (let i = 0; i < N; i++) {
    add(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: `u${i}`,
          content: [{ type: "text", text: `Task ${i}: ` + "p".repeat(2000) }],
        },
      },
      true,
    );
    add({ type: "messageStart", turnId: `u${i}`, messageId: `m${i}` });
    add({
      type: "messageEnd",
      turnId: `u${i}`,
      messageId: `m${i}`,
      content: [{ type: "text", text: `answer ${i} ` + "a".repeat(1500) }],
    });
    add({ type: "turnEnd", turnId: `u${i}`, stopReason: "endTurn" });
  }
  const chat = await new AgentClient({
    baseUrl: server.url.href,
  }).resumeSession("mid", events);
  try {
    await chat.promptAndWait("Continue");
    const log = structuredClone(chat.log);
    const fb = localRecords(log).filter((r) => r.kind === "compactionFallback");
    expect(fb.length).toBeGreaterThanOrEqual(1);
    // Mid-turn: this turn had already made a request and a tool call before the fallback record was written.
    const at = log.findIndex(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.title?.includes("compaction fallback"),
    );
    const before = log
      .slice(0, at)
      .filter(
        (e) =>
          e.payload.type === "toolCall" &&
          e.payload.toolName === "execute_code",
      ).length;
    expect(before).toBeGreaterThan(0);
    expect(
      log.some(
        (e) =>
          e.payload.type === "turnEnd" &&
          e.payload.stopReason === "endTurn" &&
          !/^u\d+$/.test(e.payload.turnId),
      ),
    ).toBe(true);
    expect(work).toBeGreaterThan(7); // the turn finished its scripted rounds and answered
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}, 60000);

test("a reply that is still over the cap after bounding (a huge batch of archive labels) is refused as size_limit, never committed as a record that could not be restored", async () => {
  const history = turnEvents(0, 160, 0).filter(
    (e) => e.payload.type !== "toolCall",
  ); // 160 tiny turns: one optional batch carries all their labels
  const ctx = fakeCtx(history, "labels");
  await prepareCompaction(ctx, new SavedResults(history)).compact(
    async (_p, _e, _s, sources) => {
      const next: WorkingBrief = {
        objective: "Finish",
        constraints: [],
        decisions: [],
        openIssues: [],
        nextActions: ["one"],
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
        archives: sources.turns.map((t) => ({
          id: t.id,
          label: pad("label", 110),
          terms: [],
        })),
      };
      return JSON.stringify(next);
    },
    { skipUnchanged: true },
  );
  expect(briefRecords(ctx.history)).toHaveLength(0);
  const failed = localRecords(ctx.history).filter(
    (r) => r.kind === "compactionFailure",
  );
  expect(failed).toHaveLength(1);
  expect(failed[0]!.validation).toBe("size_limit");
});
