// Real reducer and snapshot transport; synthetic history models Agency's install sequence cutoff.
import { expect, test } from "bun:test";
import {
  createTerminalState,
  reduceEvent,
  snapshotHistory,
} from "../scene/terminal.js";
import { contextMetrics } from "./fixtures/context-metrics.js";

test("replacement restores current prompt and lifetime totals before post-install answers arrive", () => {
  let sequence = 0;
  const events = [];
  const add = (payload) =>
    events.push({
      sequence: ++sequence,
      createdAt: new Date(sequence * 1000).toISOString(),
      payload,
    });
  for (let i = 0; i < 15; i++) {
    add({
      type: "echoCommand",
      command: {
        type: "prompt",
        turnId: String(i),
        content: [{ type: "text", text: `Prompt ${i}` }],
      },
    });
    add({
      type: "custom",
      turnId: String(i),
      name: "q.usage",
      data: { version: 1, complete: true, inputTokens: 10, outputTokens: 2 },
    });
    add({
      type: "messageEnd",
      turnId: String(i),
      messageId: `m${i}`,
      content: [{ type: "text", text: "Done" }],
    });
    add({ type: "turnEnd", turnId: String(i), stopReason: "endTurn" });
  }
  add({
    type: "echoCommand",
    command: {
      type: "prompt",
      turnId: "current",
      content: [{ type: "text", text: "Resume" }],
    },
  });
  const snapshot = snapshotHistory(events),
    cutoff = sequence;
  const state = createTerminalState();
  for (
    let index = 0, count = Math.ceil(snapshot.length / 16384);
    index < count;
    index++
  )
    add({
      type: "custom",
      name: "q.bootstrap",
      data: {
        index,
        count,
        text: snapshot.slice(index * 16384, (index + 1) * 16384),
      },
    });
  add({
    type: "custom",
    turnId: "current",
    name: "q.usage",
    data: { version: 1, complete: true, inputTokens: 20, outputTokens: 4 },
  });
  add({
    type: "messageEnd",
    turnId: "current",
    messageId: "latest",
    content: [{ type: "text", text: "Continued" }],
  });
  for (const e of events.filter((e) => e.sequence > cutoff))
    reduceEvent(state, e);
  expect(state.turns.at(-1).prompt).toBe("Resume");
  expect(state.turns.at(-1).rows.at(-1).body).toBe("Continued");
  expect(contextMetrics(state, "chat").inputTokens).toBe(170);
  expect(contextMetrics(state, "chat").outputTokens).toBe(34);
  expect(state.turns.length).toBe(12);
  // A later upgrade rebuilds from original audit, not nested bootstrap copies.
  expect(JSON.parse(snapshotHistory(events)).turns.length).toBe(12);
});
