// Live fork test sessions after a Q restart: records without a live owner are reconciled, an orphan child is killed only when it is really ours,
// and the leftover directory is removed.
import { expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createSessionFixture } from "./fork-session-fixture.ts";

setDefaultTimeout(30_000);
const f = await createSessionFixture();

test("after a restart, a recorded session with a running orphan is killed, its directory removed, and it is listed as stopped by q_restarted", async () => {
  const before = f.manager(); // "the process that died": its child keeps running
  const c = f.collector();
  before.setSink(c.sink);
  const { view } = await before.start(f.params());
  const p = await f.processesOf(c.records);
  expect(f.alive(p.pid) && f.alive(p.grandchild) && f.exists(p.dir)).toBe(true);

  const after = f.manager(); // a new server process knows nothing but the durable records
  const d = f.collector();
  after.setSink(d.sink);
  expect(after.find(view.sessionId)).toBeUndefined();
  const views = await after.reconcile(
    c.records.filter((r) => r.phase === "started"),
  ); // only the start was recorded before the "crash"
  expect(views).toHaveLength(1);
  expect(views[0]).toMatchObject({
    sessionId: view.sessionId,
    state: "stopped",
    stopReason: "q_restarted",
    cleanup: { processesLeft: 0, dirRemoved: true },
  });
  await f.waitFor(
    "orphan gone",
    () => !f.alive(p.pid) && !f.alive(p.grandchild),
  );
  expect(f.exists(p.dir)).toBe(false);
  // The stop is recorded durably so the next reconcile does not repeat it.
  expect(d.records).toHaveLength(1);
  expect(d.records[0]).toMatchObject({
    kind: "forkSession",
    phase: "stopped",
    sessionId: view.sessionId,
    stopReason: "q_restarted",
  });
  expect(after.list().map((v) => v.sessionId)).toEqual([view.sessionId]);
  expect(await after.reconcile(c.records)).toEqual([]); // idempotent
  expect(d.records).toHaveLength(1);
  // A new session can start straight away.
  const next = (await after.start(f.params())).view;
  await after.stop(next.sessionId, "user");
  await before.stopAll("shutdown"); // tidy the old manager's proxy and timers
});

test("a recorded pid that now belongs to another process is left alone; a stopped record is listed as it was; a missing directory is fine", async () => {
  const stranger = Bun.spawn(["sleep", "600"], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    const dir = join(f.sessionsRoot, "q-fork-session-leftover");
    await mkdir(dir);
    await writeFile(join(dir, "x"), "x");
    const m = f.manager();
    const c = f.collector();
    m.setSink(c.sink);
    const common = {
      kind: "forkSession",
      sourceStamp: "s",
      spentUsd: 0.03,
      budgetUsd: 0.2,
      isolation: "none",
      startedAt: "2026-12-02T00:00:00.000Z",
    };
    const views = await m.reconcile([
      {
        ...common,
        sessionId: "recycled",
        phase: "started",
        dir,
        pid: stranger.pid,
      },
      {
        ...common,
        sessionId: "done",
        phase: "stopped",
        dir: "/nonexistent",
        stopReason: "idle",
        cleanup: { processesLeft: 0, dirRemoved: true },
      },
      {
        ...common,
        sessionId: "gone",
        phase: "started",
        dir: join(f.sessionsRoot, "q-fork-session-never"),
        pid: 999999,
      },
    ]);
    const by = Object.fromEntries(views.map((v) => [v.sessionId, v]));
    expect(by.recycled).toMatchObject({
      stopReason: "q_restarted",
      cleanup: { processesLeft: 0, dirRemoved: true },
    });
    expect(f.alive(stranger.pid)).toBe(true); // not ours: its cwd is not the session directory
    expect(f.exists(dir)).toBe(false);
    expect(by.done).toMatchObject({ stopReason: "idle", spentUsd: 0.03 });
    expect(by.gone).toMatchObject({
      stopReason: "q_restarted",
      cleanup: { processesLeft: 0, dirRemoved: true },
    });
    expect(c.records.map((r) => r.sessionId).sort()).toEqual([
      "gone",
      "recycled",
    ]); // only newly reconciled ones are recorded
  } finally {
    stranger.kill("SIGKILL");
  }
});

test("a record whose directory is not a session directory is never removed", async () => {
  const m = f.manager();
  m.setSink(f.collector().sink);
  const keep = join(f.root, "keep-me");
  await mkdir(keep);
  const [v] = await m.reconcile([
    {
      kind: "forkSession",
      sessionId: "x",
      phase: "started",
      dir: keep,
      pid: 999999,
      sourceStamp: "s",
      spentUsd: 0,
      budgetUsd: 0.2,
      isolation: "none",
      startedAt: "t",
    },
  ]);
  expect(v!.cleanup!.dirRemoved).toBe(false);
  expect(f.exists(keep)).toBe(true);
});

test("a record from 0.2.50 (a session folder directly in the OS temp folder) is removed, but only that name pattern and only directly there", async () => {
  const m = f.manager();
  m.setSink(f.collector().sink);
  const base = `${process.pid}-${Date.now()}`;
  const old = join(tmpdir(), `q-fork-session-${base}`),
    oldTest = join(tmpdir(), `q-fork-test-${base}`),
    other = join(tmpdir(), `q-other-${base}`);
  const made = [old, oldTest, other];
  try {
    for (const d of made) await mkdir(d);
    const rec = (id: string, dir: string) => ({
      kind: "forkSession",
      sessionId: id,
      phase: "started",
      dir,
      pid: 999999,
      sourceStamp: "s",
      spentUsd: 0,
      budgetUsd: 0.2,
      isolation: "none",
      startedAt: "t",
    });
    const views = await m.reconcile([
      rec("a", old),
      rec("b", oldTest),
      rec("c", other),
    ]);
    expect(views.map((v) => v.cleanup!.dirRemoved)).toEqual([
      true,
      true,
      false,
    ]);
    expect([old, oldTest, other].map((d) => existsSync(d))).toEqual([
      false,
      false,
      true,
    ]);
  } finally {
    for (const d of made) rmSync(d, { recursive: true, force: true });
  }
});
