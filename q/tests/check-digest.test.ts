// A parallel `bun test` whose worker the kernel killed prints no `(fail)` line, so the digest of a failed review check named no test and ended mid-line (a hosted chat).
import { expect, test } from "bun:test";
import { checkFailureDigest } from "../src/fork.ts";

const crashed =
  "tests/fork-target-fork.test.ts:\n✗ tests/fork-target-fork.test.ts (worker crashed: SIGKILL)\n";

test("a crashed worker's test file is listed first, before the log tail", () => {
  const log = [
    crashed,
    ...Array.from({ length: 200 }, (_, i) => `(pass) fine ${i} [1ms]`),
    "",
    "1 tests failed:",
    "",
    " 1249 pass",
    " 1 fail",
    "Ran 1250 tests across 149 files. [150.74s]",
  ].join("\n");
  const d = checkFailureDigest(log);
  expect(
    d.startsWith(
      "1 failing test:\n(crashed) tests/fork-target-fork.test.ts (worker crashed: SIGKILL)\n",
    ),
  ).toBe(true);
  expect(d).toContain("1249 pass, 1 fail, Ran 1250 tests");
  expect(d).not.toContain("(pass) fine");
});

test("crashed files and (fail) lines are listed together, each once", () => {
  const log = [
    "(fail) a real failure [3ms]",
    "✗ tests/a.test.ts (worker crashed: SIGKILL)",
    "✗ tests/a.test.ts (worker crashed: SIGKILL)",
    "✗ tests/b.test.ts (worker crashed: SIGKILL)",
  ].join("\n");
  const d = checkFailureDigest(log);
  expect(d.split("\n").slice(0, 4)).toEqual([
    "3 failing tests:",
    "(fail) a real failure",
    "(crashed) tests/a.test.ts (worker crashed: SIGKILL)",
    "(crashed) tests/b.test.ts (worker crashed: SIGKILL)",
  ]);
});

test("guard: a log with neither falls back to the tail", () => {
  expect(checkFailureDigest("x".repeat(3000) + "error TS2322")).toBe(
    ("x".repeat(3000) + "error TS2322").slice(-1500),
  );
});
