// Fork startup must finish handing over resources before stop reports cleanup. Exercise live stop, scripted shutdown and turn abort
// with real scratch leases and a real fork host. A lease barrier controls cancellation, and a fake broker observes billed calls.
import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { ForkHost, listProcesses } from "../src/fork-test.ts";
import { errorMessage } from "../src/runtime-value.ts";
import { Scratch } from "../src/scratch.ts";
import { createSessionFixture } from "./fork-session-fixture.ts";
import { createReviewHarness } from "./fork-test-review-fixture.ts";

const sf = await createSessionFixture();

/** Holds a real lease between creating its folder and returning ownership to the caller. */
class PausedLease extends Scratch {
  readonly leased = Promise.withResolvers<string>();
  readonly resume = Promise.withResolvers<void>();

  constructor(
    private readonly kind: string,
    testName: string,
  ) {
    super({ root: join(sf.root, testName), headroom: () => 0 });
  }

  override async leaseOrRecover(
    ...args: Parameters<Scratch["leaseOrRecover"]>
  ) {
    const lease = await super.leaseOrRecover(...args);
    if (args[0] === this.kind) {
      this.leased.resolve(lease.dir);
      await this.resume.promise;
    }
    return lease;
  }
}

test.each([
  "q-fork-session",
  "q-tmp",
])("stopping a live session during its %s lease waits for cleanup without spawning the child", async (kind) => {
  const scratch = new PausedLease(kind, `live-${kind}`);
  const processScans: number[] = [];
  const manager = sf.manager({
    scratch,
    listProcesses: async () => {
      const processes = await listProcesses();
      processScans.push(processes.length);
      return processes;
    },
  });
  const collector = sf.collector();
  manager.setSink(collector.sink);
  // This child exits immediately even if a broken start spawns it.
  const starting = manager.start(sf.params(0.2, { builtDir: sf.crashDir }));
  const startError = starting.then(() => "", errorMessage);
  const dir = await sf.within("the startup lease", scratch.leased.promise);
  const live = manager.liveView();
  if (!live) throw new Error("The session did not reserve its slot");
  let finished = false;
  const stopping = manager.stop(live.sessionId, "user").then((view) => {
    finished = true;
    return view;
  });
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(finished).toBe(false);
  } finally {
    scratch.resume.resolve();
    await sf.within(
      "start and stop to settle",
      Promise.all([startError, stopping]),
    );
  }
  expect(await startError).toContain("stopped while it started");
  expect(await stopping).toMatchObject({
    state: "stopped",
    stopReason: "user",
  });
  expect(sf.exists(dir)).toBe(false);
  expect(
    readdirSync(scratch.root).filter((entry) => entry.startsWith("q-")),
  ).toEqual([]);
  expect(processScans).toEqual([]);
  expect(collector.records.some((record) => record.phase === "started")).toBe(
    false,
  );
});

test("shutdown waits for a scripted test's pending lease and never runs its test", async () => {
  const scratch = new PausedLease("q-fork-test", "shutdown");
  const manager = sf.manager({ scratch });
  const ran = join(sf.root, "scripted-test-ran");
  const starting = manager.startTest({
    builtDir: sf.builtDir,
    budgetUsd: 0.2,
    deadlineMs: 60_000,
    promptCount: 1,
    run: async () => {
      await writeFile(ran, "ran");
      return { outcome: "passed" };
    },
  });
  const dir = await sf.within(
    "the scripted test lease",
    scratch.leased.promise,
  );
  let finished = false;
  const stopping = manager.stopAll().then(() => {
    finished = true;
  });
  try {
    await new Promise<void>((resolve) => setImmediate(resolve));
    expect(finished).toBe(false);
  } finally {
    scratch.resume.resolve();
    const started = await starting;
    if ("done" in started) await started.done;
    await sf.within("the scripted test to stop", stopping);
  }
  expect(sf.exists(dir)).toBe(false);
  expect(sf.exists(ran)).toBe(false);
  expect(manager.listTests()[0]).toMatchObject({
    state: "finished",
    outcome: "aborted",
  });
});

test("aborting the calling turn during a managed test's lease skips the fork and cleans the lease", async () => {
  const review = await createReviewHarness();
  const scratch = new PausedLease("q-fork-test", "turn-abort");
  const sessions = sf.manager({ scratch });
  const f = await review.fixture({
    sessions,
    test: { isolation: async () => ({ isolation: "none", reason: "test" }) },
  });
  const abort = new AbortController();
  try {
    await review.named(f);
    let chat = "";
    const call = f.run(async (w, ctx) => {
      chat = ctx.sessionId;
      return w.call(
        { action: "test", prompts: review.change, budgetUsd: 0.2 },
        abort.signal,
      );
    });
    const dir = await sf.within(
      "the managed test's lease",
      scratch.leased.promise,
    );
    abort.abort(new Error("cancelled by the calling turn"));
    scratch.resume.resolve();
    expect((await call).error).toContain("cancelled by the calling turn");
    expect(review.brokerSeen).toEqual([]);
    expect(sf.exists(dir)).toBe(false);
    expect(sessions.listTests(chat)[0]).toMatchObject({
      state: "finished",
      outcome: "aborted",
    });
  } finally {
    scratch.resume.resolve();
    await sessions.stopAll();
    await f.close();
  }
});

// Portal can start a billable opening turn on session creation. A stop during either the host's readiness
// probe or the SDK's root probe must prevent the POST, even if the child still answers while shutting down.
test.each([
  1, 2,
])("a stop during probe %i prevents the opening turn", async (probe) => {
  const forkDir = join(sf.root, `probe-${probe}`);
  await mkdir(join(forkDir, "dist"), { recursive: true });
  await writeFile(
    join(forkDir, "dist/server.js"),
    `import { writeFileSync } from "node:fs";
let probes = 0;
Bun.serve({ hostname: process.env.HOST, port: Number(process.env.PORT), fetch(req) {
  if (req.method === "GET") writeFileSync("probe-" + ++probes, "");
  else writeFileSync("opened", "");
  return new Response("{}", { status: req.method === "GET" ? 200 : 400 });
} });`,
  );
  const host = ForkHost.create({
    forkDir,
    budgetUsd: 0.2,
    model: sf.model,
    isolation: async () => ({ isolation: "none", reason: "test" }),
    onHalt() {},
  });
  try {
    await host.launch();
    const stopped = () => sf.exists(join(forkDir, `probe-${probe}`));
    expect(await host.connect(stopped)).toBe(false);
    expect(stopped()).toBe(true);
    expect(sf.exists(join(forkDir, "opened"))).toBe(false);
  } finally {
    await host.close();
  }
});
