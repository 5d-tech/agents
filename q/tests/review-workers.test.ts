// The review's worker count follows the memory the machine really has (a hosted chat: five workers in a 1 GiB guest, 1-2 killed per run by the kernel).
import { expect, test } from "bun:test";
import { REVIEW_CHECK_COMMANDS } from "../src/fork.ts";
import {
  memoryLimitBytes,
  reviewCheckCommands,
  reviewWorkers,
} from "../src/review-workers.ts";

const GiB = 1024 ** 3;

test("five workers where memory allows, one in a 1 GiB guest, never fewer than one", () => {
  expect(reviewWorkers(1 * GiB)).toBe(1);
  expect(reviewWorkers(2 * GiB)).toBe(3);
  expect(reviewWorkers(3 * GiB)).toBe(5);
  expect(reviewWorkers(16 * GiB)).toBe(5);
  expect(reviewWorkers(256 * 1024 * 1024)).toBe(1);
});

test("the memory limit is the smallest of the cgroup limits and the machine's memory; 'max' and unreadable files mean no limit", () => {
  const files =
    (v2: string | undefined, v1: string | undefined) => (path: string) => {
      const v = path.endsWith("memory.max") ? v2 : v1;
      if (v === undefined) throw new Error("ENOENT");
      return v;
    };
  expect(
    memoryLimitBytes(files(String(1 * GiB), undefined), () => 8 * GiB),
  ).toBe(1 * GiB);
  expect(memoryLimitBytes(files("max\n", String(2 * GiB)), () => 8 * GiB)).toBe(
    2 * GiB,
  );
  expect(
    memoryLimitBytes(files("max", "9223372036854771712"), () => 8 * GiB),
  ).toBe(8 * GiB);
  expect(memoryLimitBytes(files(undefined, undefined), () => 8 * GiB)).toBe(
    8 * GiB,
  );
  expect(
    memoryLimitBytes(files(String(4 * GiB), undefined), () => 2 * GiB),
  ).toBe(2 * GiB);
});

test("the review command takes the count from the memory it is given; the other checks do not change", () => {
  const small = reviewCheckCommands(1 * GiB).map((c) => c.join(" "));
  expect(small).toEqual([
    "bun install --frozen-lockfile --ignore-scripts",
    "bun test tests --parallel=1 --timeout=30000",
    "bun run typecheck",
    "bun run build",
  ]);
  expect(reviewCheckCommands(8 * GiB)[1]).toEqual([
    "bun",
    "test",
    "tests",
    "--parallel=5",
    "--timeout=30000",
  ]);
  expect(REVIEW_CHECK_COMMANDS[1]).toContain(`--parallel=${reviewWorkers()}`);
});
