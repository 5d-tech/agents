// Auto gating (chat 8b100bb4): a status question restarted a 3-turn read-only run, and read churn (results.save, q.state writes, checkpoint
// saves that only moved a cursor) reset the stall guard for six turns, then the pause note said "stopped" and "stays on" at once.
// Real: the Auto replay (autoSnapshot), progress fingerprint, decision and note functions over synthetic chat logs. Nothing is faked.
// The chained, built-server path is in auto-mode.test.ts ("a status question while Auto is on answers in one turn ...").
// Accepts: status and summary questions; edits, tests, completed steps and files as progress. Rejects: action prompts, mixed
// status-and-action prompts and long messages as status; reads, saved results, q.state and cursor-only checkpoints as progress.
import { describe, expect, test } from "bun:test";
import type { AgentEvent, JsonObject } from "@portal-protocol/core/v1";
import {
  AUTO_STALL_LIMIT,
  autoSnapshot,
  decideAuto,
  isStatusQuestion,
  progressFingerprint,
  stopNote,
} from "../src/auto-mode.ts";

let seq = 0;
const at = (
  payload: AgentEvent["payload"],
  kind: "agent" | "user" = "agent",
): AgentEvent => ({
  sessionId: "auto-gating",
  sequence: ++seq,
  createdAt: "2026-12-27T00:00:00Z",
  sender: { kind },
  payload,
});
/** One completed local record, as recordLocal writes it. */
const local = (qLocal: JsonObject): AgentEvent => {
  const id = `local-${++seq}`;
  return at({
    type: "toolCall",
    turnId: "t",
    toolCallId: id,
    toolName: "record",
    title: "Q local: record",
    status: "completed",
    output: { qLocal },
  });
};
const prompt = (text: string, turnId: string) =>
  at(
    {
      type: "echoCommand",
      command: { type: "prompt", turnId, content: [{ type: "text", text }] },
    },
    "user",
  );
const autoOn = () =>
  at(
    {
      type: "echoCommand",
      command: {
        type: "custom",
        turnId: "toggle",
        sceneId: "scene",
        name: "q.autoMode",
        data: { enabled: true },
      },
    },
    "user",
  );
const checkpoint = (fields: JsonObject) =>
  local({
    kind: "checkpoint",
    name: "goal",
    status: "active",
    completed: [],
    pending: [],
    decisions: [],
    cursor: null,
    ...fields,
  });

describe("status questions", () => {
  test.each([
    "what have we accomplished",
    "What have we accomplished so far?",
    "status?",
    "Status update",
    "what did you change?",
    "where are we at?",
    "summarize what you did",
    "how's it going?",
    "what's left?",
    "did you fix it?",
    "is it done?",
    "so what did you change? where are we?",
    "can you give me a recap",
  ])("%p is a status question", (text) => {
    expect(isStatusQuestion(text)).toBe(true);
  });

  test.each([
    "keep going",
    "continue",
    "build the evil croaker fork",
    "fix the persona line",
    "what have we accomplished? keep going",
    "status? then fix the persona",
    "fork croaker into Evil Croaker",
    "what is the capital of France?",
    "change the font to serif",
    "",
    `what did you change? ${"and why ".repeat(40)}`,
  ])("%p is not a status question", (text) => {
    expect(isStatusQuestion(text)).toBe(false);
  });

  test.each([
    ["what did you change, and implement the remaining features", false],
    ["what did you change and finish the rest", false],
    ["what did you change, and what is left?", true],
  ])("%p is a status question: %p", (text, status) => {
    expect(isStatusQuestion(text)).toBe(status);
  });

  test("with Auto on, a status question starts no run and a work prompt does", () => {
    const status = autoSnapshot([
      autoOn(),
      prompt("what have we accomplished", "s1"),
    ]);
    expect(status.enabled).toBe(true);
    expect(status.run.active).toBe(false);
    expect(status.run.informational).toBe(true);
    const work = autoSnapshot([autoOn(), prompt("keep going", "w1")]);
    expect(work.run.active).toBe(true);
    expect(work.run.goal).toBe("keep going");
  });
});

describe("progress the stall guard counts", () => {
  const start = [checkpoint({ revision: 1, completed: ["forked croaker"] })];
  const fp = (...events: AgentEvent[]) =>
    progressFingerprint([...start, ...events]);
  const base = fp();

  test("read churn does not count: saved results, q.state writes, cursor and pending rewrites", () => {
    // Regression: each of these used to change the fingerprint and reset the stall count.
    expect(fp(local({ kind: "saved", id: "s1" }))).toBe(base);
    expect(
      fp(local({ kind: "cellState", op: "set", key: "slice-7", json: '"x"' })),
    ).toBe(base);
    expect(
      fp(
        checkpoint({
          revision: 2,
          completed: ["forked croaker"],
          cursor: { line: 4200 },
          pending: ["read 4200-4500"],
        }),
      ),
    ).toBe(base);
  });

  test("real work counts: a fork edit, a fork test, a completed step, a decision, a status change and a file version", () => {
    const progressed = [
      fp(local({ kind: "forkEdits", id: "e1", files: {} })),
      fp(local({ kind: "forkTest", phase: "finished", testId: "t1" })),
      fp(
        checkpoint({
          revision: 2,
          completed: ["forked croaker", "patched persona"],
        }),
      ),
      fp(
        checkpoint({
          revision: 2,
          completed: ["forked croaker"],
          decisions: ["persona at dist/agent.js:12345"],
        }),
      ),
      fp(
        checkpoint({
          revision: 2,
          completed: ["forked croaker"],
          status: "blocked",
        }),
      ),
      fp(
        local({ kind: "fork", status: "editing", pending: { sha256: "abc" } }),
      ),
      fp(
        at({
          type: "fileAdded",
          path: "out.md",
          sha256: "f1",
          size: 1,
          mimeType: "text/markdown",
        }),
      ),
    ];
    for (const p of progressed) expect(p).not.toBe(base);
  });

  test("two continued turns of read churn pause the run as stalled", () => {
    const churn = fp(
      local({ kind: "saved", id: "s2" }),
      local({ kind: "cellState", op: "set", key: "k", json: "1" }),
    );
    const turn = (n: number, stalls: number) =>
      decideAuto({
        enabled: true,
        active: true,
        turn: n,
        maxTurns: 8,
        stalls,
        previousFingerprint: base,
        fingerprint: churn,
        outcome: "clean",
        checkpoints: [{ status: "active" }],
        carriedActive: true,
      });
    const second = turn(2, 0);
    expect(second).toMatchObject({ next: true, stalls: 1 });
    expect(turn(3, second.stalls)).toMatchObject({
      next: false,
      reason: "stalled",
      stalls: AUTO_STALL_LIMIT,
    });
  });
});

describe("the pause note", () => {
  test("a stall says Auto paused for lack of edits or build progress and what a reply does", () => {
    expect(stopNote("stalled", 3, 8)).toBe(
      "Auto paused after 2 turns with no edits or build progress. Reply to steer the next step, or turn Auto off.",
    );
  });

  test.each([
    "stalled",
    "maxTurns",
    "blocked",
  ] as const)("the %p note never says stopped and stays on at once", (reason) => {
    // Regression: "Auto mode stopped … Auto stays on" contradicted itself.
    const note = String(stopNote(reason, 8, 8));
    expect(note.startsWith("Auto paused")).toBe(true);
    expect(note).not.toContain("stopped");
    expect(note).not.toContain("stays on");
  });
});
