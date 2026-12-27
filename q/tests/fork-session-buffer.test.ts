// Live fork test sessions: while no Q turn drives the session, its output is buffered within a bound and flushed, in order, into the next driving turn.
import { expect, setDefaultTimeout, test } from "bun:test";
import { createSessionFixture } from "./fork-session-fixture.ts";

setDefaultTimeout(30_000);
const f = await createSessionFixture();

test("events with no driving turn are buffered within the bound, counted when dropped, and flushed in order with contiguous seqs", async () => {
  const m = f.manager({ buffer: { events: 4, bytes: 2 * 1024 * 1024 } });
  const first = f.collector();
  m.setSink(first.sink);
  const { view } = await m.start(f.params());
  const seen = first.customs.filter((c) => c.name === "q.forkEvent").length;
  m.clearSink(first.sink); // the starting turn ended
  await m.send(view.sessionId, "no sink"); // many events (turn start, message, tool, end ...) with nobody listening
  const held = m.buffered();
  expect(held.messages).toBeLessThanOrEqual(4 + 1); // the bound, plus the one newest status
  expect(m.dropped).toBeGreaterThan(0);
  const next = f.collector();
  m.setSink(next.sink); // the next driving turn
  expect(m.buffered()).toEqual({ messages: 0, bytes: 0 });
  const flushed = next.customs.filter((c) => c.name === "q.forkEvent");
  expect(flushed.length).toBeGreaterThan(0);
  // Dropped events never used a seq: what the scene gets is gapless.
  expect(flushed.map((e) => e.data.seq)).toEqual(
    flushed.map((_e, i) => seen + i),
  );
  // Status is coalesced: only the newest is kept.
  expect(next.customs.filter((c) => c.name === "q.forkSession")).toHaveLength(
    1,
  );
  expect(next.customs.find((c) => c.name === "q.forkSession")!.data.state).toBe(
    "ready",
  );
  await m.stop(view.sessionId, "user");
});

test("the byte bound drops events too, and a stop with no driving turn is flushed into the next one with its record", async () => {
  const m = f.manager({ buffer: { events: 200, bytes: 300 } });
  const first = f.collector();
  m.setSink(first.sink);
  const { view } = await m.start(f.params());
  m.clearSink(first.sink);
  await m.send(view.sessionId, "no sink");
  expect(m.buffered().bytes).toBeLessThanOrEqual(300);
  expect(m.dropped).toBeGreaterThan(0);
  await m.stop(view.sessionId, "idle"); // e.g. the idle timer, between turns
  const next = f.collector();
  m.setSink(next.sink);
  expect(next.states()).toEqual(["stopped"]);
  const sessionRecords = next.records.filter((r) => r.kind === "forkSession"); // the log records (kind forkLog) travel with it, never dropped for size
  expect(next.records.some((r) => r.kind === "forkLog")).toBe(true);
  expect(sessionRecords).toHaveLength(1);
  expect(sessionRecords[0]).toMatchObject({
    phase: "stopped",
    stopReason: "idle",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
});

test("clearing an older turn's sink leaves the current driver attached", async () => {
  const m = f.manager();
  const a = f.collector();
  m.setSink(a.sink);
  const { view } = await m.start(f.params());
  const b = f.collector();
  m.setSink(b.sink);
  m.clearSink(a.sink); // a stale turn ending late must not detach the newer driver
  const n = b.customs.length;
  await m.send(view.sessionId, "to b");
  expect(b.customs.length).toBeGreaterThan(n);
  await m.stop(view.sessionId, "user");
});
