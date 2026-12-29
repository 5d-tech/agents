// q.fork sessionStart / sessionSend / sessionList / sessionStop through a real ForkWorkspace on a real Portal turn, with a tiny real fork built by
// the shipped checks and a fake upstream broker: the contract's result fields, refusal of a second start, stale after a saved edit, the budget
// confirmation on the very next turn, stop with verified cleanup, and start again.

import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { JsonObject, TurnContext } from "@portal-protocol/core/v1";
import { z } from "zod";
import type { ForkWorkspace } from "../src/fork.ts";
import { ForkSessionManager } from "../src/fork-session.ts";
import { createReviewHarness } from "./fork-test-review-fixture.ts";
import { readJsonRecord, readWire } from "./wire-fixture.ts";

setDefaultTimeout(180_000);
const { fixture, named } = await createReviewHarness();
const sessions = new ForkSessionManager({
  isolation: async () => ({ isolation: "none", reason: "test" }),
  startupTimeoutMs: 15_000,
  graceMs: 500,
});
afterAll(() => sessions.stopAll("shutdown"));
const act = (args: JsonObject) => (w: ForkWorkspace, ctx: TurnContext) =>
  w.call(args, ctx.signal);

test("the session tool: start, refuse a second start, send, go stale after a saved edit, stop, start again", async () => {
  const f = await fixture({ sessions }, undefined, { history: false });
  try {
    await named(f);
    // No sessionId and no session yet: the error says what to do (a hosted chat hit a bare "sessionId is required" three times).
    expect((await f.run(act({ action: "sessionStop" }))).error).toContain(
      "no test session yet; start one with sessionStart",
    );
    const start = await f.run(act({ action: "sessionStart" }));
    expect(start.error).toBeUndefined();
    const s = start.result;
    expect(s).toMatchObject({
      state: "ready",
      stale: false,
      spentUsd: 0,
      budgetUsd: 1,
    }); // a test window starts at $1
    expect(Array.isArray(s.canBorrow)).toBe(true); // the fork's own manifest is read for what it may borrow
    expect(s.sourceStamp).toMatch(/^[0-9a-f]{64}$/);
    expect(["namespace", "none"]).toContain(s.isolation);
    expect(s.startedAt).toBeString();
    expect(JSON.stringify(start.result)).not.toContain("tiny scene");
    // The window's data went to the scene with the session id; the durable record is in the turn's local records.
    expect(
      f.customs.some(
        (c) =>
          c.name === "q.forkScene" &&
          readJsonRecord(c.data).sessionId === s.sessionId,
      ),
    ).toBe(true);
    expect(
      f.customs
        .filter((c) => c.name === "q.forkSession")
        .map((c) => readJsonRecord(c.data).state),
    ).toEqual(["starting", "ready"]);

    const list = await f.run(act({ action: "sessionList" }));
    expect(list.result.live).toBe(s.sessionId);
    expect(list.records).toContain('"phase":"started"'); // the start was recorded durably in the starting turn
    expect(list.result.sessions[0]).toMatchObject({
      sessionId: s.sessionId,
      state: "ready",
      stale: false,
    });

    const second = await f.run(act({ action: "sessionStart" }));
    expect(second.error).toBeUndefined();
    expect(second.result).toMatchObject({
      refused: true,
      sessionId: s.sessionId,
      state: "ready",
    });

    const sent = await f.run(
      act({ action: "sessionSend", sessionId: s.sessionId, text: "hi" }),
    );
    // Without a sessionId, the chat's live session is meant.
    const defaulted = await f.run(
      act({ action: "sessionSend", text: "hi again" }),
    );
    expect(defaulted.error).toBeUndefined();
    expect(defaulted.result.sessionId).toBe(s.sessionId);
    expect(sent.result.answer).toContain("Hello from the tiny fork.");
    expect(sent.result.spentUsd).toBeGreaterThan(0);
    expect(sent.result.lastInputAt).toBeDefined();
    expect(
      (
        await f.run(
          act({ action: "sessionSend", sessionId: "nope", text: "hi" }),
        )
      ).error,
    ).toContain("Unknown test session");
    expect(
      (
        await f.run(
          act({ action: "sessionSend", sessionId: s.sessionId, text: "" }),
        )
      ).error,
    ).toContain("text of 1 to 8000");

    // A saved edit makes the running session out of date; the stamp is what the fork's source hashes to.
    await f.run(async (w, ctx) => {
      const dir = readWire(
        await w.call({ action: "resume" }, ctx.signal),
        z.looseObject({ directory: z.string() }),
      ).directory;
      await writeFile(
        join(dir, "src/extra.ts"),
        "export const edited = true;\n",
      );
      return w.call({ action: "save" }, ctx.signal);
    });
    // The window learns it at the end of the editing turn, without anyone asking.
    expect(
      f.customs.filter((c) => c.name === "q.forkSession").at(-1)!.data,
    ).toMatchObject({ sessionId: s.sessionId, state: "ready", stale: true });
    const stale = await f.run(act({ action: "sessionList" }));
    expect(stale.result.sessions[0]).toMatchObject({
      sessionId: s.sessionId,
      stale: true,
      sourceStamp: s.sourceStamp,
    });

    const stop = await f.run(
      act({ action: "sessionStop", sessionId: s.sessionId }),
    );
    expect(stop.result).toMatchObject({
      sessionId: s.sessionId,
      state: "stopped",
      stopReason: "user",
      cleanup: { processesLeft: 0, dirRemoved: true },
    });
    const again = await f.run(
      act({ action: "sessionStop", sessionId: s.sessionId }),
    );
    expect(again.result).toEqual(stop.result); // already stopped: a no-op with the final record

    const restart = await f.run(act({ action: "sessionStart" }));
    expect(restart.result.sessionId).not.toBe(s.sessionId);
    expect(restart.result.sourceStamp).not.toBe(s.sourceStamp); // built from the edited source
    expect(restart.result.stale).toBe(false);
    expect(restart.result.spentUsd).toBe(0);
    await f.run(
      act({ action: "sessionStop", sessionId: restart.result.sessionId }),
    );
  } finally {
    await f.close();
  }
});

test("a session budget up to $1 starts at once; over $1 needs the user's yes on the very next turn, once", async () => {
  const f = await fixture({ sessions }, undefined, { history: false });
  try {
    await named(f);
    const small = await f.run(act({ action: "sessionStart", budgetUsd: 0.5 }));
    expect(small.error).toBeUndefined();
    await f.run(
      act({ action: "sessionStop", sessionId: small.result.sessionId }),
    );
    const ask = act({ action: "sessionStart", budgetUsd: 1.5 });
    expect((await f.run(ask)).error).toContain("needs the user's confirmation");
    expect(sessions.liveView()).toBeUndefined();
    expect((await f.run(ask, "what will it cost?")).error).toContain(
      "needs the user's confirmation",
    );
    await f.run(ask);
    expect(
      (await f.run(act({ action: "sessionStart", budgetUsd: 1.6 }), "yes"))
        .error,
    ).toContain("needs the user's confirmation"); // different budget
    await f.run(ask);
    const ok = await f.run(ask, "yes");
    expect(ok.error).toBeUndefined();
    expect(ok.result).toMatchObject({ state: "ready", budgetUsd: 1.5 });
    await f.run(act({ action: "sessionStop", sessionId: ok.result.sessionId }));
    expect((await f.run(ask, "yes")).error).toContain(
      "needs the user's confirmation",
    ); // spent
    await f.run(act({ action: "sessionStart", budgetUsd: 2.5 }));
    const big = await f.run(
      act({ action: "sessionStart", budgetUsd: 2.5 }),
      "yes",
    );
    expect(big.result).toMatchObject({ state: "ready", budgetUsd: 2.5 });
    await f.run(
      act({ action: "sessionStop", sessionId: big.result.sessionId }),
    );
    expect(
      (await f.run(act({ action: "sessionStart", budgetUsd: 0 }))).error,
    ).toContain("positive");
  } finally {
    await f.close();
  }
});

// Dec 29, 2026: a $15 sessionStart asked for a yes and only then hit the manager's $10 cap. The cap now comes first.
test("a session budget above the $10 cap is refused up front with the cap's message, no yes is asked for, and a yes does not start it", async () => {
  const f = await fixture({ sessions }, undefined, { history: false });
  try {
    await named(f);
    const over = act({ action: "sessionStart", budgetUsd: 15 });
    const asked = await f.run(over);
    expect(asked.error).toContain("A test session's budget stops at $10.");
    expect(asked.error).not.toContain("needs the user's confirmation");
    expect((await f.run(over, "yes")).error).toContain(
      "A test session's budget stops at $10.",
    );
    expect(sessions.liveView()).toBeUndefined();
  } finally {
    await f.close();
  }
});

test("without the process-level manager the session actions say so, and a fork must exist first", async () => {
  const f = await fixture(undefined, undefined, { history: false });
  try {
    await named(f);
    expect((await f.run(act({ action: "sessionStart" }))).error).toContain(
      "not available",
    );
  } finally {
    await f.close();
  }
  const g = await fixture({ sessions }, undefined, { history: false });
  try {
    expect((await g.run(act({ action: "sessionStart" }))).error).toContain(
      "Start a separate fork first",
    );
  } finally {
    await g.close();
  }
});

test("1, 9: another chat sees nothing of a session through the tool, and a start during a stop says it is stopping", async () => {
  const f = await fixture({ sessions }, undefined, { history: false });
  const g = await fixture({ sessions }, undefined, { history: false });
  try {
    await named(f);
    await named(g);
    const s = (await f.run(act({ action: "sessionStart" }))).result;
    // Another chat on the same server process: its list is empty, and it cannot send to or stop the session.
    const other = await g.run(act({ action: "sessionList" }));
    expect(other.error).toBeUndefined();
    expect(other.result).toMatchObject({ sessions: [], live: null });
    expect(
      (await g.run(act({ action: "sessionStop", sessionId: s.sessionId })))
        .error,
    ).toContain("Unknown test session");
    expect(
      (
        await g.run(
          act({ action: "sessionSend", sessionId: s.sessionId, text: "hi" }),
        )
      ).error,
    ).toContain("Unknown test session");
    expect(sessions.liveView()).toBeUndefined(); // the default chat has none either
    // While the stop is verified, a start is refused with the reason, and the result reads "stopping".
    const during = await f.run(async (w, ctx) => {
      const stopping = sessions.stop(s.sessionId, "user", ctx.sessionId);
      const refused = await w.call({ action: "sessionStart" }, ctx.signal);
      await stopping;
      return refused;
    });
    expect(during.result).toMatchObject({
      refused: true,
      state: "stopping",
      sessionId: s.sessionId,
    });
    expect(String(during.result.message)).toContain("still stopping");
  } finally {
    await g.close();
    await f.close();
  }
});
