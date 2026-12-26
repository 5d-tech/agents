// Repeat work on the same bundle: start/stop, test and review of one 24 MiB bundle with a 400 ms setup, three times each, through the real fork workspace and a real sandbox
// (or the stand-in where none works). The wall times are written to $Q_TIMING_RECORD when set (the before/after record in IMPLEMENTATION_PLAN.md); a repeat must not cost
// what the first run did, because the bundle is unpacked once per hash, each run gets a copy, and setup output and review checks are reused while their inputs are unchanged.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { writeFileSync } from "node:fs";
import { packDirectory } from "@axe-protocol/core";
import type {
  JsonObject,
  JsonValue,
  TurnContext,
} from "@portal-protocol/core/v1";
import type { ForkWorkspace } from "../src/fork.ts";
import { ForkSessionManager } from "../src/fork-session.ts";
import { createTargetFixture } from "./fork-target-fixture.ts";
import { createReviewHarness } from "./fork-test-review-fixture.ts";
import type { FixtureValue } from "./wire-fixture.ts";

setDefaultTimeout(180_000);
const { fixture } = await createReviewHarness();
const fx = await createTargetFixture();
const sandbox = await fx.sandbox();
const sessions = new ForkSessionManager({
  isolation: async () => ({ isolation: "none", reason: "test" }),
  targetIsolation: sandbox.plan,
  startupTimeoutMs: 15_000,
  graceMs: 500,
});
afterAll(async () => {
  await sessions.stopAll("shutdown");
  await fx.cleanup();
});
const act = (args: JsonObject) => (w: ForkWorkspace, ctx: TurnContext) =>
  w.call(args, ctx.signal);
const record: Record<string, number[]> = {};
const timed = async (name: string, fn: () => Promise<FixtureValue | void>) => {
  const t = performance.now();
  await fn();
  record[name] ??= [];
  record[name].push(Math.round(performance.now() - t));
};

test("repeat start, test and review of one bundle", async () => {
  const chunk = randomBytes(8 * 1024 * 1024);
  const files = {
    "dist/data1.bin": chunk.toString("latin1"),
    "dist/data2.bin": randomBytes(8 * 1024 * 1024).toString("latin1"),
    "dist/data3.bin": randomBytes(8 * 1024 * 1024).toString("latin1"),
    "dist/setup.js":
      "const t = Date.now(); while (Date.now() - t < 400); require('node:fs').writeFileSync('built.txt', 'x');",
    "dist/check.js": "const t = Date.now(); while (Date.now() - t < 400);",
    "package.json": JSON.stringify({
      name: "x",
      scripts: { test: "bun dist/check.js" },
    }),
  };
  const packed = await packDirectory(
    await fx.bundle("timing", {
      name: "timing",
      allowlist: ["agent.json", "dist/**", "package.json"],
      setup: "bun dist/setup.js",
      files,
    }),
  );
  const f = await fixture(
    {
      sessions,
      checkTimeoutMs: 30_000,
      test: { targetIsolation: sandbox.plan, deadlineMs: 60_000 },
    },
    undefined,
    { history: false },
  );
  try {
    await f.run(
      async (_w, ctx) => (
        await ctx.publishFile(
          "timing.axe",
          packed.bytes,
          "application/octet-stream",
        ),
        null
      ),
    );
    for (let i = 0; i < 3; i++) {
      await timed("sessionStart+stop", async () => {
        const s = await f.run(
          act({ action: "sessionStart", bundle: "timing.axe" }),
        );
        expect(s.error).toBeUndefined();
        await f.run(
          act({ action: "sessionStop", sessionId: s.result.sessionId }),
        );
      });
    }
    for (let i = 0; i < 3; i++)
      await timed("test", async () =>
        expect(
          (
            await f.run(
              act({
                action: "test",
                bundle: "timing.axe",
                prompts: [{ text: "hi", expect: "echo" }],
                budgetUsd: 0.1,
              }),
            )
          ).error,
        ).toBeUndefined(),
      );
    await f.run(
      act({ action: "start", bundle: "timing.axe", name: "Timing Fork" }),
    );
    for (let i = 0; i < 3; i++)
      await timed("review", async () =>
        expect(
          (await f.run(act({ action: "review", skipTest: true }))).error,
        ).toBeUndefined(),
      );
  } finally {
    await f.close();
  }
  if (process.env.Q_TIMING_RECORD)
    writeFileSync(process.env.Q_TIMING_RECORD, JSON.stringify(record, null, 2));
  expect(Object.keys(record)).toEqual(["sessionStart+stop", "test", "review"]);
});
