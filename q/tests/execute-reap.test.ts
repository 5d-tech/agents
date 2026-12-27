// A worker that never exits after it is killed must not hold `execute` past its deadline (a hosted chat: four runs ended 14-68 minutes after the 180 s limit).
import { expect, test } from "bun:test";
import { ChildProcess, type spawn } from "node:child_process";
import { PassThrough } from "node:stream";
import { limits } from "../src/config.ts";
import { execute } from "../src/execute.ts";

/** A worker that satisfies the real ChildProcess shape the supervisor uses and never exits, closes or answers: the state of a process stuck in the kernel. */
function stuckWorker(_command: string) {
  const child = new ChildProcess();
  // It has no process group, so only the supervisor's own bound can stop the wait.
  Object.defineProperties(child, {
    stdout: { value: new PassThrough() },
    stderr: { value: new PassThrough() },
    stdio: { value: [null, null, null, new PassThrough(), new PassThrough()] },
    kill: { value: () => true },
  });
  return child;
}

// SAFETY: execute always spawns with the five-entry stdio layout above; this fixture only supplies that spawn call.
const spawnStuckWorker = stuckWorker as typeof spawn;

const bounded = <T>(what: string, work: Promise<T>, ms: number) =>
  Promise.race([
    work,
    new Promise<never>((_, reject) =>
      setTimeout(
        () => reject(new Error(`still waiting ${ms} ms for ${what}`)),
        ms,
      ),
    ),
  ]);

test("a worker that never exits after the deadline kill is given up on: the call ends with a timeout that says so", async () => {
  const started = Date.now();
  const result = await bounded(
    "execute to return",
    execute("await new Promise(() => {})", {
      signal: new AbortController().signal,
      invoke: async () => ({}),
      limits: { ...limits, executionMs: 300 },
      reapMs: 300,
      spawn: spawnStuckWorker,
    }),
    5000,
  );
  expect(result.status).toBe("timeout");
  expect(result.error).toContain("Execution deadline exceeded");
  expect(result.error).toContain("the worker did not exit after it was killed");
  expect(Date.now() - started).toBeLessThan(3000);
});

test("a worker that never exits after a cancel is given up on too", async () => {
  const abort = new AbortController();
  setTimeout(() => abort.abort(), 100);
  const result = await bounded(
    "execute to return",
    execute("await new Promise(() => {})", {
      signal: abort.signal,
      invoke: async () => ({}),
      limits: { ...limits, executionMs: 60_000 },
      reapMs: 200,
      spawn: spawnStuckWorker,
    }),
    5000,
  );
  expect(result.status).toBe("cancelled");
  expect(result.error).toContain("did not exit");
});
