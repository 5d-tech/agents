// Isolated-process measurement of real SavedResults reconstruction from synthetic history.
// Reports heap deltas and elapsed time, not a portable memory bound or CI timing assertion.

import type { AgentEvent } from "@portal-protocol/core/v1";
import { SavedResults } from "../../src/saved-results.ts";

const count = 120,
  size = 60000;
const events: AgentEvent[] = Array.from({ length: count }, (_, i) => ({
  sequence: i + 1,
  sessionId: "synthetic",
  createdAt: "2026-01-01T00:00:00Z",
  sender: { kind: "agent" },
  payload: {
    type: "toolCall",
    turnId: "t",
    toolCallId: `r${i}`,
    toolName: "synthetic",
    status: "completed",
    output: {
      runtimeOutcome: { text: `${i}:` + "x".repeat(size), isError: false },
    },
  },
}));
// Materialize a parsed wire history, as a resumed session would supply.
const history: AgentEvent[] = JSON.parse(JSON.stringify(events));
events.length = 0;
Bun.gc(true);
const before = process.memoryUsage();
const start = performance.now();
let saved = new SavedResults(history);
const firstMs = performance.now() - start;
Bun.gc(true);
const indexed = process.memoryUsage();
let checksum = 0;
const times: number[] = [];
for (let i = 0; i < 20; i++) {
  const t = performance.now();
  saved = new SavedResults(history);
  times.push(performance.now() - t);
  checksum += String(
    saved.call("read", { id: "r119", length: 40 }).text,
  ).length;
}
Bun.gc(true);
times.sort((a, b) => a - b);
console.log(
  JSON.stringify({
    historyTextBytes: count * size,
    retainedIndexHeapDelta: indexed.heapUsed - before.heapUsed,
    rssDelta: indexed.rss - before.rss,
    firstMs,
    rebuildMedianMs: times[10],
    rebuildMaxMs: times.at(-1),
    checksum,
  }),
);
