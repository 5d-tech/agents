// A session log part is counted as saved only after its write succeeds. A part that cannot be written is kept and retried; one finally given up on
// is said so in the log, and the summary stops calling the log complete. Sinks whose `record` throws stand in for a failing `recordLocal`.
import { expect, setDefaultTimeout, test } from "bun:test";
import type { JsonObject } from "@portal-protocol/core/v1";
import type { SessionSink } from "../src/fork-session.ts";
import {
  FORK_LOG_WRITE_TRIES,
  logFromRecords,
  SessionLog,
} from "../src/fork-session-log.ts";
import { createSessionFixture } from "./fork-session-fixture.ts";

setDefaultTimeout(30_000);
const view = {
  state: "ready",
  spentUsd: 0,
  costComplete: true,
  missingUsage: 0,
};
const big = (c: string) => c.repeat(20_000); // more than one part per entry

test("a failed write keeps its part and every later one; the next flush writes them in order, and nothing is lost", () => {
  const saved: any[] = [];
  let failing = true;
  const log = new SessionLog("s", (r) => {
    if (failing && r.part === 1) throw new Error("write failed");
    saved.push(r);
  });
  log.add("started", "start");
  log.add("fork", big("a")); // two parts: one is written, the next fails
  log.add("fork", big("b"));
  log.flush();
  expect(saved.map((r) => r.part)).toEqual([0]); // part 1 failed; nothing after it was marked written either
  failing = false;
  log.add("fork", "tail");
  log.flush();
  const parts = saved.map((r) => r.part);
  expect(parts.length).toBeGreaterThan(4);
  expect(parts).toEqual(parts.map((_, i) => i)); // every part, once, in order
  expect(logFromRecords(saved, "s")).toBe(log.body());
  expect(JSON.parse(log.body()).missingParts).toBe(0);
  expect(log.info(view)).toMatchObject({ unsavedParts: 0 });
  expect(log.info(view).summary).toContain(", complete,");
});

test("a part that fails every time is given up on after the allowed tries, the log says so, and the summary stops saying complete", () => {
  const saved: any[] = [];
  const log = new SessionLog("s", (r) => {
    if (r.part === 0) throw new Error("always");
    saved.push(r);
  });
  log.add("started", "first part is doomed");
  for (let i = 0; i < FORK_LOG_WRITE_TRIES; i++) log.flush();
  log.add("fork", "after");
  log.flush();
  const body = JSON.parse(log.body());
  expect(
    body.entries.some(
      (e: any) =>
        e.kind === "unsaved" && e.text.includes("could not be saved durably"),
    ),
  ).toBe(true);
  expect(body.missingParts).toBe(1);
  const info = log.info(view);
  expect(info.unsavedParts).toBe(1);
  expect(info.summary).toContain("INCOMPLETE ON DISK");
  expect(info.summary).not.toContain(", complete,");
  // What a restarted Q rebuilds from the records has the gap, says so, and keeps the later entries.
  const rebuilt = JSON.parse(logFromRecords(saved, "s")!);
  expect(rebuilt.missingParts).toBe(1);
  expect(
    rebuilt.entries.some((e: any) => e.kind === "fork" && e.text === "after"),
  ).toBe(true);
  expect(
    rebuilt.entries.some((e: any) => e.text === "first part is doomed"),
  ).toBe(false);
});

const f = await createSessionFixture();
const failing = () => {
  const fail = { on: true };
  const records: JsonObject[] = [];
  const c = f.collector();
  return {
    fail,
    records,
    sink: {
      custom: c.sink.custom,
      record: (r: JsonObject) =>
        fail.on && r.kind === "forkLog"
          ? (() => {
              throw new Error("record failed");
            })()
          : void records.push(r),
    },
  };
};

test("manager: a sink whose record throws loses no log part; the next sink gets it, with the log's own text unchanged", async () => {
  const m = f.manager();
  const bad = failing();
  m.setSink(bad.sink);
  try {
    const { view: v } = await f.within(
      "the session to start",
      m.start(f.params()),
      12_000,
    );
    await f.within(
      "a send",
      m.send(v.sessionId, "hello", undefined, undefined, { from: "q" }),
    );
    expect(bad.records.filter((r) => r.kind === "forkLog")).toHaveLength(0);
    bad.fail.on = false;
    await m.stop(v.sessionId, "user");
    const logRecords = bad.records.filter((r) => r.kind === "forkLog");
    expect(logRecords.length).toBeGreaterThan(0);
    expect(logFromRecords(logRecords, v.sessionId)).toBe(
      m.logText(v.sessionId),
    );
    expect(m.logInfo(v.sessionId)!.summary).not.toContain("INCOMPLETE");
  } finally {
    await m.stopAll("shutdown");
  }
});

test("manager: a buffered part whose delivery keeps failing waits for later turns, then the log says it was lost", async () => {
  const m = f.manager();
  const bad = failing();
  try {
    const { view: v } = await f.within(
      "the session to start",
      m.start(f.params()),
      12_000,
    ); // no sink: records are buffered
    await f.within(
      "a send",
      m.send(v.sessionId, "hello", undefined, undefined, { from: "q" }),
    );
    expect(m.buffered().messages).toBeGreaterThan(0);
    for (let turn = 1; turn <= 3; turn++) {
      m.setSink(bad.sink); // a driving turn whose record write fails
      m.clearSink(bad.sink);
      if (turn < 3) expect(m.logInfo(v.sessionId)!.unsavedParts).toBe(0); // still retrying
    }
    expect(m.logInfo(v.sessionId)!.unsavedParts).toBeGreaterThan(0);
    expect(m.logInfo(v.sessionId)!.summary).toContain("INCOMPLETE ON DISK");
    expect(
      JSON.parse(m.logText(v.sessionId)!).entries.some(
        (e: any) => e.kind === "unsaved",
      ),
    ).toBe(true);
  } finally {
    await m.stopAll("shutdown");
  }
});
