// Scene-side state for nested fork tests: chunks reassemble; out-of-order, duplicate, foreign and over-limit data is ignored.
import { expect, test } from "bun:test";
import {
  applyFrameMessage,
  forkTestEntry,
  LIMITS,
  reduceForkTest,
} from "../scene/fork-test-state.js";
import {
  createTerminalState,
  reduceEvent,
  snapshotHistory,
} from "../scene/terminal.js";
import {
  MAX_SCENE_BYTES,
  MAX_SCENE_CHUNK_BYTES,
  MAX_SCENE_CHUNKS,
  sceneChunks,
} from "../src/fork-relay.ts";

const turn = () => ({ id: "t", forkTests: undefined });
const start = (t, testId = "A", outcome = "running") =>
  reduceForkTest(t, "q.forkTest", { testId, test: { outcome } });
const chunk = (testId, index, count, text, sceneId = "s1") => ({
  testId,
  sceneId,
  index,
  count,
  text,
});

test("scene chunks reassemble to the exact page, including multibyte text", () => {
  const html =
    "<p>é😀 " + "x".repeat(70_000) + "</p>\n".repeat(50) + "😀".repeat(9000);
  const parts = sceneChunks(html);
  expect(parts.length).toBeGreaterThan(3);
  const t = turn();
  start(t);
  parts.forEach((text, i) => {
    expect(
      reduceForkTest(t, "q.forkScene", chunk("A", i, parts.length, text)),
    ).toBe(true);
  });
  expect(forkTestEntry(t, "A").html).toBe(html);
  expect(forkTestEntry(t, "A").scenePending).toBeUndefined();
});

test("out-of-order, duplicate and foreign chunks are ignored and never corrupt the page", () => {
  const t = turn();
  start(t);
  start(t, "B");
  // A chunk before the first one, and a chunk for a test nobody announced.
  expect(reduceForkTest(t, "q.forkScene", chunk("A", 1, 3, "two"))).toBe(false);
  expect(reduceForkTest(t, "q.forkScene", chunk("ghost", 0, 1, "ghost"))).toBe(
    false,
  );
  expect(reduceForkTest(t, "q.forkScene", chunk("A", 0, 3, "one-"))).toBe(true);
  // Duplicate of the first chunk, a skipped chunk, a foreign scene id and a changed count.
  expect(reduceForkTest(t, "q.forkScene", chunk("A", 0, 3, "dup-"))).toBe(
    false,
  );
  expect(reduceForkTest(t, "q.forkScene", chunk("A", 2, 3, "three"))).toBe(
    false,
  );
  expect(
    reduceForkTest(t, "q.forkScene", chunk("A", 1, 3, "evil", "other-scene")),
  ).toBe(false);
  expect(reduceForkTest(t, "q.forkScene", chunk("A", 1, 4, "evil"))).toBe(
    false,
  );
  // Another test's chunks do not interleave into this one.
  expect(reduceForkTest(t, "q.forkScene", chunk("B", 0, 2, "b-"))).toBe(true);
  expect(reduceForkTest(t, "q.forkScene", chunk("A", 1, 3, "two-"))).toBe(true);
  expect(reduceForkTest(t, "q.forkScene", chunk("A", 1, 3, "two-again"))).toBe(
    false,
  );
  expect(reduceForkTest(t, "q.forkScene", chunk("A", 2, 3, "three"))).toBe(
    true,
  );
  expect(forkTestEntry(t, "A").html).toBe("one-two-three");
  // Finished: later chunks are ignored.
  expect(reduceForkTest(t, "q.forkScene", chunk("A", 0, 1, "late"))).toBe(
    false,
  );
  expect(forkTestEntry(t, "A").html).toBe("one-two-three");
  expect(forkTestEntry(t, "B").html).toBeUndefined();
});

test("malformed or oversized chunks are rejected", () => {
  const t = turn();
  start(t);
  for (const bad of [
    chunk("A", -1, 2, "x"),
    chunk("A", 0, 0, "x"),
    chunk("A", 0, LIMITS.maxChunks + 1, "x"),
    chunk("A", 0, 2, 5),
    chunk("A", 0, 2, "x".repeat(LIMITS.maxChunkChars + 1)),
    chunk("A", 2, 2, "x"),
  ])
    expect(reduceForkTest(t, "q.forkScene", bad)).toBe(false);
  expect(forkTestEntry(t, "A").scenePending).toBeUndefined();
});

test("events are accepted only in order; a gap, repeat or non-object is ignored", () => {
  const t = turn();
  start(t);
  const ev = (
    seq,
    event = { sequence: seq + 1, payload: { type: "messageEnd" } },
  ) => reduceForkTest(t, "q.forkEvent", { testId: "A", seq, event });
  expect(ev(1)).toBe(false);
  expect(ev(0)).toBe(true);
  expect(ev(0)).toBe(false);
  expect(ev(2)).toBe(false);
  expect(ev(1, "nope")).toBe(false);
  expect(ev(1)).toBe(true);
  expect(forkTestEntry(t, "A").events.map((e) => e.sequence)).toEqual([1, 2]);
  expect(
    reduceForkTest(t, "q.forkEvent", { testId: "ghost", seq: 0, event: {} }),
  ).toBe(false);
});

test("a clipped event is kept and counted so the panel can say so", () => {
  const t = turn();
  start(t);
  reduceForkTest(t, "q.forkEvent", {
    testId: "A",
    seq: 0,
    clipped: true,
    event: { payload: { type: "clipped", originalBytes: 90000, preview: "…" } },
  });
  expect(forkTestEntry(t, "A").clipped).toBe(1);
  expect(forkTestEntry(t, "A").events.length).toBe(1);
});

test("events past the display limit are counted as omitted and the sequence keeps lining up", () => {
  const t = turn();
  start(t);
  for (let i = 0; i < LIMITS.maxEvents + 3; i++)
    reduceForkTest(t, "q.forkEvent", {
      testId: "A",
      seq: i,
      event: { sequence: i + 1, payload: { type: "x" } },
    });
  const e = forkTestEntry(t, "A");
  expect(e.events.length).toBe(LIMITS.maxEvents);
  expect(e.omitted).toBe(3);
});

test("a late running snapshot never replaces a finished result", () => {
  const t = turn();
  start(t, "A", "passed");
  expect(start(t, "A", "running")).toBe(false);
  expect(forkTestEntry(t, "A").test.outcome).toBe("passed");
  expect(
    reduceForkTest(t, "q.forkTest", {
      testId: "A",
      test: { outcome: "failed" },
    }),
  ).toBe(true);
});

test("frame messages become capped, de-duplicated display state", () => {
  const entry = { captured: [], errors: [] };
  expect(
    applyFrameMessage(entry, { type: "send", name: "n", preview: "{}" }),
  ).toBe(true);
  expect(
    applyFrameMessage(entry, { type: "send", name: "n", preview: "{}" }),
  ).toBe(false);
  for (let i = 0; i < 40; i++)
    applyFrameMessage(entry, { type: "send", name: "n" + i, preview: "{}" });
  expect(entry.captured.length).toBe(LIMITS.maxCaptured);
  applyFrameMessage(entry, { type: "error", kind: "render", message: "boom" });
  expect(entry.errors).toEqual([{ name: "render", text: "boom" }]);
  expect(applyFrameMessage(entry, { type: "ready" })).toBe(false);
});

test("replaying chat history rebuilds the recorded run from the chunks and events, and the recorded state survives a snapshot", () => {
  const html = "<p>recorded page</p>" + "y".repeat(40_000);
  const parts = sceneChunks(html);
  const s = createTerminalState();
  let seq = 0;
  const send = (payload) =>
    reduceEvent(s, {
      sequence: ++seq,
      sender: { kind: "agent" },
      createdAt: "2026-01-01T00:00:00Z",
      payload,
    });
  send({
    type: "echoCommand",
    command: {
      type: "prompt",
      turnId: "r",
      content: [{ type: "text", text: "review" }],
    },
  });
  send({
    type: "custom",
    turnId: "r",
    name: "q.forkTest",
    data: { testId: "A", test: { outcome: "passed", prompts: [] } },
  });
  parts.forEach((text, index) => {
    send({
      type: "custom",
      turnId: "r",
      name: "q.forkScene",
      data: chunk("A", index, parts.length, text),
    });
  });
  for (let i = 0; i < 3; i++)
    send({
      type: "custom",
      turnId: "r",
      name: "q.forkEvent",
      data: {
        testId: "A",
        seq: i,
        event: { sequence: i + 1, payload: { type: "messageEnd", n: i } },
      },
    });
  const entry = forkTestEntry(s.turns[0], "A");
  expect(entry.html).toBe(html);
  expect(entry.events.map((e) => e.payload.n)).toEqual([0, 1, 2]);
  // Replaying the same durable events again changes nothing.
  const again = JSON.stringify(s.turns);
  for (let i = 1; i <= seq; i++)
    reduceEvent(s, {
      sequence: i,
      sender: { kind: "agent" },
      payload: {
        type: "custom",
        turnId: "r",
        name: "q.forkEvent",
        data: { testId: "A", seq: 0, event: {} },
      },
    });
  expect(JSON.stringify(s.turns)).toBe(again);
});

test("after a scene upgrade the recorded run comes back through q.bootstrap: page, events and relay counts, and a later event still lines up", () => {
  const html = "<p>recorded page</p>" + "z".repeat(50_000);
  const parts = sceneChunks(html);
  const events = [];
  let seq = 0;
  const add = (payload) =>
    events.push({
      sequence: ++seq,
      sender: { kind: "agent" },
      createdAt: "2026-01-01T00:00:00Z",
      payload,
    });
  add({
    type: "echoCommand",
    command: {
      type: "prompt",
      turnId: "r",
      content: [{ type: "text", text: "review" }],
    },
  });
  add({
    type: "custom",
    turnId: "r",
    name: "q.forkTest",
    data: {
      testId: "A",
      reviewId: "rev",
      test: { outcome: "passed", prompts: [] },
      relay: { omittedEvents: 4 },
    },
  });
  parts.forEach((text, index) => {
    add({
      type: "custom",
      turnId: "r",
      name: "q.forkScene",
      data: chunk("A", index, parts.length, text),
    });
  });
  for (let i = 0; i < 3; i++)
    add({
      type: "custom",
      turnId: "r",
      name: "q.forkEvent",
      data: {
        testId: "A",
        seq: i,
        event: { sequence: i + 1, payload: { type: "messageEnd", n: i } },
      },
    });
  add({
    type: "echoCommand",
    command: {
      type: "prompt",
      turnId: "next",
      content: [{ type: "text", text: "next" }],
    },
  });
  const snapshot = snapshotHistory(events);
  const fresh = createTerminalState();
  for (
    let index = 0, count = Math.ceil(snapshot.length / 16384);
    index < count;
    index++
  )
    reduceEvent(fresh, {
      sequence: ++seq,
      payload: {
        type: "custom",
        name: "q.bootstrap",
        data: {
          index,
          count,
          text: snapshot.slice(index * 16384, (index + 1) * 16384),
        },
      },
    });
  const entry = forkTestEntry(fresh.turns[0], "A");
  expect(entry.html).toBe(html);
  expect(entry.events.map((e) => e.payload.n)).toEqual([0, 1, 2]);
  expect(entry.reviewId).toBe("rev");
  expect(entry.relay.omittedEvents).toBe(4);
  // The next live event for this test continues the sequence instead of being rejected as out of order.
  expect(
    reduceEvent(fresh, {
      sequence: ++seq,
      payload: {
        type: "custom",
        turnId: "r",
        name: "q.forkEvent",
        data: {
          testId: "A",
          seq: 3,
          event: { sequence: 4, payload: { type: "messageEnd", n: 3 } },
        },
      },
    }),
  ).toBe(true);
  expect(forkTestEntry(fresh.turns[0], "A").events.length).toBe(4);
});

test("a flooding page is shown as one capped page error, de-duplicated", () => {
  const entry = { captured: [], errors: [] };
  expect(applyFrameMessage(entry, { type: "flood" })).toBe(true);
  expect(applyFrameMessage(entry, { type: "flood" })).toBe(false);
  expect(entry.errors).toEqual([
    {
      name: "flood",
      text: expect.stringContaining("faster than the panel accepts"),
    },
  ]);
});

test("sends past the display cap are admitted once as 'more than listed', repeats are still ignored, and the list never grows", () => {
  const entry = { captured: [], errors: [] };
  for (let i = 0; i < LIMITS.maxCaptured; i++)
    expect(
      applyFrameMessage(entry, { type: "send", name: "n" + i, preview: "{}" }),
    ).toBe(true);
  expect(entry.capturedMore).toBeUndefined();
  expect(
    applyFrameMessage(entry, { type: "send", name: "n0", preview: "{}" }),
  ).toBe(false);
  expect(entry.capturedMore).toBeUndefined();
  expect(
    applyFrameMessage(entry, { type: "send", name: "extra", preview: "{}" }),
  ).toBe(true);
  expect(entry.capturedMore).toBe(true);
  expect(
    applyFrameMessage(entry, { type: "send", name: "extra2", preview: "{}" }),
  ).toBe(false);
  expect(entry.captured.length).toBe(LIMITS.maxCaptured);
});

test("a test still running when its turn ends is marked interrupted; a late result clears it; a finished test is untouched", () => {
  const s = createTerminalState();
  let seq = 0;
  const send = (payload) =>
    reduceEvent(s, {
      sequence: ++seq,
      sender: { kind: "agent" },
      createdAt: "2026-01-01T00:00:00Z",
      payload,
    });
  send({
    type: "echoCommand",
    command: {
      type: "prompt",
      turnId: "r",
      content: [{ type: "text", text: "go" }],
    },
  });
  send({
    type: "custom",
    turnId: "r",
    name: "q.forkTest",
    data: { testId: "A", test: { outcome: "running", prompts: [] } },
  });
  send({
    type: "custom",
    turnId: "r",
    name: "q.forkTest",
    data: { testId: "B", test: { outcome: "passed", prompts: [] } },
  });
  expect(forkTestEntry(s.turns[0], "A").interrupted).toBeUndefined();
  send({
    type: "turnEnd",
    turnId: "r",
    stopReason: "error",
    error: { message: "gone" },
  });
  expect(forkTestEntry(s.turns[0], "A").interrupted).toBe(true);
  expect(forkTestEntry(s.turns[0], "B").interrupted).toBeUndefined();
  send({
    type: "custom",
    turnId: "r",
    name: "q.forkTest",
    data: { testId: "A", test: { outcome: "passed", prompts: [] } },
  });
  expect(forkTestEntry(s.turns[0], "A").interrupted).toBeUndefined();
});

test("the relay's page limits and the scene's limits agree, so a page the relay sends is never refused by the scene", () => {
  expect(MAX_SCENE_CHUNKS).toBe(LIMITS.maxChunks);
  expect(MAX_SCENE_BYTES).toBeLessThanOrEqual(LIMITS.maxSceneChars);
  expect(MAX_SCENE_CHUNK_BYTES).toBeLessThanOrEqual(LIMITS.maxChunkChars);
  // The largest ordinary page (2 MiB, plain text) round-trips through the scene reducer whole.
  const html = "a".repeat(MAX_SCENE_BYTES - 1);
  const parts = sceneChunks(html);
  const t = turn();
  start(t);
  parts.forEach((text, index) => {
    reduceForkTest(t, "q.forkScene", chunk("A", index, parts.length, text));
  });
  expect(forkTestEntry(t, "A").html).toBe(html);
});

test("a session in `stopping` is shown as such, and still ends as stopped", async () => {
  const { reduceForkSession } = await import("../scene/fork-test-state.js");
  const state = {};
  const base = {
    sessionId: "S",
    sourceStamp: "x",
    stale: false,
    spentUsd: 0,
    budgetUsd: 0.2,
    isolation: "none",
    startedAt: "t",
  };
  expect(
    reduceForkSession(
      state,
      "q.forkSession",
      { ...base, state: "ready" },
      "T1",
    ),
  ).toBe(true);
  expect(
    reduceForkSession(
      state,
      "q.forkSession",
      { ...base, state: "stopping", stopReason: "user" },
      "T1",
    ),
  ).toBe(true);
  expect(state.forkSessions.byId.S.session.state).toBe("stopping");
  expect(
    reduceForkSession(
      state,
      "q.forkSession",
      { ...base, state: "stopped", stopReason: "user" },
      "T1",
    ),
  ).toBe(true);
  expect(
    reduceForkSession(
      state,
      "q.forkSession",
      { ...base, state: "stopping" },
      "T1",
    ),
  ).toBe(false);
});
