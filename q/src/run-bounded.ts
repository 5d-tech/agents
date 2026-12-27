// Run a spawned process to its end with a bound on every wait. The three waits that hung before:
// the process's own exit after a stop (a process the kernel cannot kill yet, or one that was never signalled), and its output pipes (a surviving descendant keeps them open).
export interface BoundedRun {
  /** Null when the process was stopped by its time limit or never exited within the reap time. */
  code: number | null;
  timedOut: boolean;
  /** The process did not exit within `reapMs` of being told to stop; it may still be running. */
  stuck: boolean;
  stdout: string;
  stderr: string;
}

export interface BoundedRunOptions<StopResult = void> {
  timeoutMs: number;
  /** Ends the process and what it started. Called once, at the time limit. */
  stop: () => Promise<StopResult>;
  /** How long after the stop the process may take to exit before it is given up on. */
  reapMs?: number;
  /** How long the output pipes get to reach end-of-file after the process exited. */
  drainMs?: number;
  /** The last this many characters of each stream are kept. */
  tailChars?: number;
}

type ChildOutput = ReadableStream<Uint8Array> | number | null | undefined;

export async function runBounded<StopResult>(
  proc: { stdout: ChildOutput; stderr: ChildOutput; exited: Promise<number> },
  opts: BoundedRunOptions<StopResult>,
): Promise<BoundedRun> {
  const { reapMs = 3000, drainMs = 2000, tailChars = 2000 } = opts;
  const tails = { stdout: "", stderr: "" };
  const readers: ReadableStreamDefaultReader<Uint8Array>[] = [];
  const pump = async (stream: ChildOutput, key: "stdout" | "stderr") => {
    if (!(stream instanceof ReadableStream)) return;
    const decoder = new TextDecoder();
    try {
      const reader = stream.getReader();
      readers.push(reader);
      for (;;) {
        const { done, value } = await reader.read();
        if (done) return;
        tails[key] = (
          tails[key] + decoder.decode(value, { stream: true })
        ).slice(-tailChars);
      }
    } catch {} // cancelled or errored: keep what was read
  };
  const drained = Promise.all([
    pump(proc.stdout, "stdout"),
    pump(proc.stderr, "stderr"),
  ]);
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let reap: ReturnType<typeof setTimeout> | undefined;
  const gaveUp = new Promise<"stuck">((resolve) => {
    timer = setTimeout(() => {
      timedOut = true;
      void opts.stop().catch(() => {});
      reap = setTimeout(() => resolve("stuck"), reapMs);
    }, opts.timeoutMs);
  });
  const exit = await Promise.race([proc.exited, gaveUp]);
  clearTimeout(timer);
  clearTimeout(reap);
  let drain: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([
    drained,
    new Promise<void>((resolve) => (drain = setTimeout(resolve, drainMs))),
  ]);
  clearTimeout(drain);
  for (const reader of readers) void reader.cancel().catch(() => {});
  const stuck = exit === "stuck";
  return {
    code: stuck || timedOut ? null : exit,
    timedOut,
    stuck,
    stdout: tails.stdout,
    stderr: tails.stderr,
  };
}

/** What `chmodWritableSync` runs the blocking command with (`Bun.spawnSync`; tests give a fake). */
export type SyncRunner = (argv: string[], opts: { timeout: number }) => void;
/** Blocking `chmod -R u+w`, bounded (5 s by default): only for a process-exit hook, which cannot wait. Never throws. */
export function chmodWritableSync(
  dir: string,
  run: SyncRunner = Bun.spawnSync satisfies SyncRunner,
  ms = 5000,
): void {
  try {
    run(["chmod", "-R", "u+w", dir], { timeout: ms });
  } catch {
    /* the tree is left for the next start-up sweep */
  }
}
/**
 * `chmod -R` over a cache tree, run off the event loop and with a bound. A cache tree holds `node_modules` (tens of thousands of files): `Bun.spawnSync` over it froze Q's timers,
 * so the 180 s execution deadline could not fire. True when chmod exited 0; a chmod that does not finish in `ms` is killed and counts as failed. `argv` replaces the command (tests).
 */
export function chmodTree(
  dir: string,
  mode: "a-w" | "u+w",
  ms = 60_000,
  argv: string[] = ["chmod", "-R", mode, dir],
): Promise<boolean> {
  return runTool(argv, ms);
}
/**
 * Run a file-tree tool (`chown -R`, `chmod -R`) off the event loop with a bound: true when it exited 0. One that does not finish in `ms` is killed and counts as failed,
 * as does one that cannot start. Over a tree with `node_modules` these walk tens of thousands of files; `Bun.spawnSync` froze Q's timers for as long as they took.
 */
export async function runTool(argv: string[], ms: number): Promise<boolean> {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(argv, {
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    });
  } catch {
    return false;
  }
  const r = await runBounded(proc, {
    timeoutMs: ms,
    stop: async () => proc.kill("SIGKILL"),
    reapMs: 1000,
    drainMs: 500,
  });
  return r.code === 0;
}
