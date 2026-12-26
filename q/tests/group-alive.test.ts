// groupAlive: `kill(-pgid, 0)` succeeds for zombies; the hosted sandbox has no `ps`/`kill` and nothing that reaps them (a hosted chat).
import { afterAll, expect, test } from "bun:test";
import { groupAlive } from "../src/fork-test.ts";

// A group that really exists: a detached child leads its own.
const leader = Bun.spawn(["sleep", "30"], {
  detached: true,
  stdout: "ignore",
  stderr: "ignore",
});
const pgid = leader.pid;
afterAll(() => leader.kill("SIGKILL"));
const table = (rows: Record<string, string>) => ({
  list: () => Object.keys(rows),
  read: (pid: string) => rows[pid]!,
});
const stat = (pid: number, state: string, group: number) =>
  `${pid} (proc) ${state} 1 ${group} ${group} 0 -1`;

test("a group whose only members are zombies is gone", () => {
  expect(
    groupAlive(
      pgid,
      table({
        "11": stat(11, "Z", pgid),
        "12": stat(12, "Z", pgid),
        "13": stat(13, "S", pgid + 1),
      }),
    ),
  ).toBe(false);
});

test("a group with one running member is alive", () => {
  expect(
    groupAlive(
      pgid,
      table({ "11": stat(11, "Z", pgid), "12": stat(12, "S", pgid) }),
    ),
  ).toBe(true);
});

test("guard: without a readable /proc the answer is kill()'s, as before; so it is when no member is found", () => {
  expect(
    groupAlive(pgid, {
      list: () => {
        throw new Error("ENOENT");
      },
      read: () => "",
    }),
  ).toBe(true);
  expect(groupAlive(pgid, table({ "11": stat(11, "S", pgid + 5) }))).toBe(true);
});

test("guard: a group that does not exist is not alive", () => {
  expect(groupAlive(2 ** 22 - 7, table({}))).toBe(false);
});
