import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { packDirectory } from "@axe-protocol/core";
import type { JsonObject, TurnContext } from "@portal-protocol/core/v1";
import { z } from "zod";
import { BundleCache } from "../src/bundle-cache.ts";
import type { ForkWorkspace } from "../src/fork.ts";
import { nextStep } from "../src/fork.ts";
import { detectThirdPartyForkIsolation } from "../src/fork-isolation.ts";
import { ForkSessionManager } from "../src/fork-session.ts";
import { SavedResults } from "../src/saved-results.ts";
import { startFakePlatform } from "./fake-platform.ts";
import { createTargetFixture } from "./fork-target-fixture.ts";
import { createReviewHarness } from "./fork-test-review-fixture.ts";
// The cache and the explicit next steps through the real fork workspace: repeat work on one bundle hash is done once (download, unpack, setup, review checks, pack), every run
// still gets its own writable copy, results say what to do next, the grants detail sits behind a saved result, and the rules reach Q once per chat.
import { readJsonText, readWire } from "./wire-fixture.ts";

setDefaultTimeout(120_000);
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
  Bun.spawnSync(["chmod", "-R", "u+w", fx.root]);
  await fx.cleanup();
});
const act = (args: JsonObject) => (w: ForkWorkspace, ctx: TurnContext) =>
  w.call(args, ctx.signal);
const ALLOW = ["agent.json", "dist/**", "package.json"];
const SETUP = {
  setup: "bun dist/setup.js",
  files: {
    "dist/setup.js":
      'import { writeFileSync } from "node:fs"; writeFileSync("built.txt", "built by setup");',
  },
};

async function attach(
  f: Awaited<ReturnType<typeof fixture>>,
  name: string,
  over: Parameters<typeof fx.bundle>[1] = {},
) {
  const packed = await packDirectory(
    await fx.bundle(name, { name, allowlist: ALLOW, ...over }),
  );
  await f.run(
    async (_w, ctx) => (
      await ctx.publishFile(
        `${name}.axe`,
        packed.bytes,
        "application/octet-stream",
      ),
      null
    ),
  );
  return `${name}.axe`;
}

test("the same bundle is unpacked once, its setup runs once, and every run still has its own writable copy", async () => {
  const cache = new BundleCache();
  const f = await fixture(
    {
      sessions,
      cache,
      test: { targetIsolation: sandbox.plan, deadlineMs: 60_000 },
    },
    undefined,
    { history: false },
  );
  try {
    const path = await attach(f, "cached-setup", SETUP);
    const first = await f.run(act({ action: "sessionStart", bundle: path }));
    expect(first.error).toBeUndefined();
    expect(
      (
        await f.run(
          act({
            action: "sessionSend",
            sessionId: first.result.sessionId,
            text: "read:built.txt",
          }),
        )
      ).result.answer,
    ).toBe("READ_OK:built by setup");
    expect(
      (
        await f.run(
          act({
            action: "sessionSend",
            sessionId: first.result.sessionId,
            text: "write:own.txt",
          }),
        )
      ).result.answer,
    ).toBe("WRITE_OK"); // run one writes in its own copy
    await f.run(
      act({ action: "sessionStop", sessionId: first.result.sessionId }),
    );
    expect(cache.stats).toMatchObject({
      unpacks: 1,
      setupStores: 1,
      setupHits: 0,
    });
    const second = await f.run(act({ action: "sessionStart", bundle: path }));
    expect(second.error).toBeUndefined();
    expect(cache.stats).toMatchObject({
      unpacks: 1,
      setupStores: 1,
      setupHits: 1,
    }); // no second unpack, no second setup
    expect(
      (
        await f.run(
          act({
            action: "sessionSend",
            sessionId: second.result.sessionId,
            text: "read:built.txt",
          }),
        )
      ).result.answer,
    ).toBe("READ_OK:built by setup"); // its output is there
    expect(
      (
        await f.run(
          act({
            action: "sessionSend",
            sessionId: second.result.sessionId,
            text: "read:own.txt",
          }),
        )
      ).result.answer,
    ).toStartWith("READ_FAIL:"); // run one's file is not
    await f.run(
      act({ action: "sessionStop", sessionId: second.result.sessionId }),
    );
    const t = await f.run(
      act({
        action: "test",
        bundle: path,
        prompts: [{ text: "hello", expect: "echo" }],
        budgetUsd: 0.1,
      }),
    );
    expect((t.result.test ?? t.result).outcome).toBe("passed");
    expect(cache.stats).toMatchObject({ unpacks: 1, setupHits: 2 });
    // A different bundle (other hash) or a changed setup command is never served from this one's output.
    const other = await attach(f, "cached-setup-2", SETUP);
    await f.run(
      act({
        action: "sessionStop",
        sessionId: (await f.run(act({ action: "sessionStart", bundle: other })))
          .result.sessionId,
      }),
    );
    expect(cache.stats).toMatchObject({
      unpacks: 2,
      setupStores: 2,
      setupHits: 2,
    });
  } finally {
    await f.close();
    cache.close();
  }
});

test("an Open agent is downloaded once per hash: later runs ask the platform for the hash and skip the download", async () => {
  const packed = await packDirectory(
    await fx.bundle("dl-once", {
      name: "dl-once",
      version: "1.0.0",
      allowlist: ALLOW,
    }),
  );
  const platform = startFakePlatform([
    { owner: "sam", name: "dl-once", version: "1.0.0", bytes: packed.bytes },
  ]);
  const cache = new BundleCache();
  const f = await fixture(
    {
      sessions,
      cache,
      agentDownload: { platformUrl: platform.url, allowInsecure: true },
      test: { targetIsolation: sandbox.plan, deadlineMs: 60_000 },
    },
    undefined,
    { history: false },
  );
  try {
    for (let i = 0; i < 3; i++) {
      const r = await f.run(
        act({ action: "sessionStart", agent: "@sam/dl-once" }),
      );
      expect(r.error).toBeUndefined();
      await f.run(
        act({ action: "sessionStop", sessionId: r.result.sessionId }),
      );
    }
    expect(
      platform.seen.filter((s) => s.path.endsWith("ResolveBundleDownload"))
        .length,
    ).toBe(3); // the lookup always runs (it names the current hash)
    expect(platform.seen.filter((s) => s.path.startsWith("/dl/")).length).toBe(
      1,
    ); // the download once
    expect(cache.stats.unpacks).toBe(1);
    // A new version is a new hash and is downloaded.
    platform.stop();
  } finally {
    await f.close();
    cache.close();
  }
});

test("a repeated review reuses the pack and the passing checks, never a failure, and a changed bundle runs them again", async () => {
  const cache = new BundleCache();
  const f = await fixture(
    {
      sessions,
      cache,
      checkTimeoutMs: 20_000,
      test: { targetIsolation: sandbox.plan, deadlineMs: 60_000 },
    },
    undefined,
    { history: false },
  );
  try {
    const path = await attach(f, "review-reuse", {
      ...SETUP,
      files: {
        ...SETUP.files,
        "dist/check.js": "process.exit(0);",
        "package.json": JSON.stringify({
          name: "x",
          scripts: { test: "bun dist/check.js" },
        }),
      },
    });
    await f.run(act({ action: "start", bundle: path, name: "Reuse Fork" }));
    const one = await f.run(act({ action: "review", skipTest: true }));
    expect(one.result.checks).toEqual({
      status: "passed",
      count: 2,
      commands: ["bun dist/setup.js", "bun run test"],
    });
    expect(cache.stats.checkHits).toBe(0);
    const two = await f.run(act({ action: "review", skipTest: true }));
    expect(two.result.checks).toEqual({
      status: "passed",
      count: 2,
      commands: ["bun dist/setup.js", "bun run test"],
      reused: true,
    });
    expect(cache.stats).toMatchObject({ checkHits: 1 });
    expect(cache.stats.packHits).toBeGreaterThan(0);
    // A change to the bundle makes new bytes: the checks run again (and a failing check is reported, then not remembered).
    await f.run(async (w, ctx) => {
      const dir = readWire(
        await w.call({ action: "resume" }, ctx.signal),
        z.looseObject({ directory: z.string() }),
      ).directory;
      await writeFile(join(dir, "dist/check.js"), "process.exit(4);");
      return w.call({ action: "save" }, ctx.signal);
    });
    expect(
      (await f.run(act({ action: "review", skipTest: true }))).error,
    ).toContain("bun run test exited 4");
    expect(
      (await f.run(act({ action: "review", skipTest: true }))).error,
    ).toContain("bun run test exited 4"); // still runs and fails: failures are not cached
    expect(cache.stats.checkHits).toBe(1);
  } finally {
    await f.close();
    cache.close();
  }
});

test("a repeated review test with the same bytes, prompts and budget is reused only when it passed", async () => {
  const cache = new BundleCache();
  const f = await fixture(
    {
      sessions,
      cache,
      checkTimeoutMs: 20_000,
      test: { targetIsolation: sandbox.plan, deadlineMs: 60_000 },
    },
    undefined,
    { history: false },
  );
  try {
    const path = await attach(f, "review-test-reuse");
    await f.run(act({ action: "start", bundle: path, name: "Test Reuse" }));
    const a = await f.run(act({ action: "review" }));
    expect(a.result.test).toMatchObject({ outcome: "passed" });
    expect(a.result.test.reused).toBeUndefined();
    const b = await f.run(act({ action: "review" }));
    expect(b.result.test).toMatchObject({
      outcome: "passed",
      reused: true,
      testId: a.result.test.testId,
    });
    expect(cache.stats.testHits).toBe(1);
    const c = await f.run(
      act({
        action: "review",
        test: { prompts: [{ text: "another prompt", expect: "x" }] },
      }),
    ); // other prompts: not the same inputs
    expect(c.result.test.reused).toBeUndefined();
  } finally {
    await f.close();
    cache.close();
  }
});

test("every action's result says what to do next, and a refusal says not to retry; unrelated results get none", () => {
  expect(nextStep("sessionStart", {})).toContain("End your turn now");
  expect(nextStep("sessionStart", {})).toContain(
    "Do not call sessionList, sessionSend, testStatus or status",
  );
  expect(nextStep("sessionStart", { target: { displayName: "X" } })).toContain(
    "target.missing",
  );
  expect(nextStep("sessionStart", { refused: true })).toContain("Do not retry");
  expect(nextStep("sessionStop", {})).toContain("Report stopReason");
  expect(nextStep("sessionSend", { pending: true })).toContain(
    "Poll sessionList",
  );
  expect(nextStep("sessionSend", {})).toContain("Do not call sessionList");
  expect(nextStep("test", { pending: true })).toContain("Poll testStatus once");
  expect(nextStep("test", {})).toContain("do not call testStatus");
  expect(nextStep("review", {})).toContain("ask the user to reply “publish”");
  expect(nextStep("start", {})).toContain("patch");
  expect(nextStep("status", {})).toBeUndefined();
  expect(nextStep("decline", {})).toBeUndefined();
  expect(nextStep("sessionStart", { next: "own" })).toBeUndefined(); // a result's own next step is kept
});

test("the first q.fork result of a chat carries the rules, once; the results carry a next step; the grants detail is behind a saved result", async () => {
  const cache = new BundleCache();
  const f = await fixture(
    {
      sessions,
      cache,
      test: { targetIsolation: sandbox.plan, deadlineMs: 60_000 },
    },
    undefined,
    { history: false },
  );
  try {
    const path = await attach(f, "rules-once", {
      runtime: { web: ["search"] },
    });
    const first = await f.run(act({ action: "sessionStart", bundle: path }));
    expect(first.result.rules).toContain(
      "Testing and forking agents: the rules Q follows",
    );
    expect(first.result.rules).toContain(
      "Live sessions, tests and other agents",
    );
    expect(first.result.next).toContain("End your turn now");
    expect(first.result.target.asked).toBeUndefined();
    const detail = JSON.parse(
      cache.details.get(
        `${[...cache.details.values()][0]!.chat}\0${first.result.target.detailId}`,
      )!.text,
    );
    expect(detail.asked.web).toEqual(["search"]);
    const second = await f.run(act({ action: "sessionList" }));
    expect(second.result.rules).toBeUndefined(); // once per chat
    expect(second.result.sessions[0].target.asked).toBeUndefined();
    await f.run(
      act({ action: "sessionStop", sessionId: first.result.sessionId }),
    );
  } finally {
    await f.close();
    cache.close();
  }
  const g = await fixture(
    {
      sessions,
      cache: new BundleCache(),
      test: { targetIsolation: sandbox.plan, deadlineMs: 60_000 },
    },
    undefined,
    { history: false },
  );
  try {
    expect(
      (await g.run(act({ action: "status" }))).result.rules,
    ).toBeUndefined(); // status is not a testing action
    expect(
      (await g.run(act({ action: "sessionList" }))).result.rules,
    ).toContain("the rules Q follows"); // a new chat gets them again
  } finally {
    await g.close();
  }
});

test("the sandbox capability probe runs once per process", async () => {
  expect(detectThirdPartyForkIsolation()).toBe(detectThirdPartyForkIsolation());
});

test("a review test that did not pass is never reused", async () => {
  const cache = new BundleCache();
  const f = await fixture(
    {
      sessions,
      cache,
      checkTimeoutMs: 20_000,
      test: {
        targetIsolation: sandbox.plan,
        deadlineMs: 60_000,
        startupTimeoutMs: 2500,
      },
    },
    undefined,
    { history: false },
  );
  try {
    const path = await attach(f, "review-test-fails", {
      entrypoint: "bun dist/missing.js",
    }); // the agent cannot start
    await f.run(act({ action: "start", bundle: path, name: "Broken Agent" }));
    const a = await f.run(act({ action: "review" }));
    const b = await f.run(act({ action: "review" }));
    expect(a.result.test.outcome).not.toBe("passed");
    expect(b.result.test.reused).toBeUndefined();
    expect(b.result.test.testId).not.toBe(a.result.test.testId); // it ran again
    expect(cache.stats.testHits).toBe(0);
  } finally {
    await f.close();
    cache.close();
  }
});

test("a chat's saved reports are indexed only in that chat, with their own provenance", async () => {
  const cache = new BundleCache();
  const a = await fixture(
    {
      sessions,
      cache,
      test: { targetIsolation: sandbox.plan, deadlineMs: 60_000 },
    },
    undefined,
    { history: false },
  );
  const b = await fixture(
    {
      sessions,
      cache,
      test: { targetIsolation: sandbox.plan, deadlineMs: 60_000 },
    },
    undefined,
    { history: false },
  );
  try {
    const path = await attach(a, "details-chat-a");
    const started = await a.run(act({ action: "sessionStart", bundle: path }));
    const id = readJsonText(started.result.target.detailId);
    expect(id).toMatch(/^fork-target:/);
    await a.run(
      act({ action: "sessionStop", sessionId: started.result.sessionId }),
    );
    const ids = async (f: typeof a) =>
      (
        await f.run(async (w, ctx) => {
          const saved = new SavedResults(ctx.history);
          w.attachResults(saved);
          return {
            has: saved.has(id),
            provenance: saved.ref(id)?.provenance ?? null,
          };
        })
      ).result;
    const own = await ids(a);
    expect(own.has).toBe(true);
    expect(own.provenance).toContain("saved fork report");
    expect(own.provenance).not.toContain("fork session log");
    expect((await ids(b)).has).toBe(false); // another chat's report is not offered here
  } finally {
    await a.close();
    await b.close();
    cache.close();
  }
});
