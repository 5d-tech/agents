// Step 2: q.fork test action and the review's automatic nested test, over real Portal, real shipped checks/build, a tiny
// real fork server (built with Bun.build in the review) and a fake upstream broker. No real model, no credentials.
// Proposals/confirmations and the deadline fit are in fork-test-deadline.test.ts (split to run in parallel; same fixture).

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
import { readJsonRecord, readJsonRecords } from "./wire-fixture.ts";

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

test("review runs the nested test by default: smoke prompt plus change prompts, result in the review and in q.forkReview", async () => {
  const f = await fixture();
  try {
    await named(f);
    brokerSeen.length = 0;
    const r = await f.run((w, ctx) =>
      w.call({ action: "review", test: { prompts: change } }, ctx.signal),
    );
    expect(r.error).toBeUndefined();
    const test = r.result.test;
    expect(test.outcome).toBe("passed");
    expect(test.automatic).toBe(true);
    expect(test.budgetUsd).toBe(AUTO_TEST_BUDGET_USD);
    expect(test.prompts.map((p: any) => p.kind)).toEqual(["smoke", "change"]);
    expect(test.prompts[0].expect).toContain("scene is received");
    expect(test.prompts[1].expect).toBe("Some answer.");
    expect(
      test.prompts.every(
        (p: any) =>
          p.status === "completed" &&
          p.answer.includes("Hello from the tiny fork."),
      ),
    ).toBe(true);
    expect(test.cost.source).toBe("reported");
    expect(test.cost.usd).toBeCloseTo(0.01 * test.requests, 10);
    expect(test.requests).toBeGreaterThanOrEqual(2);
    expect(test.sceneReceived).toBe(true);
    expect(test.modelLimits).toBe("placeholder");
    expect(["namespace", "none"]).toContain(test.isolation); // the compact result says whether the fork could see Q's process
    expect(test.isolation === "namespace").toBe(
      test.isolationTool !== undefined,
    );
    expect(test.durationMs).toBeNumber();
    expect(r.result.testNote).toContain(
      "not that the expected behavior was verified",
    );
    // Same compact result is in the recorded review and in the scene event.
    const event = readJsonRecord(
      f.customs.find((c) => c.name === "q.forkReview")!.data,
    );
    expect(event.test).toEqual(test);
    const status = await f.run((w, ctx) =>
      w.call({ action: "status" }, ctx.signal),
    );
    expect(status.result.review.test).toEqual(test);
    // Big data stays out of the model-visible result and records; it goes only to the scene as relayed custom events.
    expect(f.customs.some((c) => c.name === "q.forkScene")).toBe(true);
    expect(f.customs.some((c) => c.name === "q.forkEvent")).toBe(true);
    expect(JSON.stringify(r.result)).not.toContain("tiny scene");
    expect(r.records).not.toContain("tiny scene");
    expect(brokerSeen.every((s) => s.auth === `Bearer ${BEARER}`)).toBe(true);
  } finally {
    await f.close();
  }
});

test("the scene gets the draft's address gate and the exact review becomes out of date after configuration", async () => {
  const f = await fixture();
  try {
    await named(f);
    const draft = await f.run((w, ctx) =>
      w.call({ action: "review", skipTest: true }, ctx.signal),
    );
    expect(draft.error).toBeUndefined();
    expect(
      f.customs.find((c) => c.name === "q.forkReview")?.data,
    ).toMatchObject({ id: draft.result.reviewId, slugConfirmed: false });
    await f.run((w, ctx) =>
      w.call({ action: "configure", slug: "my-tiny-fork" }, ctx.signal),
    );
    expect(
      f.customs.some(
        (c) =>
          c.name === "q.forkState" &&
          readJsonRecord(c.data).reviewId === draft.result.reviewId &&
          readJsonRecord(c.data).status === "superseded",
      ),
    ).toBe(true);
    const current = await f.run((w, ctx) =>
      w.call({ action: "review", skipTest: true }, ctx.signal),
    );
    expect(current.error).toBeUndefined();
    expect(
      f.customs.findLast((c) => c.name === "q.forkReview")?.data,
    ).toMatchObject({
      id: current.result.reviewId,
      slug: "my-tiny-fork",
      slugConfirmed: true,
    });
  } finally {
    await f.close();
  }
});

test("skipTest skips the nested test and spends nothing; the review is still produced", async () => {
  const f = await fixture();
  try {
    await named(f);
    brokerSeen.length = 0;
    const r = await f.run((w, ctx) =>
      w.call(
        { action: "review", skipTest: true, test: { prompts: change } },
        ctx.signal,
      ),
    );
    expect(r.result.test.outcome).toBe("skipped");
    expect(r.result.confirmation).toContain("publish");
    expect(brokerSeen).toEqual([]);
    expect(
      f.customs.some(
        (c) => c.name === "q.forkScene" || c.name === "q.forkEvent",
      ),
    ).toBe(false);
  } finally {
    await f.close();
  }
});

test("a failed nested test leaves the review publishable by the unchanged reply-publish flow", async () => {
  const f = await fixture();
  try {
    await named(f);
    // Publishing needs a slug the user chose (a hosted chat published the placeholder slug).
    await f.run(async (w, ctx) => {
      await w.call({ action: "configure", slug: "tiny-fork" }, ctx.signal);
      return null;
    });
    brokerConfig.usage = false; // the fork's answers carry no usage: the test stops as unknown
    const r = await f.run((w, ctx) =>
      w.call({ action: "review", test: { prompts: change } }, ctx.signal),
    );
    brokerConfig.usage = true;
    expect(r.result.test.outcome).toBe("stopped_unknown_usage");
    const status = (
      await f.run((w, ctx) => w.call({ action: "status" }, ctx.signal))
    ).result;
    expect(status.status).toBe("reviewed");
    expect(status.confirmation).toBe("pending");
    const v = status.review;
    // The publish gate: a later turn replying "publish" passes beforeTool with the reviewed arguments.
    const publish = await f.run(async (w) => {
      await w.beforeTool("agency__publish_agent", {
        name: v.slug,
        version: v.version,
        sha256: v.sha256,
        size_bytes: v.size,
        visibility: v.visibility,
      });
      return "gate-passed";
    }, "publish");
    expect(publish.error).toBeUndefined();
    expect(publish.result).toBe("gate-passed");
  } finally {
    brokerConfig.usage = true;
    await f.close();
  }
});

test("a test that cannot run (no model access) is reported unavailable and does not block the review", async () => {
  const f = await fixture({ model: undefined });
  try {
    await named(f);
    const r = await f.run((w, ctx) => w.call({ action: "review" }, ctx.signal));
    expect(r.result.test.outcome).toBe("unavailable");
    expect(
      (await f.run((w, ctx) => w.call({ action: "status" }, ctx.signal))).result
        .status,
    ).toBe("reviewed");
  } finally {
    await f.close();
  }
});

test("a nested test whose fork cannot even be spawned is an error result and the review is still produced", async () => {
  const f = await fixture({
    test: { deadlineMs: 20_000, bun: "/nonexistent/bun" },
  });
  try {
    await named(f);
    const r = await f.run((w, ctx) => w.call({ action: "review" }, ctx.signal));
    expect(r.error).toBeUndefined();
    expect(r.result.test.outcome).toBe("error");
    expect(
      r.result.test.prompts.every((p: any) => p.status === "not_run"),
    ).toBe(true);
    expect(
      (await f.run((w, ctx) => w.call({ action: "status" }, ctx.signal))).result
        .status,
    ).toBe("reviewed");
  } finally {
    await f.close();
  }
});

test("the automatic path does not run a budget over $0.20 until it is confirmed, and checks the prompt count before running anything", async () => {
  const f = await fixture();
  try {
    await named(f);
    brokerSeen.length = 0;
    const r = await f.run((w, ctx) =>
      w.call(
        { action: "review", test: { prompts: change, budgetUsd: 0.5 } },
        ctx.signal,
      ),
    );
    expect(r.error).toContain("needs the user's confirmation");
    expect(brokerSeen).toEqual([]);
    const tooMany = await f.run((w, ctx) =>
      w.call(
        {
          action: "review",
          test: {
            prompts: Array.from(
              { length: MAX_TEST_PROMPTS + 1 },
              () => change[0],
            ),
          },
        },
        ctx.signal,
      ),
    );
    expect(tooMany.error).toContain(`1 to ${MAX_TEST_PROMPTS} prompts`);
    // exactly the cap is allowed
    const ok = await f.run((w, ctx) =>
      w.call(
        {
          action: "review",
          test: { prompts: change, budgetUsd: AUTO_TEST_BUDGET_USD },
        },
        ctx.signal,
      ),
    );
    expect(ok.result.test.outcome).toBe("passed");
  } finally {
    await f.close();
  }
});

test("a custom test over $0.20 needs the user's confirmation of the same prompts on a later turn", async () => {
  const f = await fixture();
  try {
    await named(f);
    brokerSeen.length = 0;
    const ask =
      (budgetUsd: number, prompts = change) =>
      (w: ForkWorkspace, ctx: TurnContext) =>
        w.call({ action: "test", prompts, budgetUsd }, ctx.signal);
    // Not confirmed: refused, nothing run, a proposal is recorded.
    const first = await f.run(ask(0.5));
    expect(first.error).toContain("needs the user's confirmation");
    expect(brokerSeen).toEqual([]);
    // A non-confirming reply does not count.
    expect((await f.run(ask(0.5), "what will it cost?")).error).toContain(
      "needs the user's confirmation",
    );
    // Re-propose, then a confirmation for different prompts or a different budget does not count.
    expect((await f.run(ask(0.5))).error).toBeDefined();
    expect((await f.run(ask(0.6), "yes")).error).toContain(
      "needs the user's confirmation",
    );
    expect((await f.run(ask(0.5), "yes")).error).toContain(
      "needs the user's confirmation",
    ); // proposal was replaced by the 0.6 one
    expect(brokerSeen).toEqual([]);
    // Proposing and "confirming" inside one turn does not count, even if the user's message there is "yes".
    await f.run(ask(0.6)); // replaces the pending proposal
    const sameTurn = await f.run(async (w, ctx) => {
      await ask(0.5)(w, ctx).catch(() => {});
      return ask(0.5)(w, ctx);
    }, "yes");
    expect(sameTurn.error).toContain("needs the user's confirmation");
    expect(brokerSeen).toEqual([]);
    // Propose, then confirm on the next turn.
    await f.run(ask(0.5)).catch(() => {});
    const done = await f.run(ask(0.5), "yes, run the test");
    expect(done.error).toBeUndefined();
    expect(done.result.test.outcome).toBe("passed");
    expect(done.result.test.automatic).toBe(false);
    expect(done.result.test.budgetUsd).toBe(0.5);
    expect(done.result.test.prompts[0].kind).toBe("change");
    expect(brokerSeen.length).toBeGreaterThan(0);
    // The confirmation is spent: asking again needs a new one.
    expect((await f.run(ask(0.5), "yes")).error).toContain(
      "needs the user's confirmation",
    );
    // At or under the default, no confirmation is needed. Above it there is no ceiling, only the confirmation.
    expect((await f.run(ask(AUTO_TEST_BUDGET_USD))).result.test.outcome).toBe(
      "passed",
    );
    await f
      .run(ask(2.5))
      .then((r) => expect(r.error).toContain("needs the user's confirmation"));
    expect((await f.run(ask(2.5), "yes")).result.test.budgetUsd).toBe(2.5);
  } finally {
    await f.close();
  }
});

test("the confirmation phrases", () => {
  for (const ok of [
    "yes",
    "Yes.",
    "run the test",
    "yes, run the test",
    "go ahead",
    "ok",
  ])
    expect(confirmsForkTest(ok)).toBe(true);
  for (const no of [
    "no",
    "don't run the test",
    "yes but make it cheaper",
    "run the test and publish",
    "what will it cost",
  ])
    expect(confirmsForkTest(no)).toBe(false);
});

test("the broker token is in no model-visible result, record, event or scene message", async () => {
  const f = await fixture();
  try {
    await named(f);
    const review = await f.run((w, ctx) =>
      w.call({ action: "review", test: { prompts: change } }, ctx.signal),
    );
    const custom = await f.run((w, ctx) =>
      w.call({ action: "test", prompts: change, budgetUsd: 0.1 }, ctx.signal),
    );
    brokerConfig.usage = false;
    const failed = await f.run((w, ctx) =>
      w.call({ action: "test", prompts: change, budgetUsd: 0.1 }, ctx.signal),
    );
    brokerConfig.usage = true;
    const last = await f.run((w, ctx) =>
      w.call({ action: "status" }, ctx.signal),
    );
    const everything = JSON.stringify([
      review,
      custom,
      failed,
      last,
      f.customs,
    ]);
    expect(everything).not.toContain(BEARER);
    expect(everything).not.toContain("SECRET-0123456789");
    expect(
      review.records + review.history + last.records + last.history,
    ).not.toContain(BEARER);
    expect(review.result.test.outcome).toBe("passed");
    expect(failed.result.test.outcome).toBe("stopped_unknown_usage");
  } finally {
    brokerConfig.usage = true;
    await f.close();
  }
});

test("the execute worker sees no broker token: q.fork results reach it only as compact data", async () => {
  // The helper runs in the main process; the worker receives its return value only. That value is the compact result checked above.
  const f = await fixture();
  try {
    await named(f);
    const r = await f.run((w, ctx) =>
      w.call({ action: "test", prompts: change, budgetUsd: 0.1 }, ctx.signal),
    );
    expect(
      Object.keys(r.result)
        .filter((k) => k !== "rules")
        .sort(),
    ).toEqual(["next", "test", "testNote"]); // plus the explicit next step (and, on the first q.fork result of a chat, the rules)
    expect(JSON.stringify(r.result)).not.toContain(BEARER);
  } finally {
    await f.close();
  }
});

test("a stale or missing build is rebuilt before a test, a current one is not", async () => {
  const f = await fixture();
  try {
    await named(f);
    const stampOf = async (w: ForkWorkspace) => {
      const dir = String(
        (await w.call({ action: "resume" }, new AbortController().signal))
          .directory,
      );
      return {
        dir,
        stamp: await Bun.file(join(dir, ".q-build-stamp"))
          .text()
          .catch(() => ""),
        built: await Bun.file(join(dir, "dist/server.js")).exists(),
      };
    };
    const a = await f.run(async (w, ctx) => {
      const first = await w.call(
        { action: "test", prompts: change, budgetUsd: 0.1 },
        ctx.signal,
      );
      return {
        first: readJsonRecord(first.test).outcome,
        ...(await stampOf(w)),
      };
    });
    expect(a.result.first).toBe("passed");
    expect(a.result.built).toBe(true);
    expect(a.result.stamp).toMatch(/^[0-9a-f]{64}$/);
    // Edit the source: the stamp no longer matches, so the next test rebuilds and the fork then answers with the new text.
    const b = await f.run(async (w, ctx) => {
      const dir = String(
        (await w.call({ action: "resume" }, ctx.signal)).directory,
      );
      const src = join(dir, "src/server.ts");
      await Bun.write(
        src,
        (await Bun.file(src).text()).replace(
          "Hello from the tiny fork.",
          "Edited answer.",
        ),
      );
      const run = await w.call(
        { action: "test", prompts: change, budgetUsd: 0.1 },
        ctx.signal,
      );
      return {
        answer: readJsonRecords(readJsonRecord(run.test).prompts)[0]!.answer,
        stamp: (await stampOf(w)).stamp,
      };
    });
    expect(b.result.answer).toContain("Edited answer.");
    expect(b.result.stamp).not.toBe(a.result.stamp);
    await f.run((w, ctx) => w.call({ action: "save" }, ctx.signal));
  } finally {
    await f.close();
  }
});

test("step 3: the nested test is relayed to the scene live, in order, under Agency's size limit, and never reaches the model or local records", async () => {
  const f = await fixture();
  try {
    await named(f);
    f.customs.length = 0;
    const r = await f.run((w, ctx) =>
      w.call({ action: "review", test: { prompts: change } }, ctx.signal),
    );
    const names = f.customs.map((c) => c.name);
    // Relayed during the test (before the review is assembled), not after it.
    expect(names.indexOf("q.forkScene")).toBeGreaterThan(-1);
    expect(names.indexOf("q.forkScene")).toBeLessThan(
      names.indexOf("q.forkReview"),
    );
    expect(names.lastIndexOf("q.forkEvent")).toBeLessThan(
      names.indexOf("q.forkReview"),
    );
    const statuses = f.customs
      .filter((c) => c.name === "q.forkTest")
      .map((c) => readJsonRecord(readJsonRecord(c.data).test));
    expect(statuses[0].outcome).toBe("running");
    expect(readJsonRecords(statuses[0].prompts).map((p) => p.status)).toEqual([
      "pending",
      "pending",
    ]);
    expect(statuses.at(-1)?.outcome).toBe("passed");
    expect(statuses.at(-1)).toEqual(r.result.test);
    // A later snapshot shows a prompt running while events are still arriving: the user can watch it.
    expect(
      statuses.some((s: any) =>
        s.prompts.some((p: any) => p.status === "running"),
      ),
    ).toBe(true);
    const firstEventAt = names.indexOf("q.forkEvent");
    const lastStatusAt = names.lastIndexOf("q.forkTest");
    expect(firstEventAt).toBeGreaterThan(-1);
    expect(firstEventAt).toBeLessThan(lastStatusAt);
    // Everything is tied to the review: the testId in the review is the one on every relayed event.
    const testId = r.result.test.testId;
    expect(testId).toBeString();
    expect(
      f.customs
        .filter((c) => /^q\.fork(Test|Scene|Event)$/.test(c.name))
        .every((c) => readJsonRecord(c.data).testId === testId),
    ).toBe(true);
    expect(
      readJsonRecord(f.customs.find((c) => c.name === "q.forkTest")!.data)
        .reviewId,
    ).toBe(r.result.reviewId);
    // The page arrives whole, and every relayed event fits well under 64 KiB.
    const chunks = f.customs
      .filter((c) => c.name === "q.forkScene")
      .map((c) => readJsonRecord(c.data));
    expect(chunks.map((c) => c.index)).toEqual(chunks.map((_, i: number) => i));
    expect(chunks.map((c) => c.text).join("")).toBe("<p>tiny scene</p>");
    for (const c of f.customs)
      expect(Buffer.byteLength(JSON.stringify(c.data))).toBeLessThan(64 * 1024);
    // Relay data is in no model-visible result or local record, and not in the messages the model is given (the real history() projection).
    const eventMarker = JSON.stringify(
      readJsonRecord(f.customs.find((c) => c.name === "q.forkEvent")!.data)
        .event,
    );
    // Escaped copies would not match the marker above, so also look for a value only the fork's own events carry: its session id.
    const forkSession = String(
      readJsonRecord(
        readJsonRecord(f.customs.find((c) => c.name === "q.forkEvent")!.data)
          .event,
      ).sessionId,
    );
    expect(forkSession.length).toBeGreaterThan(8);
    const later = await f.run(async (w, ctx) => {
      const model = JSON.stringify(modelInput(ctx, new SavedResults([])));
      return {
        model,
        rawHasRelay: JSON.stringify(ctx.history).includes("q.forkScene"),
      };
    });
    expect(later.result.rawHasRelay).toBe(true);
    expect(later.result.model).toContain("continue"); // the projection is not empty, so the absence checks below mean something
    for (const text of [
      JSON.stringify(r.result),
      r.records,
      later.records,
      later.result.model,
    ]) {
      expect(text).not.toContain("tiny scene");
      expect(text).not.toContain("q.forkScene");
      expect(text).not.toContain("q.forkEvent");
      expect(text).not.toContain(eventMarker);
      expect(text).not.toContain(forkSession);
    }
  } finally {
    await f.close();
  }
});

test("step 3: a custom test relays to its own turn, and a skipped or unavailable test still gets a panel entry", async () => {
  const f = await fixture();
  try {
    await named(f);
    f.customs.length = 0;
    const custom = await f.run((w, ctx) =>
      w.call({ action: "test", prompts: change, budgetUsd: 0.1 }, ctx.signal),
    );
    const t = f.customs
      .filter((c) => c.name === "q.forkTest")
      .map((c) => readJsonRecord(c.data));
    expect(t.at(-1)?.test).toEqual(custom.result.test);
    expect(t.at(-1)?.reviewId).toBeUndefined();
    expect(f.customs.some((c) => c.name === "q.forkScene")).toBe(true);
    f.customs.length = 0;
    const skipped = await f.run((w, ctx) =>
      w.call({ action: "review", skipTest: true }, ctx.signal),
    );
    const s = readJsonRecord(
      f.customs.find((c) => c.name === "q.forkTest")?.data,
    );
    expect(s.test).toMatchObject({
      outcome: "skipped",
      testId: skipped.result.test.testId,
    });
    expect(s.reviewId).toBe(skipped.result.reviewId);
    expect(
      f.customs.some(
        (c) => c.name === "q.forkScene" || c.name === "q.forkEvent",
      ),
    ).toBe(false);
  } finally {
    await f.close();
  }
});

test("step 3: a relay that fails never fails the test", async () => {
  const f = await fixture({}, (ctx) => {
    const custom = ctx.custom.bind(ctx);
    ctx.custom = (
      sceneId: string,
      name: string,
      data: Parameters<TurnContext["custom"]>[2],
    ) => {
      if (/^q\.fork(Scene|Event)$/.test(name)) throw new Error("scene closed");
      return custom(sceneId, name, data);
    };
    return ctx;
  });
  try {
    await named(f);
    const r = await f.run((w, ctx) =>
      w.call({ action: "test", prompts: change, budgetUsd: 0.1 }, ctx.signal),
    );
    expect(r.error).toBeUndefined();
    expect(r.result.test.outcome).toBe("passed");
  } finally {
    await f.close();
  }
});
