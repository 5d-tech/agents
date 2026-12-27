// Q's temp folders are leases of its scratch root (src/scratch.ts): the code run, the review's checks and the kept fork folders. Real workers, real child processes and real folders under a private area.
import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { limits } from "../src/config.ts";
import { execute } from "../src/execute.ts";
import { ForkWorkspace } from "../src/fork.ts";
import { ForkDirs } from "../src/fork-dirs.ts";
import { Scratch } from "../src/scratch.ts";
import { fixtureTurn } from "./turn-fixture.ts";

let area = "";
let scratch: Scratch;
beforeEach(() => {
  area = mkdtempSync(join(tmpdir(), "q-leases-test-"));
  scratch = new Scratch({ tmp: area, legacy: async () => 0 });
});
afterEach(() => {
  Bun.spawnSync(["chmod", "-R", "u+w", area]);
  rmSync(area, { recursive: true, force: true });
});

const workerPath = fileURLToPath(new URL("../src/child.ts", import.meta.url));
/** A workspace with no chat behind it: only its check runner is used. */
function workspace() {
  const ctx = fixtureTurn({ sessionId: "chat-1" });
  return new ForkWorkspace(ctx, {
    scratch,
    dirs: new ForkDirs(3, scratch),
    workerPath,
  });
}
const lines = (dir: string) =>
  readdirSync(dir).filter((n) => !n.startsWith("."));
/** Leases other than the one shared Bun install cache, which is meant to stay. */
const leftBesidesCache = () =>
  scratch.records().filter((r) => r.kind !== "q-bun-cache");

test("a review's checks get their own TMPDIR inside the scratch root, and what they write there is gone afterwards, also when read-only", async () => {
  const dir = join(area, "fork");
  mkdirSync(dir);
  const script =
    `const fs=require("fs"),p=require("path");const t=process.env.TMPDIR;fs.writeFileSync(p.join(dir,"seen"),t);fs.mkdirSync(p.join(t,"a/b"),{recursive:true});fs.writeFileSync(p.join(t,"a/b/f"),"x".repeat(100000));fs.chmodSync(p.join(t,"a/b/f"),0o444);fs.chmodSync(p.join(t,"a/b"),0o555)`.replace(
      "dir",
      JSON.stringify(dir),
    );
  const r = await workspace()["runCommands"](
    dir,
    [["bun", "-e", script]],
    new AbortController().signal,
  );
  expect(r.status).toBe("completed");
  const seen = await Bun.file(join(dir, "seen")).text();
  expect(seen.startsWith(join(scratch.root, "q-tmp-"))).toBe(true);
  expect(existsSync(seen)).toBe(false);
  expect(leftBesidesCache()).toEqual([]);
  expect(
    lines(scratch.root).filter((n) => !n.startsWith("q-bun-cache-")),
  ).toEqual([]);
}, 30000);

test("a check killed at its deadline leaves nothing in its TMPDIR either", async () => {
  const dir = join(area, "fork");
  mkdirSync(dir);
  const script = `require("fs").writeFileSync(process.env.TMPDIR+"/junk","x".repeat(50000));require("fs").writeFileSync(${JSON.stringify(join(dir, "started"))},"1");await Bun.sleep(60000)`;
  const r = await workspace()["runCommands"](
    dir,
    [["bun", "-e", script]],
    new AbortController().signal,
    { ...limits, executionMs: 1500 },
  );
  expect(r.status).toBe("timeout");
  expect(existsSync(join(dir, "started"))).toBe(true);
  expect(leftBesidesCache()).toEqual([]);
  expect(
    lines(scratch.root).filter((n) => !n.startsWith("q-bun-cache-")),
  ).toEqual([]);
}, 30000);

test("the checks' Bun install cache is the one shared cache lease, not HOME/.bun in the fork folder", async () => {
  const dir = join(area, "fork");
  mkdirSync(dir);
  const r = await workspace()["runCommands"](
    dir,
    [["bun", "pm", "cache"]],
    new AbortController().signal,
  );
  expect(r.status).toBe("completed");
  const cache = scratch.records().filter((x) => x.kind === "q-bun-cache");
  expect(cache.length).toBe(1);
  expect(cache[0]!.life).toBe("cache");
  expect(cache[0]!.pinned).toBe(0); // not held once the checks ended: evictable
  expect((await Bun.file(join(dir, "check.log")).text()).trim()).toBe(
    cache[0]!.dir,
  );
  expect(existsSync(join(dir, ".bun"))).toBe(false);
  // A second run reuses it.
  await workspace()["runCommands"](
    dir,
    [["bun", "pm", "cache"]],
    new AbortController().signal,
  );
  expect(scratch.records().filter((x) => x.kind === "q-bun-cache").length).toBe(
    1,
  );
}, 30000);

test("a code run's scratch folder is a job lease under the root while it runs and is gone after", async () => {
  const seen: string[] = [];
  const r = await execute("return process.cwd()", {
    signal: new AbortController().signal,
    workerPath,
    scratch,
    invoke: async () => {
      throw new Error("no calls");
    },
  });
  expect(r.status).toBe("completed");
  const cwd = String(r.value);
  expect(cwd.startsWith(join(scratch.root, "code-mode-"))).toBe(true);
  expect(existsSync(cwd)).toBe(false);
  expect(scratch.records()).toEqual([]);
  // While it runs the lease is recorded, in use, with its kind and life.
  const running = execute("await Bun.sleep(300); return 1", {
    signal: new AbortController().signal,
    workerPath,
    scratch,
    invoke: async () => {
      throw new Error("no calls");
    },
  });
  await until("the run's lease appears", () => scratch.records().length > 0);
  seen.push(...scratch.records().map((x) => `${x.kind}/${x.life}/${x.pinned}`));
  await running;
  expect(seen).toEqual(["code-mode/job/1"]);
  expect(scratch.records()).toEqual([]);
}, 30000);

test("kept fork folders are chat leases: pinned while a workspace holds one, evictable while kept, protected with unsaved edits, removed on release", async () => {
  const dirs = new ForkDirs(3, scratch);
  const a = scratch.lease("q-fork", "chat");
  dirs.put("chat-a", { dir: a.dir, key: "k" });
  expect(scratch.records()[0]).toMatchObject({
    kind: "q-fork",
    life: "chat",
    pinned: 0,
    protected: false,
  });
  expect(dirs.take("chat-a")?.dir).toBe(a.dir);
  expect(scratch.records()[0]!.pinned).toBe(1);
  dirs.put("chat-a", { dir: a.dir, key: "k", savedPrint: "unsaved" });
  expect(scratch.records()[0]).toMatchObject({ pinned: 0, protected: true });
  expect(await scratch.evictUnpinned()).toBe(0); // unsaved edits are never evicted
  await dirs.release("chat-a");
  expect(existsSync(a.dir)).toBe(false);
  expect(scratch.records()).toEqual([]);
  // More chats than the registry keeps: the oldest loses its folder through its lease.
  const small = new ForkDirs(1, scratch);
  const x = scratch.lease("q-fork", "chat"),
    y = scratch.lease("q-fork", "chat");
  small.put("x", { dir: x.dir, key: "k" });
  small.put("y", { dir: y.dir, key: "k" });
  await until("the oldest chat loses its folder", () => !existsSync(x.dir));
  expect(existsSync(x.dir)).toBe(false);
  expect(existsSync(y.dir)).toBe(true);
  small.closeAll();
  expect(existsSync(y.dir)).toBe(false);
});

/** Poll a condition for at most 5 s; says what it waited for when it does not come true. */
async function until(what: string, fn: () => boolean) {
  const end = Date.now() + 5000;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await Bun.sleep(10);
  }
}
