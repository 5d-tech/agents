// Live fork test sessions, lifecycle: start, send, scene input, stop with verified cleanup, restart, double start, repeated stop.
// Real child processes and a real metering proxy; the fork is a stand-in Portal agent and the upstream model is synthetic.

import { expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync } from "node:fs";
import { z } from "zod";
import { createSessionFixture } from "./fork-session-fixture.ts";
import { readWire } from "./wire-fixture.ts";

setDefaultTimeout(30_000);
const f = await createSessionFixture();

test("start, send, scene input and stop: relayed with sessionId, charged to the budget, and cleanup is verified", async () => {
  const m = f.manager();
  const c = f.collector();
  m.setSink(c.sink);
  const { view, refused } = await m.start(f.params());
  expect(refused).toBeUndefined();
  expect(view).toMatchObject({
    state: "ready",
    sourceStamp: "stamp-1",
    stale: false,
    budgetUsd: 0.2,
    isolation: "none",
  });
  expect(view.sessionId).toMatch(/[0-9a-f-]{36}/);
  // The opening scene was relayed with the session id in place of the test id.
  const scene = c.customs.filter((x) => x.name === "q.forkScene");
  expect(scene.length).toBe(1);
  expect(scene[0]!.data).toMatchObject({
    sessionId: view.sessionId,
    index: 0,
    count: 1,
  });
  expect(scene[0]!.data.testId).toBeUndefined();
  expect(scene[0]!.data.text).toContain("tiny scene");
  const p = await f.processesOf(c.records);
  expect(f.alive(p.pid) && f.alive(p.grandchild)).toBe(true);
  expect(f.exists(p.dir)).toBe(true);

  const sent = await m.send(view.sessionId, "hello fork");
  expect(sent.answer).toBe("echo: hello fork");
  expect(sent.stopReason).toBe("endTurn");
  expect(sent.view.state).toBe("ready");
  expect(sent.view.lastInputAt).toBeDefined();
  expect(sent.view.spentUsd).toBeCloseTo(0.01, 10);
  const input = await m.sceneInput(view.sessionId, "form.submit", { a: 1 });
  expect(input.stopReason).toBe("endTurn");
  expect(input.view.spentUsd).toBeCloseTo(0.02, 10); // each forwarded input counts against the budget
  const events = c.customs.filter((x) => x.name === "q.forkEvent");
  expect(events.length).toBeGreaterThan(4);
  expect(
    events.every(
      (e) => e.data.sessionId === view.sessionId && e.data.testId === undefined,
    ),
  ).toBe(true);
  expect(events.map((e) => e.data.seq)).toEqual(events.map((_e, i) => i)); // contiguous
  expect(JSON.stringify(events.map((e) => e.data.event))).toContain(
    "scene input form.submit",
  );

  const stopped = await m.stop(view.sessionId, "user");
  expect(stopped).toMatchObject({
    state: "stopped",
    stopReason: "user",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  // Checked from outside the manager: nothing of the session is left.
  expect(f.alive(p.pid)).toBe(false);
  expect(f.alive(p.grandchild)).toBe(false);
  expect(f.exists(p.dir)).toBe(false);
  expect(c.states()).toEqual([
    "starting",
    "ready",
    "busy",
    "ready",
    "busy",
    "ready",
    "stopping",
    "stopped",
  ]);
  expect(c.customs.at(-1)!.data.cleanup).toEqual({
    processesLeft: 0,
    dirRemoved: true,
  });
  expect(
    c.records.filter((r) => r.kind === "forkSession").map((r) => r.phase),
  ).toEqual(["started", "stopped"]);
  expect(m.liveView()).toBeUndefined();
});

test("starting again after a stop gives a new id, a new directory and a fresh budget; stopping twice is a no-op with the final record", async () => {
  const m = f.manager();
  const c = f.collector();
  m.setSink(c.sink);
  const first = (await m.start(f.params())).view;
  await m.send(first.sessionId, "spend");
  const final = await m.stop(first.sessionId, "user");
  const again = await m.stop(first.sessionId, "idle"); // a later reason does not rewrite history
  expect(again).toEqual(final);
  expect(final.stopReason).toBe("user");
  const second = (await m.start(f.params())).view;
  expect(second.sessionId).not.toBe(first.sessionId);
  expect(second.spentUsd).toBe(0); // nothing carries over
  const dirs = c.records.filter((r) => r.phase === "started").map((r) => r.dir);
  expect(new Set(dirs).size).toBe(2);
  expect(f.exists(dirs[0])).toBe(false);
  expect(f.exists(dirs[1])).toBe(true);
  expect(m.list().map((v) => v.sessionId)).toContain(first.sessionId);
  await m.stop(second.sessionId, "user");
  expect(
    readdirSync(f.sessionsRoot).filter((n) => n.startsWith("q-fork-session-"))
      .length,
  ).toBe(0);
});

test("a second start while one is live is refused with the live session id, and nothing new is created", async () => {
  const m = f.manager();
  const c = f.collector();
  m.setSink(c.sink);
  const live = (await m.start(f.params())).view;
  const before = readdirSync(f.sessionsRoot).length;
  const [a, b] = await Promise.all([m.start(f.params()), m.start(f.params())]);
  expect(a.refused).toBe("live");
  expect(b.refused).toBe("live");
  expect(a.view.sessionId).toBe(live.sessionId);
  expect(readdirSync(f.sessionsRoot).length).toBe(before);
  await expect(m.send("nope", "x")).rejects.toMatchObject({ code: "unknown" });
  await m.stop(live.sessionId, "user");
});

test("a fork whose opening turn never ends fails the start within the startup timeout, naming the step, and leaves nothing behind", async () => {
  const m = f.manager({ startupTimeoutMs: 1500 });
  const t0 = Date.now();
  const error = await m.start(f.params(0.2, { builtDir: f.hangDir })).then(
    () => undefined,
    (e) => readWire(e, z.instanceof(Error)),
  );
  expect(error?.message).toContain("opening turn did not end within 1500 ms");
  expect(Date.now() - t0).toBeLessThan(8000);
  expect(m.liveView()).toBeUndefined();
});
