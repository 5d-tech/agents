import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import type { TurnContext } from "@portal-protocol/core/v1";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
  type JsonObject,
} from "@portal-protocol/core/v1";
import { z } from "zod";
import {
  aliasTable,
  consolidate,
  DELTA_MAX_CHARS,
  fitsAnother,
  mergeDelta,
  parentView,
  STUB_CHARS,
} from "../src/brief-delta";
import { runTurn } from "../src/harness";
import { MODEL_CALL_TITLE } from "../src/history";
import { localRecords } from "../src/local-records";
import {
  ACTIVE_CORRECTION_MAX_CHARS,
  ACTIVE_PROMPT_MAX_CHARS,
  activeTurnPrompt,
  batchSources,
} from "../src/memory-input";
// Bounded compaction (post build 04). Real Portal events, SavedResults and SegmentMemory; deterministic
// summary fakes only, no model. Build 04 spent 8 and 6 memory requests hitting the 6,000-token ceiling,
// each re-sending an ~11.5k-char prior brief plus <1.7k chars of new material against an unchanged brief.
import { isString } from "../src/runtime-value.ts";
import { SavedResults } from "../src/saved-results";
import {
  MAX_SEGMENT_ATTEMPTS_PER_TURN,
  MAX_SEGMENT_FAILURES_PER_TURN,
  SegmentMemory,
  type SegmentSummary,
} from "../src/segment-memory";
import {
  BRIEF_MAX_CHARS,
  BRIEF_TARGET_CHARS,
  MEMORY_OUTPUT_TOKENS,
  parseBrief,
  validateBrief,
  type WorkingBrief,
} from "../src/turn-memory";
import { useCountTrigger } from "./count-trigger";
import { runtimeFixture } from "./runtime-fixture";
import {
  readJsonRecord,
  readJsonRecords,
  readJsonTexts,
  readOptionalJsonRecord,
  readWire,
  readWireArray,
  readWorkingBrief,
} from "./wire-fixture.ts";

useCountTrigger();

import type { ProjectionMessage } from "../src/model-results";

const valid =
  (extra: string[] = []): SegmentSummary =>
  async (_p, _i, sources) =>
    JSON.stringify({
      objective: "Finish artifact",
      constraints: [],
      decisions: [],
      openIssues: [],
      nextActions: ["Improve artifact", ...extra],
      evidence: [
        {
          field: "objective",
          index: 0,
          refs: [sources.refs[0]],
          status: "current",
        },
        ...["Improve artifact", ...extra].map((_, index) => ({
          field: "nextActions",
          index,
          refs: [sources.refs[0]],
          status: "current",
        })),
      ],
      archives: sources.turns.map((t) => ({
        id: t.id,
        label: "Artifact data",
        terms: ["artifact"],
      })),
    });
/** Run one turn that builds `rounds` completed roots (the first `unsafe` many unresolved) and calls `body`. */
async function turn(
  rounds: number,
  body: (
    s: SegmentMemory,
    messages: ProjectionMessage[],
    ids: string[],
  ) => Promise<void>,
  history?: AgentEvent[],
  unsafe = 0,
  extra: JsonObject = {},
  pad: number | number[] = 15000,
) {
  let out: AgentEvent[] = [];
  const agent = createAgentServer({
    name: "bounds",
    runTurn: async (ctx) => {
      const saved = new SavedResults(ctx.history),
        s = new SegmentMemory(ctx, saved);
      const messages: ProjectionMessage[] = [
        { role: "system", content: "Rules" },
      ];
      const ids: string[] = [];
      if (!history)
        for (let i = 0; i < rounds; i++) {
          const input = { code: `return ${i}` };
          const c = ctx.toolCall(
            "execute_code",
            input,
            MODEL_CALL_TITLE + "execute_code",
          );
          c.inProgress();
          const result = JSON.stringify(
            (() => {
              const event = {
                detail:
                  `value-${i} ` +
                  "x".repeat(
                    Array.isArray(pad) ? (pad[i] ?? pad.at(-1)!) : pad,
                  ),
              };
              if (i === 0) Object.assign(event, extra);
              return event;
            })(),
          );
          const safe = i >= unsafe;
          c.complete({ text: result, segmentSafe: safe });
          saved.add(c.toolCallId, "code", result);
          saved.rememberInput(c.toolCallId, input);
          ids.push(c.toolCallId);
          const round: ProjectionMessage[] = [
            { role: "assistant", content: `step${i}` },
            { role: "tool", tool_call_id: c.toolCallId, content: result },
          ];
          messages.push(...round);
          s.add([{ id: c.toolCallId, input }], round, safe);
        }
      else {
        for (const id of new Set(
          ctx.history.flatMap((e) =>
            e.payload.type === "toolCall" &&
            e.payload.title?.startsWith(MODEL_CALL_TITLE)
              ? [e.payload.toolCallId]
              : [],
          ),
        ))
          if (saved.has(id)) {
            ids.push(id);
            messages.push({
              role: "user",
              content: saved.text(id),
              segmentRoots: [id],
            });
          }
      }
      await body(s, messages, ids);
      const a = ctx.message();
      a.text("done");
      a.end();
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = history
    ? await new AgentClient({
        baseUrl: `http://127.0.0.1:${server.port}`,
      }).resumeSession("bounds-restore", history)
    : await new AgentClient({
        baseUrl: `http://127.0.0.1:${server.port}`,
      }).createSession();
  try {
    await chat.promptAndWait("Begin");
    out = structuredClone(chat.log);
    return out;
  } finally {
    await chat.close();
    server.stop(true);
  }
}
const progress = (events: AgentEvent[]) =>
  localRecords(events).filter((r) => r.kind === "segmentProgress");

test("limits stay as validated and the delta ceiling fits well inside the output ceiling", () => {
  // Guard: the 12,000-char parse cap is unchanged and the output ceiling is 8,192 tokens; at ~2 chars/token a delta uses under half.
  expect(BRIEF_MAX_CHARS).toBe(12000);
  expect(MEMORY_OUTPUT_TOKENS).toBe(8192);
  expect(DELTA_MAX_CHARS).toBeLessThanOrEqual(MEMORY_OUTPUT_TOKENS * 2 * 0.5);
});

test("a brief too full to grow is not sent to the model; originals and the turn are untouched", async () => {
  let calls = 0;
  let reason: string | undefined;
  let before = 0,
    after = 0;
  const big: SegmentSummary = async (_p, _i, sources) => {
    calls++;
    const items = Array.from(
      { length: 12 },
      (_, i) => `claim ${i} ` + "y".repeat(850),
    );
    return JSON.stringify({
      objective: "O",
      constraints: [],
      decisions: [],
      openIssues: [],
      nextActions: items,
      evidence: [
        {
          field: "objective",
          index: 0,
          refs: [sources.refs[0]],
          status: "current",
        },
        ...items.map((_, index) => ({
          field: "nextActions",
          index,
          refs: [sources.refs[0]],
          status: "current",
        })),
      ],
      archives: sources.turns.map((t) => ({ id: t.id, label: "a", terms: [] })),
    });
  };
  const events = await turn(5, async (s, messages) => {
    const m = await s.compact(messages, big);
    expect(calls).toBe(1);
    expect(s.stopReason).toBeUndefined();
    before = JSON.stringify(m).length;
    const again = await s.compact(m, big, true);
    after = JSON.stringify(again).length;
    reason = s.stopReason;
    expect(again).toBe(m);
  });
  expect(calls).toBe(1);
  expect(reason).toBe("brief_full");
  expect(after).toBe(before);
  const skipped = progress(events).filter((r) => r.outcome === "skipped");
  expect(skipped).toHaveLength(1);
  expect(skipped[0]!.reason).toBe("brief_full");
  expect(skipped[0]!.coveredChars).toBe(0);
});

test("a size-shaped failure on an existing brief blocks further attempts on it; a later turn may retry required work once", async () => {
  for (const failure of ["limit", "size"] as const) {
    let calls = 0;
    let mode: "ok" | "fail" = "ok";
    const fn: SegmentSummary = async (p, i, sources) => {
      if (mode === "ok") return valid()(p, i, sources);
      calls++;
      if (failure === "limit") throw Error("Compaction output limit");
      // A brief over its entry limit: a size-shaped validation failure, not a bad reference.
      const items = Array.from({ length: 31 }, (_, k) => `n${k}`);
      return JSON.stringify({
        objective: "O",
        constraints: [],
        decisions: [],
        openIssues: [],
        nextActions: items,
        evidence: [],
        archives: [],
      });
    };
    const events = await turn(9, async (s, messages) => {
      let m = await s.compact(messages, fn);
      mode = "fail";
      for (let i = 0; i < 5; i++) m = await s.compact(m, fn, i % 2 === 0);
      expect(s.stopReason).toBe("size_limit_unchanged_brief");
    });
    expect(calls).toBe(1);
    const failed = localRecords(events).filter(
      (r) => r.kind === "segmentCompactionFailure",
    );
    expect(failed).toHaveLength(1);
    const optional = await turn(
      0,
      async (s, messages) => {
        await s.compact(messages, fn, false);
        expect(s.stopReason).toBe("size_limit_unchanged_brief");
      },
      events,
    );
    expect(calls).toBe(1);
    const required = await turn(
      0,
      async (s, messages) => {
        let m = messages;
        m = await s.compact(m, fn, true);
        m = await s.compact(m, fn, true);
        expect(s.stopReason).toBe("size_limit_unchanged_brief");
      },
      optional,
    );
    expect(calls).toBe(2);
  }
});

const badRef: SegmentSummary = async (_p, _i, sources) =>
  JSON.stringify({
    objective: "O",
    constraints: [],
    decisions: [],
    openIssues: [],
    nextActions: [],
    evidence: [
      {
        field: "objective",
        index: 0,
        refs: ["not-a-supplied-ref"],
        status: "current",
      },
    ],
    archives: sources.turns.map((t) => ({ id: t.id, label: "a", terms: [] })),
  });
test("a bad-reference failure on one batch does not block required work on others in the same turn", async () => {
  let calls = 0;
  let mode: "ok" | "bad" | "ok2" = "ok";
  const seen: string[] = [];
  const fn: SegmentSummary = async (p, i, sources) => {
    if (mode === "ok") return valid()(p, i, sources);
    calls++;
    seen.push(sources.turns[0]!.id);
    return mode === "bad"
      ? badRef(p, i, sources)
      : valid(["again"])(p, i, sources);
  };
  let ids: string[] = [];
  const events = await turn(9, async (s, messages, all) => {
    ids = all;
    let m = await s.compact(messages, fn, false); // commit a brief first: later failures happen on an existing brief
    mode = "bad";
    m = await s.compact(m, fn, false);
    expect(calls).toBe(1);
    mode = "ok2";
    m = await s.compact(m, fn, true);
    expect(calls).toBe(2);
    expect(s.stopReason).toBeUndefined();
  });
  // Optional work on batch B failed (bad reference); required compaction made exactly one more call, on the same batch.
  expect(calls).toBe(2);
  expect(seen[1]).toBe(seen[0]);
  expect(ids).toContain(seen[0]);
  const failed = localRecords(events).filter(
    (r) => r.kind === "segmentCompactionFailure",
  );
  expect(failed).toHaveLength(1);
  expect(failed[0]!.validation).toBe("invalid_evidence_reference");
  expect(
    localRecords(events).filter((r) => r.kind === "segmentBrief"),
  ).toHaveLength(2);
});

test("a failure before any brief exists does not suppress the next turn's optional compaction of other batches", async () => {
  let calls = 0;
  const limit: SegmentSummary = async () => {
    calls++;
    throw Error("Compaction output limit");
  };
  const events = await turn(7, async (s, messages) => {
    await s.compact(messages, limit);
    expect(s.stopReason).toBe("output_limit");
    await s.compact(messages, limit);
  });
  expect(calls).toBe(2);
  let later = 0;
  await turn(
    0,
    async (s, messages) => {
      await s.compact(
        messages,
        async (...a) => {
          later++;
          return valid()(...a);
        },
        false,
      );
      expect(s.stopReason).toBeUndefined();
    },
    events,
  );
  expect(later).toBe(1);
});

test("failures are bounded per turn rather than trying every eligible root; commits are not counted as failures", async () => {
  let calls = 0;
  const bad: SegmentSummary = async () => {
    calls++;
    return "{bad";
  };
  const events = await turn(12, async (s, messages) => {
    let m = messages;
    for (let i = 0; i < 10; i++) m = await s.compact(m, bad);
    expect(s.stopReason).toBe("attempt_cap");
  });
  const ok = await turn(12, async (s, messages) => {
    let m = messages;
    for (let i = 0; i < MAX_SEGMENT_FAILURES_PER_TURN + 2; i++)
      m = await s.compact(m, valid([`n${i}`]));
    expect(s.stopReason).toBeUndefined();
  });
  expect(
    localRecords(ok).filter((r) => r.kind === "segmentBrief"),
  ).toHaveLength(MAX_SEGMENT_FAILURES_PER_TURN + 2);
  expect(calls).toBe(MAX_SEGMENT_FAILURES_PER_TURN);
  expect(
    localRecords(events).filter((r) => r.kind === "segmentAttempt"),
  ).toHaveLength(MAX_SEGMENT_FAILURES_PER_TURN);
});

test("progress counts newly covered eligible material and request reduction, not protected roots", async () => {
  const events = await turn(
    6,
    async (s, messages) => {
      await s.compact(messages, valid());
      expect(s.progress.coveredRoots).toBe(1);
      expect(s.progress.coveredChars).toBeGreaterThan(3000);
      expect(s.progress.requestCharsSaved).toBeGreaterThan(0);
    },
    undefined,
    1,
  );
  const [p] = progress(events);
  expect(p!.outcome).toBe("committed");
  // 6 roots: newest two stay verbatim and root 0 is unresolved, so only roots 1-3 are eligible; one is covered now.
  expect(p!.eligibleBacklog).toBe(2);
  expect(p!.coveredRoots).toBe(1);
  expect(Number(p!.coveredChars)).toBeGreaterThan(3000);
  expect(Number(p!.requestCharsAfter)).toBeLessThan(
    Number(p!.requestCharsBefore),
  );
});

// Instruction delivery only; it does not prove a real model complies.
test("the memory request carries a size budget so the model consolidates older claims", async () => {
  const { seed } = await import("./fixtures/overlap-history");
  const fixture = runtimeFixture();
  const requests: JsonObject[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readJsonRecord(await req.json());
      const m = readJsonRecords(b.messages);
      if (
        String(m[0]?.content).startsWith("Summarize completed conversation")
      ) {
        requests.push(b);
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { role: "assistant", content: "not json" },
            },
          ],
        });
      }
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Answer." },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Budget delivery",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: model.url.href,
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
  const chat = await new AgentClient({
    baseUrl: server.url.href,
  }).resumeSession("recovery-acceptance", seed());
  try {
    await chat.promptAndWait("Who owns the handoff?");
    expect(requests.length).toBeGreaterThan(0);
    for (const b of requests) {
      const m = readJsonRecords(b.messages);
      const user = JSON.parse(String(m[1]!.content));
      expect(user.budget).toEqual({
        previousChars: expect.any(Number),
        targetChars: 8000,
        maxChars: 12000,
      });
      expect(b.max_tokens).toBe(
        Math.min(MEMORY_OUTPUT_TOKENS, 8192),
      ) /* the fixture's model reports an 8,192-token output limit */;
      expect(String(m[0]!.content)).toContain(
        "When budget.previousChars exceeds budget.targetChars, merge older related non-constraint claims",
      );
      expect(String(m[0]!.content)).toContain(
        "do not copy their details into claims",
      );
    }
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});

const brief = (over: Partial<WorkingBrief> = {}): WorkingBrief => ({
  objective: "Obj",
  constraints: ["C0"],
  decisions: ["D0"],
  openIssues: [],
  nextActions: ["N0"],
  evidence: [
    { field: "objective", index: 0, refs: ["id-a", "id-b"], status: "current" },
    { field: "constraints", index: 0, refs: ["id-a"], status: "current" },
    {
      field: "decisions",
      index: 0,
      refs: ["id-c", "id-d", "id-e"],
      status: "current",
    },
    { field: "nextActions", index: 0, refs: ["id-b"], status: "current" },
  ],
  archives: [],
  ...over,
});
const src = {
  turns: [{ id: "id-n", order: 0, artifacts: ["id-n"] }],
  refs: ["id-a", "id-b", "id-c", "id-d", "id-e", "id-n"],
};
const table = aliasTable(src);
const refsOf = (b: WorkingBrief, f: string, i: number) =>
  b.evidence.find((e) => e.field === f && e.index === i)!.refs;

test("a delta merge keeps every previous claim and its sources, deduplicates ids and validates unchanged", () => {
  const prev = brief();
  const a = table.to.get("id-n")!,
    b = table.to.get("id-a")!;
  const merged = mergeDelta(
    prev,
    {
      delta: true,
      nextActions: ["N1"],
      evidence: [
        {
          field: "nextActions",
          index: 0,
          refs: [a, b, a, b, "id-c"],
          status: "current",
        },
      ],
      archives: [{ id: a, label: "x", terms: [] }],
    },
    table,
  );
  for (const f of ["constraints", "decisions", "nextActions"] as const)
    for (const [i] of prev[f].entries())
      expect(refsOf(merged, f, i)).toEqual(refsOf(prev, f, i));
  expect(refsOf(merged, "objective", 0)).toEqual(["id-a", "id-b"]);
  expect(merged.nextActions).toEqual(["N0", "N1"]);
  expect(refsOf(merged, "nextActions", 1)).toEqual(["id-n", "id-a", "id-c"]);
  expect(merged.archives).toEqual([{ id: "id-n", label: "x", terms: [] }]);
  expect(() => validateBrief(merged, src)).not.toThrow();
  // The 1-12 refs per claim limit is unchanged: deduplication never hides an overflow, and nothing is truncated.
  expect(() =>
    validateBrief(
      mergeDelta(
        prev,
        {
          delta: true,
          nextActions: ["N1"],
          evidence: [
            {
              field: "nextActions",
              index: 0,
              refs: Array.from({ length: 13 }, (_, i) => `id-x${i}`),
              status: "current",
            },
          ],
          archives: [],
        },
        table,
      ),
      {
        ...src,
        refs: [
          ...src.refs,
          ...Array.from({ length: 13 }, (_, i) => `id-x${i}`),
        ],
      },
    ),
  ).toThrow("Invalid memory evidence reference");
  expect(() =>
    mergeDelta(
      prev,
      {
        delta: true,
        nextActions: ["N1"],
        evidence: [
          { field: "nextActions", index: 5, refs: ["id-a"], status: "current" },
        ],
      },
      table,
    ),
  ).toThrow("Invalid memory evidence reference");
});

const by = (field: string, index = 0) => ({ field, index });
const repl = (over: JsonObject = {}) => ({
  delta: true,
  nextActions: ["N1"],
  evidence: [
    {
      field: "nextActions",
      index: 0,
      refs: [table.to.get("id-a")!],
      status: "current",
    },
  ],
  archives: [],
  ...over,
});
test("supersede must name a replacing claim with current evidence; constraints are never deleted; others keep a stub", () => {
  const prev = brief();
  // No replacement named, replacement without evidence, or replacement not in this delta: rejected.
  expect(() =>
    mergeDelta(
      prev,
      repl({ supersede: [{ field: "decisions", index: 0 }] }),
      table,
    ),
  ).toThrow("Invalid memory evidence reference");
  expect(() =>
    mergeDelta(
      prev,
      repl({
        supersede: [{ field: "decisions", index: 0, by: by("nextActions", 3) }],
      }),
      table,
    ),
  ).toThrow("Invalid memory evidence reference");
  expect(() =>
    mergeDelta(
      prev,
      repl({
        evidence: [
          {
            field: "nextActions",
            index: 0,
            refs: ["id-a"],
            status: "uncertain",
          },
        ],
        supersede: [{ field: "decisions", index: 0, by: by("nextActions") }],
      }),
      table,
    ),
  ).toThrow("Invalid memory evidence reference");
  expect(() =>
    mergeDelta(
      prev,
      repl({
        supersede: [{ field: "objective", index: 0, by: by("nextActions") }],
      }),
      table,
    ),
  ).toThrow();
  // A constraint may only be replaced by a constraint (the memory prompt says so): by a decision or next action it is rejected, by a constraint it is accepted.
  expect(() =>
    mergeDelta(
      prev,
      repl({
        supersede: [{ field: "constraints", index: 0, by: by("nextActions") }],
      }),
      table,
    ),
  ).toThrow("Invalid memory evidence reference");
  const byConstraint = mergeDelta(
    prev,
    {
      delta: true,
      constraints: ["C1"],
      evidence: [
        {
          field: "constraints",
          index: 0,
          refs: [table.to.get("id-a")!],
          status: "current",
        },
      ],
      supersede: [{ field: "constraints", index: 0, by: by("constraints") }],
      archives: [],
    },
    table,
  );
  expect(byConstraint.constraints).toContain("C1");
  const small = mergeDelta(
    prev,
    repl({
      supersede: [{ field: "decisions", index: 0, by: by("nextActions") }],
    }),
    table,
  );
  expect(small.decisions).toEqual(["D0"]);
  expect(small.evidence.find((e) => e.field === "decisions")!.status).toBe(
    "superseded",
  );
  expect(refsOf(small, "decisions", 0)).toEqual(["id-c", "id-d", "id-e"]);
  // Above the target size: superseded decisions become stubs with their original refs; constraints stay verbatim even when marked.
  const long = "x".repeat(BRIEF_TARGET_CHARS);
  const big = brief({
    constraints: ["C0", long.slice(0, 500)],
    decisions: ["D0", long],
    evidence: [
      ...brief().evidence,
      { field: "constraints", index: 1, refs: ["id-e"], status: "superseded" },
      { field: "decisions", index: 1, refs: ["id-d"], status: "current" },
    ],
  });
  const out = mergeDelta(
    big,
    repl({
      supersede: [{ field: "decisions", index: 1, by: by("nextActions") }],
    }),
    table,
  );
  expect(out.constraints).toEqual(["C0", long.slice(0, 500)]);
  expect(refsOf(out, "constraints", 1)).toEqual(["id-e"]);
  expect(out.decisions[1]!.length).toBeLessThanOrEqual(
    "[superseded] ".length + STUB_CHARS + 1,
  );
  expect(out.decisions[1]).toStartWith("[superseded] ");
  expect(refsOf(out, "decisions", 1)).toEqual(["id-d"]);
  expect(consolidate(big).constraints).toEqual(big.constraints);
  expect(() => validateBrief(out, { turns: [], refs: src.refs })).not.toThrow();
  expect(readJsonRecord(parentView(prev)).decisions).toEqual(["D0"]);
  expect(JSON.stringify(parentView(prev))).not.toContain("id-c");
});

test("the 30-entry field limit is enforced before a paid call and in merges (31 short claims)", async () => {
  // Gate: a field already at the limit is full even though total chars are tiny.
  let calls = 0;
  const thirty: SegmentSummary = async (_p, _i, sources) => {
    calls++;
    const items = Array.from({ length: 30 }, (_, k) => `n${k}`);
    return JSON.stringify({
      objective: "O",
      constraints: [],
      decisions: [],
      openIssues: [],
      nextActions: items,
      evidence: [
        {
          field: "objective",
          index: 0,
          refs: [sources.refs[0]],
          status: "current",
        },
        ...items.map((_, index) => ({
          field: "nextActions",
          index,
          refs: [sources.refs[0]],
          status: "current",
        })),
      ],
      archives: sources.turns.map((t) => ({ id: t.id, label: "a", terms: [] })),
    });
  };
  const events = await turn(7, async (s, messages) => {
    const m = await s.compact(messages, thirty);
    expect(calls).toBe(1);
    await s.compact(m, thirty, true);
    expect(s.stopReason).toBe("entry_limit");
  });
  expect(calls).toBe(1);
  expect(
    progress(events).filter((r) => r.reason === "entry_limit"),
  ).toHaveLength(1);
  // Merge: 31st claim with superseded stubs drops the oldest superseded stub; without any it fails the size check.
  const items = Array.from({ length: 30 }, (_, k) => `n${k}`);
  const full = brief({
    nextActions: items,
    evidence: [
      { field: "objective", index: 0, refs: ["id-a"], status: "current" },
      ...items.map((_, index) => ({
        field: "nextActions",
        index,
        refs: ["id-b"],
        status: index === 0 ? ("superseded" as const) : ("current" as const),
      })),
    ],
  });
  const merged = mergeDelta(full, repl({}), table);
  expect(merged.nextActions).toHaveLength(30);
  expect(merged.nextActions).not.toContain("n0");
  expect(merged.nextActions.at(-1)).toBe("N1");
  expect(() =>
    parseBrief(
      JSON.stringify(
        mergeDelta(
          brief({
            nextActions: items,
            evidence: [
              {
                field: "objective",
                index: 0,
                refs: ["id-a"],
                status: "current",
              },
              ...items.map((_, index) => ({
                field: "nextActions",
                index,
                refs: ["id-b"],
                status: "current" as const,
              })),
            ],
          }),
          repl({}),
          table,
        ),
      ),
    ),
  ).toThrow("size limit");
});

test("alias ids cannot collide with real ids", () => {
  expect(() =>
    aliasTable({
      turns: [{ id: "@3", order: 0, artifacts: [] }],
      refs: ["@3"],
    }),
  ).toThrow("collide");
  expect(aliasTable(src).to.get("id-a")).toMatch(/^@\d+$/);
});

test("segment checkpoints are deltas: the model never receives or re-emits the growing brief, and no source is lost", async () => {
  const fixture = runtimeFixture();
  let work = 0,
    memory = 0;
  const sizes: number[] = [],
    outs: number[] = [];
  let sawPrevious = false,
    sawRealId = false;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readJsonRecord(await req.json());
      const messages = readJsonRecords(b.messages);
      let message: JsonObject;
      if (
        String(messages[0]?.content).startsWith(
          "Summarize completed conversation",
        )
      ) {
        const input = JSON.parse(String(messages[1]?.content));
        const sources = input.sources;
        memory++;
        sizes.push(String(messages[1]?.content).length);
        if ("previous" in input) sawPrevious = true;
        if (JSON.stringify(sources).match(/[0-9a-f]{8}-/)) sawRealId = true;
        expect(input.budget.mode).toBe("delta");
        expect(String(messages[0]?.content)).toContain(
          "copy its exact id verbatim; never add or remove a prefix",
        );
        const reply = JSON.stringify(
          (() => {
            const event = { delta: true };
            if (memory === 1)
              Object.assign(event, { objective: "Finish local artifact" });
            const eventWithDetails = Object.assign(event, {
              nextActions: [
                `Claim for compaction ${memory} ` + "z".repeat(150),
              ],
              evidence: [
                ...(memory === 1
                  ? [
                      {
                        field: "objective",
                        index: 0,
                        refs: [sources.turns[0].id],
                        status: "current",
                      },
                    ]
                  : []),
                {
                  field: "nextActions",
                  index: 0,
                  refs: [sources.turns[0].id, sources.turns[0].id],
                  status: "current",
                },
              ],
              archives: sources.turns.map((t: { id: string }) => ({
                id: t.id,
                label: "Execution evidence",
                terms: ["artifact"],
              })),
            });
            return eventWithDetails;
          })(),
        );
        outs.push(reply.length);
        message = { role: "assistant", content: reply };
      } else {
        work++;
        message =
          work <= 9
            ? {
                role: "assistant",
                tool_calls: [
                  {
                    id: `step-${work}`,
                    type: "function",
                    function: {
                      name: "execute_code",
                      arguments: JSON.stringify({
                        code: `/* ${"bounded computation context ".repeat(600)} */ return {step:${work},detail:"EAST-7227 shelf 2"}`,
                      }),
                    },
                  },
                ],
              }
            : { role: "assistant", content: "Finished local computation." };
      }
      return Response.json({ choices: [{ finish_reason: "stop", message }] });
    },
  });
  const agent = createAgentServer({
    name: "Delta long turn",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        midTurnCompaction: true,
        contextCeiling: 120000,
        contextCapacity: async () => ({
          contextWindow: 1000000,
          maxTokens: 8192,
        }),
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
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
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession();
  try {
    const out = await chat.promptAndWait(
      "Finish the local computation. Keep all original evidence.",
    );
    expect(out.text).toBe("Finished local computation.");
    expect(memory).toBeGreaterThan(1);
    expect(sawPrevious).toBe(false);
    expect(sawRealId).toBe(false);
    const commits = localRecords(chat.log).filter(
      (r) => r.kind === "segmentBrief",
    );
    expect(commits).toHaveLength(memory);
    const last = readWorkingBrief(commits.at(-1)!.brief);
    expect(last.nextActions).toHaveLength(memory);
    const saved = new SavedResults(chat.log);
    const first = readWire(
      commits[0]!.roots,
      z.array(z.looseObject({ id: z.string() })),
    );
    // Every claim cites a real, retrievable original; the first claim's source survives all later merges untouched.
    for (const f of last.evidence)
      for (const r of f.refs) expect(saved.has(r)).toBe(true);
    expect(
      last.evidence.find((e) => e.field === "nextActions" && e.index === 0)!
        .refs,
    ).toEqual([first[0]!.id]);
    // Delta output stays flat while the brief grows; the request size does not scale with the brief.
    expect(Math.max(...outs)).toBeLessThan(DELTA_MAX_CHARS);
    expect(Math.max(...sizes) - Math.min(...sizes)).toBeLessThan(2500);
    expect(JSON.stringify(last).length).toBeGreaterThan(outs[0]!);
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}, 15000);

/** Long turn through the real loop with a fake memory model that answers via `reply(callNumber, input)`. */
async function longTurn(reply: (n: number, input: any) => string) {
  const fixture = runtimeFixture();
  let work = 0,
    memory = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readJsonRecord(await req.json());
      const messages = readJsonRecords(b.messages);
      let message: JsonObject;
      if (
        String(messages[0]?.content).startsWith(
          "Summarize completed conversation",
        )
      ) {
        memory++;
        message = {
          role: "assistant",
          content: reply(memory, JSON.parse(String(messages[1]?.content))),
        };
      } else {
        work++;
        message =
          work <= 9
            ? {
                role: "assistant",
                tool_calls: [
                  {
                    id: `step-${work}`,
                    type: "function",
                    function: {
                      name: "execute_code",
                      arguments: JSON.stringify({
                        code: `/* ${"bounded computation context ".repeat(600)} */ return {step:${work},detail:"EAST-7227 shelf 2"}`,
                      }),
                    },
                  },
                ],
              }
            : { role: "assistant", content: "Finished local computation." };
      }
      return Response.json({ choices: [{ finish_reason: "stop", message }] });
    },
  });
  const agent = createAgentServer({
    name: "Long",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        midTurnCompaction: true,
        contextCeiling: 120000,
        contextCapacity: async () => ({
          contextWindow: 1000000,
          maxTokens: 8192,
        }),
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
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
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession();
  try {
    const out = await chat.promptAndWait(
      "Finish the local computation. Keep all original evidence.",
    );
    return { text: out.text, log: structuredClone(chat.log), memory };
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}
const goodDelta = (n: number, input: any) =>
  JSON.stringify(
    (() => {
      const event = { delta: true };
      if (n === 1) Object.assign(event, { objective: "Finish local artifact" });
      const eventWithDetails = Object.assign(event, {
        nextActions: [
          `Constraint-like claim ${n}: do not email the vendor until legal approves contract v3 and the CFO signs off`,
        ],
        evidence: [
          ...(n === 1
            ? [
                {
                  field: "objective",
                  index: 0,
                  refs: [input.sources.turns[0].id],
                  status: "current",
                },
              ]
            : []),
          {
            field: "nextActions",
            index: 0,
            refs: [input.sources.turns[0].id],
            status: "current",
          },
        ],
        archives: input.sources.turns.map((t: { id: string }) => ({
          id: t.id,
          label: "e",
          terms: [],
        })),
      });
      return eventWithDetails;
    })(),
  );

test("a full-brief reply built from the truncated parent view is rejected; the old brief and originals stay unchanged", async () => {
  const r = await longTurn((n, input) => {
    if (n !== 2) return goodDelta(n, input);
    // Not a delta: a full brief that copies the 90-char parent view (claims truncated) and drops provenance.
    const pv = input.parent;
    return JSON.stringify({
      objective: pv.objective,
      constraints: [],
      decisions: [],
      openIssues: [],
      nextActions: pv.nextActions.map((c: { text: string }) => c.text),
      evidence: [
        {
          field: "objective",
          index: 0,
          refs: [input.sources.turns[0].id],
          status: "current",
        },
        ...pv.nextActions.map((_: string, index: number) => ({
          field: "nextActions",
          index,
          refs: [input.sources.turns[0].id],
          status: "current",
        })),
      ],
      archives: input.sources.turns.map((t: { id: string }) => ({
        id: t.id,
        label: "e",
        terms: [],
      })),
    });
  });
  expect(r.text).toBe("Finished local computation.");
  expect(r.memory).toBeGreaterThan(1);
  const rec = localRecords(r.log);
  const commits = rec.filter((x) => x.kind === "segmentBrief");
  expect(commits.length).toBeGreaterThan(1);
  // The full-text constraint-like claim is never replaced by a truncated copy, in the first or the final brief.
  const full =
    "do not email the vendor until legal approves contract v3 and the CFO signs off";
  for (const c of [commits[0]!, commits.at(-1)!])
    expect(readWorkingBrief(c.brief).nextActions[0]).toContain(full);
  expect(
    readWorkingBrief(commits.at(-1)!.brief).nextActions.every(
      (a) => !a.endsWith("…"),
    ),
  ).toBe(true);
  const failures = rec.filter((x) => x.kind === "segmentCompactionFailure");
  expect(failures).toHaveLength(1);
  expect(failures[0]!.validation).toBe("not_a_delta");
  expect(failures[0]!.category).toBe("invalid_response");
  const saved = new SavedResults(r.log);
  for (const c of commits)
    for (const root of readWire(
      c.roots,
      z.array(z.looseObject({ id: z.string() })),
    ))
      expect(saved.text(root.id)).toContain("EAST-7227 shelf 2");
});

test("an over-long reply is its own per-batch failure: size is checked before parsing and the brief state is not blocked", async () => {
  // Reply 1 is a good delta (a brief exists); reply 2 is an over-long non-JSON string; later replies are good.
  const r = await longTurn((n, input) =>
    n === 2
      ? "x".repeat(DELTA_MAX_CHARS + 500)
      : goodDelta(n > 2 ? n - 1 : n, input),
  );
  expect(r.text).toBe("Finished local computation.");
  const rec = localRecords(r.log);
  const failures = rec.filter((x) => x.kind === "segmentCompactionFailure");
  expect(failures).toHaveLength(1);
  expect(failures[0]!.category).toBe("delta_too_long");
  // Compaction went on afterwards on the same brief: no skip for an unchanged brief, and more commits followed.
  expect(
    rec.filter(
      (x) =>
        x.kind === "segmentProgress" &&
        x.reason === "size_limit_unchanged_brief",
    ),
  ).toHaveLength(0);
  expect(rec.filter((x) => x.kind === "segmentBrief").length).toBeGreaterThan(
    1,
  );
});

test("execution receipts in the segment note keep a single savedResult as well as savedResults", async () => {
  let receipt: JsonObject | undefined;
  let first = "";
  await turn(
    7,
    async (s, messages, ids) => {
      first = ids[0]!;
      await s.compact(messages, valid());
      receipt = JSON.parse(String(s.note()!.content)).executionReceipts[0];
    },
    undefined,
    0,
    { status: "completed", savedResult: "ref-one", savedResults: ["ref-two"] },
  );
  // Asserted outside the turn callback: an exception inside it would only fail the turn, not the test.
  expect(receipt).toEqual({
    original: first,
    status: "completed",
    savedResult: "ref-one",
    savedResults: ["ref-two"],
  });
});

test("a field with 30 entries including a superseded stub still absorbs one more delta (gate matches merge)", () => {
  const items = Array.from({ length: 30 }, (_, k) =>
    k === 0 ? "[superseded] old" : `n${k}`,
  );
  const full = brief({
    nextActions: items,
    evidence: [
      { field: "objective", index: 0, refs: ["id-a"], status: "current" },
      ...items.map((_, index) => ({
        field: "nextActions",
        index,
        refs: ["id-b"],
        status: index === 0 ? ("superseded" as const) : ("current" as const),
      })),
    ],
  });
  expect(fitsAnother(full, 1).fits).toBe(true);
  const live = brief({
    nextActions: Array.from({ length: 30 }, (_, k) => `n${k}`),
    evidence: [
      { field: "objective", index: 0, refs: ["id-a"], status: "current" },
      ...Array.from({ length: 30 }, (_, index) => ({
        field: "nextActions",
        index,
        refs: ["id-b"],
        status: "current" as const,
      })),
    ],
  });
  expect(fitsAnother(live, 1)).toMatchObject({
    fits: false,
    reason: "entry_limit",
  });
  // The merge the gate admits really does absorb the claim: the superseded stub is shed, nothing live is lost.
  const merged = mergeDelta(
    full,
    {
      delta: true,
      nextActions: ["one more"],
      evidence: [
        { field: "nextActions", index: 0, refs: ["id-a"], status: "current" },
      ],
      archives: [],
    },
    table,
  );
  expect(merged.nextActions).toHaveLength(30);
  expect(merged.nextActions.at(-1)).toBe("one more");
  expect(merged.nextActions).not.toContain("[superseded] old");
  expect(() => parseBrief(JSON.stringify(merged))).not.toThrow();
});

test("the active turn carries its reference, which segment and completed-turn validation accept for the objective", async () => {
  // Segment path: sources include the active turn ref when supplied, so an objective citing it validates.
  let supplied: string[] = [];
  const cite: SegmentSummary = async (_p, _i, sources) => {
    supplied = sources.refs;
    return JSON.stringify({
      objective: "Goal",
      constraints: [],
      decisions: [],
      openIssues: [],
      nextActions: [],
      evidence: [
        { field: "objective", index: 0, refs: [ACTIVE], status: "current" },
      ],
      archives: sources.turns.map((t) => ({ id: t.id, label: "a", terms: [] })),
    });
  };
  const ACTIVE = "turn:active-turn";
  let withRef = 0,
    without = 0;
  // Index the active turn like indexTurns does so saved.has(ref) is true.
  const indexed = async (activeRef: string | undefined, fn: SegmentSummary) => {
    let committed = 0;
    await turn(
      5,
      async (s) => {
        void s;
      },
      undefined,
    );
    const agent = createAgentServer({
      name: "active",
      runTurn: async (ctx) => {
        const saved = new SavedResults(ctx.history);
        saved.index(ACTIVE, "active turn", () => "prompt");
        const s = new SegmentMemory(ctx, saved, activeRef);
        const messages: ProjectionMessage[] = [
          { role: "system", content: "Rules" },
        ];
        for (let i = 0; i < 5; i++) {
          const input = { code: `return ${i}` };
          const c = ctx.toolCall(
            "execute_code",
            input,
            MODEL_CALL_TITLE + "execute_code",
          );
          c.inProgress();
          const result = JSON.stringify({ d: i, bulk: "x".repeat(15000) });
          c.complete({ text: result, segmentSafe: true });
          saved.add(c.toolCallId, "code", result);
          saved.rememberInput(c.toolCallId, input);
          const round: ProjectionMessage[] = [
            { role: "assistant", content: `s${i}` },
            { role: "tool", tool_call_id: c.toolCallId, content: result },
          ];
          messages.push(...round);
          s.add([{ id: c.toolCallId, input }], round, true);
        }
        await s.compact(messages, fn);
        const a = ctx.message();
        a.text("done");
        a.end();
      },
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: agent.fetch,
    });
    const chat = await new AgentClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
    }).createSession();
    try {
      await chat.promptAndWait("Begin");
      committed = localRecords(chat.log).filter(
        (r) => r.kind === "segmentBrief",
      ).length;
    } finally {
      await chat.close();
      server.stop(true);
    }
    return committed;
  };
  withRef = await indexed(ACTIVE, cite);
  expect(supplied).toContain(ACTIVE);
  expect(withRef).toBe(1);
  // Guard: without the active ref a citation of it still fails validation (it was never supplied), and so does an unrelated ref.
  supplied = [];
  without = await indexed(undefined, cite);
  expect(supplied).not.toContain(ACTIVE);
  expect(without).toBe(0);
  const other: SegmentSummary = async (_p, _i, sources) =>
    JSON.stringify({
      objective: "Goal",
      constraints: [],
      decisions: [],
      openIssues: [],
      nextActions: [],
      evidence: [
        {
          field: "objective",
          index: 0,
          refs: ["turn:someone-elses"],
          status: "current",
        },
      ],
      archives: sources.turns.map((t) => ({ id: t.id, label: "a", terms: [] })),
    });
  expect(await indexed(ACTIVE, other)).toBe(0);
});

test("through the real loop the objective cites the active turn ref and the brief commits", async () => {
  let ref: string | undefined;
  const r = await longTurn((n, input) => {
    ref = input.activeTurn?.ref;
    return JSON.stringify(
      (() => {
        const event = { delta: true };
        if (n === 1)
          Object.assign(event, {
            objective: "Goal",
            evidence: [
              {
                field: "objective",
                index: 0,
                refs: [input.activeTurn.ref],
                status: "current",
              },
            ],
          });
        const eventWithDetails = Object.assign(event, {
          archives: input.sources.turns.map((t: { id: string }) => ({
            id: t.id,
            label: "e",
            terms: [],
          })),
        });
        return eventWithDetails;
      })(),
    );
  });
  expect(r.text).toBe("Finished local computation.");
  expect(ref).toMatch(/^turn:/);
  const rec = localRecords(r.log);
  expect(rec.filter((x) => x.kind === "segmentCompactionFailure")).toHaveLength(
    0,
  );
  const first = readWorkingBrief(
    rec.find((x) => x.kind === "segmentBrief")!.brief,
  );
  expect(first.evidence.find((e) => e.field === "objective")!.refs).toEqual([
    ref!,
  ]);
});

const ev = (
  kind: "prompt" | "steer",
  turnId: string,
  text: string,
  sender: "user" | "agent" = "user",
  sequence = 1,
): AgentEvent => ({
  sessionId: "s",
  sequence,
  sender: { kind: sender },
  payload: {
    type: "echoCommand",
    command: { type: kind, turnId, content: [{ type: "text", text }] },
  },
});
test("the active turn prompt includes later user corrections in order within one cap", () => {
  const events = [
    ev("prompt", "t1", "Audit all 12 pages."),
    ev("steer", "t1", "Correction: Priya replaces Jon.", undefined, 2),
    ev("steer", "t1", "Never publish.", undefined, 3),
    ev("steer", "t0", "other turn", undefined, 4),
    ev("steer", "t1", "agent echo", "agent", 5),
  ];
  const out = activeTurnPrompt(events, "t1")!;
  expect(out.ref).toBe("turn:t1");
  expect(out.truncated).toBe(false);
  expect(out.text).toBe(
    "Audit all 12 pages.\n[Later correction 1] Correction: Priya replaces Jon.\n[Later correction 2] Never publish.",
  );
  // Bounds: corrections are capped and the whole stays within the cap, with the truncated flag set; corrections survive a long first prompt.
  const long = activeTurnPrompt(
    [
      ev("prompt", "t2", "x".repeat(ACTIVE_PROMPT_MAX_CHARS)),
      ev("steer", "t2", "y".repeat(900), undefined, 2),
      ev("steer", "t2", "z".repeat(500), undefined, 3),
    ],
    "t2",
  )!;
  expect(long.text.length).toBeLessThanOrEqual(ACTIVE_PROMPT_MAX_CHARS);
  expect(long.truncated).toBe(true);
  expect(long.text).toContain("y".repeat(ACTIVE_CORRECTION_MAX_CHARS));
  expect(long.text).not.toContain("y".repeat(ACTIVE_CORRECTION_MAX_CHARS + 1));
  expect(long.text).not.toContain("[Later correction 2]");
  // A steer before any prompt of the turn is not an active prompt.
  expect(activeTurnPrompt([ev("steer", "t3", "orphan")], "t3")).toBeNull();
});

test("completed-turn batch sources include the active turn ref only when it is a known original", () => {
  const all = {
    turns: [{ id: "turn:new", order: 1, artifacts: ["r-new"] }],
    refs: ["turn:new", "r-new", "turn:active"],
  };
  expect(
    batchSources(all, new Set(["turn:new"]), null, "turn:active").refs,
  ).toContain("turn:active");
  expect(batchSources(all, new Set(["turn:new"]), null).refs).not.toContain(
    "turn:active",
  );
  expect(
    batchSources(all, new Set(["turn:new"]), null, "turn:unknown").refs,
  ).not.toContain("turn:unknown");
});

// ---- Yield (build-06 pilot): format, categories, growth rejection, selection, gate estimate ----

test("the parent view is plain strings, indexed by position, with no objects to copy", () => {
  const prev = brief({
    evidence: [
      ...brief().evidence.map((e) =>
        e.field === "decisions" ? { ...e, status: "superseded" as const } : e,
      ),
    ],
  });
  const v = readJsonRecord(parentView(prev));
  for (const f of ["constraints", "decisions", "openIssues", "nextActions"])
    expect(readWireArray(v[f]).every((x) => isString(x))).toBe(true);
  expect(v.decisions).toEqual(["[superseded] D0"]);
  expect(v.constraints).toEqual(["C0"]);
  expect(v.objective).toBeString();
  expect(JSON.stringify(v)).not.toMatch(/"(text|status|i)":/);
});

test("through the real loop the delta request shows string claims and tells the model new claims are bare strings", async () => {
  const parents: unknown[] = [];
  let rules = "";
  const fixture = runtimeFixture();
  let work = 0,
    memory = 0;
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readJsonRecord(await req.json());
      const m = readJsonRecords(b.messages);
      let message: JsonObject;
      if (
        String(m[0]?.content).startsWith("Summarize completed conversation")
      ) {
        memory++;
        const input = JSON.parse(String(m[1]?.content));
        if (input.budget?.mode === "delta") {
          parents.push(input.parent);
          rules = String(m[0]!.content);
        }
        message = { role: "assistant", content: goodDelta(memory, input) };
      } else {
        work++;
        message =
          work <= 9
            ? {
                role: "assistant",
                tool_calls: [
                  {
                    id: `step-${work}`,
                    type: "function",
                    function: {
                      name: "execute_code",
                      arguments: JSON.stringify({
                        code: `/* ${"bounded computation context ".repeat(600)} */ return {step:${work}}`,
                      }),
                    },
                  },
                ],
              }
            : { role: "assistant", content: "Finished." };
      }
      return Response.json({ choices: [{ finish_reason: "stop", message }] });
    },
  });
  const agent = createAgentServer({
    name: "Format",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        midTurnCompaction: true,
        contextCeiling: 120000,
        contextCapacity: async () => ({
          contextWindow: 1000000,
          maxTokens: 8192,
        }),
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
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
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession();
  try {
    await chat.promptAndWait("Go.");
    const later = parents.filter((p) => p !== null).map(readJsonRecord);
    expect(later.length).toBeGreaterThan(0);
    for (const p of later)
      for (const f of ["constraints", "decisions", "openIssues", "nextActions"])
        expect(readWireArray(p[f]).every((x) => isString(x))).toBe(true);
    expect(rules).toContain("New claims are bare strings, never objects");
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}, 15000);

test("object claims are a shape failure: strict, per batch, never blocking the brief state", async () => {
  // Strictness: mergeDelta does not normalise {text} objects.
  expect(() =>
    mergeDelta(
      brief(),
      {
        delta: true,
        nextActions: [{ text: "x" }],
        evidence: [
          { field: "nextActions", index: 0, refs: ["id-a"], status: "current" },
        ],
        archives: [],
      },
      table,
    ),
  ).toThrow("Invalid claim shape");
  const r = await longTurn((n, input) =>
    n === 2
      ? JSON.stringify({
          delta: true,
          nextActions: [{ text: "object claim" }],
          evidence: [
            {
              field: "nextActions",
              index: 0,
              refs: [input.sources.turns[0].id],
              status: "current",
            },
          ],
          archives: [],
        })
      : goodDelta(n > 2 ? n - 1 : n, input),
  );
  expect(r.text).toBe("Finished local computation.");
  const rec = localRecords(r.log);
  const failures = rec.filter((x) => x.kind === "segmentCompactionFailure");
  expect(failures).toHaveLength(1);
  expect(failures[0]!.category).toBe("invalid_shape");
  expect(failures[0]!.validation).toBe("invalid_claim_shape");
  expect(
    rec.filter(
      (x) =>
        x.kind === "segmentProgress" &&
        x.reason === "size_limit_unchanged_brief",
    ),
  ).toHaveLength(0);
  expect(rec.filter((x) => x.kind === "segmentBrief").length).toBeGreaterThan(
    1,
  );
});

const bigBrief: SegmentSummary = async (_p, _i, sources) =>
  JSON.stringify({
    objective: "O",
    constraints: [],
    decisions: [],
    openIssues: [],
    nextActions: [0, 1, 2, 3].map((k) => String(k).repeat(900)),
    evidence: [
      {
        field: "objective",
        index: 0,
        refs: [sources.refs[0]],
        status: "current",
      },
      ...[0, 1, 2, 3].map((index) => ({
        field: "nextActions",
        index,
        refs: [sources.refs[0]],
        status: "current",
      })),
    ],
    archives: sources.turns.map((t) => ({ id: t.id, label: "a", terms: [] })),
  });
test("a note that would make the next request larger is not committed and is not paid for again", async () => {
  let calls = 0;
  let before = 0,
    reasons: (string | undefined)[] = [];
  let ids: string[] = [];
  // Roots of 2,500 chars clear the selection bar (typical growth + receipt) but the 900-char claim + receipts exceed what they remove.
  const grow: SegmentSummary = async (...a) => {
    calls++;
    return bigBrief(...a);
  };
  const events = await turn(
    9,
    async (s, messages, all) => {
      ids = all;
      before = JSON.stringify(messages).length;
      let m = messages;
      for (let i = 0; i < 8; i++) {
        m = await s.compact(m, grow);
        reasons.push(s.stopReason);
      }
      expect(JSON.stringify(m).length).toBe(before);
    },
    undefined,
    0,
    {},
    1700,
  );
  const rec = localRecords(events);
  // Nothing committed; originals untouched; each attempt used a different batch; the failure cap bounds spend.
  expect(rec.filter((r) => r.kind === "segmentBrief")).toHaveLength(0);
  const attempts = rec.filter((r) => r.kind === "segmentAttempt");
  expect(new Set(attempts.map((a) => a.key)).size).toBe(attempts.length);
  expect(calls).toBe(MAX_SEGMENT_FAILURES_PER_TURN);
  const rejected = rec.filter(
    (r) => r.kind === "segmentProgress" && r.outcome === "rejected",
  );
  expect(rejected).toHaveLength(MAX_SEGMENT_FAILURES_PER_TURN);
  for (const r of rejected) {
    expect(r.reason).toBe("request_would_grow");
    expect(Number(r.requestCharsAfter)).toBeGreaterThanOrEqual(
      Number(r.requestCharsBefore),
    );
  }
  expect(
    rec.filter(
      (r) =>
        r.kind === "segmentCompactionFailure" &&
        r.category === "request_would_grow",
    ),
  ).toHaveLength(MAX_SEGMENT_FAILURES_PER_TURN);
  expect(reasons).toContain("request_would_grow");
  // A restored turn does not pay for the same unchanged batches again.
  let later = 0;
  await turn(
    0,
    async (s, messages) => {
      for (let i = 0; i < 4; i++)
        await s.compact(
          messages,
          async (...a) => {
            later++;
            return bigBrief(...a);
          },
          true,
        );
    },
    events,
  );
  expect(later).toBeLessThanOrEqual(MAX_SEGMENT_FAILURES_PER_TURN);
  expect(rec.every((r) => r.kind !== "segmentBrief")).toBe(true);
});

test("roots already trimmed to receipts are never summarized; required work stops with an accurate reason", async () => {
  let calls = 0;
  let optionalReason: string | undefined, requiredReason: string | undefined;
  let same = false;
  const events = await turn(
    7,
    async (s, messages) => {
      const m = await s.compact(messages, async (...a) => {
        calls++;
        return valid()(...a);
      });
      optionalReason = s.stopReason;
      const r = await s.compact(
        m,
        async (...a) => {
          calls++;
          return valid()(...a);
        },
        true,
      );
      requiredReason = s.stopReason;
      same = r === m && m === messages;
    },
    undefined,
    0,
    {},
    300,
  );
  expect(calls).toBe(0);
  expect(optionalReason).toBe("no_size_reducing_compaction");
  expect(requiredReason).toBe("no_size_reducing_compaction");
  expect(same).toBe(true);
  expect(
    localRecords(events).filter((r) => r.kind === "segmentBrief"),
  ).toHaveLength(0);
});

test("batches that remove the most in-request characters go first", async () => {
  const sizes = [4000, 26000, 9000, 15000, 5000, 5000, 5000];
  let first = "";
  let ids: string[] = [];
  const events = await turn(
    7,
    async (s, messages, all) => {
      ids = all;
      await s.compact(messages, valid());
    },
    undefined,
    0,
    {},
    sizes,
  );
  first = readJsonTexts(
    localRecords(events).find((r) => r.kind === "segmentAttempt")!.roots,
  )[0]!;
  // Eligible rounds exclude the newest two; the 26k root (index 1) wins over the older 4k root (index 0).
  expect(first).toBe(ids[1]);
});

test("the gate uses a pilot-derived per-root estimate, raised by growth observed in this turn", async () => {
  // Unit: the old fixed 700 would admit this brief; the conservative default does not.
  const near = brief({
    nextActions: ["n".repeat(10300)],
    evidence: [
      { field: "objective", index: 0, refs: ["id-a"], status: "current" },
      { field: "nextActions", index: 0, refs: ["id-b"], status: "current" },
    ],
  });
  const chars = JSON.stringify(near).length;
  expect(chars).toBeGreaterThan(10500);
  expect(chars + 700).toBeLessThanOrEqual(BRIEF_MAX_CHARS);
  expect(fitsAnother(near, 1)).toMatchObject({
    fits: false,
    reason: "brief_full",
  });
  // Observed growth: the second commit adds ~6k (capped at 3k for the gate); the third attempt is skipped though the default 1.5k would fit.
  const sized =
    (n: number): SegmentSummary =>
    async (_p, _i, sources) => {
      const claims = Array.from({ length: Math.ceil(n / 900) }, (_, k) =>
        String(k % 10).repeat(900),
      );
      return JSON.stringify({
        objective: "O",
        constraints: [],
        decisions: [],
        openIssues: [],
        nextActions: claims,
        evidence: [
          {
            field: "objective",
            index: 0,
            refs: [sources.refs[0]],
            status: "current",
          },
          ...claims.map((_, index) => ({
            field: "nextActions",
            index,
            refs: [sources.refs[0]],
            status: "current",
          })),
        ],
        archives: sources.turns.map((t) => ({
          id: t.id,
          label: "a",
          terms: [],
        })),
      });
    };
  const sizesList = [3600, 9000];
  let n = 0;
  let thirdReason: string | undefined;
  let calls = 0;
  const events = await turn(
    8,
    async (s, messages) => {
      let m = messages;
      for (let i = 0; i < 3; i++)
        m = await s.compact(m, async (...a) => {
          calls++;
          return sized(sizesList[n++] ?? 9000)(...a);
        });
      thirdReason = s.stopReason;
    },
    undefined,
    0,
    {},
    40000,
  );
  const committed = localRecords(events).filter(
    (r) => r.kind === "segmentBrief",
  );
  expect(committed).toHaveLength(2);
  expect(calls).toBe(2);
  expect(thirdReason).toBe("brief_full");
  expect(
    progress(events).filter((r) => r.reason === "brief_full"),
  ).toHaveLength(1);
});

import type { MemorySources } from "../src/turn-memory";
// ---- Completed-turn summary path (synchronous and window modes) ----
import {
  constraintChars,
  keepsConstraints,
  MAX_TURN_SUMMARY_FAILURES_PER_TURN,
  MAX_TURN_SUMMARY_PIECES,
  prepareCompaction,
  TURN_BRIEF_OUTPUT_CHARS,
} from "../src/turn-memory";

function turnAudit(n: number, bulk: number, from = 0): AgentEvent[] {
  const events: AgentEvent[] = [];
  const add = (payload: AgentEvent["payload"], user = false) =>
    events.push(
      (() => {
        const event = { sessionId: "t", sequence: events.length + 1 };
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
      output: { runtimeOutcome: { text: `detail ${i} ` + "d".repeat(bulk) } },
    });
    add({ type: "turnEnd", turnId: `t${i}`, stopReason: "endTurn" });
  }
  return events;
}
const claimsBrief = (sources: MemorySources, claims: string[]) =>
  JSON.stringify({
    objective: "Finish report",
    constraints: [],
    decisions: [],
    openIssues: [],
    nextActions: claims,
    evidence: [
      {
        field: "objective",
        index: 0,
        refs: [sources.turns[0]!.id],
        status: "current",
      },
      ...claims.map((_, index) => ({
        field: "nextActions",
        index,
        refs: [sources.turns[0]!.id],
        status: "current",
      })),
    ],
    archives: sources.turns.map((t) => ({
      id: t.id,
      label: "turn",
      terms: [],
    })),
  });
/** A compliant consolidate-only reply: the previous notes with every non-constraint claim merged into one claim; constraints and their refs kept, no archives. */
const shrunkBrief = (prev: any) => {
  const refs = readWire(
    prev.evidence,
    z.array(z.looseObject({ refs: z.array(z.string()) })),
  ).flatMap((e) => e.refs);
  return JSON.stringify({
    objective: prev.objective,
    constraints: prev.constraints,
    decisions: [],
    openIssues: [],
    nextActions: ["consolidated"],
    evidence: [
      ...readWire(
        prev.evidence,
        z.array(z.looseObject({ field: z.string() })),
      ).filter((e) => e.field === "objective" || e.field === "constraints"),
      { field: "nextActions", index: 0, refs: [refs[0]], status: "current" },
    ],
    archives: [],
  });
};
const claimsOf = (n: number, len = 900) =>
  Array.from({ length: n }, (_, k) => String(k % 10).repeat(len));
/** One Portal turn running `body(ctx,saved)`; returns the exported events for the next restore. */
async function turnProject(
  events: AgentEvent[],
  body: (
    ctx: import("@portal-protocol/core/v1").TurnContext,
    saved: SavedResults,
  ) => Promise<void>,
) {
  const agent = createAgentServer({
    name: "turn-bounds",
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
  }).resumeSession("turn-bounds", events);
  try {
    await chat.promptAndWait("Newest exact prompt");
    return structuredClone(chat.log);
  } finally {
    await chat.close();
    server.stop(true);
  }
}
const tprog = (events: AgentEvent[]) =>
  localRecords(events).filter((r) => r.kind === "compactionProgress");

test("a completed-turn summary that makes the next request larger is rejected, recorded and never committed", async () => {
  let calls = 0;
  let covered = -1;
  // Small turns (~600 chars each) cannot pay for a 3.6k-char brief.
  const small = await turnProject(turnAudit(6, 400), async (ctx, saved) => {
    const v = await prepareCompaction(ctx, saved).compact(
      async (_p, _e, _s, sources) => {
        calls++;
        return claimsBrief(sources, claimsOf(4));
      },
    );
    covered = v.covered;
  });
  expect(calls).toBe(1);
  expect(covered).toBe(0);
  expect(
    localRecords(small).filter((r) => r.kind === "workingBrief"),
  ).toHaveLength(0);
  const rejected = tprog(small).filter((r) => r.outcome === "rejected");
  expect(rejected).toHaveLength(1);
  expect(rejected[0]!.reason).toBe("request_would_grow");
  expect(Number(rejected[0]!.requestCharsAfter)).toBeGreaterThanOrEqual(
    Number(rejected[0]!.requestCharsBefore),
  );
  expect(
    localRecords(small).filter(
      (r) =>
        r.kind === "compactionFailure" && r.category === "request_would_grow",
    ),
  ).toHaveLength(1);
  // Control: large turns shrink the request, so the same brief commits and the sizes are recorded.
  const big = await turnProject(turnAudit(6, 12000), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) =>
      claimsBrief(sources, claimsOf(4)),
    );
  });
  expect(
    localRecords(big).filter((r) => r.kind === "workingBrief"),
  ).toHaveLength(1);
  const done = tprog(big).filter((r) => r.outcome === "committed");
  expect(done).toHaveLength(1);
  expect(Number(done[0]!.requestCharsAfter)).toBeLessThan(
    Number(done[0]!.requestCharsBefore),
  );
});

const withConstraints = (
  sources: MemorySources,
  constraints: string[],
  claims: string[],
  carry: string[] = [],
  own = true,
) =>
  JSON.stringify({
    objective: "Finish report",
    constraints,
    decisions: [],
    openIssues: [],
    nextActions: claims,
    evidence: [
      {
        field: "objective",
        index: 0,
        refs: [sources.turns[0]!.id],
        status: "current",
      },
      ...constraints.map((_, index) => ({
        field: "constraints",
        index,
        refs: [...new Set([...(own ? [sources.turns[0]!.id] : []), ...carry])],
        status: "current",
      })),
      ...claims.map((_, index) => ({
        field: "nextActions",
        index,
        refs: [sources.turns[0]!.id],
        status: "current",
      })),
    ],
    archives: sources.turns.map((t) => ({
      id: t.id,
      label: "turn",
      terms: [],
    })),
  });
/** Starts of runs of full-brief requests that carry a previous brief (a fallback; several pieces make one run). */
const fallbackStarts = (reqs: any[]) =>
  reqs.flatMap((q, i) =>
    q.previous && !(i > 0 && reqs[i - 1].previous) ? [i] : [],
  );
const refsOfConstraints = (b: WorkingBrief) => [
  ...new Set(
    b.evidence.filter((e) => e.field === "constraints").flatMap((e) => e.refs),
  ),
];
const more = (e: AgentEvent[], n = 3, bulk = 15000) => {
  const from = new Set(
    e.flatMap((x) => (x.payload.type === "turnEnd" ? [x.payload.turnId] : [])),
  ).size;
  return [
    ...e,
    ...turnAudit(n, bulk, from).map((x, i) => ({
      ...x,
      sequence: e.length + i + 1,
    })),
  ];
};

test("a large previous brief does not stop summaries; only constraints that cannot shrink make it full", async () => {
  // A 10k-char previous brief of CLAIMS (consolidatable): the summarizer is asked to consolidate, so the call goes ahead.
  const first = await turnProject(turnAudit(6, 15000), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) =>
      claimsBrief(sources, claimsOf(10)),
    );
  });
  let calls = 0;
  const next = await turnProject(more(first), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (p, _e, _s, sources) => {
      calls++;
      expect(JSON.stringify(p).length).toBeLessThanOrEqual(BRIEF_TARGET_CHARS);
      return claimsBrief(sources, claimsOf(5));
    });
  });
  // The 10k-char summary was already shrunk by code when it committed, so the next turn summary starts from at most the target.
  expect(calls).toBe(1);
  expect(tprog(next).filter((r) => r.outcome === "skipped")).toHaveLength(0);
  // Constraints filling the budget are bounded by code now (oldest to an archive chunk), so they never make the brief "full": the window path calls too.
  const constraints = Array.from({ length: 10 }, (_, k) =>
    String(k).repeat(900),
  );
  const full = await turnProject(turnAudit(6, 15000), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) =>
      withConstraints(sources, constraints, []),
    );
  });
  expect(
    localRecords(full).filter((r) => r.kind === "workingBrief"),
  ).toHaveLength(1);
  expect(constraintChars(lastBrief(full))).toBeLessThan(3500);
  let none = 0;
  const win = await turnProject(more(full), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(
      async (_p, _e, _s, sources) => {
        none++;
        return withConstraints(
          sources,
          [...lastBrief(full).constraints],
          [],
          refsOfConstraints(lastBrief(full)),
          false,
        );
      },
      { skipUnchanged: true },
    );
  });
  expect(none).toBe(1);
  expect(tprog(win).filter((r) => r.reason === "brief_full")).toHaveLength(0);
});

test("twenty consecutive summaries stay bounded when the summarizer consolidates to the target, with no brief_full", async () => {
  let events = turnAudit(6, 15000);
  let max = 0;
  const sizes: number[] = [];
  for (let step = 0; step < 20; step++) {
    events = await turnProject(
      more(events, step === 0 ? 0 : 3),
      async (ctx, saved) => {
        await prepareCompaction(ctx, saved).compact(
          async (previous, _e, _s, sources) => {
            // Keep earlier claims, add a new one, and consolidate by dropping the oldest until the brief is ~8k; the constraint stays with its sources.
            const carry =
              previous?.evidence
                .filter((e) => e.field === "constraints")
                .flatMap((e) => e.refs) ?? [];
            const claims = [
              ...(previous?.nextActions ?? []),
              String(step % 10).repeat(900),
            ];
            while (claims.length > 8) claims.shift();
            return withConstraints(
              sources,
              ["Never send mail"],
              claims,
              carry,
              carry.length === 0,
            );
          },
        );
      },
    );
    const briefs = localRecords(events).filter(
      (r) => r.kind === "workingBrief",
    );
    expect(briefs).toHaveLength(step + 1);
    const size = JSON.stringify(readWorkingBrief(briefs.at(-1)!.brief)).length;
    sizes.push(size);
    max = Math.max(max, size);
  }
  expect(max).toBeLessThanOrEqual(BRIEF_MAX_CHARS);
  expect(sizes.slice(-5).every((n) => n < 9500)).toBe(true);
  expect(tprog(events).filter((r) => r.outcome === "skipped")).toHaveLength(0);
  // The constraint kept all its sources through 20 consolidations.
  const all = localRecords(events).filter((r) => r.kind === "workingBrief");
  const firstRefs = refsOfConstraints(readWorkingBrief(all[0]!.brief)),
    lastRefs = refsOfConstraints(readWorkingBrief(all.at(-1)!.brief));
  expect(firstRefs.length).toBeGreaterThan(0);
  expect(firstRefs.every((r) => lastRefs.includes(r))).toBe(true);
}, 60000);

test("a summary that drops a previous constraint's sources is rejected per batch; merging keeps them", async () => {
  const first = await turnProject(turnAudit(6, 15000), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) =>
      withConstraints(
        sources,
        ["Never send mail", "Use latest revision"],
        ["c"],
      ),
    );
  });
  const prev = readWorkingBrief(
    localRecords(first).filter((r) => r.kind === "workingBrief")[0]!.brief,
  );
  const before = refsOfConstraints(prev);
  expect(before.length).toBeGreaterThan(0);
  // (a) drops the constraints entirely; (b) keeps the text but with unrelated sources: both rejected as shape failures.
  for (const [kind, build] of [
    ["dropped", (s: MemorySources) => withConstraints(s, [], ["c"])],
    [
      "rewired",
      (s: MemorySources) =>
        JSON.stringify({
          ...JSON.parse(withConstraints(s, ["Never send mail"], ["c"])),
          evidence: JSON.parse(
            withConstraints(s, ["Never send mail"], ["c"]),
          ).evidence.map((e: { field: string; refs: string[] }) =>
            e.field === "constraints" ? { ...e, refs: [s.turns[0]!.id] } : e,
          ),
        }),
    ],
  ] as const) {
    let calls = 0;
    const out = await turnProject(more(first), async (ctx, saved) => {
      await prepareCompaction(ctx, saved).compact(
        async (_p, _e, _s, sources) => {
          calls++;
          return build(sources);
        },
      );
    });
    expect(calls).toBe(1);
    expect(
      localRecords(out).filter((r) => r.kind === "workingBrief"),
    ).toHaveLength(1);
    const f = localRecords(out).filter((r) => r.kind === "compactionFailure");
    expect(f).toHaveLength(1);
    expect(f[0]!.category).toBe("invalid_shape");
    expect(f[0]!.validation).toBe("invalid_claim_shape");
    void kind;
  }
  // Control: merging the two constraints into one that cites all their sources is accepted.
  const merged = await turnProject(more(first), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) =>
      withConstraints(
        sources,
        ["Never send mail; use the latest revision"],
        ["c"],
        before,
      ),
    );
  });
  expect(
    localRecords(merged).filter((r) => r.kind === "workingBrief"),
  ).toHaveLength(2);
  expect(
    keepsConstraints(
      prev,
      JSON.parse(
        JSON.stringify(
          localRecords(merged).filter((r) => r.kind === "workingBrief")[1]!
            .brief,
        ),
      ),
    ),
  ).toBe(true);
  // A constraint already marked superseded may be dropped.
  const superseded = {
    ...prev,
    evidence: prev.evidence.map((e) =>
      e.field === "constraints" ? { ...e, status: "superseded" as const } : e,
    ),
  };
  expect(
    keepsConstraints(superseded, {
      ...prev,
      constraints: [],
      evidence: prev.evidence.filter((e) => e.field !== "constraints"),
    }),
  ).toBe(true);
  expect(
    keepsConstraints(prev, {
      ...prev,
      constraints: [],
      evidence: prev.evidence.filter((e) => e.field !== "constraints"),
    }),
  ).toBe(false);
});

test("a summary over the target but under the cap still commits: the target is guidance, the cap is enforcement", async () => {
  const out = await turnProject(turnAudit(6, 15000), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) =>
      claimsBrief(sources, claimsOf(11)),
    );
  });
  const b = localRecords(out).filter((r) => r.kind === "workingBrief");
  expect(b).toHaveLength(1);
  const chars = JSON.stringify(b[0]!.brief).length;
  expect(chars).toBeLessThanOrEqual(BRIEF_TARGET_CHARS); // over the target but under the cap commits, and code shrinks it to the target
  expect(
    tprog(out).find((r) => r.outcome === "committed")!.shrunkFromChars,
  ).toBeGreaterThan(BRIEF_TARGET_CHARS);
});

test("the turn summary prompt asks for consolidation to the target and forbids dropping constraints", async () => {
  const { seed } = await import("./fixtures/overlap-history");
  const fixture = runtimeFixture();
  const prompts: string[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readJsonRecord(await req.json());
      const first = String(readJsonRecords(b.messages)[0]?.content);
      if (first.startsWith("Summarize completed conversation")) {
        prompts.push(first);
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { role: "assistant", content: "not json" },
            },
          ],
        });
      }
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "ok" },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Prompt",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: model.url.href,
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
  const chat = await new AgentClient({
    baseUrl: server.url.href,
  }).resumeSession("recovery-acceptance", seed());
  try {
    await chat.promptAndWait("Who owns the handoff?");
    expect(prompts.length).toBeGreaterThan(0);
    for (const p of prompts) {
      expect(p).toContain(
        "Keep the whole brief at or below budget.targetChars (8000)",
      );
      expect(p).toContain("merge and condense older or resolved claims");
      expect(p).toContain("Never drop a constraint or its refs");
    }
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
});

test("a size failure blocks optional summaries on the unchanged brief across restarts; a shape failure does not", async () => {
  // A committed brief first; then a failing synchronous (required) turn; then optional (window) turns on the same brief.
  const base = await turnProject(turnAudit(6, 15000), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) =>
      claimsBrief(sources, claimsOf(2)),
    );
  });
  for (const kind of ["size", "shape"] as const) {
    const failing = async (
      ctx: import("@portal-protocol/core/v1").TurnContext,
      saved: SavedResults,
    ) => {
      await prepareCompaction(ctx, saved).compact(
        async (_p, _e, _s, sources) => {
          if (kind === "size") throw Error("Compaction output limit");
          return JSON.stringify({
            ...JSON.parse(claimsBrief(sources, claimsOf(2))),
            nextActions: [{ text: "object claim" }],
          });
        },
      );
    };
    const failedEvents = await turnProject(more(base), failing);
    const failure = localRecords(failedEvents).filter(
      (r) => r.kind === "compactionFailure",
    );
    expect(failure).toHaveLength(1);
    expect(failure[0]!.category).toBe(
      kind === "size" ? "output_limit" : "invalid_shape",
    );
    if (kind === "shape")
      expect(failure[0]!.validation).toBe("invalid_claim_shape");
    expect(failure[0]!.parentKey).toBeString();
    expect(failure[0]!.parentKey).not.toBe("null");
    let calls = 0;
    const after = await turnProject(failedEvents, async (ctx, saved) => {
      await prepareCompaction(ctx, saved).compact(
        async () => {
          calls++;
          throw Error("probe");
        },
        { skipUnchanged: true },
      );
    });
    if (kind === "size") {
      expect(calls).toBe(0);
      expect(
        tprog(after).some((r) => r.reason === "size_limit_unchanged_brief"),
      ).toBe(true);
    } else expect(calls).toBe(1);
    // Required (synchronous) work of a later accepted turn may still try once.
    let required = 0;
    await turnProject(failedEvents, async (ctx, saved) => {
      await prepareCompaction(ctx, saved).compact(async () => {
        required++;
        throw Error("probe");
      });
    });
    expect(required).toBe(1);
  }
});

test("a failure before any brief exists does not block the next turn", async () => {
  const f = await turnProject(turnAudit(6, 15000), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async () => {
      throw Error("Compaction output limit");
    });
  });
  expect(
    localRecords(f).filter((r) => r.kind === "compactionFailure")[0]!.parentKey,
  ).toBe("null");
  let calls = 0;
  await turnProject(f, async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(
      async () => {
        calls++;
        throw Error("probe");
      },
      { skipUnchanged: true },
    );
  });
  expect(calls).toBe(1);
});

test("failed summaries are capped per accepted turn", async () => {
  let calls = 0;
  const reasons: unknown[] = [];
  const events = await turnProject(turnAudit(6, 15000), async (ctx, saved) => {
    for (let i = 0; i < MAX_TURN_SUMMARY_FAILURES_PER_TURN + 2; i++)
      await prepareCompaction(ctx, saved).compact(async () => {
        calls++;
        throw Error("boom");
      });
  });
  expect(calls).toBe(MAX_TURN_SUMMARY_FAILURES_PER_TURN);
  expect(tprog(events).filter((r) => r.reason === "failure_cap").length).toBe(
    2,
  );
});

test("opportunistic work spends a bounded number of summary pieces per turn and later turns continue the backlog", async () => {
  const seen: number[] = [];
  // 12 ended turns, nine beyond the three recent ones: each needs one piece, so only the budgeted prefix is summarized.
  const first = await turnProject(turnAudit(12, 2000), async (ctx, saved) => {
    const v = await prepareCompaction(ctx, saved).compact(
      async (_p, _e, _s, sources) => {
        seen.push(sources.turns.length);
        return claimsBrief(sources, ["c"]);
      },
      { signal: new AbortController().signal },
    );
    expect(v.covered).toBeLessThanOrEqual(MAX_TURN_SUMMARY_PIECES);
  });
  expect(seen).toEqual([MAX_TURN_SUMMARY_PIECES]);
  const records = localRecords(first).filter((r) => r.kind === "workingBrief");
  expect(records).toHaveLength(1);
  expect(readWireArray(records[0]!.turns).length).toBe(MAX_TURN_SUMMARY_PIECES);
  // A later accepted turn continues with the remaining backlog.
  let more = 0;
  await turnProject(first, async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(
      async (_p, _e, _s, sources) => {
        more = sources.turns.length;
        return claimsBrief(sources, ["c"]);
      },
      { signal: new AbortController().signal },
    );
  });
  expect(more).toBeGreaterThan(0);
});

// ---- Review 3: the synchronous path is never stricter than build 06 ----
test("synchronous path: twenty-two constraints (~9k chars) are bounded by code, and pending turns still make a call and commit", async () => {
  const constraints = Array.from({ length: 22 }, (_, k) =>
    String(k % 10).repeat(345),
  );
  const first = await turnProject(turnAudit(6, 15000), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) =>
      withConstraints(sources, constraints, []),
    );
  });
  const prev = readWorkingBrief(
    localRecords(first).filter((r) => r.kind === "workingBrief")[0]!.brief,
  );
  expect(constraintChars(prev)).toBeLessThan(3500); // was over 8,000: constraints were never shrunk
  let calls = 0;
  const out = await turnProject(more(first), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) => {
      calls++;
      return withConstraints(
        sources,
        [...prev.constraints],
        ["c"],
        refsOfConstraints(prev),
        false,
      );
    });
  });
  expect(calls).toBe(1);
  expect(
    localRecords(out).filter((r) => r.kind === "workingBrief"),
  ).toHaveLength(2);
  expect(tprog(out).filter((r) => r.outcome === "skipped")).toHaveLength(0);
  // Optional (window) work: the same brief no longer counts as full, so the call is made.
  let optionalCalls = 0;
  await turnProject(more(first), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(
      async () => {
        optionalCalls++;
        throw Error("probe");
      },
      { skipUnchanged: true },
    );
  });
  expect(optionalCalls).toBe(1);
});

test("the prompt never asks to cut constraint refs, and a literal, compliant consolidation of a 5-ref constraint commits", async () => {
  const { seed } = await import("./fixtures/overlap-history");
  const fixture = runtimeFixture();
  const prompts: string[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readJsonRecord(await req.json());
      const first = String(readJsonRecords(b.messages)[0]?.content);
      if (first.startsWith("Summarize completed conversation")) {
        prompts.push(first);
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { role: "assistant", content: "not json" },
            },
          ],
        });
      }
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "ok" },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Refs",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        model: {
          completionsUrl: model.url.href,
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
  const chat = await new AgentClient({
    baseUrl: server.url.href,
  }).resumeSession("recovery-acceptance", seed());
  try {
    await chat.promptAndWait("Who owns the handoff?");
    expect(prompts.length).toBeGreaterThan(0);
    for (const p of prompts) {
      expect(p).not.toContain("at most 3 refs");
      expect(p).toContain("constraints keep every ref");
      expect(p).toContain("never truncate refs");
    }
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
  // Over-target previous brief whose constraint cites 5 sources: the compliant reply condenses claims and keeps all 5.
  const first = await turnProject(turnAudit(6, 15000), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) => {
      const refs = sources.refs.slice(0, 5);
      const base = JSON.parse(claimsBrief(sources, claimsOf(10)));
      return JSON.stringify({
        ...base,
        constraints: ["Never send mail"],
        evidence: [
          ...base.evidence,
          { field: "constraints", index: 0, refs, status: "current" },
        ],
      });
    });
  });
  const prev = readWorkingBrief(
    localRecords(first).filter((r) => r.kind === "workingBrief")[0]!.brief,
  );
  expect(refsOfConstraints(prev)).toHaveLength(5); // the 5-ref constraint survives the commit-time shrink
  const out = await turnProject(more(first), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) =>
      withConstraints(
        sources,
        ["Never send mail"],
        claimsOf(4),
        refsOfConstraints(prev),
        false,
      ),
    );
  });
  expect(
    localRecords(out).filter((r) => r.kind === "workingBrief"),
  ).toHaveLength(2); // first (shrunk by code at commit), the turn summary
  expect(
    localRecords(out).filter((r) => r.kind === "compactionFailure"),
  ).toHaveLength(0);
});

test("the synchronous path keeps compacting its whole backlog; only opportunistic work has the piece budget", async () => {
  const seen: number[] = [];
  // 20 ended turns: 18 beyond the three recent ones, more than the opportunistic budget of pieces.
  const out = await turnProject(turnAudit(20, 2000), async (ctx, saved) => {
    const v = await prepareCompaction(ctx, saved).compact(
      async (_p, _e, _s, sources) => {
        seen.push(sources.turns.length);
        return claimsBrief(sources, ["c"]);
      },
    );
    expect(v.covered).toBeGreaterThan(MAX_TURN_SUMMARY_PIECES);
  });
  // The whole backlog is covered, in groups bounded by the expected size of their reply (GROUP_REPLY_CHARS), not one request per turn.
  expect(seen).toEqual([11, 7]);
  expect(
    localRecords(out).filter((r) => r.kind === "workingBrief"),
  ).toHaveLength(2);
});

test("a synchronous request_would_grow is not paid for again until meaningful new work arrives", async () => {
  let calls = 0;
  const grow = async (
    _p: WorkingBrief | null,
    _e: readonly AgentEvent[],
    _s: string,
    sources: MemorySources,
  ) => {
    calls++;
    return claimsBrief(sources, claimsOf(4));
  };
  // Small turns: the brief cannot pay for itself, so the summary is rejected (and recorded).
  const first = await turnProject(turnAudit(6, 400), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(grow);
  });
  expect(calls).toBe(1);
  expect(
    localRecords(first).filter((r) => r.kind === "compactionGrowRejected"),
  ).toHaveLength(1);
  // One more ended turn is not meaningful: no call, a recorded skip.
  const one = await turnProject(more(first, 1, 400), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(grow);
  });
  expect(calls).toBe(1);
  expect(
    tprog(one).some((r) => r.reason === "request_would_grow_unchanged"),
  ).toBe(true);
  // Three more ended turns are meaningful: the call is made again.
  await turnProject(more(first, 3, 400), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(grow);
  });
  expect(calls).toBe(2);
});

// ---- Completed-turn summaries as deltas (pilot-2: a full re-emission hit the output limit) ----
/** Real loop over many chat turns with a fake memory model; `memoryReply(n,input)` answers each summary request. */
async function chatTurns(
  turns: number,
  memoryReply: (n: number, input: any) => string,
  model_bulk = 6000,
) {
  const fixture = runtimeFixture();
  let memory = 0;
  const requests: any[] = [];
  const consolidations: any[] = [];
  const replies: string[] = [];
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const b = readJsonRecord(await req.json());
      const m = readJsonRecords(b.messages);
      if (
        String(m[0]?.content).startsWith("Summarize completed conversation")
      ) {
        const input = JSON.parse(String(m[1]?.content));
        // A consolidate-only request (brief over the target) is answered here and kept out of `requests`: these tests count summary requests.
        if (input.budget?.mode === "consolidate") {
          consolidations.push(input);
          return Response.json({
            choices: [
              {
                finish_reason: "stop",
                message: {
                  role: "assistant",
                  content: shrunkBrief(input.previous),
                },
              },
            ],
          });
        }
        memory++;
        requests.push(input);
        const r = memoryReply(memory, input);
        replies.push(r);
        return Response.json({
          choices: [
            {
              finish_reason: "stop",
              message: { role: "assistant", content: r },
            },
          ],
        });
      }
      return Response.json({
        choices: [
          {
            finish_reason: "stop",
            message: { role: "assistant", content: "Noted." },
          },
        ],
      });
    },
  });
  const agent = createAgentServer({
    name: "Turns",
    runTurn: (ctx) =>
      runTurn(ctx, {
        runtime: fixture.runtime,
        workerPath: fileURLToPath(new URL("../src/child.ts", import.meta.url)),
        model: {
          completionsUrl: `http://127.0.0.1:${model.port}`,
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
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).createSession();
  try {
    for (let i = 0; i < turns; i++)
      await chat.promptAndWait(
        `Turn ${i}: ${"detail ".repeat(model_bulk / 7)}`,
      );
    return {
      log: structuredClone(chat.log),
      requests,
      replies,
      consolidations,
    };
  } finally {
    await chat.close();
    server.stop(true);
    model.stop(true);
    fixture.server.stop(true);
  }
}
const firstBrief = (input: any, constraints = ["Never send mail"]) =>
  JSON.stringify({
    objective: "Finish report",
    constraints,
    decisions: [],
    openIssues: [],
    nextActions: ["start"],
    evidence: [
      {
        field: "objective",
        index: 0,
        refs: [input.sources.turns[0].id],
        status: "current",
      },
      ...constraints.map((_, index) => ({
        field: "constraints",
        index,
        refs: [input.sources.turns[0].id],
        status: "current",
      })),
      {
        field: "nextActions",
        index: 0,
        refs: [input.sources.turns[0].id],
        status: "current",
      },
    ],
    archives: input.sources.turns.map((t: { id: string }) => ({
      id: t.id,
      label: "t",
      terms: [],
    })),
  });
/** Delta that adds one claim and supersedes the oldest live one (consolidation by code, not by re-emission). */
const deltaReply = (input: any, n: number) => {
  const live = readJsonTexts(input.parent.nextActions).findIndex(
    (c) => !c.startsWith("[superseded]"),
  );
  return JSON.stringify({
    delta: true,
    nextActions: [`claim ${n} ` + "c".repeat(900)],
    supersede:
      live >= 0
        ? [
            {
              field: "nextActions",
              index: live,
              by: { field: "nextActions", index: 0 },
            },
          ]
        : [],
    evidence: [
      {
        field: "nextActions",
        index: 0,
        refs: [input.sources.turns[0].id],
        status: "current",
      },
    ],
    archives: input.sources.turns.map((t: { id: string }) => ({
      id: t.id,
      label: "t",
      terms: [],
    })),
  });
};

test("twenty consecutive completed-turn summaries as deltas stay under the cap; constraints and refs survive every merge", async () => {
  const r = await chatTurns(70, (n, input) =>
    input.budget?.mode === "delta" ? deltaReply(input, n) : firstBrief(input),
  );
  const briefs = localRecords(r.log).filter((x) => x.kind === "workingBrief");
  expect(briefs.length).toBeGreaterThanOrEqual(20);
  // Only the first summary is a full brief; every later request is delta mode with a plain-string parent and aliased ids.
  const modes = r.requests.map((q) => q.budget?.mode ?? "full");
  expect(modes[0]).toBe("full");
  expect(modes.slice(1).every((m) => m === "delta")).toBe(true);
  for (const q of r.requests.slice(1)) {
    expect("previous" in q).toBe(false);
    expect(readWireArray(q.parent.nextActions).every((x) => isString(x))).toBe(
      true,
    );
    expect(
      q.sources.turns.every((t: { id: string }) => /^@\d+$/.test(t.id)),
    ).toBe(true);
  }
  // No reply larger than a delta, and no brief over the validation cap or entry limit.
  expect(
    Math.max(...r.replies.slice(1).map((x) => x.length)),
  ).toBeLessThanOrEqual(DELTA_MAX_CHARS);
  for (const b of briefs) {
    const brief = readWorkingBrief(b.brief);
    expect(JSON.stringify(brief).length).toBeLessThanOrEqual(BRIEF_MAX_CHARS);
    expect(brief.nextActions.length).toBeLessThanOrEqual(30);
  }
  expect(
    localRecords(r.log).filter((x) => x.kind === "compactionFailure"),
  ).toHaveLength(0);
  // The constraint and its sources are untouched through all merges.
  const f = readWorkingBrief(briefs[0]!.brief),
    l = readWorkingBrief(briefs.at(-1)!.brief);
  expect(l.constraints).toEqual(f.constraints);
  expect(refsOfConstraints(l)).toEqual(refsOfConstraints(f));
}, 120000);

test("a non-delta reply on a parented completed-turn summary falls back to ONE full re-emission, still validated", async () => {
  // Delta requests get a full brief that drops a constraint; the single full fallback does the same: rejected by the constraint check, brief unchanged.
  const r = await chatTurns(12, (n, input) =>
    input.budget?.mode === "delta"
      ? firstBrief(input, ["Never send mail", "Changed constraint"])
      : firstBrief(input, ["Changed constraint only"]),
  );
  const rec = localRecords(r.log);
  expect(rec.filter((x) => x.kind === "workingBrief")).toHaveLength(1);
  const modes = r.requests.map((q) => q.budget?.mode ?? "full");
  expect(modes.slice(1).filter((m) => m === "full").length).toBeGreaterThan(0);
  // One fallback per accepted turn: every delta request that failed is followed by at most one full request.
  for (let i = 1; i < modes.length; i++)
    if (
      modes[i] === "full" &&
      r.requests[i].previous &&
      !r.requests[i - 1].previous === false
    )
      expect(modes[i - 1]).toBe("full");
  for (const start of fallbackStarts(r.requests))
    expect(r.requests[start - 1].budget?.mode).toBe("delta");
  expect(r.requests.filter((q) => q.previous).length).toBeGreaterThan(0);
  const failures = rec.filter((x) => x.kind === "compactionFailure");
  expect(failures.length).toBeGreaterThan(0);
  expect(failures[0]!.category).toBe("invalid_shape");
  expect(JSON.stringify(r.log)).toContain("Turn 0: detail");
  // A compliant full reply to the fallback commits and keeps the constraint's sources.
  const ok = await chatTurns(12, (n, input) =>
    input.budget?.mode === "delta"
      ? firstBrief(input, ["x"])
      : input.previous
        ? JSON.stringify({
            ...input.previous,
            archives: input.sources.turns.map((t: { id: string }) => ({
              id: t.id,
              label: "t",
              terms: [],
            })),
            evidence: [
              ...input.previous.evidence,
              {
                field: "objective",
                index: 0,
                refs: [input.sources.turns[0].id],
                status: "current",
              },
            ]
              .filter(
                (e: { field: string }, i: number, all: { field: string }[]) =>
                  e.field !== "objective" ||
                  all.findIndex((x) => x.field === "objective") === i ||
                  i === all.length - 1,
              )
              .filter(
                (e: any, i: number, all: any[]) =>
                  !(
                    e.field === "objective" &&
                    all.findLastIndex((x) => x.field === "objective") !== i
                  ),
              ),
          })
        : firstBrief(input),
  );
  const briefs = localRecords(ok.log).filter((x) => x.kind === "workingBrief");
  expect(briefs.length).toBeGreaterThanOrEqual(2);
  expect(refsOfConstraints(readWorkingBrief(briefs.at(-1)!.brief))).toEqual(
    refsOfConstraints(readWorkingBrief(briefs[0]!.brief)),
  );
});

test("synchronous path: a 22-constraint brief plus pending turns still makes a delta call and commits", async () => {
  const constraints = Array.from({ length: 22 }, (_, k) =>
    String(k % 10).repeat(345),
  );
  const r = await chatTurns(14, (n, input) =>
    input.budget?.mode === "delta"
      ? deltaReply({ ...input, parent: { nextActions: [] } }, n)
      : firstBrief(input, constraints),
  );
  const briefs = localRecords(r.log).filter((x) => x.kind === "workingBrief");
  expect(constraintChars(readWorkingBrief(briefs[0]!.brief))).toBeLessThan(
    3500,
  ); // was over 8,500
  expect(briefs.length).toBeGreaterThanOrEqual(2);
  expect(
    readWorkingBrief(briefs.at(-1)!.brief).constraints.some((c) =>
      c.startsWith("ARCHIVE constraints"),
    ),
  ).toBe(true);
  // Never `brief_full`: the call is made. Once the same parent has failed in two turns (this brief plus a delta exceeds the cap), further turns skip it.
  expect(
    tprog(r.log)
      .filter((x) => x.outcome === "skipped" && x.phase !== "consolidate")
      .every((x) => x.reason === "failed_parent_repeated"),
  ).toBe(true);
  expect(r.consolidations).toHaveLength(0); // the constraints alone are over the target: nothing to shrink
}, 60000);

// ---- Review 4: size-driven consolidation, larger turn deltas, one full fallback ----
test("above the target, the oldest superseded stubs are dropped; constraints and live claims are never dropped", () => {
  const live = Array.from({ length: 8 }, (_, k) => String(k).repeat(900));
  const stubs = Array.from({ length: 4 }, (_, k) => `[superseded] old ${k}`);
  const nextActions = [...stubs, ...live];
  const evidence = [
    {
      field: "objective",
      index: 0,
      refs: ["id-a"],
      status: "current" as const,
    },
    {
      field: "constraints",
      index: 0,
      refs: ["id-c"],
      status: "superseded" as const,
    },
    ...nextActions.map((_, index) => ({
      field: "nextActions",
      index,
      refs: ["id-b"],
      status: index < 4 ? ("superseded" as const) : ("current" as const),
    })),
  ];
  const big = brief({
    constraints: ["C0"],
    decisions: [],
    nextActions,
    evidence,
  });
  const out = mergeDelta(
    big,
    {
      delta: true,
      nextActions: ["new"],
      evidence: [
        { field: "nextActions", index: 0, refs: ["id-a"], status: "current" },
      ],
      archives: [],
    },
    table,
  );
  expect(out.nextActions.some((a) => a.startsWith("[superseded]"))).toBe(false);
  expect(out.nextActions).toEqual([...live, "new"]);
  expect(out.constraints).toEqual(["C0"]);
  expect(refsOf(out, "constraints", 0)).toEqual(["id-c"]);
  expect(out.evidence.filter((e) => e.field === "nextActions")).toHaveLength(9);
  // Small briefs keep their stubs (nothing to gain).
  expect(
    mergeDelta(
      brief({
        nextActions: ["[superseded] x", "n"],
        evidence: [
          ...brief().evidence.filter((e) => e.field !== "nextActions"),
          {
            field: "nextActions",
            index: 0,
            refs: ["id-b"],
            status: "superseded",
          },
          { field: "nextActions", index: 1, refs: ["id-b"], status: "current" },
        ],
      }),
      {
        delta: true,
        nextActions: ["m"],
        evidence: [
          { field: "nextActions", index: 0, refs: ["id-a"], status: "current" },
        ],
        archives: [],
      },
      table,
    ).nextActions,
  ).toContain("[superseded] x");
});

test("forty-plus turn summaries with three refs per claim keep committing without needing the full fallback", async () => {
  const reply = (n: number, input: any) => {
    if (input.budget?.mode !== "delta") return firstBrief(input);
    const refs = input.sources.turns
      .slice(0, 3)
      .map((t: { id: string }) => t.id);
    const live = readJsonTexts(input.parent.nextActions).findIndex(
      (c) => !c.startsWith("[superseded]"),
    );
    const liveCount = readJsonTexts(input.parent.nextActions).filter(
      (c) => !c.startsWith("[superseded]"),
    ).length;
    return JSON.stringify({
      delta: true,
      nextActions: [`claim ${n} ` + "c".repeat(850)],
      supersede:
        liveCount >= 8
          ? [
              {
                field: "nextActions",
                index: live,
                by: { field: "nextActions", index: 0 },
              },
            ]
          : [],
      evidence: [{ field: "nextActions", index: 0, refs, status: "current" }],
      archives: input.sources.turns.map((t: { id: string }) => ({
        id: t.id,
        label: "t",
        terms: [],
      })),
    });
  };
  const r = await chatTurns(135, reply);
  const briefs = localRecords(r.log).filter((x) => x.kind === "workingBrief");
  expect(briefs.length).toBeGreaterThanOrEqual(40);
  expect(
    localRecords(r.log).filter((x) => x.kind === "compactionFailure"),
  ).toHaveLength(0);
  expect(
    r.requests
      .map((q) => q.budget?.mode ?? "full")
      .slice(1)
      .every((m) => m === "delta"),
  ).toBe(true);
  for (const b of briefs)
    expect(JSON.stringify(b.brief).length).toBeLessThanOrEqual(BRIEF_MAX_CHARS);
  expect(JSON.stringify(briefs.at(-1)!.brief).length).toBeLessThanOrEqual(
    BRIEF_TARGET_CHARS + 2500,
  );
}, 180000);

test("a delta whose merge would exceed the cap is bounded by code first and commits, with no full re-emission (was: one full re-emission per turn)", async () => {
  let fulls = 0;
  const r = await chatTurns(12, (n, input) => {
    if (input.budget?.mode !== "delta") {
      if (input.previous) {
        fulls++;
        return JSON.stringify({
          ...input.previous,
          nextActions: ["condensed"],
          evidence: input.previous.evidence
            .filter((e: { field: string }) => e.field !== "nextActions")
            .concat([
              {
                field: "nextActions",
                index: 0,
                refs: [input.sources.turns[0].id],
                status: "current",
              },
            ]),
          archives: input.sources.turns.map((t: { id: string }) => ({
            id: t.id,
            label: "t",
            terms: [],
          })),
        });
      }
      const big = Array.from({ length: 3 }, (_, k) => String(k).repeat(900));
      const base = JSON.parse(firstBrief(input));
      return JSON.stringify({
        ...base,
        nextActions: big,
        evidence: [
          ...base.evidence.filter(
            (e: { field: string }) => e.field !== "nextActions",
          ),
          ...big.map((_, index) => ({
            field: "nextActions",
            index,
            refs: [input.sources.turns[0].id],
            status: "current",
          })),
        ],
      });
    }
    // 10 claims of 900 chars (~10k) onto a ~3.5k brief: valid as a delta, but the merged brief exceeds the 12,000 cap.
    const claims = Array.from({ length: 10 }, (_, k) => String(k).repeat(900));
    return JSON.stringify({
      delta: true,
      nextActions: claims,
      evidence: claims.map((_, index) => ({
        field: "nextActions",
        index,
        refs: [input.sources.turns[0].id],
        status: "current",
      })),
      archives: input.sources.turns.map((t: { id: string }) => ({
        id: t.id,
        label: "t",
        terms: [],
      })),
    });
  });
  expect(fulls).toBe(0);
  expect(fallbackStarts(r.requests)).toHaveLength(0);
  const briefs = localRecords(r.log).filter((x) => x.kind === "workingBrief");
  expect(briefs.length).toBeGreaterThanOrEqual(2);
  expect(
    localRecords(r.log).filter((x) => x.kind === "compactionFailure"),
  ).toHaveLength(0);
  const second = readWorkingBrief(briefs[1]!.brief);
  expect(JSON.stringify(second).length).toBeLessThanOrEqual(MAX_CHARS);
  expect(
    second.nextActions.some((a) => a.startsWith("ARCHIVE nextActions")),
  ).toBe(true); // the oldest claims moved to the archive, none clipped
  expect(second.constraints).toEqual(
    readWorkingBrief(briefs[0]!.brief).constraints,
  );
  expect(refsOfConstraints(second)).toEqual(
    refsOfConstraints(readWorkingBrief(briefs[0]!.brief)),
  );
});

test("turn summaries may carry a delta larger than the segment cap", async () => {
  const maxSeen: number[] = [];
  const r = await chatTurns(12, (n, input) => {
    if (input.budget?.mode !== "delta") return firstBrief(input);
    maxSeen.push(input.budget.maxDeltaChars);
    const claims = Array.from({ length: 7 }, (_, k) => String(k).repeat(900)); // ~7k chars: above 5,000, under 10,800
    return JSON.stringify({
      delta: true,
      nextActions: claims,
      evidence: claims.map((_, index) => ({
        field: "nextActions",
        index,
        refs: [input.sources.turns[0].id],
        status: "current",
      })),
      archives: input.sources.turns.map((t: { id: string }) => ({
        id: t.id,
        label: "t",
        terms: [],
      })),
    });
  });
  expect(maxSeen.every((n) => n === TURN_BRIEF_OUTPUT_CHARS)).toBe(true);
  expect(
    localRecords(r.log).filter((x) => x.kind === "workingBrief").length,
  ).toBeGreaterThanOrEqual(2);
});

// ---- Consolidation of an almost-full brief, and the cross-turn stop on a parent that keeps failing ----
// Regression (hosted chat, Dec 3, 2026): the brief grew ~1.1k chars per group to 11.7k (target 8,000, cap 12,000), was never shrunk, and 8
// turns in a row made 2 failing memory requests each on the same parent (20-41 s of user wait per turn). Real SavedResults, real
// Portal events and the real chain of workingBrief records; deterministic summarizer fakes only (no model).
// Matrix: consolidation commits first and the turn summary builds on it; a failing parent is retried in 2 turns and then not again until
// 3 more pending turns or 16k more pending chars; consolidation has its own once-per-turn / 2-turns bound; a consolidation record restores.
import {
  BRIEF_MAX_CHARS as MAX_CHARS,
  PARENT_FAILED_REPEATEDLY,
  type Summarize,
} from "../src/turn-memory";

/** A brief of ~11.7k chars: a valid commit (under the 12,000 cap) that is far over the 8,000 target. */
const elevenKBrief = (sources: MemorySources) =>
  claimsBrief(sources, claimsOf(12, 870));
const fullBrief = async (
  events: AgentEvent[],
  make: (sources: MemorySources) => string,
) =>
  turnProject(events, async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) =>
      make(sources),
    );
  });
const lastBrief = (events: AgentEvent[]) =>
  readWorkingBrief(
    localRecords(events)
      .filter((r) => r.kind === "workingBrief")
      .at(-1)!.brief,
  );
/** A chat from before the code shrink existed (the hosted chat's briefs sat at 11.7k): the newest workingBrief record is replaced by a bigger brief of the same claims. */
const legacyBig = (events: AgentEvent[], len = 870) => {
  const rec = events
    .flatMap((e) =>
      e.payload.type === "toolCall" &&
      readOptionalJsonRecord(e.payload.output?.qLocal)?.kind === "workingBrief"
        ? [readJsonRecord(e.payload.output?.qLocal)]
        : [],
    )
    .at(-1)!;
  const previous = readWorkingBrief(rec.brief);
  const refs = previous.evidence.find(
    (e: any) => e.field === "objective",
  )!.refs;
  const claims = claimsOf(12, len);
  rec.brief = {
    ...previous,
    nextActions: claims,
    evidence: [
      { field: "objective", index: 0, refs, status: "current" },
      ...claims.map((_, index) => ({
        field: "nextActions",
        index,
        refs,
        status: "current",
      })),
    ],
  };
  return events;
};

test("every committed summary is shrunk by code to the target, with no extra request", async () => {
  let calls = 0;
  const out = await turnProject(turnAudit(6, 15000), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) => {
      calls++;
      return elevenKBrief(sources);
    });
  });
  expect(calls).toBe(1);
  const brief = lastBrief(out);
  expect(JSON.stringify(brief).length).toBeLessThanOrEqual(BRIEF_TARGET_CHARS);
  expect(brief.nextActions.length).toBeLessThan(12);
  expect(
    tprog(out).find((r) => r.outcome === "committed")!.shrunkFromChars,
  ).toBeGreaterThan(11000);
});

test("a brief over the target from an older chat is shrunk by one record with no memory request, then the turn summary commits on top of it", async () => {
  const base = legacyBig(
    await fullBrief(turnAudit(6, 15000), (s) => claimsBrief(s, ["x"])),
  );
  const baseChars = JSON.stringify(lastBrief(base)).length;
  expect(baseChars).toBeGreaterThan(11000);
  expect(baseChars).toBeLessThanOrEqual(MAX_CHARS);
  const seen: number[] = [];
  const out = await turnProject(more(base), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (p, _e, _s, sources) => {
      seen.push(JSON.stringify(p).length);
      return claimsBrief(sources, ["new claim"]);
    });
  });
  expect(seen).toHaveLength(1);
  expect(seen[0]!).toBeLessThanOrEqual(BRIEF_TARGET_CHARS); // the summarizer already sees the shrunk brief
  const records = localRecords(out).filter((r) => r.kind === "workingBrief");
  expect(records).toHaveLength(3);
  expect(records[1]!.turns).toEqual([]);
  expect(records[1]!.consolidates).toBe(true);
  expect(JSON.stringify(records[1]!.brief).length).toBeLessThanOrEqual(
    BRIEF_TARGET_CHARS,
  );
  expect(records[2]!.turns).not.toEqual([]);
  expect(
    localRecords(out).filter((r) => r.kind === "compactionFailure"),
  ).toHaveLength(0);
  expect(
    tprog(out)
      .filter((r) => r.phase === "consolidate")
      .map((r) => r.outcome),
  ).toEqual(["committed"]);
});

test("a constraints-heavy brief is bounded by code: the oldest constraints move to an archive chunk, no request", async () => {
  // Was: "not shrunk, skipped with constraints_exceed_target". Constraints are now bounded like every other claim (src/brief-archive.ts).
  const constraints = Array.from({ length: 10 }, (_, k) =>
    String(k).repeat(900),
  );
  const base = await fullBrief(turnAudit(6, 15000), (s) =>
    withConstraints(s, constraints, []),
  );
  const first = lastBrief(base);
  expect(constraintChars(first)).toBeLessThan(3500);
  expect(
    first.constraints.some((c) => c.startsWith("ARCHIVE constraints")),
  ).toBe(true);
  let calls = 0;
  const out = await turnProject(more(base), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async (_p, _e, _s, sources) => {
      calls++;
      return withConstraints(
        sources,
        [...lastBrief(base).constraints],
        ["c"],
        refsOfConstraints(lastBrief(base)),
        false,
      );
    });
  });
  expect(
    tprog(out).filter((r) => r.reason === "constraints_exceed_target"),
  ).toHaveLength(0);
  expect(calls).toBe(1);
});

test("after failures in two different turns on one parent brief no memory request is made until meaningful new work arrives", async () => {
  // A small brief (under the target): only the new-turn summaries are in play.
  const base = await fullBrief(turnAudit(6, 15000), (s) =>
    claimsBrief(s, claimsOf(5)),
  );
  let calls = 0;
  const fail = async () => {
    calls++;
    throw Error("Invalid memory evidence reference");
  };
  const run = (events: AgentEvent[]) =>
    turnProject(events, async (ctx, saved) => {
      await prepareCompaction(ctx, saved).compact(fail);
    });
  const a = await run(more(base));
  expect(calls).toBe(1);
  const b = await run(more(a));
  expect(calls).toBe(2);
  // Same parent, two failed turns, one new turn since: skipped with the fixed reason, zero requests.
  const c = await run(more(b, 0));
  expect(calls).toBe(2);
  expect(
    tprog(c).filter(
      (r) => r.outcome === "skipped" && r.reason === PARENT_FAILED_REPEATEDLY,
    ),
  ).toHaveLength(1);
  // Another turn that adds little: still skipped.
  const c2 = await run(more(c, 0));
  expect(calls).toBe(2);
  // Three more pending turns than at the last failure (the existing rule) re-arm one attempt.
  await run(more(c2, 3));
  expect(calls).toBe(3);
  // Failures records carry only fixed strings and counts.
  for (const f of localRecords(c).filter((r) => r.kind === "compactionFailure"))
    expect(Object.keys(f).sort()).toEqual([
      "category",
      "kind",
      "parentKey",
      "pendingChars",
      "pendingTurns",
      "turnId",
      "turns",
      "validation",
    ]);
});

test("16k more pending chars also re-arm a parent that failed in two turns", async () => {
  const base = await fullBrief(turnAudit(6, 15000), (s) =>
    claimsBrief(s, claimsOf(5)),
  );
  let calls = 0;
  const fail = async () => {
    calls++;
    throw Error("Invalid memory evidence reference");
  };
  const run = (events: AgentEvent[]) =>
    turnProject(events, async (ctx, saved) => {
      await prepareCompaction(ctx, saved).compact(fail);
    });
  const a = await run(more(base));
  const b = await run(more(a));
  expect(calls).toBe(2);
  const c = await run(more(b, 0));
  expect(calls).toBe(2);
  // One new turn of 17k chars: fewer than 3 new turns, but over 16k more pending chars than at the last failure.
  await run(more(c, 1, 17000));
  expect(calls).toBe(3);
});

test("a shrink record is restored after a restart: the chain continues from the shrunk brief", async () => {
  const base = legacyBig(
    await fullBrief(turnAudit(6, 15000), (s) => claimsBrief(s, ["x"])),
  );
  // Turn 1 shrinks and then fails its turn summary, so the shrunk brief is the newest record.
  const withShrink = await turnProject(more(base), async (ctx, saved) => {
    await prepareCompaction(ctx, saved).compact(async () => {
      throw Error("Invalid memory evidence reference");
    });
  });
  expect(JSON.stringify(lastBrief(withShrink)).length).toBeLessThanOrEqual(
    BRIEF_TARGET_CHARS,
  );
  expect(
    localRecords(withShrink)
      .filter((r) => r.kind === "workingBrief")
      .at(-1)!.consolidates,
  ).toBe(true);
  // Turn 2 (a fresh process rebuilding from the records): the previous brief it sees is the shrunk one, nothing is shrunk again.
  const seen: number[] = [];
  let viewChars = 0;
  const after = await turnProject(withShrink, async (ctx, saved) => {
    const plan = prepareCompaction(ctx, saved);
    viewChars = JSON.stringify(plan.view.brief).length;
    await plan.compact(async (p, _e, _s, sources) => {
      seen.push(JSON.stringify(p).length);
      return claimsBrief(sources, ["next"]);
    });
  });
  expect(viewChars).toBeLessThanOrEqual(BRIEF_TARGET_CHARS);
  expect(seen.every((n) => n <= BRIEF_TARGET_CHARS)).toBe(true);
  expect(
    localRecords(after)
      .filter((r) => r.kind === "workingBrief")
      .filter((r) => r.consolidates === true),
  ).toHaveLength(1);
  let viewAfter = 0;
  await turnProject(after, async (ctx, saved) => {
    viewAfter = JSON.stringify(prepareCompaction(ctx, saved).view.brief).length;
  });
  expect(viewAfter).toBeLessThanOrEqual(BRIEF_TARGET_CHARS);
});
