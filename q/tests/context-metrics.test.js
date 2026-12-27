// Real event reducer and metrics: replay, missing telemetry, queue/approval states, failures, and clipped history.
import { expect, test } from "bun:test";
import { createTerminalState, reduceEvent } from "../scene/terminal.js";
import { contextMetrics } from "./fixtures/context-metrics.js";

test("metrics replay observations without inventing missing measurements", () => {
  const state = createTerminalState();
  let seq = 0;
  const send = (payload) => {
    const e = {
      sequence: ++seq,
      createdAt: new Date(seq * 1000).toISOString(),
      sender: { kind: "agent" },
      payload,
    };
    reduceEvent(state, e);
    reduceEvent(state, e);
  };
  send({
    type: "echoCommand",
    command: { type: "prompt", turnId: "t", content: [] },
  });
  send({
    type: "toolCall",
    turnId: "t",
    toolCallId: "c",
    toolName: "execute_code",
    title: "Code mode: execute_code",
    status: "inProgress",
    input: { code: "const x=1;\nreturn x;" },
  });
  send({
    type: "toolCall",
    turnId: "t",
    toolCallId: "p",
    toolName: "provider",
    status: "pending",
  });
  expect(contextMetrics(state)).toMatchObject({
    queued: 1,
    active: 0,
    dispatched: 0,
    reads: null,
    retrieved: null,
    lines: 2,
    running: 1,
  });
  send({
    type: "toolCall",
    turnId: "t",
    toolCallId: "p",
    toolName: "provider",
    status: "inProgress",
  });
  send({ type: "blocked", turnId: "t", toolCallId: "p", blockId: "b" });
  expect(contextMetrics(state)).toMatchObject({
    approvals: 1,
    active: 0,
    dispatched: 1,
  });
  send({ type: "unblocked", toolCallId: "p", outcome: "completed" });
  send({
    type: "toolCall",
    turnId: "t",
    toolCallId: "c",
    toolName: "execute_code",
    status: "failed",
    output: {
      metrics: { savedReads: 2, retrievalBytes: 128 },
      savedResult: { id: "s", source: "code", bytes: 30, available: true },
    },
  });
  expect(contextMetrics(state)).toMatchObject({
    reads: 2,
    retrieved: 128,
    bytes: 30,
    failed: 1,
    running: 0,
    wall: 5000,
    dispatched: 1,
  });
  send({
    type: "toolCall",
    turnId: "t",
    toolCallId: "d",
    title: "Code mode: search_tools",
    toolName: "search_tools",
    status: "completed",
    content: [
      {
        type: "text",
        text: JSON.stringify({ tools: [{ name: "one" }, { name: "one" }] }),
      },
    ],
  });
  expect(contextMetrics(state).schemas).toEqual(["one"]);
  state.turns[0].clipped = true;
  expect(contextMetrics(state).partial).toBe(true);
  send({
    type: "echoCommand",
    command: { type: "prompt", turnId: "next", content: [] },
  });
  expect(contextMetrics(state)).toMatchObject({
    bytes: 0,
    reads: 0,
    dispatched: 0,
    schemas: [],
  });
});
test("an ended turn reports unfinished work as unresolved rather than active", () => {
  const turn = {
    id: "t",
    status: "error",
    saved: [],
    rows: [
      {
        id: "c",
        root: true,
        label: "execute_code",
        status: "inProgress",
        lines: 1,
        started: 1000,
      },
      { id: "p", kind: "tool", status: "inProgress", started: 1100 },
      { id: "q", kind: "tool", status: "pending" },
      { id: "a", kind: "tool", status: "approval", started: 1200 },
    ],
  };
  expect(contextMetrics({ turns: [turn] })).toMatchObject({
    active: 0,
    queued: 0,
    approvals: 0,
    running: 0,
    unresolvedTools: 3,
    unresolvedCode: 1,
  });
});
test("empty code and terminal newlines do not create phantom generated lines", () => {
  for (const [code, lines] of [
    ["", 0],
    ["return 1;\n", 1],
    ["a\r\nb\r\n", 2],
    ["a\nb", 2],
  ]) {
    const state = createTerminalState();
    reduceEvent(state, {
      sequence: 1,
      payload: {
        type: "echoCommand",
        command: { type: "prompt", turnId: "t", content: [] },
      },
    });
    reduceEvent(state, {
      sequence: 2,
      payload: {
        type: "toolCall",
        turnId: "t",
        toolCallId: "c",
        title: "Code mode: execute_code",
        toolName: "execute_code",
        status: "inProgress",
        input: { code },
      },
    });
    expect(contextMetrics(state).lines).toBe(lines);
  }
});

test("invalid or legacy telemetry never turns into measured zero", () => {
  for (const metrics of [
    undefined,
    {},
    { savedReads: -1, retrievalBytes: 8 },
    { savedReads: 1.5, retrievalBytes: 8 },
    { savedReads: 1, retrievalBytes: NaN },
    { savedReads: 1, retrievalBytes: Infinity },
  ]) {
    const result = contextMetrics({
      turns: [
        {
          id: "t",
          status: "complete",
          saved: [],
          rows: [
            { root: true, label: "execute_code", status: "completed", metrics },
          ],
        },
      ],
    });
    expect(result.reads).toBeNull();
    expect(result.retrieved).toBeNull();
    expect(result.wall).toBeNull();
    expect(result.lines).toBeNull();
  }
});

test("overlapping wall times are summed intervals rather than elapsed turn time", () => {
  const metrics = { savedReads: 0, retrievalBytes: 0 };
  const m = contextMetrics({
    turns: [
      {
        id: "t",
        status: "complete",
        started: 0,
        ended: 4000,
        saved: [],
        rows: [
          {
            id: "a",
            root: true,
            label: "execute_code",
            status: "completed",
            started: 1000,
            ended: 3000,
            lines: 2,
            metrics,
          },
          {
            id: "b",
            root: true,
            label: "execute_code",
            status: "failed",
            started: 2000,
            ended: 4000,
            lines: 1,
            metrics,
          },
        ],
      },
    ],
  });
  expect(m.wall).toBe(4000);
  expect(m.completed).toBe(1);
  expect(m.failed).toBe(1);
  expect(m.lines).toBe(3);
});

test("retention limits flag partial metrics without counting refused or malformed sizes", () => {
  const state = createTerminalState();
  let sequence = 0;
  const send = (payload) =>
    reduceEvent(state, { sequence: ++sequence, payload });
  send({
    type: "echoCommand",
    command: { type: "prompt", turnId: "t", content: [] },
  });
  const refs = [
    { id: "refused", source: "s", bytes: 50, available: false },
    { id: "bad", source: "s", bytes: -4, available: true },
    ...Array.from({ length: 130 }, (_, i) => ({
      id: "saved" + i,
      source: "s",
      bytes: 10,
      available: true,
    })),
  ];
  send({
    type: "toolCall",
    turnId: "t",
    toolCallId: "c",
    title: "Code mode: execute_code",
    toolName: "execute_code",
    status: "completed",
    content: [{ type: "text", text: JSON.stringify({ savedResults: refs }) }],
  });
  const m = contextMetrics(state);
  expect(m.partial).toBe(true);
  expect(m.saved.length).toBe(127);
  expect(m.bytes).toBe(1270);
});

test("incremental replay and complete replay produce identical latest-turn metrics across turn eviction", () => {
  const events = [];
  let sequence = 0;
  for (let turn = 0; turn < 15; turn++) {
    const id = "t" + turn;
    events.push({
      sequence: ++sequence,
      createdAt: new Date(sequence * 1000).toISOString(),
      payload: {
        type: "echoCommand",
        command: { type: "prompt", turnId: id, content: [] },
      },
    });
    events.push({
      sequence: ++sequence,
      createdAt: new Date(sequence * 1000).toISOString(),
      payload: {
        type: "toolCall",
        turnId: id,
        toolCallId: "c" + turn,
        toolName: "execute_code",
        title: "Code mode: execute_code",
        status: "inProgress",
        input: { code: "return 1;" },
      },
    });
    events.push({
      sequence: ++sequence,
      createdAt: new Date(sequence * 1000).toISOString(),
      payload: {
        type: "toolCall",
        turnId: id,
        toolCallId: "c" + turn,
        toolName: "execute_code",
        status: "completed",
        output: {
          metrics: { savedReads: turn, retrievalBytes: turn * 10 },
          savedResult: {
            id: "r" + turn,
            source: "execute_code",
            bytes: turn + 1,
            available: true,
          },
        },
      },
    });
    events.push({
      sequence: ++sequence,
      createdAt: new Date(sequence * 1000).toISOString(),
      payload: { type: "turnEnd", turnId: id, stopReason: "endTurn" },
    });
  }
  const incremental = createTerminalState();
  for (let i = 0; i < events.length; i++) {
    reduceEvent(incremental, events[i]);
    reduceEvent(incremental, events[i]);
    const replay = createTerminalState();
    for (const event of events.slice(0, i + 1)) reduceEvent(replay, event);
    expect(contextMetrics(incremental)).toEqual(contextMetrics(replay));
  }
  expect(incremental.turns.length).toBe(12);
  expect(contextMetrics(incremental)).toMatchObject({
    turnId: "t14",
    reads: 14,
    retrieved: 140,
    bytes: 15,
    completed: 1,
    wall: 1000,
  });
});

test("mixed historical and measured executions hide incomplete retrieval totals until all executions are measured", () => {
  const rows = [
    {
      id: "old",
      root: true,
      label: "execute_code",
      status: "completed",
      started: 1,
      ended: 2,
      lines: 1,
    },
    {
      id: "new",
      root: true,
      label: "execute_code",
      status: "completed",
      started: 3,
      ended: 4,
      lines: 1,
      metrics: { savedReads: 3, retrievalBytes: 900 },
    },
  ];
  const state = { turns: [{ id: "t", status: "complete", rows, saved: [] }] };
  expect(contextMetrics(state)).toMatchObject({
    reads: null,
    retrieved: null,
    completed: 2,
    wall: 2,
  });
  rows[0].metrics = { savedReads: 1, retrievalBytes: 100 };
  expect(contextMetrics(state)).toMatchObject({ reads: 4, retrieved: 1000 });
});

test("missing or reversed execution timestamps hide wall time rather than reporting zero", () => {
  for (const [started, ended] of [
    [undefined, 10],
    [10, undefined],
    [20, 10],
    [NaN, 10],
  ]) {
    const state = {
      turns: [
        {
          id: "t",
          status: "complete",
          saved: [],
          rows: [
            {
              root: true,
              label: "execute_code",
              status: "completed",
              started,
              ended,
              lines: 1,
              metrics: { savedReads: 0, retrievalBytes: 0 },
            },
          ],
        },
      ],
    };
    expect(contextMetrics(state).wall).toBeNull();
  }
});

test("older duplicate sequence events cannot overwrite settled metrics", () => {
  const state = createTerminalState();
  const prompt = {
    sequence: 1,
    payload: {
      type: "echoCommand",
      command: { type: "prompt", turnId: "t", content: [] },
    },
  };
  const begin = {
    sequence: 2,
    createdAt: new Date(1000).toISOString(),
    payload: {
      type: "toolCall",
      turnId: "t",
      toolCallId: "c",
      title: "Code mode: execute_code",
      toolName: "execute_code",
      status: "inProgress",
      input: { code: "return 1;" },
    },
  };
  const end = {
    sequence: 3,
    createdAt: new Date(2000).toISOString(),
    payload: {
      type: "toolCall",
      turnId: "t",
      toolCallId: "c",
      toolName: "execute_code",
      status: "completed",
      output: { metrics: { savedReads: 1, retrievalBytes: 20 } },
    },
  };
  for (const e of [prompt, begin, end, begin, end]) reduceEvent(state, e);
  expect(contextMetrics(state)).toMatchObject({
    reads: 1,
    retrieved: 20,
    running: 0,
    completed: 1,
    wall: 1000,
    lines: 1,
  });
});
