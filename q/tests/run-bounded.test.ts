// run-bounded.ts: a process that outlives its stop, or a descendant that keeps its pipes open, never holds the caller.
import { expect, test } from "bun:test";
import { runBounded } from "../src/run-bounded.ts";

const never = new Promise<number>(() => {});
const open = () => new ReadableStream<Uint8Array>({ start() {} }); // never ends
const text = (s: string) =>
  new ReadableStream<Uint8Array>({
    start(c) {
      c.enqueue(new TextEncoder().encode(s));
      c.close();
    },
  });

test("a process that does not exit after the stop is reported stuck within the reap time", async () => {
  let stopped = 0;
  const t = Date.now();
  const run = await runBounded(
    { stdout: open(), stderr: open(), exited: never },
    {
      timeoutMs: 100,
      reapMs: 200,
      drainMs: 100,
      stop: async () => void stopped++,
    },
  );
  expect(run).toMatchObject({ code: null, timedOut: true, stuck: true });
  expect(stopped).toBe(1);
  expect(Date.now() - t).toBeLessThan(2000);
});

test("a descendant holding the pipes after the process exited costs at most the drain time and keeps what was read", async () => {
  const t = Date.now();
  const run = await runBounded(
    { stdout: open(), stderr: text("boom"), exited: Promise.resolve(3) },
    { timeoutMs: 5000, drainMs: 150, stop: async () => {} },
  );
  expect(run).toMatchObject({
    code: 3,
    timedOut: false,
    stuck: false,
    stderr: "boom",
  });
  expect(Date.now() - t).toBeLessThan(2000);
});

test("an ordinary run returns its exit code and the tail of each stream", async () => {
  const run = await runBounded(
    {
      stdout: text("x".repeat(30)),
      stderr: text("e"),
      exited: Promise.resolve(0),
    },
    { timeoutMs: 5000, tailChars: 10, stop: async () => {} },
  );
  expect(run).toMatchObject({ code: 0, stdout: "x".repeat(10), stderr: "e" });
});

test("a real process that outlives the time limit is stopped by the caller's stop and reported timed out", async () => {
  const proc = Bun.spawn(["sleep", "30"], { stdout: "pipe", stderr: "pipe" });
  const run = await runBounded(proc, {
    timeoutMs: 200,
    stop: async () => void proc.kill("SIGKILL"),
  });
  expect(run).toMatchObject({ timedOut: true, code: null, stuck: false });
});
