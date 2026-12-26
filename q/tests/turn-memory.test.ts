// Completed-turn notes are derived, originals authoritative. Real Portal events/context; deterministic summary fake.
// Accept restart hydration and retrieval beyond 128 entries; reject invalid notes, broken chains and mutable evidence.

import { expect, test } from "bun:test";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
} from "@portal-protocol/core/v1";
import {
  callKey,
  operationReceipts,
  uncertainCalls,
  uncertainOperations,
} from "../src/recovery.ts";
import { isObjectValue } from "../src/runtime-value.ts";
import { SavedResults } from "../src/saved-results.ts";
import {
  compactTurns,
  indexTurns,
  type MemorySources,
  parseBrief,
  prepareCompaction,
  summarizePieces,
  validateBrief,
} from "../src/turn-memory.ts";
import {
  readAgentEvent,
  readJsonRecord,
  readOptionalJsonRecord,
} from "./wire-fixture.ts";

const notes = {
  objective: "Finish report",
  constraints: ["Never send mail"],
  decisions: ["Use latest revision"],
  openIssues: ["Verify incomplete search"],
  nextActions: ["Retrieve omitted detail from turn:t0"],
};
function audit(): AgentEvent[] {
  const events: AgentEvent[] = [];
  function add(payload: AgentEvent["payload"], user = false) {
    events.push(
      (() => {
        const event = { sessionId: "test", sequence: events.length + 1 };
        if (user)
          Object.assign(event, { commandId: `prompt-${events.length}` });
        const eventWithDetails = Object.assign(event, {
          sender: { kind: user ? "user" : "agent" },
          payload,
        });
        return eventWithDetails;
      })(),
    );
  }
  for (let i = 0; i < 6; i++) {
    add(
      {
        type: "echoCommand",
        command: {
          type: "prompt",
          turnId: `t${i}`,
          content: [{ type: "text", text: `Exact user prompt ${i}` }],
        },
      },
      true,
    );
    add({
      type: "toolCall",
      turnId: `t${i}`,
      toolCallId: `c${i}`,
      toolName: "write",
      status: "inProgress",
      input: { value: i },
    });
    add({
      type: "toolCall",
      turnId: `t${i}`,
      toolCallId: `r${i}`,
      toolName: "read",
      status: "completed",
      output: {
        runtimeOutcome: { text: `Detail omitted from notes: orchid-${i}` },
      },
    });
    add({
      type: "turnEnd",
      turnId: `t${i}`,
      stopReason: i === 0 ? "error" : "endTurn",
    });
  }
  return events;
}
/** Exercise actual TurnContext and persist generated checkpoint events through Portal hydration. */
async function project(
  events: AgentEvent[],
  fail = false,
  summary?: () => Promise<string>,
) {
  let output: Awaited<ReturnType<typeof compactTurns>> | undefined;
  let calls = 0;
  const agent = createAgentServer({
    name: "Memory test",
    runTurn: async (ctx) => {
      output = await compactTurns(
        ctx,
        new SavedResults(ctx.history),
        async (_previous, _events, _source, sources) => {
          calls++;
          return summary
            ? await summary()
            : fail
              ? "not json"
              : JSON.stringify(linked(sources));
        },
      );
      ctx.message().text("ok");
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const client = new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  });
  const chat = await client.resumeSession("test", events);
  try {
    await chat.promptAndWait("Newest exact prompt");
    return { output: output!, events: structuredClone(chat.log), calls };
  } finally {
    await chat.close();
    server.stop(true);
  }
}
test("compaction preserves recent prompts and retrieves omitted details after rehydration", async () => {
  const raw = audit(),
    original = JSON.stringify(raw);
  const first = await project(raw);
  expect(first.calls).toBe(1);
  expect(first.output.covered).toBe(4);
  expect(JSON.stringify(first.output.events)).not.toContain(
    "Exact user prompt 0",
  );
  expect(JSON.stringify(first.output.events)).toContain("Exact user prompt 4");
  expect(JSON.stringify(first.output.events)).toContain("Exact user prompt 5");
  expect(JSON.stringify(first.output.events)).toContain("Newest exact prompt");
  expect(first.output.brief?.objective).toBe(notes.objective);
  expect(JSON.stringify(raw)).toBe(original);
  const next = await project(JSON.parse(JSON.stringify(first.events)));
  expect(next.calls).toBe(0);
  expect(next.output.covered).toBe(4);
  expect(next.output.brief).toEqual(first.output.brief);
  expect(JSON.stringify(next.output.events)).not.toContain("workingBrief");
  const saved = new SavedResults(next.events);
  const { indexTurns } = await import("../src/turn-memory.ts");
  indexTurns(next.events, saved);
  expect(
    saved.call("search", { id: "turn:t0", query: "orchid-0" }).text,
  ).toContain("orchid-0");
  expect(uncertainCalls(next.events).has(callKey("write", { value: 0 }))).toBe(
    true,
  );
});
test("failed summary and invalid checkpoint chain retain originals", async () => {
  const failed = await project(audit(), true);
  expect(failed.output.covered).toBe(0);
  expect(JSON.stringify(failed.output.events)).toContain("orchid-0");
  const first = await project(audit());
  const damaged = structuredClone(first.events);
  const record = damaged.find(
    (e) => e.payload.type === "toolCall" && e.payload.output?.qLocal,
  )?.payload;
  if (record?.type !== "toolCall") throw Error("Missing checkpoint");
  record.output!.qLocal = {
    ...readJsonRecord(record.output!.qLocal),
    turns: [{ id: "t0", digest: "corrupt" }],
  };
  const restarted = await project(damaged, true);
  expect(restarted.output.covered).toBe(0);
  expect(JSON.stringify(restarted.output.events)).toContain("orchid-0");
});
test("durable index retains evidence beyond new-result quotas without changing retrieval bounds", () => {
  const saved = new SavedResults([]);
  for (let i = 0; i < 150; i++)
    saved.index(`r${i}`, `Evidence ${i}`, () =>
      JSON.stringify({
        fact: `orchid-${i}`,
        partial: true,
        nextCursor: "page2",
      }),
    );
  expect(saved.call("select", { id: "r149", path: ["fact"] }).value).toBe(
    "orchid-149",
  );
  expect(saved.call("select", { id: "r149", path: [] }).value).toEqual({
    fact: "orchid-149",
    partial: true,
    nextCursor: "page2",
  });
  expect(saved.add("new", "New result", "data").available).toBe(true);
  expect(() => saved.call("read", { id: "r149", length: 4001 })).toThrow(
    "1 to 4000",
  );
  let value = "first";
  saved.index("mutable", "Integrity", () => value);
  value = "changed";
  expect(() => saved.text("mutable")).toThrow("changed in memory");
});

test("oversized original turns use bounded fragments and reject incomplete coverage", async () => {
  const input = "x".repeat(130000) + "important-tail";
  const pieces: string[] = [];
  await summarizePieces(
    null,
    input,
    async (previous, fragment, part, parts) => {
      pieces.push(fragment);
      expect(fragment.length).toBeLessThanOrEqual(24000);
      expect(part).toBeLessThanOrEqual(parts);
      return JSON.stringify(notes);
    },
  );
  expect(pieces.join("")).toBe(JSON.stringify(input));
  let calls = 0;
  await expect(
    summarizePieces(null, input, async () => {
      if (++calls === 2) throw Error("interrupted");
      return JSON.stringify(notes);
    }),
  ).rejects.toThrow("interrupted");
  expect(calls).toBe(2);
});

test("receipt index excludes generated notes and retains original uncertain-call identity after hydration", async () => {
  const original = audit();
  const first = await project(original);
  const receipts = operationReceipts(JSON.parse(JSON.stringify(first.events)));
  expect(receipts).toEqual(operationReceipts(original));
  expect(JSON.stringify(receipts)).not.toContain("workingBrief");
  expect(uncertainOperations(first.events)).toContainEqual({
    id: "c0",
    name: "write",
    key: callKey("write", { value: 0 }),
  });
  expect(uncertainOperations(first.events)).toHaveLength(6);
});

test("interrupted fragment processing never persists a partially covered turn", async () => {
  let fragments = 0;
  const result = await project(audit(), false, () =>
    summarizePieces(null, "x".repeat(50000), async () => {
      if (++fragments === 2) throw Error("interrupted");
      return JSON.stringify(notes);
    }),
  );
  expect(fragments).toBe(2);
  expect(result.output.covered).toBe(0);
  expect(JSON.stringify(result.output.events)).toContain("orchid-0");
  expect(
    result.events.some(
      (e) =>
        e.payload.type === "toolCall" &&
        readOptionalJsonRecord(e.payload.output?.qLocal)?.kind ===
          "workingBrief",
    ),
  ).toBe(false);
});

/** A structured fake retaining citations while intentionally omitting original detail. */
function linked(sources: MemorySources) {
  return {
    ...notes,
    evidence: Object.entries(notes).flatMap(([field, value]) =>
      (Array.isArray(value) ? value : [value]).map((_, index) => ({
        field,
        index,
        refs: [sources.turns[0]!.id],
        status: "current",
      })),
    ),
    archives: sources.turns.map((t) => ({
      id: t.id,
      label: "Report planning " + t.order,
      terms: ["handoff"],
    })),
  };
}
test("invalid evidence or missing archive coverage never replaces valid memory", async () => {
  const sources = {
    turns: [{ id: "turn:t0", order: 0, artifacts: ["r0"] }],
    refs: ["turn:t0", "r0"],
  };
  const good = linked(sources);
  expect(
    validateBrief(parseBrief(JSON.stringify(good)), sources).objective,
  ).toBe(notes.objective);
  for (const bad of [
    {
      ...good,
      evidence: good.evidence.map((e) => ({ ...e, refs: ["missing"] })),
    },
    { ...good, archives: [] },
    { ...good, evidence: [] },
    {
      ...good,
      evidence: good.evidence.map((e) => ({ ...e, status: "completed" })),
    },
  ]) {
    expect(() =>
      validateBrief(parseBrief(JSON.stringify(bad)), sources),
    ).toThrow();
    const rejected = await project(audit(), false, async () =>
      JSON.stringify(bad),
    );
    expect(rejected.output.covered).toBe(0);
    expect(JSON.stringify(rejected.output.events)).toContain("orchid-0");
  }
  const first = await project(audit());
  const saved = new SavedResults(first.events);
  const { indexTurns } = await import("../src/turn-memory.ts");
  indexTurns(first.events, saved);
  const next = await project(first.events, true);
  expect(next.output.brief).toEqual(first.output.brief);
});
test("archive labels survive restart without changing original evidence", async () => {
  const first = await project(audit());
  let refs: any;
  const agent = createAgentServer({
    name: "labels",
    runTurn: async (ctx) => {
      const saved = new SavedResults(ctx.history);
      await compactTurns(ctx, saved, async () => {
        throw Error("must reuse");
      });
      refs = saved.call("list", { query: "handoff" });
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
  }).resumeSession("test", first.events);
  try {
    await chat.promptAndWait("next");
    expect(refs.results[0]).toMatchObject({
      id: "turn:t0",
      order: 0,
      label: "Report planning 0",
      artifacts: ["c0", "r0"],
      provenance: "original turn",
    });
  } finally {
    await chat.close();
    server.stop(true);
  }
});

test("an incomplete checkpoint never hides originals and a failed catch-up preserves prior memory", async () => {
  const first = await project(audit());
  const incomplete = structuredClone(first.events);
  for (const e of incomplete) {
    const p = e.payload;
    if (
      p.type === "toolCall" &&
      readOptionalJsonRecord(p.output?.qLocal)?.kind === "workingBrief"
    )
      p.status = "inProgress";
  }
  const interrupted = await project(incomplete, true);
  expect(interrupted.output.covered).toBe(0);
  expect(JSON.stringify(interrupted.output.events)).toContain("orchid-0");
  const more = audit().map((e) =>
    readAgentEvent(
      JSON.parse(
        JSON.stringify(e)
          .replaceAll("t0", "new0")
          .replaceAll("t1", "new1")
          .replaceAll("t2", "new2")
          .replaceAll("t3", "new3")
          .replaceAll("t4", "new4")
          .replaceAll("t5", "new5"),
      ),
    ),
  );
  const joined = [...first.events, ...more].map((e, i) => ({
    ...e,
    sequence: i + 1,
  }));
  const failed = await project(joined, true);
  expect(failed.calls).toBe(1);
  expect(failed.output.brief).toEqual(first.output.brief);
  expect(failed.output.covered).toBe(first.output.covered);
  expect(JSON.stringify(failed.output.events)).toContain("new0");
  expect(operationReceipts(failed.events)).toEqual(operationReceipts(joined));
});

test("unfinished calls are retrievable sources and preserve the exact receipt", () => {
  const events = audit(),
    saved = new SavedResults(events);
  indexTurns(events, saved);
  expect(saved.has("c0")).toBe(true);
  const original = events.filter(
    (e) => e.payload.type === "toolCall" && e.payload.toolCallId === "c0",
  );
  expect(
    JSON.stringify(saved.call("select", { id: "c0", path: [] }).value),
  ).toBe(JSON.stringify(original));
  const checkpoint = parseBrief(
    JSON.stringify({
      ...notes,
      evidence: [
        { field: "objective", index: 0, refs: ["c0"], status: "uncertain" },
        ...["constraints", "decisions", "openIssues", "nextActions"].map(
          (field) => ({
            field,
            index: 0,
            refs: ["turn:t0"],
            status: "current",
          }),
        ),
      ],
      archives: [{ id: "turn:t0", label: "Uncertain operation", terms: [] }],
    }),
  );
  expect(
    validateBrief(checkpoint, {
      turns: [{ id: "turn:t0", order: 0, artifacts: ["c0"] }],
      refs: saved.ids(),
    }),
  ).toEqual(checkpoint);
  expect(uncertainCalls(events).has(callKey("write", { value: 0 }))).toBe(true);
});

test("prepared compaction owns an immutable older-history snapshot", async () => {
  const { prepareCompaction } = await import("../src/turn-memory");
  const agent = createAgentServer({
    name: "Snapshot isolation",
    runTurn: async (ctx) => {
      const plan = prepareCompaction(ctx, new SavedResults(ctx.history));
      const original = JSON.stringify(plan.view.events);
      const prompt = ctx.history.find(
        (e) => e.payload.type === "echoCommand",
      )!.payload;
      if (prompt.type === "echoCommand" && prompt.command.type === "prompt")
        prompt.command.content = [
          { type: "text", text: "MUTATED AFTER SNAPSHOT" },
        ];
      expect(JSON.stringify(plan.view.events)).toBe(original);
      const result = await plan.compact(
        async (_previous, events, _source, sources) => {
          expect(JSON.stringify(events)).not.toContain(
            "MUTATED AFTER SNAPSHOT",
          );
          return JSON.stringify(linked(sources));
        },
      );
      expect(result.covered).toBeGreaterThan(0);
      await expect(plan.compact(async () => "")).rejects.toThrow(
        "already started",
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
  }).resumeSession("test", audit());
  try {
    expect((await chat.promptAndWait("Finish")).turnEnd.stopReason).toBe(
      "endTurn",
    );
  } finally {
    await chat.close();
    server.stop(true);
  }
});

test("checkpoints survive durable JSON property reordering without accepting changed evidence", async () => {
  const first = await project(audit());
  const reorder = (v: any): any =>
    Array.isArray(v)
      ? v.map(reorder)
      : v && isObjectValue(v)
        ? Object.fromEntries(
            Object.entries(v)
              .reverse()
              .map(([k, x]) => [k, reorder(x)]),
          )
        : v;
  const persisted = reorder(first.events);
  const restored = await project(persisted, true);
  expect(restored.calls).toBe(0);
  expect(restored.output.covered).toBe(first.output.covered);
  expect(restored.output.brief).toEqual(first.output.brief);
  const changed = structuredClone(persisted);
  const prompt = changed.find(
    (e: AgentEvent) => e.payload.type === "echoCommand",
  );
  prompt.payload.command.content[0].text = "Tampered original";
  const rejected = await project(changed, true);
  expect(rejected.output.covered).toBe(0);
});

// Optional cancellation must not purchase the identical batch again; sync fallback may.
test("unchanged optional batches are skipped without suppressing required synchronous recovery", async () => {
  const original = audit();
  let calls = 0;
  async function attempt(events: AgentEvent[], optional: boolean) {
    const agent = createAgentServer({
      name: "Attempt guard",
      runTurn: async (ctx) => {
        await prepareCompaction(ctx, new SavedResults(ctx.history)).compact(
          async () => {
            calls++;
            throw Error("synthetic transport failure");
          },
          { skipUnchanged: optional },
        );
        ctx.message().text("done");
      },
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: agent.fetch,
    });
    const chat = await new AgentClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
    }).resumeSession("test", events);
    try {
      await chat.promptAndWait("Newest exact prompt");
      return structuredClone(chat.log);
    } finally {
      await chat.close();
      server.stop(true);
    }
  }
  const first = await attempt(original, true);
  expect(calls).toBe(1);
  // Same original batch and durable attempt receipt; no extra ended user turn.
  const receiptIds = new Set(
    first.flatMap((e) =>
      e.payload.type === "toolCall" &&
      e.payload.title === "Q local: compaction attempt"
        ? [e.payload.toolCallId]
        : [],
    ),
  );
  const receipts = first.filter(
    (e) =>
      e.payload.type === "toolCall" && receiptIds.has(e.payload.toolCallId),
  );
  const persisted = [...original, ...receipts].map((e, i) => ({
    ...e,
    sequence: i + 1,
  }));
  const second = await attempt(persisted, true);
  expect(calls).toBe(1);
  expect(JSON.stringify(second)).toContain("orchid-0");
  await attempt(persisted, false);
  expect(calls).toBe(2);
});

// Regression: one newly eligible turn used to purchase almost the same failed batch.
// Build 09: the window path covers the whole eligible backlog like the awaited path (build 08 took one turn and was always rejected as request_would_grow).
test("optional compaction waits for meaningful new work and commits the whole eligible backlog", async () => {
  let calls = 0;
  let fail = true;
  const batches: string[][] = [];
  async function attempt(events: AgentEvent[]) {
    const agent = createAgentServer({
      name: "Bounded optional memory",
      runTurn: async (ctx) => {
        const result = await prepareCompaction(
          ctx,
          new SavedResults(ctx.history),
        ).compact(
          async (previous, _e, _s, sources) => {
            calls++;
            batches.push(sources.turns.map((t) => t.id));
            if (fail) throw Error("synthetic summary failure");
            // A consolidating summary carries a constraint's earlier sources forward (the constraint is never dropped).
            const next = linked(sources);
            const carried =
              previous?.evidence
                .filter((e) => e.field === "constraints")
                .flatMap((e) => e.refs) ?? [];
            for (const e of next.evidence)
              if (e.field === "constraints")
                e.refs = [...new Set([...e.refs, ...carried])];
            return JSON.stringify(next);
          },
          { skipUnchanged: true },
        );
        ctx.message().text(JSON.stringify({ covered: result.covered }));
      },
    });
    const server = Bun.serve({
      hostname: "127.0.0.1",
      port: 0,
      fetch: agent.fetch,
    });
    const chat = await new AgentClient({
      baseUrl: `http://127.0.0.1:${server.port}`,
    }).resumeSession("test", events);
    try {
      const response = await chat.promptAndWait("Continue");
      return {
        events: structuredClone(chat.log),
        covered: JSON.parse(response.text).covered,
      };
    } finally {
      await chat.close();
      server.stop(true);
    }
  }
  let result = await attempt(audit());
  expect(calls).toBe(1);
  result = await attempt(result.events);
  expect(calls).toBe(1);
  result = await attempt(result.events);
  expect(calls).toBe(1);
  fail = false;
  result = await attempt(result.events);
  expect(calls).toBe(2);
  expect(result.covered).toBe(7);
  // A new process/context validates the checkpoint; nothing meaningful is left pending, so no further request starts.
  result = await attempt(result.events);
  expect(calls).toBe(2);
  expect(result.covered).toBe(7);
  // Every request covers several turns at once (not the single oldest turn), starting from the oldest.
  expect(batches).toHaveLength(2);
  for (const b of batches) {
    expect(b[0]).toBe("turn:t0");
    expect(b.length).toBeGreaterThan(1);
  }
  const saved = new SavedResults(result.events);
  indexTurns(result.events, saved);
  expect(
    saved.call("search", { id: "turn:t0", query: "orchid-0" }).text,
  ).toContain("orchid-0");
  expect(
    uncertainCalls(result.events).has(callKey("write", { value: 0 })),
  ).toBe(true);
});
