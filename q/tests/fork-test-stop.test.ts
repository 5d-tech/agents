// Nested fork host: stopping the child and what it started when no detached group exists, when there is no process table,
// and when the child ignores SIGTERM. Split from fork-test.test.ts so the two run in parallel; the fixture is shared.
import { expect, setDefaultTimeout, test } from "bun:test";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { detectForkIsolation } from "../src/fork-isolation.ts";
import {
  ALIAS_MODELS,
  costOf,
  FORK_TEST_ENV_KEYS,
  MODEL_PRICES,
  Retention,
  runForkTest,
  startEmptyRuntime,
  startModelProxy,
} from "../src/fork-test.ts";
import { createForkFixture, unisolated } from "./fork-test-fixture.ts";

setDefaultTimeout(90_000);

const {
  BROKER_TOKEN,
  OPENROUTER_SENTINEL,
  root,
  forkDir,
  crashDir,
  harness,
  fakeBroker,
  alive,
  gone,
  prompt,
  run,
  readEnv,
  readGrandchild,
  noSurvivors,
} = await createForkFixture();

// ---- stop without a detached group ----
test("a child spawned without detach, in the parent's process group, is stopped with its grandchild by pid tracking", async () => {
  const { result } = await run(
    { usage: true, hang: true },
    { deadlineMs: 1500 },
  ); // default: not detached
  expect(result.outcome).toBe("stopped_at_deadline");
  expect(result.child?.usedGroup).toBe(false);
  // No separate group exists: -pid is ESRCH, as in the hosted guest.
  expect(() => process.kill(-result.child!.pid, 0)).toThrow();
  await noSurvivors(result);
  expect(alive(result.child!.pid)).toBe(false);
});

test("a detached child still gets a group kill when its group exists", async () => {
  const { result } = await run(
    { usage: true, hang: true },
    { deadlineMs: 1500, detached: true },
  );
  expect(result.child?.usedGroup).toBe(true);
  await noSurvivors(result);
  expect(() => process.kill(-result.child!.pid, 0)).toThrow();
});

test("without a process table the grandchild cannot be found: only tracked pids are stopped", async () => {
  const { result } = await run(
    { usage: true, hang: true },
    { deadlineMs: 1500, listProcesses: async () => [] },
  );
  expect(result.child?.tracked).toEqual([result.child!.pid]);
  expect(alive(result.child!.pid)).toBe(false);
  const grandchild = await readGrandchild();
  expect(alive(grandchild)).toBe(true); // proves the earlier tests' kill came from tracking
  process.kill(grandchild, "SIGKILL");
  expect(await gone(grandchild)).toBe(true);
});

test("a child and grandchild that ignore SIGTERM are stopped with SIGKILL", async () => {
  const stubborn = join(root, "stubborn");
  await mkdir(join(stubborn, "dist"), { recursive: true });
  // Ignores SIGTERM, starts a grandchild that also ignores it, and never serves: startup fails and the stop must escalate.
  await writeFile(
    join(stubborn, "dist/server.js"),
    `import { writeFileSync } from "node:fs";
process.on("SIGTERM", () => {});
const g = Bun.spawn(["sh", "-c", "trap '' TERM; sleep 600"], { stdout: "ignore", stderr: "ignore", stdin: "ignore" });
writeFileSync("grandchild.pid", String(g.pid));
setInterval(() => {}, 1000);
`,
  );
  const broker = fakeBroker({ usage: true });
  try {
    const result = await runForkTest({
      forkDir: stubborn,
      prompts: prompt,
      budgetUsd: 1,
      model: { completionsUrl: broker.url, bearer: BROKER_TOKEN },
      startupTimeoutMs: 1500,
      isolation: unisolated,
    });
    expect(result.outcome).toBe("error");
    const grandchild = Number(
      await readFile(join(stubborn, "grandchild.pid"), "utf8"),
    );
    expect(result.child?.tracked).toContain(grandchild);
    expect(result.child?.survivors).toEqual([]);
    expect(await gone(grandchild)).toBe(true);
    expect(alive(result.child!.pid)).toBe(false);
    expect(result.child?.signal).toBe("SIGKILL");
  } finally {
    broker.stop();
  }
});

// ---- the same stop inside a real PID namespace (Linux with bwrap or unshare; skipped elsewhere) ----
const realPlan = await detectForkIsolation();
test.skipIf(realPlan.isolation !== "namespace")(
  `[real sandbox${realPlan.isolation === "namespace" ? `: ${realPlan.tool}` : ""}] the stop inside a PID namespace leaves none of the host pids it tracked`,
  async () => {
    // The grandchild's own pid is the namespace's, so this checks what the host saw: the sandbox, the child and its descendants, all gone.
    const { result } = await run(
      { usage: true, hang: true },
      { deadlineMs: 1500, isolation: detectForkIsolation },
    );
    expect(result.outcome).toBe("stopped_at_deadline");
    expect(result.isolation).toBe("namespace");
    expect(result.child?.tracked.length).toBeGreaterThanOrEqual(3);
    expect(result.child?.survivors).toEqual([]);
    for (const pid of result.child!.tracked) expect(await gone(pid)).toBe(true);
  },
);
