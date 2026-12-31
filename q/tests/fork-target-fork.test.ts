// Fork and edit another agent: start from an attached .axe (or the agent a live session runs), edit, save, review with the agent's own checks in the sandbox,
// Test the edited copy and publish it as a new agent with its provenance. Explicit test targets keep their own identity. Platform calls use local fakes.

import { afterAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packDirectory } from "@axe-protocol/core";
import type { JsonObject, TurnContext } from "@portal-protocol/core/v1";
import { z } from "zod";
import { dependencyInstallDir, type ForkWorkspace } from "../src/fork.ts";
import { ForkSessionManager } from "../src/fork-session.ts";
import { startFakePlatform } from "./fake-platform.ts";
import { createTargetFixture } from "./fork-target-fixture.ts";
import { createReviewHarness } from "./fork-test-review-fixture.ts";
import type { FixtureValue } from "./wire-fixture.ts";
import { readWire } from "./wire-fixture.ts";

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
const opts = (extra: Parameters<typeof fixture>[0] = {}) => ({
  sessions,
  checkTimeoutMs: 20_000,
  test: { targetIsolation: sandbox.plan, deadlineMs: 60_000 },
  ...extra,
});
const ALLOW = ["agent.json", "dist/**", "package.json"];

async function attach(
  f: Awaited<ReturnType<typeof fixture>>,
  name: string,
  over: Parameters<typeof fx.bundle>[1] = {},
) {
  const packed = await packDirectory(
    await fx.bundle(name, { allowlist: ALLOW, ...over }),
  );
  const path = `${name}.axe`;
  await f.run(async (_w, ctx) => {
    await ctx.publishFile(path, packed.bytes, "application/octet-stream");
    return null;
  });
  return { path, sha256: packed.sha256 };
}
/** Resume the fork in one turn, let `fn` change files in its directory, and save: every turn restores its own copy, so an edit must happen in the turn that saves it. */
const edit = async (
  f: Awaited<ReturnType<typeof fixture>>,
  fn: (dir: string) => Promise<void>,
) => {
  const r = await f.run(async (w, ctx) => {
    const dir = readWire(
      await w.call({ action: "resume" }, ctx.signal),
      z.looseObject({ directory: z.string() }),
    ).directory;
    await fn(dir);
    return w.call({ action: "save" }, ctx.signal);
  });
  expect(r.error).toBeUndefined();
};
/** Run `fn` on the fork's directory inside one turn (each turn restores its own copy and removes it at its end). */
const inFork = async <T extends FixtureValue>(
  f: Awaited<ReturnType<typeof fixture>>,
  fn: (dir: string) => Promise<T>,
): Promise<T> => {
  const observed: { value: T }[] = [];
  const turn = await f.run(async (w, ctx) => {
    const { directory } = readWire(
      await w.call({ action: "resume" }, ctx.signal),
      z.looseObject({ directory: z.string() }),
    );
    const value = await fn(directory);
    observed.push({ value });
    return value;
  });
  if (turn.error || !observed[0])
    throw Error(turn.error ?? "The fork did not run");
  return observed[0].value;
};

test("start from an attached .axe makes an editable copy: a new slug, the original bytes as the base, and the source recorded in the manifest and the state", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const { path, sha256 } = await attach(f, "orig-agent", {
      displayName: "Original Agent",
    });
    const started = await f.run(
      act({ action: "start", bundle: path, name: "My Edit" }),
    );
    expect(started.error).toBeUndefined();
    const forkedFrom = { name: "foreign", version: "1.0.0", sha256 };
    expect(started.result.forkedFrom).toEqual(forkedFrom);
    expect(started.result.note).toContain("say whose agent it is");
    const state = (await f.run(act({ action: "status" }))).result;
    expect(state).toMatchObject({
      sourceName: "foreign",
      status: "editing",
      target: { forkedFrom },
    });
    expect(state.slug).not.toBe("foreign"); // never the source's identity
    expect(state.base.sha256).toBe(sha256); // the original bytes, so the review diffs against them
    const { manifest, agentJs, serverTs } = await inFork(f, async (dir) => ({
      manifest: JSON.parse(await readFile(join(dir, "agent.json"), "utf8")),
      agentJs: await Bun.file(join(dir, "dist/agent.js")).exists(),
      serverTs: await Bun.file(join(dir, "src/server.ts")).exists(),
    }));
    expect(manifest).toMatchObject({
      name: state.slug,
      displayName: "My Edit",
      version: "0.1.0",
      meta: { forkedFrom: { ...forkedFrom, displayName: "Original Agent" } },
    });
    expect(agentJs).toBe(true);
    expect(serverTs).toBe(false); // Q's own source was not used
    expect(
      (await f.run(act({ action: "start", bundle: path }))).error,
    ).toContain("already has a fork");
  } finally {
    await f.close();
  }
});

test("a fork is refused without a files allowlist, from a published agent, with two sources, or from an unknown session", async () => {
  // A fake platform that has no agents: the lookup must never reach app.agency (it did, and failed wherever the network is cut, as in the Linux guest).
  const platform = startFakePlatform([]);
  const f = await fixture(
    opts({ agentDownload: { platformUrl: platform.url, allowInsecure: true } }),
    undefined,
    { history: false },
  );
  try {
    const bare = await packDirectory(await fx.bundle("no-allow"));
    await f.run(
      async (_w, ctx) => (
        await ctx.publishFile(
          "no-allow.axe",
          bare.bytes,
          "application/octet-stream",
        ),
        null
      ),
    );
    expect(
      (await f.run(act({ action: "start", bundle: "no-allow.axe" }))).error,
    ).toContain("explicit allowlist");
    expect(
      (await f.run(act({ action: "start", agent: "@someone/their-agent" })))
        .error,
    ).toContain("not an Open agent"); // the fake platform has no such agent
    expect(platform.seen.length).toBeGreaterThan(0);
    expect(
      (await f.run(act({ action: "start", bundle: "x.axe", agent: "@a/b" })))
        .error,
    ).toContain("either bundle or agent");
    expect(
      (await f.run(act({ action: "start", bundle: "x.axe", fromSession: "s" })))
        .error,
    ).toContain("one source");
    expect(
      (await f.run(act({ action: "start", fromSession: "nope" }))).error,
    ).toContain("must name a test session");
    expect((await f.run(act({ action: "status" }))).result).toEqual({
      status: "none",
    }); // nothing was started
  } finally {
    await f.close();
    platform.stop();
  }
});

test("an agent already running in a test session can be forked: the same bundle, found again by its hash", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    await attach(f, "decoy-agent", { name: "decoy" }); // another attached bundle: the session's own must be found by its hash
    const { path, sha256 } = await attach(f, "running-agent");
    await attach(f, "zlater-agent", { name: "later" });
    const s = (await f.run(act({ action: "sessionStart", bundle: path })))
      .result;
    const forked = await f.run(
      act({ action: "start", fromSession: s.sessionId, name: "From Session" }),
    );
    expect(forked.error).toBeUndefined();
    expect(forked.result.forkedFrom).toMatchObject({ name: "foreign", sha256 });
    await f.run(act({ action: "sessionStop", sessionId: s.sessionId }));
  } finally {
    await f.close();
  }
});

test("edits flow into sessionStart and test of the edited copy, with the same isolation, aliases and grants report; the running session goes stale on a save", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const { path } = await attach(f, "editable", {
      displayName: "Editable",
      runtime: { web: ["search"] },
    });
    await f.run(act({ action: "start", bundle: path, name: "Edited Agent" }));
    await edit(f, async (dir) => {
      const js = join(dir, "dist/agent.js");
      await writeFile(
        js,
        (await readFile(js, "utf8")).replace(/ECHO:/g, "EDITED:"),
      );
    });
    const start = await f.run(act({ action: "sessionStart" })); // no bundle: the edited copy
    expect(start.error).toBeUndefined();
    const s = start.result;
    expect(s).toMatchObject({
      state: "ready",
      isolation: "namespace",
      isolationProfile: "third-party",
      stale: false,
      target: {
        displayName: "Edited Agent",
        edited: true,
        forkedFrom: { name: "foreign" },
      },
    });
    expect(s.canBorrow).toEqual(["web search", "a scratch memory"]); // what its manifest asks for, borrowable once the user allows it (Dec 4, 2026)
    expect(s.target.summary).toContain("Edited copy of foreign 1.0.0.");
    expect(s.target.missing).not.toContain("web search"); // a live session borrows it with the user's OK
    expect(s.target.summary).toContain(
      "Borrows from this chat (Agency asks you where it gates a call): web search, a scratch memory.",
    );
    expect(
      (
        await f.run(
          act({ action: "sessionSend", sessionId: s.sessionId, text: "hi" }),
        )
      ).result.answer,
    ).toBe("EDITED:hi");
    expect(
      (await f.run(act({ action: "sessionList" }))).result.sessions[0].stale,
    ).toBe(false); // nothing was edited since it started
    // A saved edit makes the running copy out of date, as for Q's own fork.
    await edit(f, async (dir) => {
      const js = join(dir, "dist/agent.js");
      await writeFile(js, (await readFile(js, "utf8")) + "\n// more\n");
    });
    expect(
      f.customs.filter((c) => c.name === "q.forkSession").at(-1)!.data,
    ).toMatchObject({ sessionId: s.sessionId, stale: true });
    await f.run(act({ action: "sessionStop", sessionId: s.sessionId }));
    const t = await f.run(
      act({
        action: "test",
        prompts: [{ text: "hello", expect: "An edited echo." }],
        budgetUsd: 0.1,
      }),
    );
    const test = t.result.test ?? t.result;
    expect(test).toMatchObject({
      outcome: "passed",
      isolationProfile: "third-party",
      target: { displayName: "Edited Agent", edited: true },
    });
    expect(test.prompts[0].answer).toBe("EDITED:hello");
  } finally {
    await f.close();
  }
});

test.each([
  "test",
  "sessionStart",
] as const)("%s keeps the explicit target separate from the current fork", async (action) => {
  const packed = await packDirectory(
    await fx.bundle("open-target", {
      name: "open-target",
      displayName: "Open Target",
      allowlist: ALLOW,
    }),
  );
  const platform = startFakePlatform([
    {
      owner: "fixtures",
      name: "open-target",
      version: "1.0.0",
      bytes: packed.bytes,
    },
  ]);
  const f = await fixture(
    opts({ agentDownload: { platformUrl: platform.url, allowInsecure: true } }),
    undefined,
    { history: false },
  );
  try {
    const original = await attach(f, "original");
    const local = await attach(f, "attached", {
      displayName: "Attached Target",
    });
    const started = await f.run(
      act({ action: "start", bundle: original.path, name: "Current Fork" }),
    );
    expect(started.error).toBeUndefined();
    expect(started.result.forkedFrom.sha256).toBe(original.sha256);

    const targets: { ref: JsonObject; name: string; source: string }[] = [
      {
        ref: { bundle: local.path },
        name: "Attached Target",
        source: "bundle",
      },
      {
        ref: { agent: "@fixtures/open-target" },
        name: "Open Target",
        source: "agent",
      },
    ];
    const views: JsonObject[] = [];
    for (const { ref } of targets) {
      const result = await f.run(
        act({
          action,
          ...ref,
          ...(action === "test" && {
            prompts: [{ text: "hello", expect: "An echo." }],
            budgetUsd: 0.1,
          }),
        }),
      );
      expect(result.error).toBeUndefined();
      views.push((result.result.test ?? result.result).target);
      if (action === "sessionStart")
        await f.run(
          act({ action: "sessionStop", sessionId: result.result.sessionId }),
        );
    }
    for (const [index, target] of targets.entries()) {
      expect(views[index]).toMatchObject({
        displayName: target.name,
        source: target.source,
      });
      expect(views[index].edited).toBeUndefined();
      expect(views[index].forkedFrom).toBeUndefined();
      expect(views[index].summary).not.toContain("Edited copy");
    }
  } finally {
    await f.close();
    platform.stop();
  }
});

test("review runs the agent's own setup and test script in the sandbox, in a copy and without network, never Q's checks; a failing, hanging or unsandboxed check stops the review", async () => {
  const files = {
    "dist/setup.js":
      'import { writeFileSync } from "node:fs"; writeFileSync("setup-ran.txt", "yes");',
    "dist/check.js":
      'import { existsSync } from "node:fs"; process.exit(existsSync("setup-ran.txt") ? 0 : 3);',
    "package.json": JSON.stringify({
      name: "foreign",
      scripts: { test: "bun dist/check.js" },
    }),
  };
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const { path } = await attach(f, "checked", {
      setup: "bun dist/setup.js",
      files,
    });
    await f.run(act({ action: "start", bundle: path, name: "Checked Fork" }));
    const review = await f.run(act({ action: "review", skipTest: true }));
    expect(review.error).toBeUndefined();
    expect(review.result.checks).toEqual({
      status: "passed",
      count: 2,
      commands: ["bun dist/setup.js", "bun run test"],
    }); // not install, typecheck or build
    // The check ran in a throwaway copy: in the very turn that reviews, nothing it wrote is in the fork's own directory.
    const same = await f.run(async (w, ctx) => {
      const dir = readWire(
        await w.call({ action: "resume" }, ctx.signal),
        z.looseObject({ directory: z.string() }),
      ).directory;
      await w.call({ action: "review", skipTest: true }, ctx.signal);
      return Bun.file(join(dir, "setup-ran.txt")).exists();
    });
    expect(same.result).toBe(false); // it ran in a throwaway copy
    expect(review.result.name).toBe("Checked Fork");
    // A failing test script.
    await edit(f, (dir) =>
      writeFile(join(dir, "dist/check.js"), "process.exit(5);"),
    );
    const failed = await f.run(act({ action: "review", skipTest: true }));
    expect(failed.error).toContain("bun run test exited 5");
    expect(failed.error).toContain("run in the sandbox, without network");
    // A check that never ends is stopped at its own limit.
    const slow = await fixture(opts({ checkTimeoutMs: 700 }), undefined, {
      history: false,
    });
    try {
      const hang = await attach(slow, "hanging", {
        setup: "bun dist/hang.js",
        files: { "dist/hang.js": "setInterval(() => {}, 1000);" },
      });
      await slow.run(
        act({ action: "start", bundle: hang.path, name: "Hang Fork" }),
      );
      expect(
        (await slow.run(act({ action: "review", skipTest: true }))).error,
      ).toContain("bun dist/hang.js did not finish in time");
    } finally {
      await slow.close();
    }
    // No sandbox: the checks are not run at all.
    const bare = await fixture(
      opts({
        test: {
          targetIsolation: async () => ({
            isolation: "none",
            reason: "no bwrap",
          }),
          deadlineMs: 60_000,
        },
      }),
      undefined,
      { history: false },
    );
    try {
      const b = await attach(bare, "unsandboxed", {
        setup: "bun dist/setup.js",
        files,
      });
      await bare.run(
        act({ action: "start", bundle: b.path, name: "Bare Fork" }),
      );
      const r = await bare.run(act({ action: "review", skipTest: true }));
      expect(r.error).toContain("never outside the sandbox");
      expect(r.error).toContain("no bwrap");
    } finally {
      await bare.close();
    }
  } finally {
    await f.close();
  }
});

const depLock = (packages: string) =>
  `{ "lockfileVersion": 2, "configVersion": 1, "workspaces": { "": { "name": "foreign", "dependencies": { "dep": "file:vendor/dep" } } }, "packages": { ${packages} } }`;
const DEP_FILES = {
  "vendor/dep/package.json": JSON.stringify({
    name: "dep",
    version: "1.0.0",
    main: "index.js",
    bin: { "dep-hi": "bin/hi.js" },
  }),
  "vendor/dep/index.js": 'module.exports = "dep-ok";',
  "vendor/dep/bin/hi.js":
    'require("node:fs").writeFileSync("bin-ran.txt", "yes");',
  "dist/uses.js":
    'const ok = require("dep") === "dep-ok" && require("node:fs").existsSync("bin-ran.txt"); process.exit(ok ? 0 : 4);',
  "package.json": JSON.stringify({
    name: "foreign",
    dependencies: { dep: "file:vendor/dep" },
    scripts: { test: "bun node_modules/.bin/dep-hi && bun dist/uses.js" },
  }),
  "bun.lock": depLock(
    '"dep": ["dep@file:vendor/dep", { "bin": { "dep-hi": "bin/hi.js" } }]',
  ),
  // The agent's own install settings never reach Q's install: with this file there, nothing would be installed.
  "bunfig.toml": "[install]\ndryRun = true\n",
};

test("review installs the agent's locked packages before its checks (Q downloads, no scripts, without the agent's bunfig), so a test that imports a package and runs its bin passes", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const { path } = await attach(f, "with-deps", {
      files: DEP_FILES,
      allowlist: [...ALLOW, "bun.lock", "bunfig.toml", "vendor/**"],
    });
    await f.run(act({ action: "start", bundle: path, name: "Deps Fork" }));
    const review = await f.run(act({ action: "review", skipTest: true }));
    expect(review.error).toBeUndefined();
    expect(review.result.checks).toEqual({
      status: "passed",
      count: 2,
      commands: [
        "bun install --frozen-lockfile --ignore-scripts",
        "bun run test",
      ],
    });
    expect(
      await inFork(f, (dir) =>
        Promise.resolve(existsSync(join(dir, "node_modules"))),
      ),
    ).toBe(false); // installed into the throwaway copy only
  } finally {
    await f.close();
  }
});

test("packages from any source other than the npm registry or a folder inside the bundle are refused before anything is downloaded", async () => {
  const root = await mkdtemp(join(tmpdir(), "q-deps-"));
  try {
    const copy = join(root, "copy");
    await mkdir(join(copy, "vendor/dep"), { recursive: true });
    await writeFile(join(copy, "package.json"), "{}");
    const cases: [string, string][] = [
      [
        '"x": ["x@github:someone/x#abc123", {}, "someone-x-abc123"]',
        "x (github:someone/x#abc123)",
      ],
      [
        '"y": ["y@https://example.com/y.tgz", {}]',
        "y (https://example.com/y.tgz)",
      ],
      [
        '"z": ["z@1.0.0", "https://registry.example.com/", {}, "sha512-AA=="]',
        "z (1.0.0 from https://registry.example.com/)",
      ],
      ['"w": ["w@file:../outside", {}]', "w (file:../outside)"],
      ['"v": ["v@1.0.0", "", {}]', "v (1.0.0)"], // a registry version without a locked hash
    ];
    for (const [entry, named] of cases) {
      await writeFile(join(copy, "bun.lock"), depLock(entry));
      const into = join(root, "deps");
      const r = await dependencyInstallDir(copy, into);
      expect(r).toEqual({ refused: expect.stringContaining(named) });
      expect(existsSync(into)).toBe(false);
    }
    // A lockfile with no packages has nothing to install.
    await writeFile(join(copy, "bun.lock"), depLock(""));
    expect(
      await dependencyInstallDir(copy, join(root, "deps")),
    ).toBeUndefined();
    // Allowed: a registry version checked against its hash, and a bundle folder, which is all the install folder gets.
    await writeFile(
      join(copy, "bun.lock"),
      depLock(
        '"dep": ["dep@file:vendor/dep", {}], "is-number": ["is-number@7.0.0", "", {}, "sha512-AA=="]',
      ),
    );
    await writeFile(join(copy, "bunfig.toml"), "");
    await writeFile(join(copy, ".npmrc"), "");
    const ok = await dependencyInstallDir(copy, join(root, "deps"));
    expect(ok).toEqual({ dir: join(root, "deps") });
    expect(
      ["package.json", "bun.lock", "vendor/dep", "bunfig.toml", ".npmrc"].map(
        (p) => existsSync(join(root, "deps", p)),
      ),
    ).toEqual([true, true, true, false, false]);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

/** A review call with too little time left to wait for the checks (the own-route tests use the same deadline). */
const shortReview = (w: ForkWorkspace, ctx: TurnContext) =>
  w.call({ action: "review", skipTest: true }, ctx.signal, {
    deadlineAt: Date.now() + 31_000,
  });
/** Whether any process's command line holds `marker` (`/proc` on Linux, where pgrep may be missing; `ps` elsewhere). */
const running = (marker: string) => {
  if (!existsSync("/proc/self/cmdline"))
    return new TextDecoder()
      .decode(Bun.spawnSync(["ps", "-axo", "command"]).stdout)
      .includes(marker);
  for (const pid of readdirSync("/proc")) {
    if (!/^\d+$/.test(pid) || Number(pid) === process.pid) continue;
    try {
      if (readFileSync(`/proc/${pid}/cmdline`, "utf8").includes(marker))
        return true;
    } catch {} // gone meanwhile
  }
  return false;
};

test("another agent's checks run as the review's background job: a slow check returns pending and the next review collects it", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const files = {
      "dist/slow.js": "await Bun.sleep(4000);",
      "package.json": JSON.stringify({
        name: "foreign",
        scripts: { test: "bun dist/slow.js" },
      }),
    };
    const { path } = await attach(f, "slow-checks", { files });
    await f.run(act({ action: "start", bundle: path, name: "Slow Fork" }));
    const first = await f.run(shortReview);
    expect(first.error).toBeUndefined();
    expect(first.result).toMatchObject({
      pending: true,
      checks: { state: "running", commands: ["bun run test"] },
    });
    const done = await f.run(act({ action: "review", skipTest: true }));
    expect(done.error).toBeUndefined();
    expect(done.result.checks).toMatchObject({
      status: "passed",
      commands: ["bun run test"],
      reused: true,
    });
  } finally {
    await f.close();
  }
});

test("an edit while another agent's checks run stops the sandboxed command; the next review checks the new bundle", async () => {
  const marker = `q-stop-${crypto.randomUUID().slice(0, 8)}`;
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const files = {
      "dist/slow.js": "setInterval(() => {}, 1000);",
      "package.json": JSON.stringify({
        name: "foreign",
        scripts: { test: `bun dist/slow.js ${marker}` },
      }),
    };
    const { path } = await attach(f, "stoppable", { files });
    await f.run(act({ action: "start", bundle: path, name: "Stop Fork" }));
    expect((await f.run(shortReview)).result.pending).toBe(true);
    for (let i = 0; i < 100 && !running(marker); i++) await Bun.sleep(50);
    expect(running(marker)).toBe(true);
    await edit(f, (dir) =>
      writeFile(join(dir, "dist/slow.js"), "process.exit(0);"),
    );
    const done = await f.run(act({ action: "review", skipTest: true }));
    expect(done.error).toBeUndefined();
    expect(done.result.checks.status).toBe("passed");
    expect(done.result.checks.reused).toBeUndefined();
    for (let i = 0; i < 60 && running(marker); i++) await Bun.sleep(50);
    expect(running(marker)).toBe(false); // the old bundle's command was stopped, not left to its limit
  } finally {
    await f.close();
  }
});

test("review of an edited agent also tests it (an agent that needs internet is skipped), shows what it was forked from, and publishes only as a new agent with the source recorded", async () => {
  const realFetch = globalThis.fetch;
  const puts: number[] = [];
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const { path, sha256 } = await attach(f, "publishable", {
      displayName: "Publishable",
    });
    await f.run(
      act({
        action: "start",
        bundle: path,
        name: "Shipped Fork",
        slug: "shipped-fork",
      }),
    );
    const review = await f.run(act({ action: "review" }));
    expect(review.error).toBeUndefined();
    expect(review.result.test).toMatchObject({
      outcome: "passed",
      isolationProfile: "third-party",
      target: { edited: true },
    });
    const state = (await f.run(act({ action: "status" }))).result;
    const r = state.review;
    expect(r.forkedFrom).toMatchObject({
      name: "foreign",
      version: "1.0.0",
      sha256,
    });
    expect(r.slug).toBe(state.slug);
    expect(r.slug).not.toBe("foreign");
    const args = {
      name: r.slug,
      version: r.version,
      sha256: r.sha256,
      size_bytes: r.size,
      visibility: r.visibility,
    };
    // The source's name can never be published, and a yes is needed first.
    expect(
      (
        await f.run(
          async (w) => (
            await w.beforeTool("agency__publish_agent", {
              ...args,
              name: "foreign",
            }),
            true
          ),
          "publish",
        )
      ).error,
    ).toContain("exactly match");
    expect(
      (
        await f.run(
          async (w) => (
            await w.beforeTool("agency__publish_agent", args), true
          ),
        )
      ).error,
    ).toContain("reply “publish”");
    // A scheduled (trigger) prompt that says "publish" is nobody answering: the gate refuses it like any other message that is not the user's.
    f.asTrigger(true);
    expect(
      (
        await f.run(
          async (w) => (
            await w.beforeTool("agency__publish_agent", args), true
          ),
          "publish",
        )
      ).error,
    ).toContain("reply “publish”");
    f.asTrigger(false);
    globalThis.fetch = Object.assign(
      async (...args: Parameters<typeof fetch>) => {
        if (!String(args[0]).startsWith("https://upload.example.test"))
          return realFetch(...args);
        const body = args[1]?.body;
        if (!(body instanceof Uint8Array)) throw Error("Expected packed bytes");
        puts.push(body.byteLength);
        return new Response(null, { status: 200 });
      },
      { preconnect: realFetch.preconnect },
    ); // the upload is a fake: nothing reaches the platform
    const done = await f.run(async (w, ctx) => {
      await w.beforeTool("agency__publish_agent", args);
      await w.afterTool("agency__publish_agent", {
        text: JSON.stringify({
          publish_id: "pub-1",
          upload_url: "https://upload.example.test/put",
          expires_at: new Date(Date.now() + 60000).toISOString(),
        }),
        isError: false,
      });
      const uploaded = await w.upload(ctx.signal);
      return { receipt: w.receipt("upload", uploaded) };
    }, "publish");
    expect(done.error).toBeUndefined();
    expect(puts).toEqual([r.size]);
    expect(done.result.receipt).toMatchObject({
      op: "fork.upload",
      slug: r.slug,
      status: "uploaded",
      forkedFrom: { name: "foreign", version: "1.0.0", sha256 },
    });
    // An agent that asks for the internet is not tested by the review (tested agents get no network).
    const open = await fixture(opts(), undefined, { history: false });
    try {
      const o = await attach(open, "open-fork", { network: "*" });
      await open.run(
        act({ action: "start", bundle: o.path, name: "Open Fork" }),
      );
      const rv = await open.run(act({ action: "review" }));
      expect(rv.result.test).toMatchObject({ outcome: "skipped" });
      expect(rv.result.test.reason).toContain("internet");
    } finally {
      await open.close();
    }
  } finally {
    globalThis.fetch = realFetch;
    await f.close();
  }
});

test("a forked agent can never take the source's name: configure refuses it, and a manifest renamed back by hand is refused at save and review", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const { path } = await attach(f, "named-agent");
    await f.run(act({ action: "start", bundle: path, name: "Renamed Fork" }));
    const before = (await f.run(act({ action: "status" }))).result;
    expect(
      (await f.run(act({ action: "configure", slug: "foreign" }))).error,
    ).toContain("distinct fork slug");
    expect((await f.run(act({ action: "status" }))).result.slug).toBe(
      before.slug,
    ); // nothing changed
    // By hand: the manifest says the source's name again.
    const back = await f.run(async (w, ctx) => {
      const dir = readWire(
        await w.call({ action: "resume" }, ctx.signal),
        z.looseObject({ directory: z.string() }),
      ).directory;
      const p = join(dir, "agent.json");
      await writeFile(
        p,
        JSON.stringify({
          ...JSON.parse(await readFile(p, "utf8")),
          name: "foreign",
        }),
      );
      const saved = await w.call({ action: "save" }, ctx.signal).then(
        () => "saved",
        (e) => String(e),
      );
      const reviewed = await w
        .call({ action: "review", skipTest: true }, ctx.signal)
        .then(
          () => "reviewed",
          (e) => String(e),
        );
      return { saved, reviewed };
    });
    expect(back.result.saved).toContain("never publish the source agent");
    expect(back.result.reviewed).toContain("never publish the source agent");
    expect((await f.run(act({ action: "status" }))).result.review).toBeFalsy();
  } finally {
    await f.close();
  }
});

test("an Open agent can be forked straight from the platform: the copy is a new agent and its provenance records the source's handle, id, version and hash", async () => {
  const packed = await packDirectory(
    await fx.bundle("open-src", {
      name: "open-src",
      version: "3.1.4",
      displayName: "Open Source Agent",
      allowlist: ALLOW,
    }),
  );
  const platform = startFakePlatform([
    { owner: "sam", name: "open-src", version: "3.1.4", bytes: packed.bytes },
    {
      owner: "sam",
      name: "locked",
      version: "1.0.0",
      bytes: packed.bytes,
      private: true,
    },
  ]);
  const f = await fixture(
    opts({ agentDownload: { platformUrl: platform.url, allowInsecure: true } }),
    undefined,
    { history: false },
  );
  try {
    const locked = await f.run(
      act({ action: "start", agent: "@sam/locked", name: "Nope" }),
    );
    expect(locked.error).toContain("not an Open agent");
    expect((await f.run(act({ action: "status" }))).result).toEqual({
      status: "none",
    });
    const started = await f.run(
      act({ action: "start", agent: "@sam/open-src", name: "My Version" }),
    );
    expect(started.error).toBeUndefined();
    const forkedFrom = {
      name: "open-src",
      version: "3.1.4",
      sha256: packed.sha256,
      source: "agent",
      owner: "sam",
      agentId: platform.idOf({
        owner: "sam",
        name: "open-src",
        version: "3.1.4",
        bytes: packed.bytes,
      }).agentId,
    };
    expect(started.result.forkedFrom).toEqual(forkedFrom);
    const state = (await f.run(act({ action: "status" }))).result;
    expect(state).toMatchObject({
      sourceName: "open-src",
      target: { forkedFrom },
    });
    expect(state.slug).not.toBe("open-src");
    const manifest = await inFork(f, async (dir) =>
      JSON.parse(await readFile(join(dir, "agent.json"), "utf8")),
    );
    expect(manifest.meta.forkedFrom).toMatchObject({
      ...forkedFrom,
      displayName: "Open Source Agent",
    });
    for (const r of platform.seen)
      expect(r.headers.authorization).toBeUndefined();
    // Its edited copy runs with the source named in the window data.
    const s = await f.run(act({ action: "sessionStart" }));
    expect(s.result.target.summary).toContain(
      "Edited copy of @sam/open-src 3.1.4.",
    );
    await f.run(act({ action: "sessionStop", sessionId: s.result.sessionId }));
  } finally {
    await f.close();
    platform.stop();
  }
});

// ---- app-drive fixes (Dec 2): shared size limits, proposals are not forks, review says when no checks ran ----
const MIB = 1024 * 1024;

test("a bundle that unpacks past the old 32 MiB limit can be forked, resumed, configured and reviewed; the limits are one set for every step", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    // 40 MiB of zeros: tiny packed, over 32 MiB unpacked (the-studio was 34.4 MB).
    const { path } = await attach(f, "big-unpacked", {
      allowlist: ["agent.json", "dist/**", "package.json"],
      files: { "dist/big.bin": "\0".repeat(40 * MIB) },
    });
    const started = await f.run(
      act({ action: "start", bundle: path, name: "Big Fork" }),
    );
    expect(started.error).toBeUndefined();
    const resumed = await f.run(act({ action: "resume" })); // died with "total decompressed size exceeds limit 33554432"
    expect(resumed.error).toBeUndefined();
    expect(
      (
        await f.run(
          act({
            action: "configure",
            name: "Big Fork 2",
            slug: "big-fork-two",
          }),
        )
      ).error,
    ).toBeUndefined();
    const review = await f.run(act({ action: "review", skipTest: true }));
    expect(review.error).toBeUndefined();
    expect(review.result.slug).toBe("big-fork-two");
    // The same bundle can be tested and run in a session under the same limits.
    const live = await f.run(act({ action: "sessionStart" }));
    expect(live.error).toBeUndefined();
    await f.run(
      act({ action: "sessionStop", sessionId: live.result.sessionId }),
    );
  } finally {
    await f.close();
  }
});

test("a bundle over the limits is refused at start with a clear message, publishing and recording nothing; the same limits refuse it for a test and a session", async () => {
  const big = {
    allowlist: ["agent.json", "dist/**", "package.json"],
    files: { "dist/big.bin": "\0".repeat(8 * MIB) },
  };
  const f = await fixture(
    opts({ limits: { unpackedBytes: 4 * MIB } }),
    undefined,
    { history: false },
  );
  try {
    const { path } = await attach(f, "over-unpacked", big);
    const started = await f.run(async (w, ctx) => ({
      err: await w
        .call({ action: "start", bundle: path, name: "Too Big" }, ctx.signal)
        .then(
          () => "",
          (e) => String(e),
        ),
      pubs: w.takePublications(),
    }));
    expect(started.result.err).toContain("cannot be tested or forked");
    expect(started.result.err).toContain("exceeds limit");
    expect(started.result.err).toContain("4 MiB unpacked");
    expect(started.result.err).toContain("Nothing was started");
    expect(started.result.pubs).toEqual([]); // nothing was published before the refusal
    expect((await f.run(act({ action: "status" }))).result).toEqual({
      status: "none",
    });
    expect(
      (await f.run(act({ action: "sessionStart", bundle: path }))).error,
    ).toContain("cannot be tested or forked");
    expect(
      (
        await f.run(
          act({
            action: "test",
            bundle: path,
            prompts: [{ text: "hi", expect: "x" }],
            budgetUsd: 0.1,
          }),
        )
      ).error,
    ).toContain("cannot be tested or forked");
  } finally {
    await f.close();
  }
  const small = await fixture(
    opts({ limits: { compressedBytes: 2000 } }),
    undefined,
    { history: false },
  );
  try {
    const { path } = await attach(small, "over-packed");
    expect(
      (await small.run(act({ action: "start", bundle: path, name: "Too Big" })))
        .error,
    ).toContain("the limit for testing or forking a bundle is");
  } finally {
    await small.close();
  }
});

test("a pending proposal is not a fork: starting a fork, listing and other actions work, and the proposal still confirms on its own next turn", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const big = await attach(f, "needs-budget", { allowlist: ALLOW });
    const other = await attach(f, "another-agent", { allowlist: ALLOW });
    const asked = await f.run(
      act({ action: "sessionStart", bundle: big.path, budgetUsd: 1.5 }),
      "test it",
    );
    expect(asked.error).toContain("needs the user's confirmation");
    expect((await f.run(act({ action: "status" }))).result).toEqual({
      status: "none",
    }); // a proposal is not a fork
    const forked = await f.run(
      act({ action: "start", bundle: other.path, name: "Fork After Proposal" }),
    ); // used to fail: "This chat already has a fork"
    expect(forked.error).toBeUndefined();
    expect((await f.run(act({ action: "status" }))).result).toMatchObject({
      status: "editing",
    });
    expect((await f.run(act({ action: "sessionList" }))).error).toBeUndefined();
  } finally {
    await f.close();
  }
  // The proposal itself still works: asked in one turn, a yes in the very next turn runs it, and it is used once.
  const g = await fixture(opts(), undefined, { history: false });
  try {
    const big = await attach(g, "needs-budget-2", { allowlist: ALLOW });
    await g.run(
      act({ action: "sessionStart", bundle: big.path, budgetUsd: 1.5 }),
      "test it",
    );
    const ok = await g.run(
      act({ action: "sessionStart", bundle: big.path, budgetUsd: 1.5 }),
      "yes",
    );
    expect(ok.error).toBeUndefined();
    await g.run(act({ action: "sessionStop", sessionId: ok.result.sessionId }));
    expect(
      (
        await g.run(
          act({ action: "sessionStart", bundle: big.path, budgetUsd: 1.5 }),
          "yes",
        )
      ).error,
    ).toContain("needs the user's confirmation");
  } finally {
    await g.close();
  }
});

// Dec 29, 2026: another agent's sessionStart above $10 asked for a yes before the manager refused it. The cap now comes first.
test("another agent's session above the $10 cap is refused up front with the cap's message, and a yes does not start it", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const big = await attach(f, "over-cap", { allowlist: ALLOW });
    const over = act({
      action: "sessionStart",
      bundle: big.path,
      budgetUsd: 15,
    });
    const asked = await f.run(over, "test it");
    expect(asked.error).toContain("A test session's budget stops at $10.");
    expect(asked.error).not.toContain("needs the user's confirmation");
    const again = await f.run(over, "yes");
    expect(again.error).toContain("A test session's budget stops at $10.");
    expect(again.result).toBeUndefined();
  } finally {
    await f.close();
  }
});

test("a review says plainly when no checks ran and why, and lists exactly the checks that did", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const { path } = await attach(f, "no-checks", { allowlist: ALLOW }); // no setup, no test script
    await f.run(act({ action: "start", bundle: path, name: "No Checks" }));
    const none = await f.run(act({ action: "review", skipTest: true }));
    expect(none.error).toBeUndefined();
    expect(none.result.checks).toMatchObject({
      status: "none",
      count: 0,
      commands: [],
    });
    expect(none.result.checks.note).toContain("No checks ran");
    expect(none.result.checks.note).toContain(
      "declares no setup command and no test script",
    );
    expect(none.result.checks.note).toContain("do not say any passed");
    const state = (await f.run(act({ action: "status" }))).result;
    expect(state.review.checks).toEqual([]); // the card counts this list
  } finally {
    await f.close();
  }
  const g = await fixture(opts(), undefined, { history: false });
  try {
    const { path } = await attach(g, "some-checks", {
      allowlist: ALLOW,
      setup: "bun dist/setup.js",
      files: {
        "dist/setup.js": "process.exit(0);",
        "package.json": JSON.stringify({
          name: "x",
          scripts: { test: "bun -e 0" },
        }),
      },
    });
    await g.run(act({ action: "start", bundle: path, name: "Some Checks" }));
    const r = await g.run(act({ action: "review", skipTest: true }));
    expect(r.result.checks).toEqual({
      status: "passed",
      count: 2,
      commands: ["bun dist/setup.js", "bun run test"],
    });
  } finally {
    await g.close();
  }
});

test("an older record that held only a pending confirmation under the fork's name is not a fork", async () => {
  const { recordLocal } = await import("../src/local-records.ts");
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const { path } = await attach(f, "legacy-proposal", { allowlist: ALLOW });
    await f.run(
      async (_w, ctx) => (
        recordLocal(ctx, "fork", {
          kind: "fork",
          testProposal: { hash: "h", turn: "t", budgetUsd: 0.5 },
        }),
        null
      ),
    );
    expect((await f.run(act({ action: "status" }))).result).toEqual({
      status: "none",
    });
    expect(
      (
        await f.run(
          act({ action: "start", bundle: path, name: "After Legacy" }),
        )
      ).error,
    ).toBeUndefined();
  } finally {
    await f.close();
  }
});

// A hosted chat (Dec 4, 2026): an unnamed fork of Studio Session showed "Testing Unnamed fork" and "Unnamed fork is AI." in its test window.
test("an unnamed fork of another agent keeps the original's display name until the user names it", async () => {
  const f = await fixture(opts(), undefined, { history: false });
  try {
    const { path } = await attach(f, "studio-like", {
      displayName: "Studio Session",
    });
    expect(
      (await f.run(act({ action: "start", bundle: path }))).error,
    ).toBeUndefined();
    const state = (await f.run(act({ action: "status" }))).result;
    const manifest = await inFork(f, async (dir) =>
      JSON.parse(await readFile(join(dir, "agent.json"), "utf8")),
    );
    expect(manifest.displayName).toBe("Studio Session");
    expect(manifest.name).toBe(state.slug); // its own identity all the same
    expect(manifest.name).not.toBe("foreign");
  } finally {
    await f.close();
  }
});
