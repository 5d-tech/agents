// Real usage accumulator and scene reducer; synthetic provider payloads pin unknown/failure/overflow and replay accounting.
import { expect, test } from "bun:test";
import { foldUsage } from "../scene/request-usage.js";
import {
  createTerminalState,
  reduceEvent,
  tokenLabel,
} from "../scene/terminal.js";
import { ModelUsage } from "../src/usage.ts";

const fold = (snaps) => snaps.reduce((u, d) => foldUsage(u, d), undefined);

import { contextMetrics } from "./fixtures/context-metrics.js";

test("missing and invalid usage never becomes a zero total", async () => {
  for (const usage of [
    undefined,
    {},
    { prompt_tokens: 1 },
    { prompt_tokens: "1", completion_tokens: 2 },
    { prompt_tokens: -1, completion_tokens: 2 },
    { prompt_tokens: 1.2, completion_tokens: 2 },
  ]) {
    const snapshots = [];
    const meter = new ModelUsage((s) => snapshots.push(s));
    await meter.request(async () => JSON.stringify({ usage }));
    await meter.request(async () =>
      JSON.stringify({ usage: { prompt_tokens: 7, completion_tokens: 2 } }),
    );
    expect(meter.total()).toBeUndefined();
    expect(snapshots.at(-1)?.complete).toBe(false);
  }
});
test("requests preserve exact usage but hide totals while pending or after missing replies", async () => {
  const snapshots = [];
  const meter = new ModelUsage((s) => snapshots.push(s));
  await meter.request(async () =>
    JSON.stringify({ usage: { prompt_tokens: 12, completion_tokens: 3 } }),
  );
  expect(meter.total()).toEqual({ inputTokens: 12, outputTokens: 3 });
  await meter.request(async () => {
    expect(meter.total()).toBeUndefined();
    return JSON.stringify({
      usage: { prompt_tokens: 0, completion_tokens: 0 },
    });
  });
  expect(meter.total()).toEqual({ inputTokens: 12, outputTokens: 3 });
  await expect(
    meter.request(async () => {
      throw new Error("network");
    }),
  ).rejects.toThrow("network");
  expect(meter.total()).toBeUndefined();
  expect(snapshots.at(-1)?.complete).toBe(false);
});
test("malformed JSON and overflowing sums remain unknown", async () => {
  const malformed = new ModelUsage(() => {});
  await expect(malformed.request(async () => "bad")).rejects.toThrow();
  expect(malformed.total()).toBeUndefined();
  const meter = new ModelUsage(() => {});
  for (let i = 0; i < 2; i++)
    await meter.request(async () =>
      JSON.stringify({
        usage: { prompt_tokens: Number.MAX_SAFE_INTEGER, completion_tokens: 0 },
      }),
    );
  expect(meter.total()).toBeUndefined();
});
test("chat tokens survive eviction and replay while unknown turns hide the total", () => {
  const state = createTerminalState();
  let seq = 0;
  const events = [];
  const emit = (payload) => {
    const e = {
      sequence: ++seq,
      createdAt: new Date(seq * 1000).toISOString(),
      payload,
    };
    events.push(e);
    reduceEvent(state, e);
  };
  for (let i = 0; i < 15; i++) {
    emit({
      type: "echoCommand",
      command: { type: "prompt", turnId: String(i), content: [] },
    });
    emit({
      type: "custom",
      turnId: String(i),
      name: "q.usage",
      data: {
        version: 1,
        complete: true,
        inputTokens: 100 + i,
        outputTokens: 2,
      },
    });
    emit({
      type: "turnEnd",
      turnId: String(i),
      stopReason: i === 0 ? "error" : "endTurn",
    });
  }
  expect(state.turns.length).toBe(12);
  expect(contextMetrics(state, "chat")?.inputTokens).toBe(1605);
  expect(contextMetrics(state, "chat")?.outputTokens).toBe(30);
  expect(contextMetrics(state, "turn")?.inputTokens).toBe(114);
  const replay = createTerminalState();
  for (const e of events) {
    reduceEvent(replay, e);
    reduceEvent(replay, e);
  }
  expect(contextMetrics(replay, "chat")?.inputTokens).toBe(1605);
  emit({
    type: "echoCommand",
    command: { type: "prompt", turnId: "missing", content: [] },
  });
  emit({
    type: "turnEnd",
    turnId: "missing",
    stopReason: "error",
    usage: { inputTokens: 0, outputTokens: 0 },
  });
  expect(contextMetrics(state, "chat")?.inputTokens).toBeNull();
  expect(contextMetrics(state, "turn")?.inputTokens).toBeNull();
});
test("cell labels show a shared request once and reject missing counts", () => {
  expect(
    tokenLabel({ first: true, shared: 1, inputTokens: 1234, outputTokens: 56 }),
  ).toBe("1,234 in · 56 out");
  expect(
    tokenLabel({ first: true, shared: 2, inputTokens: 1, outputTokens: 2 }),
  ).toBe("1 in · 2 out · shared across 2 cells");
  expect(
    tokenLabel({ first: false, shared: 2, inputTokens: 1, outputTokens: 2 }),
  ).toBe("");
  expect(tokenLabel({ first: true, inputTokens: 1 })).toBe("");
});

test("request records reconcile answers, continuations and shared tool responses exactly once", async () => {
  const snapshots = [];
  const meter = new ModelUsage((s) => snapshots.push(s));
  for (const response of [
    {
      usage: { prompt_tokens: 11, completion_tokens: 3 },
      choices: [{ message: { tool_calls: [{}, {}] } }],
    },
    {
      usage: { prompt_tokens: 17, completion_tokens: 5 },
      choices: [{ finish_reason: "length", message: { content: "Partial" } }],
    },
    {
      usage: { prompt_tokens: 23, completion_tokens: 7 },
      choices: [{ message: { content: "Finished" } }],
    },
    { usage: { prompt_tokens: 29, completion_tokens: 9 }, choices: [] },
  ])
    await meter.request(async () => JSON.stringify(response));
  const records = fold(snapshots).records;
  expect(records.map((r) => [r.request, r.kind])).toEqual([
    [1, "tools"],
    [2, "answer"],
    [3, "answer"],
    [4, "response"],
  ]);
  expect(records.reduce((n, r) => n + r.inputTokens, 0)).toBe(80);
  expect(records.reduce((n, r) => n + r.outputTokens, 0)).toBe(24);
  expect(meter.total()).toEqual({ inputTokens: 80, outputTokens: 24 });
  await expect(
    meter.request(async () => {
      throw new Error("lost");
    }),
  ).rejects.toThrow("lost");
  expect(fold(snapshots).records.at(-1)).toMatchObject({
    request: 5,
    kind: "response",
    status: "failed",
    phase: "default",
    durationMs: expect.any(Number),
  });
  expect(meter.total()).toBeUndefined();
});

test("inline attribution omits answers but retains evicted cells without duplicating shared requests", async () => {
  const { unassignedUsage, olderUsage } = await import(
    "../scene/request-usage.js"
  );
  const records = [
    { request: 1, kind: "tools", inputTokens: 11, outputTokens: 3 },
    { request: 2, kind: "answer", inputTokens: 17, outputTokens: 5 },
    { request: 3, status: "failed" },
  ];
  const ledger = { usage: { records } };
  const first = { usage: { ...records[0], first: true } },
    shared = { usage: { ...records[0], first: false } };
  expect(unassignedUsage({ rows: [first, shared] }, ledger)).toEqual([]);
  expect(unassignedUsage({ rows: [shared] }, ledger)).toEqual([records[0]]);
  const state = {
    turns: [{ id: "new" }],
    metricsLedger: {
      turns: new Map([
        [
          "old",
          {
            id: "old",
            usage: { complete: true, inputTokens: 28, outputTokens: 8 },
          },
        ],
      ]),
    },
  };
  expect(olderUsage(state)).toEqual({
    turns: 1,
    inputTokens: 28,
    outputTokens: 8,
  });
  state.metricsLedger.turns.get("old").usage.complete = false;
  expect(olderUsage(state)).toBeNull();
});

test("work subtotal excludes answers and hides unknown or pending work", async () => {
  const { workUsage } = await import("../scene/request-usage.js");
  const records = [
    {
      request: 1,
      kind: "tools",
      status: "received",
      inputTokens: 11,
      outputTokens: 3,
    },
    {
      request: 2,
      kind: "tools",
      status: "received",
      inputTokens: 17,
      outputTokens: 5,
    },
    {
      request: 3,
      kind: "answer",
      status: "received",
      inputTokens: 23,
      outputTokens: 7,
    },
  ];
  expect(workUsage({ usage: { records } })).toEqual({
    inputTokens: 28,
    outputTokens: 8,
  });
  expect(workUsage({ usage: { records: [records[2]] } })).toBeNull();
  expect(
    workUsage({
      usage: { records: [...records, { kind: "response", status: "pending" }] },
    }),
  ).toBeNull();
  expect(
    workUsage({
      usage: { records: [...records, { kind: "tools", status: "received" }] },
    }),
  ).toBeNull();
});

test("memory requests retain separate exact usage and unknown memory usage poisons combined totals", async () => {
  const snapshots = [];
  const meter = new ModelUsage((s) => snapshots.push(s));
  await meter.request(async () =>
    JSON.stringify({
      model: "main",
      usage: { prompt_tokens: 11, completion_tokens: 3 },
    }),
  );
  await meter.request(
    async () =>
      JSON.stringify({
        model: "cheap",
        usage: { prompt_tokens: 7, completion_tokens: 2 },
      }),
    { phase: "memory", model: "memory" },
  );
  expect(meter.total()).toEqual({ inputTokens: 18, outputTokens: 5 });
  expect(
    fold(snapshots).records.map(
      ({ phase, model, inputTokens, outputTokens }) => ({
        phase,
        model,
        inputTokens,
        outputTokens,
      }),
    ),
  ).toEqual([
    { phase: "default", model: "main", inputTokens: 11, outputTokens: 3 },
    { phase: "memory", model: "cheap", inputTokens: 7, outputTokens: 2 },
  ]);
  await meter.request(
    async () => JSON.stringify({ model: "cheap", choices: [] }),
    { phase: "memory" },
  );
  expect(meter.total()).toBeUndefined();
  expect(fold(snapshots).records[2].phase).toBe("memory");
});
