// Real reducer with synthetic timestamps: chat totals survive UI eviction, duplicate replay, and late outcomes.
// No provider calls; pins independent counts, deduped saved bytes, working time excluding idle gaps.
import { expect, test } from "bun:test";
import { createTerminalState, reduceEvent } from "../scene/terminal.js";
import { contextMetrics } from "./fixtures/context-metrics.js";

test("chat totals survive turn and row eviction and replay without double counting", () => {
  const state = createTerminalState(),
    events = [];
  let sequence = 0;
  const send = (payload, time) => {
    const e = {
      sequence: ++sequence,
      createdAt: new Date(time).toISOString(),
      sender: { kind: "agent" },
      payload,
    };
    events.push(e);
    reduceEvent(state, e);
    reduceEvent(state, e);
  };
  for (let i = 0; i < 15; i++) {
    const turnId = "t" + i,
      base = i * 100000;
    send(
      { type: "echoCommand", command: { type: "prompt", turnId, content: [] } },
      base,
    );
    send(
      {
        type: "toolCall",
        turnId,
        toolCallId: "c" + i,
        toolName: "execute_code",
        title: "Code mode: execute_code",
        status: "inProgress",
        input: { code: "return 1;" },
      },
      base + 100,
    );
    for (let j = 0; j < 205; j++) {
      const toolCallId = `p${i}-${j}`;
      send(
        {
          type: "toolCall",
          turnId,
          toolCallId,
          toolName: "provider",
          status: "inProgress",
        },
        base + 200,
      );
      send(
        {
          type: "toolCall",
          turnId,
          toolCallId,
          toolName: "provider",
          status: "completed",
        },
        base + 300,
      );
    }
    send(
      {
        type: "toolCall",
        turnId,
        toolCallId: "c" + i,
        toolName: "execute_code",
        status: "completed",
        output: {
          metrics: { savedReads: 2, retrievalBytes: 100 },
          savedResult: {
            id: "shared",
            source: "source",
            available: true,
            bytes: 20,
          },
        },
      },
      base + 500,
    );
    send({ type: "turnEnd", turnId, stopReason: "endTurn" }, base + 1000);
  }
  expect(state.turns.length).toBe(12);
  expect(state.turns[0].clipped).toBe(true);
  const metrics = contextMetrics(state, "chat");
  expect(metrics).toMatchObject({
    dispatched: 3075,
    reads: 30,
    retrieved: 1500,
    lines: 15,
    completed: 15,
    wall: 6000,
    workingMs: 15000,
    bytes: 20,
    partial: false,
  });
  expect(metrics.saved.length).toBe(1);
  const replay = createTerminalState();
  for (const e of events) reduceEvent(replay, e);
  for (const e of events) reduceEvent(replay, e);
  expect(contextMetrics(replay, "chat")).toEqual(metrics);
  expect(
    JSON.stringify(
      [...state.metricsLedger.turns.values()].map((t) => [...t.rows.values()]),
    ),
  ).not.toContain("return 1;");
});
test("late outcomes update evicted turns and incomplete telemetry remains unknown", () => {
  const state = createTerminalState();
  let sequence = 0;
  const send = (p) =>
    reduceEvent(state, {
      sequence: ++sequence,
      createdAt: new Date(sequence * 1000).toISOString(),
      sender: { kind: "agent" },
      payload: p,
    });
  for (let i = 0; i < 13; i++) {
    const turnId = "t" + i;
    send({
      type: "echoCommand",
      command: { type: "prompt", turnId, content: [] },
    });
    if (i === 0) {
      send({
        type: "toolCall",
        turnId,
        toolCallId: "p",
        toolName: "provider",
        status: "inProgress",
      });
      send({
        type: "toolCall",
        turnId,
        toolCallId: "c",
        toolName: "execute_code",
        title: "Code mode: execute_code",
        status: "completed",
      });
    }
    send({ type: "turnEnd", turnId, stopReason: "endTurn" });
  }
  expect(contextMetrics(state, "chat").unresolvedTools).toBe(1);
  expect(
    send({ type: "unblocked", toolCallId: "p", outcome: "completed" }),
  ).toBe(true); // repaint even when the owning turn has left the UI
  expect(contextMetrics(state, "chat")).toMatchObject({
    unresolvedTools: 0,
    dispatched: 1,
    reads: null,
    retrieved: null,
    lines: null,
    wall: null,
  });
});
test("chat working time advances only for active turns and deduplicates discovered tools", () => {
  const state = createTerminalState();
  let sequence = 0;
  const send = (payload, time) =>
    reduceEvent(state, {
      sequence: ++sequence,
      createdAt: new Date(time).toISOString(),
      sender: { kind: "agent" },
      payload,
    });
  for (let i = 0; i < 2; i++) {
    const turnId = "live" + i,
      base = i * 10000;
    send(
      { type: "echoCommand", command: { type: "prompt", turnId, content: [] } },
      base,
    );
    send(
      {
        type: "toolCall",
        turnId,
        toolCallId: "s" + i,
        toolName: "search_tools",
        title: "Code mode: search_tools",
        status: "completed",
        content: [
          {
            type: "text",
            text: JSON.stringify({ tools: [{ name: "same_tool" }] }),
          },
        ],
      },
      base + 100,
    );
    if (i === 0) send({ type: "turnEnd", turnId, stopReason: "endTurn" }, 1000);
  }
  expect(contextMetrics(state, "chat", 12000)).toMatchObject({
    workingMs: 3000,
    status: "running",
    schemas: ["same_tool"],
  });
  expect(contextMetrics(state, "chat", 13000).workingMs).toBe(4000);
  send({ type: "turnEnd", turnId: "live1", stopReason: "endTurn" }, 13000);
  expect(contextMetrics(state, "chat", 99000).workingMs).toBe(4000);
});
test("local checkpoints and named saves do not count as provider calls", () => {
  const state = createTerminalState();
  let sequence = 0;
  const send = (payload) =>
    reduceEvent(state, {
      sequence: ++sequence,
      createdAt: new Date(sequence * 1000).toISOString(),
      sender: { kind: "agent" },
      payload,
    });
  send({
    type: "echoCommand",
    command: { type: "prompt", turnId: "t", content: [] },
  });
  send({
    type: "toolCall",
    turnId: "t",
    toolCallId: "local",
    toolName: "save result",
    title: "Q local: save result",
    status: "pending",
  });
  send({
    type: "toolCall",
    turnId: "t",
    toolCallId: "local",
    toolName: "save result",
    status: "inProgress",
  });
  send({
    type: "toolCall",
    turnId: "t",
    toolCallId: "local",
    toolName: "save result",
    status: "completed",
    output: {
      savedResult: { id: "saved", source: "brief", bytes: 42, available: true },
    },
  });
  for (const scope of ["chat", "turn"])
    expect(contextMetrics(state, scope)).toMatchObject({
      dispatched: 0,
      bytes: 42,
      active: 0,
      queued: 0,
    });
});
