// Real scene reducer: prompts append in order, raw tool data stays out, replay is idempotent.
import { expect, test } from "bun:test";
import { createTerminalState, reduceEvent } from "../scene/terminal.js";

const ev = (sequence, payload) => ({
  sequence,
  sender: { kind: "user" },
  payload,
});
test("new Agency prompts append last and replay cannot duplicate them", () => {
  const s = createTerminalState();
  const first = ev(1, {
    type: "echoCommand",
    command: {
      type: "prompt",
      turnId: "one",
      content: [{ type: "text", text: "first prompt" }],
    },
  });
  reduceEvent(s, first);
  reduceEvent(s, first);
  reduceEvent(
    s,
    ev(2, {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: "two",
        content: [{ type: "text", text: "new prompt" }],
      },
    }),
  );
  expect(s.turns.map((t) => t.prompt)).toEqual(["first prompt", "new prompt"]);
});
test("terminal tracks approvals and selected output without retaining nested raw payloads", () => {
  const s = createTerminalState();
  reduceEvent(
    s,
    ev(1, {
      type: "echoCommand",
      command: { type: "prompt", turnId: "one", content: [] },
    }),
  );
  reduceEvent(
    s,
    ev(2, {
      type: "toolCall",
      turnId: "one",
      toolCallId: "root",
      toolName: "execute_code",
      title: "Code mode: execute_code",
      status: "inProgress",
      input: { code: "return 2" },
    }),
  );
  reduceEvent(
    s,
    ev(3, {
      type: "toolCall",
      turnId: "one",
      toolCallId: "tool",
      toolName: "write",
      status: "inProgress",
      input: { secret: "PRIVATE_DATA" },
    }),
  );
  reduceEvent(
    s,
    ev(4, {
      type: "blocked",
      turnId: "one",
      toolCallId: "tool",
      toolName: "write",
      blockId: "approval",
    }),
  );
  expect(s.turns[0].rows[1].status).toBe("approval");
  reduceEvent(
    s,
    ev(5, {
      type: "unblocked",
      toolCallId: "tool",
      outcome: "failed",
      result: { output: "PRIVATE_DATA" },
    }),
  );
  reduceEvent(
    s,
    ev(6, {
      type: "toolCall",
      turnId: "one",
      toolCallId: "root",
      toolName: "execute_code",
      status: "completed",
      content: [{ type: "text", text: JSON.stringify({ value: 2 }) }],
    }),
  );
  expect(s.turns[0].rows.map((r) => r.id)).toEqual([
    "root",
    "tool",
    "result:root",
  ]);
  expect(s.turns[0].rows[2].body).toBe("2");
  expect(s.turns[0].rows[1].status).toBe("failed");
  expect(JSON.stringify(s)).not.toContain("PRIVATE_DATA");
});

test("terminal retains the latest twelve turns without reversing their order", () => {
  const s = createTerminalState();
  for (let i = 1; i <= 14; i++)
    reduceEvent(
      s,
      ev(i, {
        type: "echoCommand",
        command: { type: "prompt", turnId: String(i), content: [] },
      }),
    );
  expect(s.turns.map((t) => t.id)).toEqual(
    Array.from({ length: 12 }, (_, i) => String(i + 3)),
  );
});

// The previous 20k display cap silently clipped otherwise complete long answers.
test("continued answers retain their tail beyond the old display limit", () => {
  const s = createTerminalState();
  reduceEvent(
    s,
    ev(1, {
      type: "echoCommand",
      command: { type: "prompt", turnId: "long", content: [] },
    }),
  );
  const text = "x".repeat(24000) + "important final detail";
  reduceEvent(
    s,
    ev(2, {
      type: "messageEnd",
      turnId: "long",
      messageId: "answer",
      content: [{ type: "text", text }],
    }),
  );
  expect(s.turns[0].rows[0].body).toBe(text);
});

test("completion does not hide missing answers, interrupted work, or approvals", async () => {
  const { turnPresentation } = await import("../scene/terminal.js");
  const answer = { kind: "answer", body: "Here is the brief." };
  expect(turnPresentation({ status: "complete", rows: [answer] }).kind).toBe(
    "complete",
  );
  expect(
    turnPresentation({
      status: "complete",
      rows: [answer, { kind: "code", status: "completed" }],
    }).kind,
  ).toBe("partial");
  expect(turnPresentation({ status: "complete", rows: [] }).kind).toBe(
    "failed",
  );
  expect(
    turnPresentation({
      status: "complete",
      rows: [{ kind: "tool", status: "approval" }, answer],
    }).kind,
  ).toBe("partial");
  expect(
    turnPresentation({ status: "running", rows: [answer] }).finalAnswer,
  ).toBe(undefined);
  expect(turnPresentation({ status: "running", rows: [answer] }).label).toBe(
    "Finishing turn",
  );
  expect(turnPresentation({ status: "error", rows: [answer] }).kind).toBe(
    "partial",
  );
  expect(
    turnPresentation({
      status: "complete",
      rows: [{ kind: "tool", status: "failed" }, answer],
    }).kind,
  ).toBe("partial");
  expect(
    turnPresentation({
      status: "running",
      rows: [{ kind: "tool", status: "approval" }],
    }).label,
  ).toBe("Waiting for approval");
  expect(
    turnPresentation({
      status: "running",
      rows: [
        { kind: "tool", status: "inProgress", label: "granola_get_meetings" },
      ],
    }).label,
  ).toBe("1 tool call running");
});

// Recorded timing/reference metadata only; absence and refused retention must not imply success.
import { executionGroups, workSummary } from "../scene/terminal.js";

test("work summarizes recorded duration and retained references without inventing timing", () => {
  const s = createTerminalState();
  reduceEvent(s, {
    ...ev(1, {
      type: "echoCommand",
      command: { type: "prompt", turnId: "t", content: [] },
    }),
    createdAt: "2026-11-24T12:00:00Z",
  });
  reduceEvent(
    s,
    ev(2, {
      type: "toolCall",
      turnId: "t",
      toolCallId: "r",
      toolName: "execute_code",
      title: "Code mode: execute_code",
      status: "inProgress",
    }),
  );
  reduceEvent(
    s,
    ev(3, {
      type: "toolCall",
      turnId: "t",
      toolCallId: "p",
      toolName: "mcp_3p_granola_read",
      status: "completed",
      output: { runtimeOutcome: { text: "note" } },
    }),
  );
  reduceEvent(
    s,
    ev(4, {
      type: "toolCall",
      turnId: "t",
      toolCallId: "r",
      toolName: "execute_code",
      status: "completed",
      output: {
        savedResult: {
          id: "r",
          source: "execute_code",
          bytes: 30,
          available: true,
        },
      },
      content: [
        {
          type: "text",
          text: JSON.stringify({
            value: { detail: "keep" },
            savedResults: [
              { id: "p", source: "meeting", bytes: 100, available: true },
              {
                id: "refused",
                source: "large",
                bytes: 10000,
                available: false,
              },
            ],
          }),
        },
      ],
    }),
  );
  reduceEvent(s, {
    ...ev(5, { type: "turnEnd", turnId: "t", stopReason: "endTurn" }),
    createdAt: "2026-11-24T12:00:32Z",
  });
  expect(workSummary(s.turns[0])).toEqual([
    "32s",
    "1 tool call",
    "2 saved results",
    "granola",
  ]);
  expect(s.turns[0].saved.find((r) => r.id === "p").preview).toContain("note");
  expect(s.turns[0].saved.find((r) => r.id === "r").preview).toContain("keep");
  expect(workSummary({ rows: [], saved: [] })).toEqual([]);
});
test("execution groups only observed overlaps and preserves queued calls", () => {
  const rows = [
    { id: "a", started: 0, ended: 10 },
    { id: "b", started: 5, ended: 15 },
    { id: "c", started: 20, ended: 25 },
    { id: "d", status: "pending" },
  ];
  expect(executionGroups(rows).map((g) => g.map((r) => r.id))).toEqual([
    ["a", "b"],
    ["c"],
    ["d"],
  ]);
});

// Formatting retains literal code and safely escapes untrusted markup; no code is executed.
import { highlighted, readableTool } from "../scene/terminal.js";

test("execution formatting names tools and escapes markup before highlighting", () => {
  expect(readableTool("mcp_3p_granola_get_meetings")).toBe(
    "Granola → Get meetings",
  );
  expect(readableTool("search")).toBe("Search");
  const html = highlighted('const value = "<img src=x onerror=alert(1)>";');
  expect(html).toContain("hljs-keyword");
  expect(html).toContain("&lt;img");
  expect(html).not.toContain("<img");
});

// Live clock uses injected time; terminal states freeze at the recorded end.
import { elapsedLabel } from "../scene/terminal.js";

test("live work ticks before any calls and freezes on completion", () => {
  const turn = { status: "running", started: 1000, rows: [], saved: [] };
  expect(workSummary(turn, 1000)).toEqual(["0ms"]);
  expect(elapsedLabel(turn, 6200)).toBe("5s");
  turn.rows.push({ kind: "tool", label: "mcp_3p_granola_read" });
  turn.saved.push({ available: true }, { available: false });
  expect(workSummary(turn, 6200)).toEqual([
    "5s",
    "1 tool call",
    "1 saved result",
    "granola",
  ]);
  turn.status = "complete";
  turn.ended = 7800;
  expect(elapsedLabel(turn, 99000)).toBe("6s");
  expect(elapsedLabel({ status: "running" }, 6200)).toBe(null);
  expect(elapsedLabel({ status: "running", started: 9000 }, 6200)).toBe("0ms");
});

test("fork review preserves complete per-file diff chunks without duplicating replay", () => {
  const state = createTerminalState();
  let sequence = 0;
  const send = (payload) => reduceEvent(state, ev(++sequence, payload));
  send({
    type: "echoCommand",
    command: { type: "prompt", turnId: "fork", content: [] },
  });
  send({
    type: "custom",
    turnId: "fork",
    name: "q.forkReview",
    data: {
      id: "r",
      name: "Q Fork",
      visibility: "private",
      changes: [{ path: "scene/terminal.js" }],
    },
  });
  const diff = "- old\n+ expanded\n";
  send({
    type: "custom",
    turnId: "fork",
    name: "q.forkDiff",
    data: {
      reviewId: "r",
      path: "scene/terminal.js",
      offset: 0,
      text: diff,
      total: diff.length,
    },
  });
  send({
    type: "custom",
    turnId: "fork",
    name: "q.forkDiff",
    data: {
      reviewId: "r",
      path: "scene/terminal.js",
      offset: 0,
      text: diff,
      total: diff.length,
    },
  });
  expect(state.turns[0].forkReview.changes[0].diff).toBe(diff);
});

// A later decline updates the existing review instead of leaving a pending card in scrollback.
test("fork decisions update the original review across turns", () => {
  const s = createTerminalState();
  reduceEvent(
    s,
    ev(1, {
      type: "echoCommand",
      command: { type: "prompt", turnId: "review", content: [] },
    }),
  );
  reduceEvent(
    s,
    ev(2, {
      type: "custom",
      turnId: "review",
      name: "q.forkReview",
      data: { id: "r", name: "Fork", changes: [] },
    }),
  );
  reduceEvent(
    s,
    ev(3, {
      type: "echoCommand",
      command: { type: "prompt", turnId: "decline", content: [] },
    }),
  );
  reduceEvent(
    s,
    ev(4, {
      type: "custom",
      turnId: "decline",
      name: "q.forkState",
      data: { reviewId: "r", status: "reviewed", confirmation: "declined" },
    }),
  );
  expect(s.turns[0].forkReview.confirmation).toBe("declined");
  expect(s.turns[1].forkReview).toBeUndefined();
});
const waitEv = (sequence, name, id) => ({
  sequence,
  sender: { kind: "agent" },
  payload: {
    type: "toolCall",
    turnId: "t",
    toolCallId: id,
    toolName: name,
    title: `Q local: ${name}`,
    status: "completed",
    output: { qLocal: { kind: "compactionWait" } },
  },
});
const promptEv = {
  sequence: 1,
  sender: { kind: "user" },
  payload: {
    type: "echoCommand",
    command: {
      type: "prompt",
      turnId: "t",
      content: [{ type: "text", text: "go" }],
    },
  },
};
test("summarizing label covers only an open compaction wait, survives replay, and is dropped by an end record, work, or turn end", async () => {
  const {
    createTerminalState,
    reduceEvent,
    turnPresentation,
    snapshotHistory,
  } = await import("../scene/terminal.js");
  const label = (events) => {
    const s = createTerminalState();
    for (const e of events) reduceEvent(s, e);
    return turnPresentation(s.turns[0]).label;
  };
  const start = waitEv(2, "compaction wait started", "a");
  expect(label([promptEv])).toBe("Starting");
  expect(label([promptEv, start])).toBe("Summarizing earlier work");
  expect(label([promptEv, start, start])).toBe("Summarizing earlier work");
  const hint = (events) => {
    const s = createTerminalState();
    for (const e of events) reduceEvent(s, e);
    return turnPresentation(s.turns[0]);
  };
  expect(hint([promptEv, start]).hint).toBeUndefined();
  expect(
    hint([promptEv, start, waitEv(3, "compaction wait ended", "b")]).hint,
  ).toBeUndefined();
  expect(
    label([promptEv, start, waitEv(3, "compaction wait ended", "b")]),
  ).toBe("Preparing response");
  const code = {
    sequence: 3,
    sender: { kind: "agent" },
    payload: {
      type: "toolCall",
      turnId: "t",
      toolCallId: "c",
      toolName: "execute_code",
      title: "Code mode: x",
      status: "inProgress",
      input: { code: "1" },
    },
  };
  expect(label([promptEv, start, code])).toBe("Running code");
  const s = createTerminalState();
  for (const e of [promptEv, start]) reduceEvent(s, e);
  const end = {
    sequence: 3,
    sender: { kind: "agent" },
    payload: { type: "turnEnd", turnId: "t", stopReason: "cancelled" },
  };
  reduceEvent(s, end);
  expect(turnPresentation(s.turns[0]).label).toBe("Failed");
});
const progressEv = (sequence, data) => ({
  sequence,
  sender: { kind: "agent" },
  payload: {
    type: "custom",
    turnId: "t",
    sceneId: "s",
    name: "q.summaryProgress",
    data,
  },
});
test("a summary wait shows the live character count the harness reports, restarts it on a new request, and claims no fixed duration", async () => {
  const {
    createTerminalState,
    reduceEvent,
    turnPresentation,
    summaryProgressLabel,
  } = await import("../scene/terminal.js");
  const start = waitEv(2, "compaction wait started", "a");
  const s = createTerminalState();
  for (const e of [promptEv, start]) reduceEvent(s, e);
  // No progress yet (or a provider that does not stream): the label stays, with no hint and no timer.
  expect(turnPresentation(s.turns[0]).hint).toBeUndefined();
  expect(
    turnPresentation(s.turns[0], Date.now() + 10 * 60_000).hint,
  ).toBeUndefined();
  expect(turnPresentation(s.turns[0]).detail).not.toContain("30 s");
  expect(
    reduceEvent(
      s,
      progressEv(3, { version: 1, request: 1, chars: 1234, reasoningChars: 0 }),
    ),
  ).toBe(true);
  expect(turnPresentation(s.turns[0]).hint).toBe(
    "writing summary · 1.2k chars",
  );
  expect(turnPresentation(s.turns[0], Date.now() + 10 * 60_000).hint).toBe(
    "writing summary · 1.2k chars",
  );
  // A retry or next request restarts the count and says so.
  reduceEvent(
    s,
    progressEv(4, { version: 1, request: 2, chars: 40, reasoningChars: 0 }),
  );
  expect(turnPresentation(s.turns[0]).hint).toBe(
    "writing summary · request 2 · 40 chars",
  );
  reduceEvent(
    s,
    progressEv(5, { version: 1, request: 3, chars: 0, reasoningChars: 90 }),
  );
  expect(turnPresentation(s.turns[0]).hint).toBe(
    "thinking · request 3 · 90 chars",
  );
  reduceEvent(
    s,
    progressEv(5.1, { version: 1, request: 3, chars: 0, reasoningChars: 1234 }),
  );
  expect(turnPresentation(s.turns[0]).hint).toBe(
    "thinking · request 3 · 1.2k chars",
  );
  reduceEvent(
    s,
    progressEv(5.2, { version: 1, request: 3, chars: 0, reasoningChars: 0 }),
  );
  expect(turnPresentation(s.turns[0]).hint).toBe("summarizing · request 3");
  // Malformed records are ignored, and the end of the wait drops the count.
  expect(
    reduceEvent(
      s,
      progressEv(6, { version: 1, request: 1, chars: -1, reasoningChars: 0 }),
    ),
  ).toBe(false);
  expect(
    reduceEvent(
      s,
      progressEv(7, { request: 1, chars: "9", reasoningChars: 0 }),
    ),
  ).toBe(false);
  reduceEvent(s, waitEv(8, "compaction wait ended", "b"));
  expect(turnPresentation(s.turns[0]).hint).toBeUndefined();
  expect(s.turns[0].summaryProgress).toBeUndefined();
  expect(summaryProgressLabel(undefined)).toBeUndefined();
  // A new wait of the same turn starts from nothing.
  reduceEvent(
    s,
    progressEv(9, { version: 1, request: 1, chars: 5, reasoningChars: 0 }),
  );
  reduceEvent(s, waitEv(10, "compaction wait started", "c"));
  expect(s.turns[0].summaryProgress).toBeUndefined();
});
test("while summarizing, the explanation is visible text (not only a tooltip), says how to cancel truthfully, and the wait record reads as one row", async () => {
  const {
    createTerminalState,
    reduceEvent,
    turnPresentation,
    compactionWaitRow,
    SUMMARIZING_DETAIL,
  } = await import("../scene/terminal.js");
  const state = (events) => {
    const s = createTerminalState();
    for (const e of events) reduceEvent(s, e);
    return s;
  };
  const start = waitEv(2, "compaction wait started", "a");
  const waiting = turnPresentation(state([promptEv, start]).turns[0]);
  expect(waiting.explain).toBe(SUMMARIZING_DETAIL);
  expect(waiting.detail).toBe(SUMMARIZING_DETAIL);
  expect(SUMMARIZING_DETAIL).not.toContain("Cancel to stop");
  expect(SUMMARIZING_DETAIL).toContain("Stopping the turn in Agency");
  // Tool names and queue counts stay a tooltip; nothing else is explained on screen.
  expect(turnPresentation(state([promptEv]).turns[0]).explain).toBeUndefined();
  const end = waitEv(3, "compaction wait ended", "b");
  expect(
    turnPresentation(state([promptEv, start, end]).turns[0]).explain,
  ).toBeUndefined();
  const rows = state([promptEv, start, end]).turns[0].rows;
  // The row text now comes from the turn's one summary line (see the backlog tests below).
  const summary = { anchor: "a", text: "LINE" };
  expect(
    compactionWaitRow(
      rows.find((r) => r.label === "compaction wait started"),
      summary,
    ),
  ).toBe("LINE");
  expect(
    compactionWaitRow(
      rows.find((r) => r.label === "compaction wait ended"),
      summary,
    ),
  ).toBeNull();
  expect(
    compactionWaitRow({ kind: "tool", label: "x" }, summary),
  ).toBeUndefined();
});
// A synchronous backlog: one wait, one committed group and its two internal records per memory call, 11 turns left before the first.
const localEv = (sequence, name, id, qLocal = {}) => ({
  sequence,
  sender: { kind: "agent" },
  createdAt: new Date(1730000000000 + sequence * 1000).toISOString(),
  payload: {
    type: "toolCall",
    turnId: "t",
    toolCallId: id,
    toolName: name,
    title: `Q local: ${name}`,
    status: "completed",
    output: { qLocal },
  },
});
const callEvents = (n, pending, seq, { finish = true } = {}) => {
  const out = [
    localEv(seq, "compaction wait started", `ws${n}`, {
      kind: "compactionWait",
      phase: "started",
    }),
  ];
  if (!finish) return out;
  out.push(
    localEv(seq + 1, "compact completed turn", `cc${n}`, {
      kind: "workingBrief",
    }),
    localEv(seq + 2, "compaction progress", `cp${n}`, {
      kind: "compactionProgress",
      outcome: "committed",
      coveredTurns: 1,
      pendingTurns: pending,
    }),
    localEv(seq + 3, "compaction wait ended", `we${n}`, {
      kind: "compactionWait",
      phase: "ended",
    }),
  );
  return out;
};
const backlog = (open) => [
  promptEv,
  ...callEvents(1, 11, 2),
  ...callEvents(2, 10, 6),
  ...callEvents(3, 9, 10, { finish: !open }),
];
async function workList(events, { width = 1 } = {}) {
  const {
    createTerminalState,
    reduceEvent,
    compactionSummary,
    compactionWaitRow,
    turnPresentation,
  } = await import("../scene/terminal.js");
  const s = createTerminalState();
  for (const e of events) reduceEvent(s, e);
  const turn = s.turns[0],
    summary = compactionSummary(turn);
  // Exactly what the renderer draws for local rows: null hides, a string is one line, undefined falls through to the generic row.
  const lines = turn.rows
    .filter((r) => r.kind === "local")
    .map((r) => compactionWaitRow(r, summary))
    .filter((x) => x !== null && x !== undefined);
  return { turn, summary, lines, presentation: turnPresentation(turn) };
}
test("a backlog of three memory calls shows one compaction line, in progress only while the last wait is open, and never a finished call as in progress", async () => {
  const open = await workList(backlog(true));
  expect(open.lines).toEqual([
    "Summarizing earlier work · in progress · 2 of 11 turns",
  ]);
  expect(open.presentation.label).toBe("Summarizing earlier work");
  const done = await workList(backlog(false));
  expect(done.lines).toEqual(["Summarized earlier work · done · 3 turns"]);
  expect(done.lines.join()).not.toContain("in progress");
  // No count when no progress record exists yet; no number is invented.
  const early = await workList([
    promptEv,
    ...callEvents(1, 11, 2, { finish: false }),
  ]);
  expect(early.lines).toEqual(["Summarizing earlier work · in progress"]);
});
test("the internal compaction records (compact completed turn, compaction progress, wait ended, later waits) are hidden", async () => {
  const { compactionWaitRow } = await import("../scene/terminal.js");
  const { turn, summary } = await workList(backlog(false));
  const byLabel = (l) =>
    turn.rows
      .filter((r) => r.label === l)
      .map((r) => compactionWaitRow(r, summary));
  expect(byLabel("compact completed turn")).toEqual([null, null, null]);
  expect(byLabel("compaction progress")).toEqual([null, null, null]);
  expect(byLabel("compaction wait ended")).toEqual([null, null, null]);
  expect(byLabel("compaction wait started")).toEqual([
    summary.text,
    null,
    null,
  ]);
  // Hidden even when a turn has no wait (window mode), where there is no summary line either.
  expect(
    compactionWaitRow(
      { kind: "local", label: "compaction progress" },
      undefined,
    ),
  ).toBeNull();
  expect(
    compactionWaitRow({ kind: "local", label: "save checkpoint" }, summary),
  ).toBeUndefined();
});
test("the compaction line sits where the first wait started, and a failed group is said plainly without making the turn Partial or Failed", async () => {
  const failedCall = [
    localEv(14, "compaction wait started", "ws4", {}),
    localEv(15, "compaction failed", "cf", {
      kind: "compactionFailure",
      category: "output_limit",
      pendingTurns: 9,
    }),
    localEv(16, "compaction wait ended", "we4", {}),
  ];
  const answer = {
    sequence: 20,
    sender: { kind: "agent" },
    payload: {
      type: "messageEnd",
      turnId: "t",
      messageId: "m",
      content: [{ type: "text", text: "done" }],
    },
  };
  const end = {
    sequence: 21,
    sender: { kind: "agent" },
    payload: { type: "turnEnd", turnId: "t", stopReason: "endTurn" },
  };
  const w = await workList([
    ...backlog(false).slice(0, 9),
    ...failedCall,
    answer,
    end,
  ]);
  expect(w.summary.anchor).toBe("ws1");
  expect(w.lines).toEqual([
    "Summarized earlier work · done · 2 turns · 1 attempt failed, full history kept",
  ]);
  expect(w.presentation.kind).toBe("complete");
  expect(w.presentation.label).toBe("Complete");
  // Everything failed: nothing is claimed as summarized, and the history is still kept.
  const none = await workList([
    promptEv,
    ...failedCall.map((e, i) => ({ ...e, sequence: 2 + i })),
    answer,
    end,
  ]);
  expect(none.lines).toEqual([
    "Earlier work not summarized · 1 attempt failed, full history kept",
  ]);
  expect(none.presentation.label).toBe("Complete");
});
test("a stopped turn does not claim summarizing is still in progress", async () => {
  const end = {
    sequence: 30,
    sender: { kind: "agent" },
    payload: { type: "turnEnd", turnId: "t", stopReason: "cancelled" },
  };
  const w = await workList([...backlog(true), end]);
  expect(w.lines).toEqual([
    "Summarizing earlier work · stopped · 2 of 11 turns",
  ]);
});
const delta = (text, messageId = "m", contentIndex = 0) => ({
  payload: { type: "textDelta", turnId: "t", messageId, contentIndex, text },
});
const endEv = (sequence, text, messageId = "m") => ({
  sequence,
  sender: { kind: "agent" },
  payload: {
    type: "messageEnd",
    turnId: "t",
    messageId,
    content: [{ type: "text", text }],
  },
});
test("textDelta draws a live answer that the durable messageEnd replaces in place", async () => {
  const { createTerminalState, reduceEvent, turnPresentation } = await import(
    "../scene/terminal.js"
  );
  const s = createTerminalState();
  reduceEvent(s, promptEv);
  expect(reduceEvent(s, delta("Hello "))).toBe(true);
  expect(reduceEvent(s, delta("wor"))).toBe(true);
  const answers = () => s.turns[0].rows.filter((r) => r.kind === "answer");
  expect(answers().map((r) => r.body)).toEqual(["Hello wor"]);
  expect(turnPresentation(s.turns[0]).label).toBe("Writing answer");
  // Transient events never move the durable cursor: the next sequenced event still applies.
  expect(s.sequence).toBe(1);
  reduceEvent(s, delta("ld"));
  reduceEvent(s, endEv(2, "Hello world"));
  expect(answers().map((r) => r.body)).toEqual(["Hello world"]);
  expect(answers()[0].live).toBe(false);
  expect(turnPresentation(s.turns[0]).label).toBe("Finishing turn");
  // A late delta of an ended message is dropped; a replayed messageEnd changes nothing.
  expect(reduceEvent(s, delta("XX"))).toBe(false);
  expect(reduceEvent(s, endEv(2, "Hello world"))).toBe(false);
  expect(answers()).toHaveLength(1);
  // Only content index 0 is text the scene draws.
  expect(reduceEvent(s, delta("side", "m2", 1))).toBe(false);
});
test("catchUp gives a viewer that subscribed mid-turn the partial answer, and later deltas continue it", async () => {
  const { createTerminalState, reduceEvent } = await import(
    "../scene/terminal.js"
  );
  const s = createTerminalState();
  reduceEvent(s, promptEv);
  const catchUp = {
    payload: {
      type: "catchUp",
      turnId: "t",
      messages: [{ messageId: "m", contentIndex: 0, text: "Partial so far" }],
    },
  };
  expect(reduceEvent(s, catchUp)).toBe(true);
  reduceEvent(s, delta(", more"));
  expect(
    s.turns[0].rows.filter((r) => r.kind === "answer").map((r) => r.body),
  ).toEqual(["Partial so far, more"]);
  // A repeated catch-up replaces (it is a snapshot), never doubles.
  reduceEvent(s, catchUp);
  expect(
    s.turns[0].rows.filter((r) => r.kind === "answer").map((r) => r.body),
  ).toEqual(["Partial so far"]);
  reduceEvent(s, endEv(2, "Partial so far, more text."));
  expect(
    s.turns[0].rows.filter((r) => r.kind === "answer").map((r) => r.body),
  ).toEqual(["Partial so far, more text."]);
  // Catch-up after the message ended does not resurrect it.
  expect(reduceEvent(s, catchUp)).toBe(false);
  // Unknown turn: nothing to draw into.
  expect(
    reduceEvent(s, {
      payload: {
        type: "textDelta",
        turnId: "other",
        messageId: "x",
        contentIndex: 0,
        text: "a",
      },
    }),
  ).toBe(false);
});
test("turns without compaction and window-mode records keep their existing labels", async () => {
  const { createTerminalState, reduceEvent, turnPresentation } = await import(
    "../scene/terminal.js"
  );
  const label = (events) => {
    const s = createTerminalState();
    for (const e of events) reduceEvent(s, e);
    return turnPresentation(s.turns[0]).label;
  };
  const local = (n, name) => ({
    sequence: n,
    sender: { kind: "agent" },
    payload: {
      type: "toolCall",
      turnId: "t",
      toolCallId: name + n,
      toolName: name,
      title: `Q local: ${name}`,
      status: "completed",
      output: { qLocal: {} },
    },
  });
  expect(
    label([
      promptEv,
      local(2, "compaction mode"),
      local(3, "compaction attempt"),
    ]),
  ).toBe("Preparing response");
  const answer = {
    sequence: 4,
    sender: { kind: "agent" },
    payload: {
      type: "messageEnd",
      turnId: "t",
      messageId: "m",
      content: [{ type: "text", text: "done" }],
    },
  };
  expect(label([promptEv, answer])).toBe("Finishing turn");
});

const chunkEv = (sequence, seq, text, mode = "writing", messageId = "m") => ({
  sequence,
  sender: { kind: "agent" },
  payload: {
    type: "custom",
    turnId: "t",
    sceneId: "s",
    name: "q.answerProgress",
    data: { version: 1, messageId, seq, text, mode },
  },
});
test("answerProgress chunks assemble a live row that messageEnd replaces; a revision replaces a draft; stale and out-of-order chunks are ignored", async () => {
  const { createTerminalState, reduceEvent, turnPresentation } = await import(
    "../scene/terminal.js"
  );
  const s = createTerminalState();
  reduceEvent(s, promptEv);
  const answers = () => s.turns[0].rows.filter((r) => r.kind === "answer");
  expect(reduceEvent(s, chunkEv(2, 0, "Hello "))).toBe(true);
  expect(reduceEvent(s, chunkEv(3, 1, "wor"))).toBe(true);
  expect(answers().map((r) => r.body)).toEqual(["Hello wor"]);
  expect(turnPresentation(s.turns[0]).label).toBe("Writing answer");
  // A skipped chunk number is not applied (it would put text out of order).
  expect(reduceEvent(s, chunkEv(4, 3, "XX"))).toBe(false);
  expect(reduceEvent(s, chunkEv(5, 2, "ld"))).toBe(true);
  expect(answers()[0].body).toBe("Hello world");
  reduceEvent(s, endEv(6, "Hello world, done."));
  expect(answers().map((r) => r.body)).toEqual(["Hello world, done."]);
  expect(answers()[0].live).toBe(false);
  // Stale chunk after messageEnd.
  expect(reduceEvent(s, chunkEv(7, 3, " again"))).toBe(false);
  expect(answers()[0].body).toBe("Hello world, done.");
  // A draft is labelled as such, and the final message (the revision) replaces its text.
  const d = createTerminalState();
  reduceEvent(d, promptEv);
  reduceEvent(d, chunkEv(2, 0, "A much too long draft", "drafting", "d"));
  expect(turnPresentation(d.turns[0]).label).toBe("Drafting answer");
  reduceEvent(d, endEv(3, "Short.", "d"));
  expect(
    d.turns[0].rows.filter((r) => r.kind === "answer").map((r) => r.body),
  ).toEqual(["Short."]);
  expect(turnPresentation(d.turns[0]).label).toBe("Finishing turn");
  // Malformed records change nothing.
  for (const data of [
    { messageId: "x", seq: -1, text: "a", mode: "writing" },
    { messageId: "x", seq: 0, text: 5, mode: "writing" },
    { messageId: "x", seq: 0, text: "a", mode: "other" },
    { seq: 0, text: "a", mode: "writing" },
  ])
    expect(
      reduceEvent(d, {
        sequence: 50 + Math.random(),
        sender: { kind: "agent" },
        payload: {
          type: "custom",
          turnId: "t",
          sceneId: "s",
          name: "q.answerProgress",
          data,
        },
      }),
    ).toBe(false);
  // A chunk with seq > 0 for an unknown message (a lost start) is not invented into a row.
  expect(reduceEvent(d, chunkEv(99, 4, "late", "writing", "unknown"))).toBe(
    false,
  );
  expect(d.turns[0].rows.some((r) => r.id === "unknown")).toBe(false);
});
test("a viewer that receives both durable chunks and transient deltas for one message does not show the text twice", async () => {
  const { createTerminalState, reduceEvent } = await import(
    "../scene/terminal.js"
  );
  const a = createTerminalState();
  reduceEvent(a, promptEv);
  reduceEvent(a, chunkEv(2, 0, "Same text"));
  expect(reduceEvent(a, delta("Same text"))).toBe(false);
  expect(
    a.turns[0].rows.filter((r) => r.kind === "answer").map((r) => r.body),
  ).toEqual(["Same text"]);
  const b = createTerminalState();
  reduceEvent(b, promptEv);
  reduceEvent(b, delta("Same text"));
  expect(reduceEvent(b, chunkEv(2, 0, "Same text"))).toBe(false);
  expect(
    b.turns[0].rows.filter((r) => r.kind === "answer").map((r) => r.body),
  ).toEqual(["Same text"]);
});

import {
  collapsePrompt,
  completionNote,
  PROMPT_LINES,
} from "../scene/terminal.js";
import { FakeNode, fakeDocument } from "./fake-dom.js";

const LINE = 20;
const measured = (lines) => () => ({ height: lines * LINE, line: LINE });
const withFakeDom = (fn) => {
  globalThis.document = fakeDocument;
  try {
    return fn();
  } finally {
    delete globalThis.document;
  }
};
test("a prompt taller than six rendered lines folds behind Show more; a short one is untouched", () =>
  withFakeDom(() => {
    const short = new FakeNode("div");
    expect(
      collapsePrompt(
        short,
        new FakeNode("pre"),
        { expanded: false },
        "prompt:t",
        measured(PROMPT_LINES),
      ),
    ).toBeNull();
    expect(short.dataset.collapsed).toBeUndefined();
    const body = new FakeNode("div");
    const ui = { expanded: false };
    const button = collapsePrompt(
      body,
      new FakeNode("pre"),
      ui,
      "prompt:t",
      measured(PROMPT_LINES + 1),
    );
    expect(button.tag).toBe("button");
    expect(button.dataset.control).toBe("prompt:t");
    expect(body.dataset.collapsed).toBe("true");
    expect(button.textContent).toBe("Show more");
    expect(button.getAttribute("aria-expanded")).toBe("false");
    button.listeners.click[0]();
    expect([
      body.dataset.collapsed,
      button.textContent,
      button.getAttribute("aria-expanded"),
      ui.expanded,
    ]).toEqual(["false", "Show less", "true", true]);
    button.listeners.click[0]();
    expect(body.dataset.collapsed).toBe("true");
  }));

test("the reader's Show more choice survives a redraw because it lives in the state, not the element", () =>
  withFakeDom(() => {
    const state = createTerminalState();
    state.inspectors["prompt:t"] ??= { expanded: false };
    const ui = state.inspectors["prompt:t"];
    collapsePrompt(
      new FakeNode("div"),
      new FakeNode("pre"),
      ui,
      "prompt:t",
      measured(9),
    ).listeners.click[0]();
    // A redraw builds a fresh element from the same state entry.
    const body = new FakeNode("div");
    const again = collapsePrompt(
      body,
      new FakeNode("pre"),
      state.inspectors["prompt:t"],
      "prompt:t",
      measured(9),
    );
    expect(body.dataset.collapsed).toBe("false");
    expect(again.textContent).toBe("Show less");
  }));

test("a failed turn shows its error block or the stopped line, never both", () => {
  const failed = {
    kind: "failed",
    detail: "The run stopped before completion. Open Work for details.",
  };
  expect(completionNote(failed, true, true)).toBe("");
  expect(completionNote(failed, true, false)).toBe(failed.detail);
  expect(completionNote(failed, false, false)).toBe(
    "The run stopped before completion.",
  );
  expect(
    completionNote(
      {
        kind: "partial",
        detail: "Some work did not finish. Open Work for details.",
      },
      true,
      true,
    ),
  ).toBe("");
  expect(completionNote({ kind: "complete", detail: "" }, true, false)).toBe(
    "",
  );
});
