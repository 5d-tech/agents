// A scripted `test` that would outlive its code call: the manager owns the run, the call returns {pending, testId, resultId}, the test goes on under its own
// deadline and budget, is cleaned up and recorded, and Q reads its result later as the saved result `fork-test:<id>`. Real Portal, a real tiny fork, a fake broker.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { mkdtempSync, readdirSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { JsonObject } from "@portal-protocol/core/v1";
import type { ForkWorkspace } from "../src/fork.ts";
import { PENDING_MARGIN_MS } from "../src/fork.ts";
import { ForkSessionManager } from "../src/fork-session.ts";
import { localRecords } from "../src/local-records.ts";
import { SavedResults } from "../src/saved-results.ts";
import { createSessionFixture } from "./fork-session-fixture.ts";
import { createReviewHarness } from "./fork-test-review-fixture.ts";
import { readJsonRecord, readJsonText } from "./wire-fixture.ts";

setDefaultTimeout(120_000);
const { fixture, named, brokerConfig, change } = await createReviewHarness();
// Its own directory for the test directories: other fork test files, running in parallel, also make `q-fork-test-*` directories in the shared temp folder.
const root = mkdtempSync(join(realpathSync(tmpdir()), "q-long-"));
const sessions = new ForkSessionManager({
  rootDir: root,
  isolation: async () => ({ isolation: "none", reason: "test" }),
  startupTimeoutMs: 15_000,
  graceMs: 500,
});
afterAll(async () => {
  await sessions.stopAll("shutdown");
  rmSync(root, { recursive: true, force: true });
});
const baseline = new Set(
  readdirSync(root).filter((n) => n.startsWith("q-fork-test-")),
);
/** Test directories this file made and that still exist. */
const leftDirs = () =>
  readdirSync(root).filter(
    (n) => n.startsWith("q-fork-test-") && !baseline.has(n),
  );
/** Run `test` with only `room` ms of the call left (plus the margin), so a slow test cannot finish inside it. */
const slowTest =
  (budgetUsd: number, room: number, extra: JsonObject = {}) =>
  (w: ForkWorkspace, ctx: any) =>
    w.call(
      { action: "test", prompts: change, budgetUsd, ...extra },
      ctx.signal,
      { deadlineAt: Date.now() + PENDING_MARGIN_MS + room },
    );
const poll = async (w: ForkWorkspace, ctx: any) => {
  let status: any;
  const until = Date.now() + 40_000;
  do {
    await Bun.sleep(250);
    status = await w.call({ action: "testStatus" }, ctx.signal);
  } while (status.running && Date.now() < until);
  return status;
};

test("a test that outlives its call returns pending, finishes under its own deadline, is cleaned up, and its result is read back later by id, also from history alone", async () => {
  const f = await fixture({ sessions }, undefined, { history: false });
  try {
    await named(f);
    brokerConfig.delayMs = 2500;
    const first = await f.run(async (w, ctx) => {
      const pending = await slowTest(0.2, 1200)(w, ctx);
      const second = await slowTest(0.2, 1200)(w, ctx); // one running test per chat
      return { pending, second };
    });
    brokerConfig.delayMs = 0;
    expect(first.error).toBeUndefined();
    const { pending, second } = first.result;
    expect(pending).toMatchObject({ pending: true, deadlineSeconds: 60 });
    expect(pending.resultId).toBe(`fork-test:${pending.testId}`);
    expect(pending.test).toBeUndefined();
    expect(pending.note).toContain("testStatus");
    expect(second).toMatchObject({
      refused: true,
      testId: pending.testId,
      state: "running",
    });

    // A later turn: poll until it finishes, then read the result through the saved-result API.
    const later = await f.run(async (w, ctx) => {
      const saved = new SavedResults(ctx.history);
      w.attachResults(saved);
      const status = await poll(w, ctx);
      const read = saved.call("read", {
        id: pending.resultId,
        length: 4000,
      });
      const picked = saved.call("select", {
        id: pending.resultId,
        path: ["prompts", 0, "status"],
      });
      return { status, read, picked };
    });
    expect(later.error).toBeUndefined();
    const { status, read, picked } = later.result;
    expect(status.running).toBeNull();
    expect(status.tests[0]).toMatchObject({
      testId: pending.testId,
      state: "finished",
      outcome: "passed",
      resultId: pending.resultId,
    });
    const result = JSON.parse(read.text);
    expect(result).toMatchObject({
      outcome: "passed",
      testId: pending.testId,
      cleanup: { processesLeft: 0, dirRemoved: true },
    });
    expect(result.cost.usd).toBeGreaterThan(0);
    expect(
      result.prompts.some((p: any) =>
        String(p.answer).includes("Hello from the tiny fork."),
      ),
    ).toBe(true);
    expect(JSON.stringify(picked)).toContain("completed");
    expect(leftDirs()).toEqual([]);

    // The finished record reached a later turn's history, so a restarted Q (no manager memory) reads the same result.
    const after = await f.run(async (_w, ctx) => {
      const saved = new SavedResults(ctx.history);
      return {
        text: saved.has(pending.resultId) ? saved.text(pending.resultId) : null,
        records: localRecords(ctx.history)
          .filter((r) => r.kind === "forkTest")
          .map((r) => r.phase),
      };
    });
    expect(JSON.parse(after.result.text).testId).toBe(pending.testId);
    expect(after.result.records).toContain("finished");
  } finally {
    brokerConfig.delayMs = 0;
    await f.close();
  }
});

test("a pending test is still stopped at its budget, and its overspend and cost are in the result", async () => {
  const f = await fixture({ sessions }, undefined, { history: false });
  try {
    await named(f);
    brokerConfig.delayMs = 1800;
    brokerConfig.cost = 0.5;
    const pending = await f.run(slowTest(0.2, 1200));
    // Over $0.20 needs a yes; this one stays at the default budget but the fake broker charges $0.50 a request, so the proxy stops it.
    expect(pending.result.pending).toBe(true);
    const done = await f.run(async (w, ctx) => {
      const saved = new SavedResults(ctx.history);
      w.attachResults(saved);
      await poll(w, ctx);
      return JSON.parse(
        readJsonText(
          readJsonRecord(
            saved.call("read", {
              id: pending.result.resultId,
              length: 4000,
            }),
          ).text,
        ),
      );
    });
    brokerConfig.delayMs = 0;
    brokerConfig.cost = 0.01;
    expect(done.error).toBeUndefined();
    expect(done.result.outcome).toBe("stopped_at_budget");
    expect(done.result.cost.usd).toBeGreaterThanOrEqual(0.5);
    expect(done.result.cleanup).toEqual({ processesLeft: 0, dirRemoved: true });
  } finally {
    brokerConfig.delayMs = 0;
    brokerConfig.cost = 0.01;
    await f.close();
  }
});

test("shutdown ends a running test: its child is killed, its directory removed, and the result says aborted", async () => {
  const f = await fixture({ sessions }, undefined, { history: false });
  try {
    await named(f);
    brokerConfig.delayMs = 30_000;
    const pending = await f.run(slowTest(0.2, 1200));
    expect(pending.result.pending).toBe(true);
    expect(leftDirs()).toHaveLength(1);
    await sessions.stopAll("shutdown");
    brokerConfig.delayMs = 0;
    expect(leftDirs()).toEqual([]);
    const after = await f.run(async (w, ctx) =>
      w.call({ action: "testStatus" }, ctx.signal),
    );
    expect(after.result.running).toBeNull();
    expect(after.result.tests[0]).toMatchObject({
      testId: pending.result.testId,
      state: "finished",
      outcome: "aborted",
    });
  } finally {
    brokerConfig.delayMs = 0;
    await f.close();
  }
});

const sf = await createSessionFixture();

test("after a Q restart, a test recorded as running is reconciled: its child is killed, its directory removed, and a finished record says q_restarted with unknown cost", async () => {
  const m = sf.manager({ processCwd: async () => dir });
  const c = sf.collector();
  const { mkdtemp, writeFile } = await import("node:fs/promises");
  const { join } = await import("node:path");
  const dir = await mkdtemp(join(sf.sessionsRoot, "q-fork-test-"));
  await writeFile(join(dir, "marker"), "x");
  const child = Bun.spawn(["sleep", "600"], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "ignore",
  });
  try {
    expect(sf.alive(child.pid)).toBe(true);
    m.setSink(c.sink);
    const record = {
      kind: "forkTest",
      phase: "started",
      testId: "t-orphan",
      startedAt: "2026-12-02T20:00:00.000Z",
      budgetUsd: 0.2,
      deadlineMs: 600000,
      promptCount: 2,
      dir,
      pid: child.pid,
    };
    await m.reconcile([record]);
    await sf.waitFor("the orphan to die", () => !sf.alive(child.pid));
    expect(sf.exists(dir)).toBe(false);
    const finished = c.records.find(
      (r) => r.kind === "forkTest" && r.phase === "finished",
    )!;
    expect(finished).toMatchObject({
      testId: "t-orphan",
      cleanup: { processesLeft: 0, dirRemoved: true },
    });
    expect(finished.result).toMatchObject({
      outcome: "q_restarted",
      cost: { complete: false },
    });
    expect(m.listTests()[0]).toMatchObject({
      testId: "t-orphan",
      state: "finished",
      outcome: "q_restarted",
    });
    // Reconciling again changes nothing and writes nothing more.
    const before = c.records.length;
    await m.reconcile([record, finished]);
    expect(c.records).toHaveLength(before);
  } finally {
    child.kill("SIGKILL");
    await m.stopAll("shutdown");
  }
});
