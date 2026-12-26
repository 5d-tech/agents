// Real memory projections over synthetic Portal events; no model fake. Pins bounded inputs, corrections, coverage and receipts.
import { expect, test } from "bun:test";
import type { AgentEvent } from "@portal-protocol/core/v1";
import { modelHistoryEvents } from "../src/history.ts";
import {
  ACTIVE_PROMPT_MAX_CHARS,
  activeTurnPrompt,
  batchSources,
  memoryBody,
  memoryInput,
  workingNotes,
} from "../src/memory-input.ts";
import { parseBrief } from "../src/turn-memory.ts";

const brief = parseBrief(
  JSON.stringify({
    objective: "Report",
    constraints: [],
    decisions: [],
    openIssues: [],
    nextActions: [],
    evidence: [
      { field: "objective", index: 0, refs: ["old-result"], status: "current" },
    ],
    archives: [
      { id: "turn:old", label: "Old inventory", terms: ["inventory"] },
    ],
  }),
);
test("batch sources exclude distractors while retaining previously cited evidence", () => {
  const all = {
    turns: [
      { id: "turn:new", order: 4, artifacts: ["new-result"] },
      { id: "turn:other", order: 5, artifacts: ["distractor"] },
    ],
    refs: [
      "turn:new",
      "new-result",
      "old-result",
      "turn:other",
      "distractor",
      ...Array.from({ length: 500 }, (_, i) => "unrelated" + i),
    ],
  };
  expect(batchSources(all, new Set(["turn:new"]), brief)).toEqual({
    turns: [all.turns[0]!],
    refs: ["turn:new", "new-result", "old-result"],
  });
  expect(workingNotes(brief)).not.toHaveProperty("archives");
  expect(workingNotes(brief)?.evidence).toEqual(brief.evidence);
  expect(brief.archives[0]!.label).toBe("Old inventory");
});
test("bulky results retain late coverage and errors without pretending the preview is complete", () => {
  const body = {
    runtimeOutcome: {
      text: JSON.stringify({
        items: "x".repeat(9000),
        partial: true,
        nextCursor: "page-2",
      }),
      isError: false,
    },
    error: "Permission denied",
  };
  const view = memoryBody(body);
  expect(view.preview.length).toBe(600);
  expect(view.previewTruncated).toBe(true);
  expect(view.coverage).toEqual({
    "runtimeOutcome.text.partial": true,
    "runtimeOutcome.text.nextCursor": "page-2",
    "runtimeOutcome.isError": false,
    error: "Permission denied",
  });
  expect(memoryBody("broken {JSON").preview).toBe("broken {JSON");
});
test("corrections remain verbatim and failed status retains its denied reason without mutating receipts", () => {
  const payloads: AgentEvent["payload"][] = [
    {
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: "t",
        content: [
          {
            type: "text",
            text: "Correction: Priya replaces Jon. Never publish.",
          },
        ],
      },
    },
    {
      type: "toolCall",
      turnId: "t",
      toolCallId: "denied",
      toolName: "write",
      status: "inProgress",
    },
    {
      type: "toolCall",
      turnId: "t",
      toolCallId: "denied",
      toolName: "write",
      status: "failed",
      output: { error: "Permission denied" },
    },
  ];
  const events = payloads.map(
    (payload, i): AgentEvent => ({
      sessionId: "s",
      sequence: i + 1,
      sender: { kind: "user" },
      payload,
    }),
  );
  const original = JSON.stringify(events),
    view = memoryInput(events);
  expect(view).toHaveLength(2);
  expect(view[0]).toMatchObject({
    content:
      payloads[0]!.type === "echoCommand"
        ? payloads[0].command.type === "prompt"
          ? payloads[0].command.content
          : []
        : [],
  });
  expect(view[1]).toMatchObject({
    status: "failed",
    coverage: { error: "Permission denied" },
  });
  expect(view[1]).not.toHaveProperty("instruction");
  const projected = modelHistoryEvents(events);
  expect(JSON.stringify(projected)).toContain("Permission denied");
  expect(JSON.stringify(events)).toBe(original);
});

test("runtime error receipts preserve the provider denial reason in history", () => {
  const event: AgentEvent = {
    sessionId: "s",
    sequence: 1,
    sender: { kind: "agent" },
    payload: {
      type: "toolCall",
      turnId: "t",
      toolCallId: "provider-denial",
      toolName: "write",
      status: "failed",
      output: { runtimeOutcome: { isError: true, text: "Denied by user" } },
    },
  };
  expect(JSON.stringify(modelHistoryEvents([event]))).toContain(
    "Denied by user",
  );
});

// Audit rows 16-17: the summarizer needs the active turn's prompt, bounded, without touching originals.
const promptEvent = (
  turnId: string,
  text: string,
  kind: "user" | "agent" = "user",
): AgentEvent => ({
  sessionId: "s",
  sequence: 1,
  sender: { kind },
  payload: {
    type: "echoCommand",
    command: { type: "prompt", turnId, content: [{ type: "text", text }] },
  },
});
test("the active turn prompt is selected by turn id, joined from text parts and bounded", () => {
  const events = [
    promptEvent("t0", "Old goal"),
    promptEvent("t1", "Audit all 12 pages."),
  ];
  expect(activeTurnPrompt(events, "t1")).toEqual({
    ref: "turn:t1",
    text: "Audit all 12 pages.",
    truncated: false,
  });
  expect(activeTurnPrompt(events, "missing")).toBeNull();
  const long = activeTurnPrompt(
    [promptEvent("t2", "x".repeat(ACTIVE_PROMPT_MAX_CHARS + 500))],
    "t2",
  )!;
  expect(long.text).toHaveLength(ACTIVE_PROMPT_MAX_CHARS);
  expect(long.truncated).toBe(true);
  expect(
    activeTurnPrompt([promptEvent("t3", "agent echo", "agent")], "t3"),
  ).toBeNull();
  // The original event is untouched by the projection.
  expect(
    events[1]!.payload.type === "echoCommand" &&
      events[1]!.payload.command.type === "prompt" &&
      events[1]!.payload.command.content,
  ).toEqual([{ type: "text", text: "Audit all 12 pages." }]);
});
