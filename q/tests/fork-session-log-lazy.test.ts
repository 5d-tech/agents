// Building the saved-result index of a chat with many old session logs must not join or hash the logs: that happens when one is read.
import { expect, test } from "bun:test";
import type { AgentEvent, JsonObject } from "@portal-protocol/core/v1";
import { forkLogId, logFromRecords } from "../src/fork-session-log.ts";
import { LOCAL_TITLE } from "../src/local-records.ts";
import { SavedResults } from "../src/saved-results.ts";

/** A durable log record whose `items` (the body) counts every time something reads it. */
function poisoned(sessionId: string, part: number, reads: { n: number }) {
  return {
    kind: "forkLog",
    sessionId,
    part,
    get items() {
      reads.n++;
      return [
        {
          n: part + 1,
          at: "t",
          kind: "fork",
          frag: 0,
          text: `body of ${sessionId} part ${part}`,
        },
      ];
    },
  };
}
const card = (toolCallId: string, record: JsonObject): AgentEvent[] => [
  {
    sessionId: "c",
    sequence: 1,
    createdAt: "",
    sender: { kind: "agent" },
    payload: {
      type: "toolCall",
      turnId: "t",
      toolCallId,
      toolName: "fork session log",
      status: "in_progress",
      title: LOCAL_TITLE + "fork session log",
    },
  },
  {
    sessionId: "c",
    sequence: 2,
    createdAt: "",
    sender: { kind: "agent" },
    payload: {
      type: "toolCall",
      turnId: "t",
      toolCallId,
      toolName: "fork session log",
      status: "completed",
      title: LOCAL_TITLE + "fork session log",
      output: { qLocal: record },
    },
  },
];

test("building the index reads no log body and takes no hash; reading one log builds it once and then guards it", () => {
  const reads = { n: 0 };
  const events: AgentEvent[] = [];
  for (let s = 0; s < 40; s++)
    for (let p = 0; p < 3; p++)
      events.push(...card(`c-${s}-${p}`, poisoned(`s${s}`, p, reads)));
  const saved = new SavedResults(events);
  expect(reads.n).toBe(0); // no body touched while indexing 40 sessions
  expect(saved.ids().filter((id) => id.startsWith("fork-log:"))).toHaveLength(
    40,
  );
  expect(saved.has(forkLogId("s7"))).toBe(true);
  expect(reads.n).toBe(0);
  const text = saved.text(forkLogId("s7"));
  expect(reads.n).toBe(3); // only that session's three parts
  expect(JSON.parse(text).entries.map((e: any) => e.text)).toEqual([
    "body of s7 part 0",
    "body of s7 part 1",
    "body of s7 part 2",
  ]);
  expect(saved.text(forkLogId("s7"))).toBe(text); // a second read passes the integrity check taken at the first
  expect(logFromRecords([], "none")).toBeUndefined();
});
