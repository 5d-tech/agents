import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import type { JsonObject } from "@portal-protocol/core/v1";
import type { ForkWorkspace } from "../src/fork.ts";
import { PENDING_MARGIN_MS } from "../src/fork.ts";
import { ForkSessionManager } from "../src/fork-session.ts";
import { SavedResults } from "../src/saved-results.ts";
import { createSessionFixture } from "./fork-session-fixture.ts";
import { createReviewHarness } from "./fork-test-review-fixture.ts";
// A sessionSend whose answer would outlive the execution that called it returns {pending, logId} instead of failing; the turn goes on under the
// session's own answer limit, and Q reads the answer from the session log. Also: the session tool's results carry a logId and a one-line summary, never the log body.
import { readJsonText } from "./wire-fixture.ts";

setDefaultTimeout(60_000);

const sf = await createSessionFixture();

test("manager: a wait that runs out returns pending, the caller's abort no longer cancels the turn, and the answer lands in the log", async () => {
  const m = sf.manager();
  const c = sf.collector();
  m.setSink(c.sink);
  try {
    const { view } = await sf.within(
      "the session to start",
      m.start(sf.params()),
      12_000,
    );
    const abort = new AbortController();
    const r = await sf.within(
      "the pending send",
      m.send(view.sessionId, "delay", abort.signal, undefined, {
        from: "q",
        waitMs: 300,
      }),
    );
    expect(r.pending).toBe(true);
    expect(r.answer).toBe("");
    expect(r.view.state).toBe("busy");
    abort.abort(); // the execution that called `send` has ended
    await sf.waitFor(
      "the turn to end on its own",
      () => m.liveView()?.state === "ready",
    );
    const log = JSON.parse(m.logText(view.sessionId)!);
    const kinds = log.entries.map(
      (e: any) => `${e.kind}:${e.text.slice(0, 40)}`,
    );
    expect(
      kinds.some((k: string) =>
        k.startsWith("turn:still answering after 300 ms"),
      ),
    ).toBe(true);
    expect(
      log.entries.some(
        (e: any) => e.kind === "fork" && e.text === "echo: delay",
      ),
    ).toBe(true);
    expect(
      log.entries.some(
        (e: any) => e.kind === "turn" && e.text.startsWith("ended (endTurn)"),
      ),
    ).toBe(true);
    expect(log.entries.some((e: any) => e.text.includes("cancelled"))).toBe(
      false,
    );
    expect(m.liveView()!.spentUsd).toBeGreaterThan(0);
    // Without a wait, the call waits for the answer as before.
    const full = await sf.within(
      "the full send",
      m.send(view.sessionId, "again", undefined, undefined, { from: "q" }),
    );
    expect(full.pending).toBeUndefined();
    expect(full.answer).toBe("echo: again");
  } finally {
    await m.stopAll("shutdown");
  }
});

const { fixture, named, brokerConfig } = await createReviewHarness();
const sessions = new ForkSessionManager({
  isolation: async () => ({ isolation: "none", reason: "test" }),
  startupTimeoutMs: 15_000,
  graceMs: 500,
});
afterAll(() => sessions.stopAll("shutdown"));
const act =
  (args: JsonObject, deadlineAt?: number) => (w: ForkWorkspace, ctx: any) =>
    w.call(args, ctx.signal, deadlineAt === undefined ? {} : { deadlineAt });

test("the session tool: every result has a logId and a summary, never the body; a send past the call's deadline is pending and is read from the log", async () => {
  const f = await fixture({ sessions }, undefined, { history: false });
  try {
    await named(f);
    const start = await f.run(act({ action: "sessionStart" }));
    expect(start.error).toBeUndefined();
    const id = readJsonText(start.result.sessionId);
    expect(start.result.logId).toBe(`fork-log:${id}`);
    expect(start.result.logSummary).toMatch(
      /^Session log: \d+ entries, \d+ chars, 0 user and 0 Q messages/,
    );
    expect(JSON.stringify(start.result)).not.toContain('"entries"');

    // A fork answer slower than the call's remaining time (the deadline minus the margin, at least 1 s).
    brokerConfig.delayMs = 2500;
    const pending = await f.run(async (w, ctx) => {
      const saved = new SavedResults(ctx.history);
      w.attachResults(saved);
      const sent = await w.call(
        { action: "sessionSend", sessionId: id, text: "hello slowly" },
        ctx.signal,
        { deadlineAt: Date.now() + PENDING_MARGIN_MS + 1200 },
      );
      const busy = await w
        .call(
          { action: "sessionSend", sessionId: id, text: "again" },
          ctx.signal,
          { deadlineAt: Date.now() + 100_000 },
        )
        .catch((e: Error) => ({ error: e.message }));
      let list: any;
      const until = Date.now() + 15_000;
      do {
        await Bun.sleep(200);
        list = await w.call({ action: "sessionList" }, ctx.signal);
      } while (list.sessions[0].state !== "ready" && Date.now() < until);
      const read = saved.call("search", {
        id: readJsonText(sent.logId),
        query: "Hello from the tiny fork.",
      });
      return {
        sent,
        busy,
        list,
        found: read.match !== null && read.match !== undefined,
        searched: JSON.stringify(read).slice(0, 300),
      };
    });
    brokerConfig.delayMs = 0;
    expect(pending.error).toBeUndefined();
    const { sent, busy, list } = pending.result;
    expect(sent).toMatchObject({
      pending: true,
      sessionId: id,
      logId: `fork-log:${id}`,
      state: "busy",
    });
    expect(sent.answer).toBeUndefined();
    expect(sent.note).toContain("results.search/read");
    expect(JSON.stringify(sent)).not.toContain("Hello from the tiny fork.");
    expect(busy.error).toContain("still answering");
    expect(list.sessions[0]).toMatchObject({
      sessionId: id,
      state: "ready",
      logId: `fork-log:${id}`,
    });
    expect(list.sessions[0].logSummary).toContain("1 Q messages");
    expect(pending.result.found).toBe(true);

    // A send that finishes inside its time still answers inline (600-char clip) and also names the log.
    const quick = await f.run(
      act(
        { action: "sessionSend", sessionId: id, text: "quick" },
        Date.now() + 100_000,
      ),
    );
    expect(quick.result.answer).toContain("Hello from the tiny fork.");
    expect(quick.result.pending).toBeUndefined();
    expect(quick.result.logId).toBe(`fork-log:${id}`);

    const stop = await f.run(act({ action: "sessionStop", sessionId: id }));
    expect(stop.result).toMatchObject({
      state: "stopped",
      logId: `fork-log:${id}`,
    });
    expect(stop.result.logSummary).toContain("stopped");
    expect(JSON.stringify(stop.result)).not.toContain('"entries"');
  } finally {
    brokerConfig.delayMs = 0;
    await f.close();
  }
});
