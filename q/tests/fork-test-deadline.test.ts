// Fork test proposals and confirmations (confirmed once, in the next turn only) and the automatic test fitting the run's execution limit.
// Split from fork-test-review.test.ts to run in parallel; the fixture is shared.
import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  AgentClient,
  createAgentServer,
  type JsonObject,
  type TurnContext,
} from "@portal-protocol/core/v1";
import {
  AUTO_TEST_BUDGET_USD,
  confirmsForkTest,
  type ForkOptions,
  type ForkWorkspace,
  MAX_TEST_PROMPTS,
} from "../src/fork.ts";
import { history as modelInput } from "../src/harness.ts";
import { localRecords } from "../src/local-records.ts";
import { SavedResults } from "../src/saved-results.ts";
import { FilesRootStore } from "../vendor/axe-kit/files-store.ts";
import { createReviewHarness } from "./fork-test-review-fixture.ts";

setDefaultTimeout(180_000);

const {
  BEARER,
  root,
  brokerConfig,
  brokerSeen,
  model,
  fixture,
  named,
  change,
} = await createReviewHarness();

// ---- Fix 4: a proposal is confirmed once, in the next turn only ----
const askTest =
  (budgetUsd: number, signal?: AbortSignal) =>
  (w: ForkWorkspace, ctx: TurnContext) =>
    w.call(
      { action: "test", prompts: change, budgetUsd },
      signal ?? ctx.signal,
    );

test("a test proposal can be confirmed only in the turn right after it was made", async () => {
  const f = await fixture();
  try {
    await named(f);
    brokerSeen.length = 0;
    await f.run(askTest(0.5)); // turn A: proposes
    await f.run(
      (w, ctx) => w.call({ action: "status" }, ctx.signal),
      "what would that cost?",
    ); // turn B: something else
    const late = await f.run(askTest(0.5), "yes"); // turn C: a bare yes two turns later
    expect(late.error).toContain("needs the user's confirmation");
    expect(brokerSeen).toEqual([]);
    // Q must propose again; that call (turn C) is the new proposal, so a yes in turn D works.
    const next = await f.run(askTest(0.5), "yes");
    expect(next.error).toBeUndefined();
    expect(next.result.test.outcome).toBe("passed");
    expect(brokerSeen.length).toBeGreaterThan(0);
  } finally {
    await f.close();
  }
});

test("a confirmation is used up when the run starts: an aborted run leaves nothing to reuse", async () => {
  const f = await fixture();
  try {
    await named(f);
    await f.run(askTest(AUTO_TEST_BUDGET_USD)); // builds the fork once so the abort below lands in the run itself
    brokerSeen.length = 0;
    await f.run(askTest(0.5)); // turn A: proposes
    brokerConfig.delayMs = 5000;
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1500);
    const aborted = await f.run(askTest(0.5, controller.signal), "yes"); // turn B: confirmed, then aborted mid-run
    brokerConfig.delayMs = 0;
    expect(aborted.error).toBeDefined();
    const seenBefore = brokerSeen.length;
    expect(seenBefore).toBeGreaterThan(0); // it did start
    const state = (
      await f.run((w, ctx) => w.call({ action: "status" }, ctx.signal))
    ).result;
    expect(state.testProposal).toBeUndefined(); // proposals are kept apart from the fork's state
    const reuse = await f.run(askTest(0.5), "yes"); // turn D: the same call and a yes again
    expect(reuse.error).toContain("needs the user's confirmation");
    expect(brokerSeen.length).toBe(seenBefore);
  } finally {
    brokerConfig.delayMs = 0;
    await f.close();
  }
});

test("a confirmation is used up when the run starts: a failed run leaves nothing to reuse", async () => {
  const f = await fixture({
    test: { deadlineMs: 60_000, bun: "/nonexistent/bun" },
  }); // the fork cannot be spawned: an error result
  try {
    await named(f);
    await f.run(askTest(0.5));
    const failed = await f.run(askTest(0.5), "yes");
    expect(failed.result.test.outcome).toBe("error");
    const reuse = await f.run(askTest(0.5), "yes");
    expect(reuse.error).toContain("needs the user's confirmation");
  } finally {
    await f.close();
  }
});

// ---- Fix 5: the automatic test fits the run's execution limit ----
/** A clock that returns the given times in turn, then the last one. */
const clockOf = (...times: number[]) => {
  let queue = [...times];
  const now = () => (queue.length > 1 ? queue.shift()! : queue[0]!);
  return Object.assign(now, {
    set: (...next: number[]) => {
      queue = [...next];
    },
  });
};
const T = 1_000_000;
const reviewWith =
  (deadlineAt: number | undefined) => (w: ForkWorkspace, ctx: TurnContext) =>
    w.call(
      { action: "review" },
      ctx.signal,
      deadlineAt === undefined ? {} : { deadlineAt },
    );

test("the automatic test's deadline is what the run has left minus a margin, never more than the usual 120 s", async () => {
  const f = await fixture({ test: {}, now: clockOf(T) });
  try {
    await named(f);
    const some = await f.run(reviewWith(T + 100_000)); // 100 s left, 30 s margin
    expect(some.result.test.outcome).toBe("passed");
    expect(some.result.test.deadlineMs).toBe(70_000);
    const plenty = await f.run(reviewWith(T + 400_000));
    expect(plenty.result.test.deadlineMs).toBe(120_000);
    const exact = await f.run(reviewWith(T + 50_000)); // 20 s left for the test: the least that still runs
    expect(exact.result.test.outcome).toBe("passed");
    expect(exact.result.test.deadlineMs).toBe(20_000);
  } finally {
    await f.close();
  }
});

test("a long check phase shortens the test: the time is read after the checks, from the run's deadline", async () => {
  // The call starts at T, the checks end 60 s later, the run stops at T + 100 s.
  const f = await fixture({ test: {}, now: clockOf(T + 60_000) });
  try {
    await named(f);
    brokerSeen.length = 0;
    const r = await f.run(reviewWith(T + 130_000)); // 130 - 60 - 30 = 40 s
    expect(r.result.test.deadlineMs).toBe(40_000);
    // Without a deadline from the run, the limit counts from the start of the call: 180 s from T.
    const clock = clockOf(T);
    const g = await fixture({ test: {}, now: clock });
    try {
      await named(g);
      clock.set(T, T + 150_000); // call start, then after the checks
      brokerSeen.length = 0;
      const skipped = await g.run(reviewWith(undefined)); // 180 - 150 - 30 = 0 s
      expect(skipped.result.test.outcome).toBe("skipped");
      expect(brokerSeen).toEqual([]);
    } finally {
      await g.close();
    }
  } finally {
    await f.close();
  }
});

test("with too little time left the test is skipped with a clear reason and the review is still recorded", async () => {
  const f = await fixture({ test: {}, now: clockOf(T) });
  try {
    await named(f);
    brokerSeen.length = 0;
    const r = await f.run(reviewWith(T + 49_000)); // 19 s for the test: under the 20 s minimum
    expect(r.error).toBeUndefined();
    expect(r.result.test.outcome).toBe("skipped");
    expect(r.result.test.reason).toBe(
      "not enough time left in this run; run q.fork({action:'test'}) separately",
    );
    expect(brokerSeen).toEqual([]);
    expect(r.result.confirmation).toContain("publish");
    const status = (
      await f.run((w, ctx) => w.call({ action: "status" }, ctx.signal))
    ).result;
    expect(status.status).toBe("reviewed");
    expect(status.review.test.outcome).toBe("skipped");
    const past = await f.run(reviewWith(T - 5_000)); // already past the limit
    expect(past.result.test.outcome).toBe("skipped");
    // An explicit skipTest keeps its own reason.
    const asked = await f.run((w, ctx) =>
      w.call({ action: "review", skipTest: true }, ctx.signal, {
        deadlineAt: T + 400_000,
      }),
    );
    expect(asked.result.test.reason).toContain("skipTest");
  } finally {
    await f.close();
  }
});

test("a test that hits its deadline still lets the review be recorded; only a real abort stops the review", async () => {
  brokerConfig.delayMs = 15_000; // the model never answers in time
  const f = await fixture({ test: { deadlineMs: 2_000 } });
  try {
    await named(f);
    const r = await f.run(reviewWith(undefined));
    expect(r.error).toBeUndefined();
    expect(r.result.test.outcome).toBe("stopped_at_deadline");
    const status = (
      await f.run((w, ctx) => w.call({ action: "status" }, ctx.signal))
    ).result;
    expect(status.status).toBe("reviewed");
    expect(status.confirmation).toBe("pending");
    expect(status.review.test.outcome).toBe("stopped_at_deadline");
    // The user (or the run) aborting is different: no review is recorded.
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 1_500);
    const aborted = await f.run(async (w, ctx) => {
      await w.call({ action: "configure", name: "Tiny fork 2" }, ctx.signal); // clears the review so the next status shows a fresh one
      return w.call({ action: "review" }, controller.signal);
    });
    expect(aborted.error).toBeDefined();
    const after = (
      await f.run((w, ctx) => w.call({ action: "status" }, ctx.signal))
    ).result;
    expect(after.status).toBe("editing");
    expect(after.review).toBeNull();
  } finally {
    brokerConfig.delayMs = 0;
    await f.close();
  }
});
