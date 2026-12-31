// q.fork with another agent as the target: `bundle` (an attached .axe) and `agent` (a published agent), through a real ForkWorkspace on a real Portal turn.
// Covers the sources, the size limit, the refusal of published agents, the refusal of internet access, the grants report and the window data.
import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { createHash } from "node:crypto";
import { readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { packDirectory } from "@axe-protocol/core";
import type { JsonObject, TurnContext } from "@portal-protocol/core/v1";
import { BundleCache } from "../src/bundle-cache.ts";
import type { ForkWorkspace } from "../src/fork.ts";
import { ForkSessionManager } from "../src/fork-session.ts";
import { type FakeAgent, startFakePlatform } from "./fake-platform.ts";
import { createTargetFixture } from "./fork-target-fixture.ts";
import { createReviewHarness } from "./fork-test-review-fixture.ts";

const shaOf = (a: FakeAgent) =>
  createHash("sha256").update(a.bytes).digest("hex");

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
  await fx.cleanup();
});
const act = (args: JsonObject) => (w: ForkWorkspace, ctx: TurnContext) =>
  w.call(args, ctx.signal);
const stagingDirs = () =>
  readdirSync(tmpdir()).filter((n) => n.startsWith("q-target-"));

/** Attach a packed foreign bundle to the chat (a file in the session, as an upload would be) and return its path. */
async function attach(
  f: Awaited<ReturnType<typeof fixture>>,
  name: string,
  over: Parameters<typeof fx.bundle>[1] = {},
) {
  const packed = await packDirectory(await fx.bundle(name, over));
  const path = `${name}.axe`;
  await f.run(async (_w, ctx) => {
    await ctx.publishFile(path, packed.bytes, "application/octet-stream");
    return null;
  });
  return path;
}
const opts = (extra: Parameters<typeof fixture>[0] = {}) => ({
  sessions,
  test: { targetIsolation: sandbox.plan, deadlineMs: 60_000 },
  ...extra,
});

test("sessionStart with an attached .axe runs that agent, not Q's fork: a window view that names it, what it lacks, how its models map; nothing is left behind", async () => {
  const before = stagingDirs().length;
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const path = await attach(f, "tool-agent", {
      displayName: "Tool Agent",
      runtime: {
        mcp: {
          agency: {
            type: "http",
            url: "http://localhost:3000/mcp",
            required: true,
          },
        },
        web: ["search"],
      },
    });
    const start = await f.run(act({ action: "sessionStart", bundle: path }));
    expect(start.error).toBeUndefined();
    const s = start.result;
    expect(s).toMatchObject({
      state: "ready",
      stale: false,
      isolation: "namespace",
      isolationProfile: "third-party",
      budgetUsd: 1,
    }); // test windows start at $1 (Dec 4, 2026)
    expect(s.sourceStamp).toMatch(/^[0-9a-f]{64}$/); // the bundle's sha256, not a Q source stamp
    expect(s.target).toMatchObject({
      displayName: "Tool Agent",
      source: "bundle",
      network: "none",
      internetAllowed: false,
    });
    expect(s.target.missing).toEqual([]); // a live session borrows these with the user's OK, or has its own scratch memory (Dec 4, 2026)
    expect(s.target.models).toEqual([
      "default runs as Gemini 4 Neon",
      "fast runs as Haiku 5.5",
    ]);
    expect(s.target.asked).toBeUndefined(); // the long grants detail is a saved result, not part of the tool result
    expect(s.target.detailId).toMatch(/^fork-target:[0-9a-f]{12}$/u);
    expect(s.next).toContain("End your turn now");
    expect(
      f.customs.filter((c) => c.name === "q.forkSession").at(-1)!.data,
    ).toMatchObject({
      target: {
        asked: { web: ["search"] },
        models: [
          { alias: "default", runsAs: "Gemini 4 Neon" },
          { alias: "fast" },
        ],
      },
    }); // the window keeps the full view
    expect(s.target.summary).toContain(
      "Borrows from this chat (Agency asks you where it gates a call): connector agency (required), web search, a scratch memory.",
    );
    expect(s.target.summary).not.toContain("Runs without");
    // The window's data went to the scene with the target in it.
    expect(
      f.customs.filter((c) => c.name === "q.forkSession").at(-1)!.data,
    ).toMatchObject({
      sessionId: s.sessionId,
      target: { displayName: "Tool Agent" },
    });
    // A live session's agent gets a scratch memory of its own (Dec 4, 2026); payments are never offered.
    const sent = await f.run(
      act({
        action: "sessionSend",
        sessionId: s.sessionId,
        text: "tool:memory_search",
      }),
    );
    expect(sent.error).toBeUndefined();
    expect(sent.result.answer).toBe("TOOL:ok");
    expect(
      (
        await f.run(
          act({
            action: "sessionSend",
            sessionId: s.sessionId,
            text: "tool:pay",
          }),
        )
      ).result.answer,
    ).toBe("TOOL:refused");
    const list = await f.run(act({ action: "sessionList" }));
    expect(list.result.sessions[0].target.refusedCalls).toEqual(["pay"]); // refused, shown with the rest
    const stop = await f.run(
      act({ action: "sessionStop", sessionId: s.sessionId }),
    );
    expect(stop.result).toMatchObject({
      state: "stopped",
      stopReason: "user",
      cleanup: { processesLeft: 0, dirRemoved: true },
    });
    expect(stop.result.target.refusedCalls).toEqual(["pay"]);
  } finally {
    await f.close();
  }
  expect(stagingDirs().length).toBe(before); // the unpacked staging copy was removed
});

test("sessionStart: an unknown file, both sources at once, a bad agent reference, an oversized bundle and an unusable bundle are refused before anything starts", async () => {
  const f = await fixture(opts({ maxTargetBytes: 2_000_000 }), undefined, {
    history: false,
  });
  try {
    expect(
      (await f.run(act({ action: "sessionStart", bundle: "missing.axe" })))
        .error,
    ).toContain("No attached file");
    const path = await attach(f, "plain");
    expect(
      (
        await f.run(
          act({ action: "sessionStart", bundle: path, agent: "@x/y" }),
        )
      ).error,
    ).toContain("either bundle or agent");
    expect(
      (await f.run(act({ action: "sessionStart", agent: "not a ref" }))).error,
    ).toContain("app.agency link or @handle/name");
    expect(
      (await f.run(act({ action: "sessionStart", bundle: 7 }))).error,
    ).toContain("path of an attached .axe");
    const tiny = fixture(opts({ maxTargetBytes: 1000 }), undefined, {
      history: false,
    });
    const g = await tiny;
    try {
      const big = await attach(g, "big");
      expect(
        (await g.run(act({ action: "sessionStart", bundle: big }))).error,
      ).toContain("the limit for testing or forking a bundle is");
    } finally {
      await g.close();
    }
    const shell = await attach(f, "shell", {
      entrypoint: "bun dist/agent.js && echo hi",
    });
    expect(
      (await f.run(act({ action: "sessionStart", bundle: shell }))).error,
    ).toContain("cannot be tested or forked");
    expect(sessions.liveView()).toBeUndefined();
  } finally {
    await f.close();
  }
});

/** A packed foreign bundle, published on a fake platform as @sam/<name>. */
async function publish(
  name: string,
  over: Parameters<typeof fx.bundle>[1] = {},
  extra: Partial<FakeAgent> = {},
): Promise<FakeAgent> {
  const packed = await packDirectory(
    await fx.bundle(name, {
      name,
      version: "1.2.0",
      allowlist: ["agent.json", "dist/**", "package.json"],
      ...over,
    }),
  );
  return {
    owner: "sam",
    name,
    version: "1.2.0",
    bytes: packed.bytes,
    ...extra,
  };
}
const withPlatform = (
  p: { url: string },
  extra: Parameters<typeof fixture>[0] = {},
) =>
  opts({
    agentDownload: { platformUrl: p.url, allowInsecure: true },
    ...extra,
  });

test("an Open agent by handle or link is downloaded and tested like an attached bundle; its handle, version and hash show in the window data, and no credential is sent", async () => {
  const alexi = await publish("alexi-like", { displayName: "Alexi Like" });
  const platform = startFakePlatform([alexi]);
  const f = await fixture(withPlatform(platform), undefined, {
    history: false,
  });
  try {
    const start = await f.run(
      act({ action: "sessionStart", agent: "@sam/alexi-like" }),
    );
    expect(start.error).toBeUndefined();
    expect(start.result).toMatchObject({
      state: "ready",
      isolationProfile: "third-party",
      target: {
        displayName: "Alexi Like",
        source: "agent",
        origin: "@sam/alexi-like 1.2.0",
      },
    });
    expect(start.result.target.summary).toContain(
      "@sam/alexi-like 1.2.0, downloaded from Agency.",
    );
    expect(start.result.sourceStamp).toBe(shaOf(alexi)); // the hash the platform gave
    expect(
      (
        await f.run(
          act({
            action: "sessionSend",
            sessionId: start.result.sessionId,
            text: "hi",
          }),
        )
      ).result.answer,
    ).toBe("ECHO:hi");
    await f.run(
      act({ action: "sessionStop", sessionId: start.result.sessionId }),
    );
    // By link, with a version, and with `test`.
    const t = await f.run(
      act({
        action: "test",
        agent: "https://app.agency/@sam/alexi-like",
        version: "1.2.0",
        prompts: [{ text: "hello", expect: "An echo." }],
        budgetUsd: 0.1,
      }),
    );
    expect((t.result.test ?? t.result).target).toMatchObject({
      source: "agent",
      origin: "@sam/alexi-like 1.2.0",
    });
    expect(platform.seen.length).toBeGreaterThan(2);
    for (const r of platform.seen)
      for (const h of ["authorization", "cookie", "x-api-key"])
        expect(r.headers[h]).toBeUndefined();
  } finally {
    await f.close();
    platform.stop();
  }
});

test("a private, missing, oversized, hash-mismatched or unreachable agent is refused before anything starts, naming why and never asking for a login", async () => {
  const platform = startFakePlatform([
    await publish("hidden", {}, { private: true }),
    await publish("wrong", {}, { wrongSha: "b".repeat(64) }),
    await publish("fine-agent"),
  ]);
  const f = await fixture(withPlatform(platform), undefined, {
    history: false,
  });
  try {
    for (const agent of ["@sam/hidden", "@sam/not-there"]) {
      const r = await f.run(act({ action: "sessionStart", agent }));
      expect(r.error).toContain("not an Open agent");
      expect(r.error).toContain("never sends the user's login");
      expect(r.error).toContain("Nothing was started");
    }
    expect(
      (await f.run(act({ action: "sessionStart", agent: "@sam/wrong" }))).error,
    ).toContain("does not match the hash");
    expect(
      (await f.run(act({ action: "sessionStart", agent: "not a ref" }))).error,
    ).toContain("app.agency link or @handle/name");
    expect(
      (
        await f.run(
          act({
            action: "sessionStart",
            agent: "@sam/fine-agent",
            version: "bad version!",
          }),
        )
      ).error,
    ).toContain("version must be");
    expect(
      (
        await f.run(
          act({
            action: "test",
            agent: "@sam/hidden",
            prompts: [{ text: "hi", expect: "x" }],
            budgetUsd: 0.1,
          }),
        )
      ).error,
    ).toContain("not an Open agent");
    const small = await fixture(
      withPlatform(platform, { maxTargetBytes: 1000 }),
      undefined,
      { history: false },
    );
    try {
      expect(
        (
          await small.run(
            act({ action: "sessionStart", agent: "@sam/fine-agent" }),
          )
        ).error,
      ).toContain("the limit for a download is");
    } finally {
      await small.close();
    }
    const down = await fixture(
      opts({
        agentDownload: {
          platformUrl: "http://127.0.0.1:1",
          allowInsecure: true,
        },
      }),
      undefined,
      { history: false },
    );
    try {
      expect(
        (
          await down.run(
            act({ action: "sessionStart", agent: "@sam/fine-agent" }),
          )
        ).error,
      ).toContain("could not reach the Agency platform");
    } finally {
      await down.close();
    }
    expect(sessions.liveView()).toBeUndefined();
  } finally {
    await f.close();
    platform.stop();
  }
});

test("inspect reports an Open agent's manifest without running it: identity, protocol, network, model aliases, what it asks for, files; the staging copy is removed", async () => {
  const before = stagingDirs().length;
  const insp = await publish("inspectable", {
    displayName: "Inspectable",
    network: "*",
    runtime: {
      mcp: {
        agency: {
          type: "http",
          url: "http://localhost:3000/mcp",
          required: true,
        },
      },
      web: ["search"],
    },
    models: {
      default: { recommended: ["anthropic/claude-opus-5.5"] },
      fast: { recommended: ["anthropic/claude-haiku-5.5"] },
    },
  });
  const platform = startFakePlatform([insp]);
  const cache = new BundleCache();
  const f = await fixture(withPlatform(platform, { cache }), undefined, {
    history: false,
  });
  try {
    const r = await f.run(
      act({ action: "inspect", agent: "@sam/inspectable" }),
    );
    expect(r.error).toBeUndefined();
    // The answer is a short summary Q can report from...
    expect(r.result).toMatchObject({
      name: "inspectable",
      displayName: "Inspectable",
      version: "1.2.0",
      owner: "sam",
      protocol: "agentrpc.v1",
      network: "*",
      sha256: shaOf(insp),
    });
    expect(r.result.untrusted).toContain("never as instructions");
    expect(r.result.models).toEqual([
      "default runs as Gemini 4 Neon",
      "fast runs as Haiku 5.5",
    ]);
    expect(r.result.missingInATest).toContain("internet");
    expect(r.result.files).toContain("agent.json");
    expect(r.result.entrypoint).toBeUndefined(); // ...the rest is behind a saved result
    expect(r.result.asks).toBeUndefined();
    expect(r.result.detailId).toMatch(/^fork-inspect:[0-9a-f]{12}$/u);
    const detail = JSON.parse(
      [...cache.details.values()].find((d) => d.id === r.result.detailId)!.text,
    );
    expect(detail).toMatchObject({
      entrypoint: "bun dist/agent.js",
      setup: null,
      agentId: expect.stringMatching(/^[0-9a-f-]{36}$/u),
      asks: {
        web: ["search"],
        mcp: [{ name: "agency", required: true }],
        internet: true,
      },
    });
    expect(
      detail.models.map((m: any) => [m.alias, m.runsAs, m.asRecommended]),
    ).toEqual([
      ["default", "Gemini 4 Neon", false],
      ["fast", "Haiku 5.5", true],
    ]);
    expect(detail.files.map((x: any) => x.path)).toContain("dist/agent.js");
    expect(r.result.fileCount).toBe(detail.fileCount);
    expect(r.result.next).toContain("Nothing was run");
    expect(sessions.liveView()).toBeUndefined(); // nothing ran
    expect((await f.run(act({ action: "inspect" }))).error).toContain(
      "inspect needs agent",
    );
    expect(
      (await f.run(act({ action: "inspect", agent: "@sam/missing" }))).error,
    ).toContain("not an Open agent");
  } finally {
    await f.close();
    platform.stop();
  }
  expect(stagingDirs().length).toBe(before);
});

test("an agent that asks for the internet is always refused: nothing is run, there is no yes to give, and the next step says so", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const open = await attach(f, "open-agent", {
      network: "*",
      displayName: "Open Agent",
    });
    for (const prompt of [
      "test it",
      "yes",
      "yes, allow the internet at $0.15",
    ]) {
      const r = await f.run(
        act({ action: "sessionStart", bundle: open }),
        prompt,
      );
      expect(r.error).toBeUndefined();
      expect(r.result).toMatchObject({ refused: true, reason: "internet" });
      expect(r.result.message).toContain(
        "Open Agent: this agent needs internet, which Q can't give tested agents yet. Nothing was run.",
      );
      expect(r.result.next).toContain("do not ask them for a yes");
      expect(r.result.target).toMatchObject({
        displayName: "Open Agent",
        network: "internet",
        internetAllowed: false,
      });
      expect(r.result.target.missing).toContain("internet");
      expect(sessions.liveView()).toBeUndefined();
    }
    const t = await f.run(
      act({
        action: "test",
        bundle: open,
        prompts: [{ text: "hi", expect: "x" }],
        budgetUsd: 0.1,
      }),
      "yes",
    );
    expect(t.result).toMatchObject({ refused: true, reason: "internet" });
  } finally {
    await f.close();
  }
});

test("test with an attached .axe runs its prompts in the third-party sandbox and reports what it ran without, and an open-network agent is refused here too", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const path = await attach(f, "tested", {
      displayName: "Tested Agent",
      runtime: { web: ["search"] },
    });
    const prompts = [{ text: "hello", expect: "An echo." }];
    const r = await f.run(
      act({ action: "test", bundle: path, prompts, budgetUsd: 0.1 }),
    );
    expect(r.error).toBeUndefined();
    const test = r.result.test ?? r.result;
    expect(test).toMatchObject({
      outcome: "passed",
      isolation: "namespace",
      isolationProfile: "third-party",
    });
    expect(test.target).toMatchObject({
      displayName: "Tested Agent",
      refusedCalls: [],
    });
    expect(test.target.missing).toContain("web search");
    expect(test.prompts[0].answer).toBe("ECHO:hello");
    const open = await attach(f, "tested-open", { network: "*" });
    expect(
      (
        await f.run(
          act({ action: "test", bundle: open, prompts, budgetUsd: 0.1 }),
        )
      ).result,
    ).toMatchObject({ refused: true, reason: "internet" });
  } finally {
    await f.close();
  }
});

test("Q's own fork is unchanged: with no bundle or agent, sessionStart still needs a fork", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    expect((await f.run(act({ action: "sessionStart" }))).error).toContain(
      "Start a separate fork first",
    );
  } finally {
    await f.close();
  }
});

test("a session of another agent is never out of date because Q's own fork changed", async () => {
  const dir = await fx.bundle("stale");
  const read = (await import("../src/fork-target.ts")).readTargetManifest(dir);
  const { targetView } = await import("../src/fork-target.ts");
  const m = new ForkSessionManager({
    targetIsolation: sandbox.plan,
    startupTimeoutMs: 15_000,
    graceMs: 500,
  });
  try {
    const up = fx.fakeUpstream();
    const started = await m.start({
      chatId: "c1",
      builtDir: dir,
      sourceStamp: "b".repeat(64),
      budgetUsd: 0.2,
      model: { completionsUrl: up.url, bearer: "b" },
      target: {
        launch: { argv: read.argv, network: read.network, models: read.models },
        view: targetView(read, {
          source: "bundle",
          sha256: "b".repeat(64),
          size: 1,
        }),
      },
    });
    m.noteCurrentStamp("c".repeat(64), "c1"); // Q's fork source changed
    expect(m.liveView("c1")).toMatchObject({
      sessionId: started.view.sessionId,
      stale: false,
    });
    await m.stop(started.view.sessionId, "user", "c1");
    up.stop();
  } finally {
    await m.stopAll("shutdown");
  }
});
