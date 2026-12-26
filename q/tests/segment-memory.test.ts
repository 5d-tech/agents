// Real Portal durable events and SavedResults. Deterministic summary fake only.
// Accept complete bounded segments, restore reordered JSON; reject invalid/late
// checkpoints, preserve corrections/recent work/unsafe roots and original evidence.

import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  type AgentEvent,
  createAgentServer,
} from "@portal-protocol/core/v1";
import { MODEL_CALL_TITLE } from "../src/history";
import { localRecords } from "../src/local-records";
import type { ProjectionMessage } from "../src/model-results";
import { isObjectValue } from "../src/runtime-value.ts";
import { SavedResults } from "../src/saved-results";
import { SegmentMemory, type SegmentSummary } from "../src/segment-memory";

const summarize: SegmentSummary = async (_previous, _input, sources) =>
  JSON.stringify({
    objective: "Finish artifact",
    constraints: [],
    decisions: [],
    openIssues: [],
    nextActions: ["Improve artifact"],
    evidence: [
      {
        field: "objective",
        index: 0,
        refs: [sources.refs[0]],
        status: "current",
      },
      {
        field: "nextActions",
        index: 0,
        refs: [sources.refs[0]],
        status: "current",
      },
    ],
    archives: sources.turns.map((t) => ({
      id: t.id,
      label: "Artifact data",
      terms: ["artifact"],
    })),
  });
/** Exercise records through Portal and export independently for restoration. */
async function run(invalid = false, unsafe = false, summary?: SegmentSummary) {
  let projected: ProjectionMessage[] = [];
  const originalIds: string[] = [];
  const agent = createAgentServer({
    name: "segments",
    runTurn: async (ctx) => {
      const saved = new SavedResults(ctx.history),
        segments = new SegmentMemory(ctx, saved);
      let messages: ProjectionMessage[] = [
        { role: "system", content: "Rules" },
        { role: "user", content: "Correction: Priya replaces Jon; no sending" },
      ];
      for (let i = 0; i < 5; i++) {
        const input = { code: `return ${i}` };
        const c = ctx.toolCall(
          "execute_code",
          input,
          MODEL_CALL_TITLE + "execute_code",
        );
        c.inProgress();
        const result = JSON.stringify({
          detail: i === 0 ? "EAST-7227 shelf 2" : "WEST-7202 shelf 5",
          approvals: [{ name: "send", outcome: "denied" }],
          bulk: "b".repeat(3000),
        }); // in-request text must exceed a note's expected growth to be worth compacting
        c.complete({ text: result, segmentSafe: !(unsafe && i === 0) });
        saved.add(c.toolCallId, "code", result);
        saved.rememberInput(c.toolCallId, input);
        originalIds.push(c.toolCallId);
        const round: ProjectionMessage[] = [
          { role: "assistant", content: `step${i}` },
          { role: "tool", tool_call_id: c.toolCallId, content: result },
        ];
        messages.push(...round);
        segments.add(
          [{ id: c.toolCallId, input }],
          round,
          !(unsafe && i === 0),
        );
      }
      messages = await segments.compact(
        messages,
        summary ?? (invalid ? async () => "{bad" : summarize),
      );
      messages = await segments.compact(
        messages,
        summary ?? (invalid ? async () => "{bad" : summarize),
      );
      projected = messages;
      expect(saved.text(originalIds[0]!)).toContain("EAST-7227");
      expect(saved.text(originalIds[0]!, "input")).toBe('{"code":"return 0"}');
      const answer = ctx.message();
      answer.text("done");
      answer.end();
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
    return { events: structuredClone(chat.log), projected, originalIds };
  } finally {
    await chat.close();
    server.stop(true);
  }
}
/** Restore through a new server from exported audit; it cannot use the live instance. */
async function restore(
  events: AgentEvent[],
  compact = false,
  summary: SegmentSummary = summarize,
  required = true,
) {
  let restored: AgentEvent[] = [];
  let note: ProjectionMessage | undefined;
  const agent = createAgentServer({
    name: "restore",
    runTurn: async (ctx) => {
      const saved = new SavedResults(ctx.history);
      const s = new SegmentMemory(ctx, saved);
      if (compact) {
        const ids = [
          ...new Set(
            ctx.history.flatMap((e) =>
              e.payload.type === "toolCall" &&
              e.payload.title?.startsWith(MODEL_CALL_TITLE)
                ? [e.payload.toolCallId]
                : [],
            ),
          ),
        ];
        const messages: ProjectionMessage[] = [
          { role: "system", content: "Rules" },
          ...ids
            .filter((id) => saved.has(id))
            .map((id) => ({
              role: "user" as const,
              content: saved.text(id),
              segmentRoots: [id],
            })),
        ];
        await s.compact(messages, summary, required);
      }
      restored = s.view(ctx.history);
      note = s.note();
      const answer = ctx.message();
      answer.text("restored");
      answer.end();
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("segment-recovery", events);
  try {
    await chat.promptAndWait("Continue");
    return { restored, note, events: structuredClone(chat.log) };
  } finally {
    await chat.close();
    server.stop(true);
  }
}
test("multiple segments shorten old steps while preserving prompts, receipts and recent work", async () => {
  const r = await run();
  expect(
    localRecords(r.events).filter((r) => r.kind === "segmentBrief"),
  ).toHaveLength(2);
  const text = JSON.stringify(r.projected);
  expect(text).not.toContain("step0");
  expect(text).not.toContain("step1");
  expect(text).toContain("step3");
  expect(text).toContain("step4");
  expect(text).toContain("Priya replaces Jon");
  expect(text).toContain("denied");
  const reordered = JSON.parse(JSON.stringify(r.events), (_k, v) =>
    v && isObjectValue(v) && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).reverse())
      : v,
  );
  const restored = await restore(reordered);
  expect(restored.note).toBeDefined();
  expect(
    restored.restored.filter(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.toolCallId === r.originalIds[0],
    ),
  ).toHaveLength(0);
  expect(new SavedResults(reordered).text(r.originalIds[0]!)).toContain(
    "EAST-7227",
  );
});
test("invalid summaries and unsafe executions retain their originals", async () => {
  const bad = await run(true);
  expect(
    localRecords(bad.events).filter((r) => r.kind === "segmentBrief"),
  ).toHaveLength(0);
  expect(JSON.stringify(bad.projected)).toContain("step0");
  expect((await restore(bad.events)).note).toBeUndefined();
  const unsafe = await run(false, true);
  expect(JSON.stringify(unsafe.projected)).toContain("step0");
});
test("changed original values invalidate a checkpoint and its descendants", async () => {
  const r = await run();
  for (const e of r.events) {
    const p = e.payload;
    if (p.type === "toolCall" && p.toolCallId === r.originalIds[0] && p.output)
      p.output.text = "changed";
  }
  const out = await restore(r.events);
  expect(out.note).toBeUndefined();
  expect(
    out.restored.some(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.toolCallId === r.originalIds[0],
    ),
  ).toBe(true);
});

for (const [compact, failed] of [
  [false, false],
  [true, false],
  [true, true],
] as const)
  test(`a new process restores evidence and advances compaction with refresh ${compact} after failure ${failed}`, async () => {
    const r = await run(failed);
    const proc = Bun.spawn(
      [
        process.execPath,
        fileURLToPath(
          new URL("./fixtures/segment-restore.ts", import.meta.url),
        ),
      ],
      {
        stdout: "pipe",
        stderr: "inherit",
        env: { ...process.env, COMPACT_RESTORED: compact ? "1" : "0" },
      },
    );
    let chat: Awaited<ReturnType<AgentClient["resumeSession"]>> | undefined;
    try {
      const reader = proc.stdout.getReader();
      const chunk = await reader.read();
      reader.releaseLock();
      const port = Number(new TextDecoder().decode(chunk.value).trim());
      expect(port).toBeGreaterThan(0);
      chat = await new AgentClient({
        baseUrl: `http://127.0.0.1:${port}`,
      }).resumeSession(
        "segment-fresh-process",
        JSON.parse(JSON.stringify(r.events)),
      );
      const out = JSON.parse(
        (await chat.promptAndWait(r.originalIds[0]!)).text,
      );
      expect(out.pid).not.toBe(process.pid);
      expect(out.note).toBeDefined();
      if (compact) {
        expect(out.visible).not.toContain(r.originalIds[failed ? 0 : 2]);
        expect(
          localRecords(chat.log).filter((r) => r.kind === "segmentBrief"),
        ).toHaveLength(failed ? 1 : 3);
      }
      expect(out.visible).not.toContain(r.originalIds[0]);
      expect(out.visible).toContain(r.originalIds[4]);
      expect(out.original).toContain("EAST-7227 shelf 2");
      expect(JSON.stringify(out.note)).not.toContain("EAST-7227");
      expect(JSON.stringify(out.note)).toContain("denied");
    } finally {
      await chat?.close();
      proc.kill();
      await proc.exited;
    }
  });

test("a later input update invalidates a checkpoint instead of trusting its earlier input", async () => {
  const r = await run();
  const event = r.events.find(
    (e) =>
      e.payload.type === "toolCall" &&
      e.payload.toolCallId === r.originalIds[0] &&
      e.payload.status === "completed",
  )!;
  if (event.payload.type !== "toolCall")
    throw Error("Missing completed execution");
  event.payload.title = undefined;
  event.payload.input = { code: 'return "changed source"' };
  const restored = await restore(r.events);
  expect(restored.note).toBeUndefined();
  expect(
    restored.restored.some(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.toolCallId === r.originalIds[0],
    ),
  ).toBe(true);
});

// Regression: root completion alone previously restored unsafe caught actions as eligible.
test("restart compacts ungrouped resolved roots but retains unresolved nested actions", async () => {
  const r = await run(true, true);
  const withoutGroups = r.events.filter(
    (e) =>
      !(
        e.payload.type === "toolCall" &&
        (JSON.stringify(e.payload.output?.qLocal) ?? "").includes(
          '"kind":"segmentRound"',
        )
      ),
  );
  const out = await restore(withoutGroups, true);
  expect(out.note).toBeDefined();
  expect(
    out.restored.some(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.toolCallId === r.originalIds[0],
    ),
  ).toBe(true);
  expect(
    out.restored.some(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.toolCallId === r.originalIds[1],
    ),
  ).toBe(false);
});
test("restart after commit compacts the remaining eligible roots", async () => {
  const r = await run();
  const out = await restore(r.events, true);
  expect(out.note).toBeDefined();
  expect(
    out.restored.some(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.toolCallId === r.originalIds[2],
    ),
  ).toBe(false);
  expect(
    out.restored.some(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.toolCallId === r.originalIds[4],
    ),
  ).toBe(true);
});

test("a later accepted turn retries required work after durable failures", async () => {
  const r = await run(true);
  const failed = await restore(r.events, true, async () => "{bad");
  const firstAttempts = localRecords(failed.events).filter(
    (r) => r.kind === "segmentAttempt",
  );
  expect(firstAttempts.length).toBe(3);
  const recovered = await restore(failed.events, true);
  expect(
    localRecords(recovered.events).filter((r) => r.kind === "segmentBrief"),
  ).toHaveLength(1);
  expect(
    recovered.restored.some(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.toolCallId === r.originalIds[0],
    ),
  ).toBe(false);
});

// Regression: a successful sibling checkpoint used to reset suppression for failed originals.
test("a sibling commit and process restoration do not retry unchanged failed material", async () => {
  let calls = 0;
  const r = await run(false, false, async (...args) =>
    ++calls === 1 ? "{bad" : summarize(...args),
  );
  expect(calls).toBe(2);
  const seen: string[] = [];
  const out = await restore(
    r.events,
    true,
    async (...args) => {
      seen.push(args[2].turns[0]!.id);
      return summarize(...args);
    },
    false,
  );
  expect(seen).toEqual([r.originalIds[2]!]);
  expect(
    out.restored.some(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.toolCallId === r.originalIds[0],
    ),
  ).toBe(true);
  const recovered = await restore(out.events, true);
  expect(
    recovered.restored.some(
      (e) =>
        e.payload.type === "toolCall" &&
        e.payload.toolCallId === r.originalIds[0],
    ),
  ).toBe(false);
});

// ---- Fix-verification additions (post build 04): retry identity and failed-summary safety ----
/** Same-turn probe: run `calls` required compactions with a failing counting summarizer inside one turn. */
async function requiredCalls(events: AgentEvent[], calls: number) {
  const seen: string[] = [];
  const agent = createAgentServer({
    name: "same-turn",
    runTurn: async (ctx) => {
      const saved = new SavedResults(ctx.history);
      const s = new SegmentMemory(ctx, saved);
      const ids = [
        ...new Set(
          ctx.history.flatMap((e) =>
            e.payload.type === "toolCall" &&
            e.payload.title?.startsWith(MODEL_CALL_TITLE)
              ? [e.payload.toolCallId]
              : [],
          ),
        ),
      ];
      const messages: ProjectionMessage[] = [
        { role: "system", content: "Rules" },
        ...ids
          .filter((id) => saved.has(id))
          .map((id) => ({
            role: "user" as const,
            content: saved.text(id),
            segmentRoots: [id],
          })),
      ];
      for (let i = 0; i < calls; i++)
        await s.compact(
          messages,
          async (_p, _i, sources) => {
            seen.push(sources.turns[0]!.id);
            throw Error("failed");
          },
          true,
        );
      const answer = ctx.message();
      answer.text("done");
      answer.end();
    },
  });
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: agent.fetch,
  });
  const chat = await new AgentClient({
    baseUrl: `http://127.0.0.1:${server.port}`,
  }).resumeSession("same-turn", events);
  try {
    await chat.promptAndWait("Continue");
    return seen;
  } finally {
    await chat.close();
    server.stop(true);
  }
}
// Regression: replaying compaction inside one accepted turn must not reset the required-retry allowance.
test("one accepted turn tries each unchanged failed root once and never repeats it", async () => {
  const r = await run(true);
  const seen = await requiredCalls(r.events, 6);
  expect(seen).toEqual([
    r.originalIds[0]!,
    r.originalIds[1]!,
    r.originalIds[2]!,
  ]);
});

// Regression: truncated or unsupported summaries must never replace evidence or drop authoritative receipts.
for (const [name, summary] of [
  [
    "truncated JSON",
    async (...a: Parameters<SegmentSummary>) =>
      (await summarize(...a)).slice(0, 60),
  ],
  [
    "evidence refs outside the supplied sources",
    async (...a: Parameters<SegmentSummary>) =>
      JSON.stringify({
        ...JSON.parse(await summarize(...a)),
        evidence: [
          {
            field: "objective",
            index: 0,
            refs: ["invented-ref"],
            status: "current",
          },
        ],
      }),
  ],
  [
    "a summary without evidence",
    async (...a: Parameters<SegmentSummary>) =>
      JSON.stringify({ ...JSON.parse(await summarize(...a)), evidence: [] }),
  ],
] as const)
  test(`a failed summary (${name}) keeps every original and its denied-send receipt`, async () => {
    const r = await run(false, false, summary);
    expect(
      localRecords(r.events).filter((x) => x.kind === "segmentBrief"),
    ).toHaveLength(0);
    const text = JSON.stringify(r.projected);
    for (let i = 0; i < 5; i++) expect(text).toContain(`step${i}`);
    expect(text).toContain("denied");
    const out = await restore(r.events);
    expect(out.note).toBeUndefined();
    for (const id of r.originalIds) {
      expect(
        out.restored.some(
          (e) => e.payload.type === "toolCall" && e.payload.toolCallId === id,
        ),
      ).toBe(true);
      expect(new SavedResults(r.events).text(id)).toContain(
        '"outcome":"denied"',
      );
    }
  });

// Regression (fresh OS process): committing sibling checkpoints must not reset suppression of the unchanged failed root.
test("a new process does not retry failed material after a sibling checkpoint committed", async () => {
  let calls = 0;
  const r = await run(false, false, async (...args) =>
    ++calls === 1 ? "{bad" : summarize(...args),
  );
  const proc = Bun.spawn(
    [
      process.execPath,
      fileURLToPath(
        new URL("./fixtures/segment-retry-restore.ts", import.meta.url),
      ),
    ],
    { stdout: "pipe", stderr: "inherit" },
  );
  let chat: Awaited<ReturnType<AgentClient["resumeSession"]>> | undefined;
  try {
    const reader = proc.stdout.getReader();
    const chunk = await reader.read();
    reader.releaseLock();
    const port = Number(new TextDecoder().decode(chunk.value).trim());
    expect(port).toBeGreaterThan(0);
    chat = await new AgentClient({
      baseUrl: `http://127.0.0.1:${port}`,
    }).resumeSession(
      "segment-retry-process",
      JSON.parse(JSON.stringify(r.events)),
    );
    const out = JSON.parse((await chat.promptAndWait("Continue")).text);
    expect(out.seen).toEqual([r.originalIds[2]!]);
  } finally {
    await chat?.close();
    proc.kill();
    await proc.exited;
  }
});
