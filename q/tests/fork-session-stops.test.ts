// Live fork test sessions: every way a session ends (idle, budget, crash, failed start, shutdown) goes through the same verified cleanup,
// and a turn that runs past its cap is cancelled without ending the session.
import { expect, setDefaultTimeout, test } from "bun:test";
import { readdirSync } from "node:fs";
import { createSessionFixture } from "./fork-session-fixture.ts";

setDefaultTimeout(30_000);
const f = await createSessionFixture();
const left = () =>
  readdirSync(f.sessionsRoot).filter((n) => n.startsWith("q-fork-session-"));

/** Everything about a stopped session that must hold whatever stopped it. */
async function expectCleaned(
  m: ReturnType<typeof f.manager>,
  c: ReturnType<typeof f.collector>,
  id: string,
  reason: string,
  p?: { dir: string; pid: number; grandchild: number },
) {
  const final = m.find(id)!;
  expect(final).toMatchObject({
    state: "stopped",
    stopReason: reason,
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  if (p) {
    expect(f.alive(p.pid)).toBe(false);
    expect(f.alive(p.grandchild)).toBe(false);
    expect(f.exists(p.dir)).toBe(false);
  }
  expect(left()).toEqual([]);
  expect(m.liveView()).toBeUndefined();
  expect(c.states().at(-1)).toBe("stopped");
  expect(c.records.at(-1)).toMatchObject({
    phase: "stopped",
    stopReason: reason,
  });
}

test("an idle session stops itself and cleans up; input resets the timer", async () => {
  const m = f.manager({ idleMs: 700 });
  const c = f.collector();
  m.setSink(c.sink);
  const { view } = await m.start(f.params());
  const p = await f.processesOf(c.records);
  await Bun.sleep(400);
  await m.send(view.sessionId, "keep alive");
  await Bun.sleep(400); // 800 ms since start, but only 400 since the input
  expect(m.liveView()?.state).toBe("ready");
  await f.waitFor("idle stop", () => m.liveView() === undefined);
  await expectCleaned(m, c, view.sessionId, "idle", p);
});

// Dec 4, 2026, the user: a test window starts at $1 and, when the session runs out, asks for more instead of ending (a hosted chat stopped Studio Session mid-beat).
test("a session that uses its budget pauses instead of stopping; the user's Add raises it and the fork answers again; a stop still cleans up", async () => {
  f.brokerConfig.cost = 0.06;
  try {
    const m = f.manager();
    const c = f.collector();
    m.setSink(c.sink);
    const { view } = await m.start(f.params(0.05));
    const p = await f.processesOf(c.records);
    await m.send(view.sessionId, "spend");
    const forwarded = f.brokerConfig.requests;
    await m.send(view.sessionId, "spend again").catch(() => undefined); // refused at the meter: over budget
    expect(f.brokerConfig.requests).toBe(forwarded); // the meter did not forward it
    await f.waitFor("the out-of-budget status", () =>
      c.customs.some(
        (x) => x.name === "q.forkSession" && x.data.outOfBudget === true,
      ),
    );
    expect(m.liveView()?.sessionId).toBe(view.sessionId); // still running, with its chat and page
    expect(m.liveView()?.state).not.toBe("stopped");
    expect(m.logText(view.sessionId) ?? "").toContain("is used up");
    // The user's Add: the budget rises, the pause ends, and a new message is answered.
    const raised = m.addBudget(view.sessionId, 1);
    expect(raised.budgetUsd).toBeCloseTo(1.05, 6);
    expect(raised.outOfBudget).toBeUndefined();
    f.brokerConfig.cost = 0.01;
    const again = await m.send(view.sessionId, "after the raise");
    expect(again.answer).toContain("after the raise");
    expect(f.brokerConfig.requests).toBe(forwarded + 1); // the raise reached the meter: this request went to the model
    // One step adds at most $1, and a session's budget stops at $10.
    expect(() => m.addBudget(view.sessionId, 2)).toThrow("at a time");
    for (let i = 0; i < 8; i++) m.addBudget(view.sessionId, 1);
    expect(() => m.addBudget(view.sessionId, 1)).toThrow("stops at $10");
    await m.stop(view.sessionId, "user");
    await expectCleaned(m, c, view.sessionId, "user", p);
    expect(() => m.addBudget(view.sessionId, 1)).toThrow("not running");
  } finally {
    f.brokerConfig.cost = 0.01;
  }
});

// Regression: a start used to skip the $10 cap that the window's Add enforces.
test("a start above the session cap is refused with the Add's error and starts nothing; the cap itself starts", async () => {
  const m = f.manager();
  await expect(m.start(f.params(10.01))).rejects.toMatchObject({
    name: "SessionError",
    code: "invalid",
    message: "A test session's budget stops at $10.",
  });
  expect(m.liveView()).toBeUndefined();
  expect(left()).toEqual([]);
  const { view } = await m.start(f.params(10));
  expect(view.budgetUsd).toBe(10);
  await m.stop(view.sessionId, "user");
});

test("a fork that crashes is marked stopped with its directory removed", async () => {
  const m = f.manager();
  const c = f.collector();
  m.setSink(c.sink);
  const { view } = await m.start(f.params());
  const p = await f.processesOf(c.records);
  const sent = await m.send(view.sessionId, "crash");
  await f.waitFor("crash stop", () => m.liveView() === undefined);
  expect(sent.answer).toBe("");
  // The fork died on its own, so its grandchild was re-parented out of reach of pid tracking: only the process group finds it.
  await expectCleaned(m, c, view.sessionId, "crash", p);
});

test("a fork that never comes up fails the start, leaves nothing behind and does not block the next start", async () => {
  const m = f.manager({ startupTimeoutMs: 3000 });
  const c = f.collector();
  m.setSink(c.sink);
  await expect(
    m.start(f.params(0.2, { builtDir: f.crashDir })),
  ).rejects.toThrow(/did not start/);
  expect(m.liveView()).toBeUndefined();
  expect(left()).toEqual([]);
  expect(c.records.at(-1)).toMatchObject({
    phase: "stopped",
    stopReason: "start_failed",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  const ok = (await m.start(f.params())).view;
  await m.stop(ok.sessionId, "user");
});

test("server shutdown (stopAll) stops the live session with reason shutdown", async () => {
  const m = f.manager();
  const c = f.collector();
  m.setSink(c.sink);
  const { view } = await m.start(f.params());
  const p = await f.processesOf(c.records);
  const out = await m.stopAll("shutdown");
  expect(out.map((v) => v.sessionId)).toEqual([view.sessionId]);
  await expectCleaned(m, c, view.sessionId, "shutdown", p);
  expect(await m.stopAll("shutdown")).toEqual([]); // nothing live: no-op
});

test("a turn past its cap is cancelled and the session stays usable", async () => {
  const m = f.manager({ turnMs: 800 });
  const c = f.collector();
  m.setSink(c.sink);
  const { view } = await m.start(f.params());
  const slow = await m.send(view.sessionId, "slow");
  expect(slow.timedOut).toBe(true);
  expect(slow.view.state).toBe("ready");
  expect((await m.send(view.sessionId, "after")).answer).toBe("echo: after");
  await m.stop(view.sessionId, "user");
});

test("input while the fork is answering is refused, not queued", async () => {
  const m = f.manager({ turnMs: 3000 });
  m.setSink(f.collector().sink);
  const { view } = await m.start(f.params());
  const slow = m.send(view.sessionId, "slow");
  await f.waitFor("busy", () => m.liveView()?.state === "busy");
  await expect(m.send(view.sessionId, "second")).rejects.toMatchObject({
    code: "busy",
  });
  await m.stop(view.sessionId, "user"); // a stop ends the waiting turn instead of leaving it to its cap
  expect((await slow).stoppedDuring).toBe(true);
});
