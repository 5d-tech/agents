// How many test workers a review of a fork of Q may run, from the memory the machine really has.
import { readFileSync } from "node:fs";
import { totalmem } from "node:os";

/** What one worker may peak at: the largest test file reached about 450 MB (`fork-target-fork`), and Q's own process and the runtime need the rest. */
export const MB_PER_WORKER = 512;
export const WORKER_BASE_MB = 512;
export const MAX_REVIEW_WORKERS = 5;

/** The memory limit of this container, else the machine's memory. cgroup v2 `memory.max`, then v1 `memory.limit_in_bytes` ("max" and absurd values mean no limit). */
export function memoryLimitBytes(
  read: (path: string) => string = (p) => readFileSync(p, "utf8"),
  total: () => number = totalmem,
): number {
  let limit = total();
  for (const path of [
    "/sys/fs/cgroup/memory.max",
    "/sys/fs/cgroup/memory/memory.limit_in_bytes",
  ]) {
    try {
      const n = Number(read(path).trim());
      if (Number.isFinite(n) && n > 0 && n < limit) limit = n;
    } catch {} // unreadable or "max": no limit from this file
  }
  return limit;
}

/** Five workers where memory allows (the suite's own `test` script), fewer in a small guest: 1 GiB gets 1, 2 GiB gets 3, 3 GiB and up get 5. Never fewer than 1. */
export function reviewWorkers(
  memoryBytes: number = memoryLimitBytes(),
): number {
  const mb = memoryBytes / (1024 * 1024);
  return Math.max(
    1,
    Math.min(
      MAX_REVIEW_WORKERS,
      Math.floor((mb - WORKER_BASE_MB) / MB_PER_WORKER),
    ),
  );
}

export const reviewCheckCommands = (
  memoryBytes?: number,
): readonly (readonly string[])[] => [
  ["bun", "install", "--frozen-lockfile", "--ignore-scripts"],
  [
    "bun",
    "test",
    "tests",
    `--parallel=${reviewWorkers(memoryBytes)}`,
    "--timeout=30000",
  ],
  ["bun", "run", "typecheck"],
  ["bun", "run", "build"],
];
