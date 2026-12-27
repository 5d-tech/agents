// Orphaned temp folders: a killed Q process never runs its exit hook, so the next Q removes the folders whose owner is dead, and only those.
import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BundleCache, chmodTree } from "../src/bundle-cache.ts";
import {
  ForkDirs,
  markOwner,
  OWNER_FILE,
  parseOwner,
  pidAlive,
  pidNamespace,
  processStart,
  readOwnerFile,
  resetSweepOnce,
  sweepOnce,
  sweepOrphanedTmp,
} from "../src/fork-dirs.ts";
import { Scratch } from "../src/scratch.ts";

let area = "";
beforeEach(() => {
  area = mkdtempSync(join(tmpdir(), "q-sweep-test-"));
});
afterEach(() => {
  Bun.spawnSync(["chmod", "-R", "u+w", area]);
  rmSync(area, { recursive: true, force: true });
});

/** A pid that is certainly dead: a child we started and waited for. */
async function deadPid() {
  const p = Bun.spawn(["true"]);
  await p.exited;
  return p.pid;
}
const folder = (name: string, pid?: number, file = "x") => {
  const d = join(area, name);
  mkdirSync(d);
  writeFileSync(join(d, file), "data");
  if (pid !== undefined) markOwner(d, { pid });
  return d;
};

test("pidAlive tells a running process from a finished one", async () => {
  expect(pidAlive(process.pid)).toBe(true);
  expect(pidAlive(await deadPid())).toBe(false);
  expect(pidAlive(0)).toBe(false);
});

test("only folders whose owner process is dead are removed; a live owner's folder, our own and unrelated names stay", async () => {
  const dead = await deadPid();
  const gone = folder("q-bundle-cache-dead", dead);
  const goneFork = folder("q-fork-dead");
  markOwner(goneFork, { pid: dead, beside: true });
  const goneTarget = folder("fork-target-dead");
  markOwner(goneTarget, { pid: dead, beside: true });
  const live = folder("q-bundle-cache-live", process.ppid); // our parent is running
  const mine = folder("q-bundle-cache-mine", process.pid);
  const other = folder("unrelated-dead", dead); // not a Q prefix: never touched
  const removed = await sweepOrphanedTmp({ dir: area });
  expect(removed).toBe(3);
  for (const d of [gone, goneFork, goneTarget])
    expect(existsSync(d)).toBe(false);
  for (const d of [live, mine, other]) expect(existsSync(d)).toBe(true);
});

test("a read-only cache tree and a beside-marker are removed with the dead owner's folder", async () => {
  const dead = await deadPid();
  const d = folder("q-bundle-cache-ro", dead);
  mkdirSync(join(d, "t-1"));
  writeFileSync(join(d, "t-1", "f"), "x");
  Bun.spawnSync(["chmod", "-R", "a-w", join(d, "t-1")]);
  const k = folder("q-fork-kept", undefined);
  markOwner(k, { pid: dead, beside: true });
  expect(await sweepOrphanedTmp({ dir: area })).toBe(2);
  expect(existsSync(d)).toBe(false);
  expect(existsSync(k)).toBe(false);
  expect(existsSync(k + OWNER_FILE)).toBe(false);
});

test("a folder with no owner file is kept unless untouched for a week; symlinks and plain files are never followed", async () => {
  const young = folder("q-fork-young");
  const old = folder("q-fork-old");
  const week = new Date(Date.now() - 8 * 24 * 3600_000);
  utimesSync(join(old, "x"), week, week);
  utimesSync(old, week, week);
  const target = folder("not-q-target", process.pid);
  symlinkSync(target, join(area, "q-fork-link"));
  writeFileSync(join(area, "q-fork-file"), "x");
  // ctime cannot be set; the age rule uses the newer of mtime and ctime, so judge "old" from a later clock
  const removed = await sweepOrphanedTmp({
    dir: area,
    now: Date.now() + 8 * 24 * 3600_000,
  });
  expect(removed).toBe(2); // young and old, as both are a week past on that clock
  expect(await sweepOrphanedTmp({ dir: area })).toBe(0);
  expect(existsSync(target)).toBe(true);
  expect(existsSync(join(area, "q-fork-link"))).toBe(true);
  expect(existsSync(join(area, "q-fork-file"))).toBe(true);
  expect(young).toBeTruthy();
});

test("a fresh unmarked folder survives a sweep on the real clock", async () => {
  const young = folder("q-fork-young2");
  expect(await sweepOrphanedTmp({ dir: area })).toBe(0);
  expect(existsSync(young)).toBe(true);
});

test("the sweep is bounded: it removes at most maxRemoved folders and stops when its time budget is spent", async () => {
  const dead = await deadPid();
  for (let i = 0; i < 5; i++) folder(`q-bundle-cache-b${i}`, dead);
  expect(await sweepOrphanedTmp({ dir: area, maxRemoved: 2 })).toBe(2);
  expect(await sweepOrphanedTmp({ dir: area, budgetMs: -1 })).toBe(0);
  expect(await sweepOrphanedTmp({ dir: area })).toBe(3);
});

test("a missing folder or a failing liveness check never throws", async () => {
  expect(await sweepOrphanedTmp({ dir: join(area, "nope") })).toBe(0);
});

test("a BundleCache made by default is a cache lease under its scratch root, which records the owner; a given root is not marked", async () => {
  const scratch = new Scratch({ tmp: area, legacy: async () => 0 });
  const c = new BundleCache({ scratch });
  try {
    expect(scratch.records().map((r) => [r.kind, r.life, r.dir])).toEqual([
      ["q-bundle-cache", "cache", c.root],
    ]);
    expect(existsSync(join(scratch.root, OWNER_FILE))).toBe(true);
    expect(existsSync(join(c.root, OWNER_FILE))).toBe(false); // the owner is out of reach of the cache's contents
  } finally {
    c.close();
  }
  expect(existsSync(c.root)).toBe(false);
  const given = new BundleCache({ root: join(area, "given") });
  expect(existsSync(join(given.root, OWNER_FILE))).toBe(false);
});

test("a kept fork folder gets a beside-marker that goes away with the folder, and nothing is written inside it", async () => {
  // ForkDirs only marks Q's own temp folders: make one in the real tmpdir
  const d = mkdtempSync(join(tmpdir(), "q-fork-sweeptest-"));
  const dirs = new ForkDirs(3);
  try {
    dirs.put("chat", { dir: d, key: "k" });
    expect(existsSync(d + OWNER_FILE)).toBe(true);
    expect(existsSync(join(d, OWNER_FILE))).toBe(false);
    dirs.closeAll();
    expect(existsSync(d)).toBe(false);
    expect(existsSync(d + OWNER_FILE)).toBe(false);
  } finally {
    rmSync(d, { recursive: true, force: true });
    rmSync(d + OWNER_FILE, { force: true });
  }
});

test("the caller's own folder is never removed, even if the liveness check wrongly says its pid is dead", async () => {
  const mine = folder("q-bundle-cache-self", 4242);
  expect(
    await sweepOrphanedTmp({ dir: area, self: 4242, alive: () => false }),
  ).toBe(0);
  expect(existsSync(mine)).toBe(true);
});

const week = 8 * 24 * 3600_000;
test("an owner in another pid namespace is never judged by its pid: kept, until the folder has been idle for a week", async () => {
  // the pid looks dead from here (alive says no), but it lives in a different namespace
  const d = folder("q-bundle-cache-otherns");
  markOwner(d, { pid: 4242, ns: "pid:[4026531836]", start: "100" });
  const opts = {
    dir: area,
    ns: "pid:[4026532999]",
    alive: () => false,
    startOf: () => "",
  };
  expect(await sweepOrphanedTmp(opts)).toBe(0);
  expect(existsSync(d)).toBe(true);
  expect(await sweepOrphanedTmp({ ...opts, now: Date.now() + week })).toBe(1); // the idle rule still applies
});

test("with no readable namespace here, a record that names one is not judged by its pid", async () => {
  const d = folder("q-bundle-cache-nons");
  markOwner(d, { pid: 4242, ns: "pid:[1]", start: "100" });
  expect(
    await sweepOrphanedTmp({ dir: area, ns: "", alive: () => false }),
  ).toBe(0);
  expect(existsSync(d)).toBe(true);
});

test("in the same namespace, a reused pid (different start time) is dead and removed; the same start time is alive and kept", async () => {
  const reused = folder("q-bundle-cache-reused");
  markOwner(reused, { pid: 4242, ns: "pid:[7]", start: "100" });
  const same = folder("q-bundle-cache-samestart");
  markOwner(same, { pid: 4243, ns: "pid:[7]", start: "200" });
  const startOf = (pid: number) => (pid === 4242 ? "999" : "200");
  expect(
    await sweepOrphanedTmp({
      dir: area,
      ns: "pid:[7]",
      alive: () => true,
      startOf,
    }),
  ).toBe(1);
  expect(existsSync(reused)).toBe(false);
  expect(existsSync(same)).toBe(true);
});

test("in the same namespace a gone pid is dead", async () => {
  const d = folder("q-bundle-cache-gone");
  markOwner(d, { pid: 4242, ns: "pid:[7]", start: "100" });
  expect(
    await sweepOrphanedTmp({ dir: area, ns: "pid:[7]", alive: () => false }),
  ).toBe(1);
  expect(existsSync(d)).toBe(false);
});

test("a live owner's folder is kept however long it has been idle", async () => {
  const d = folder("q-bundle-cache-liveold");
  markOwner(d, { pid: process.ppid });
  expect(await sweepOrphanedTmp({ dir: area, now: Date.now() + week })).toBe(0);
  expect(existsSync(d)).toBe(true);
});

test("owner files round-trip, an older pid-only file still parses, and garbage does not", async () => {
  expect(parseOwner("12 pid:[3] 456")).toEqual({
    pid: 12,
    ns: "pid:[3]",
    start: "456",
  });
  expect(parseOwner("12")).toEqual({ pid: 12, ns: "", start: "" });
  expect(parseOwner("nope")).toBeUndefined();
  const d = folder("q-fork-roundtrip");
  markOwner(d);
  expect(
    parseOwner(require("node:fs").readFileSync(join(d, OWNER_FILE), "utf8")),
  ).toEqual({
    pid: process.pid,
    ns: pidNamespace(),
    start: processStart(process.pid),
  });
});

test("a read-only tree is removed in-process without chmod and an exhausted budget stops inside one folder", async () => {
  const dead = await deadPid();
  const d = folder("q-bundle-cache-deep", dead);
  for (let i = 0; i < 20; i++) {
    mkdirSync(join(d, `s${i}`));
    writeFileSync(join(d, `s${i}`, "f"), "x");
  }
  Bun.spawnSync(["chmod", "-R", "a-w", d]);
  Bun.spawnSync(["chmod", "u+w", d]);
  expect(await sweepOrphanedTmp({ dir: area, budgetMs: -1 })).toBe(0);
  expect(existsSync(d)).toBe(true);
  // the budget runs out inside the folder: a clock that moves on every read
  let t = 0;
  expect(
    await sweepOrphanedTmp({ dir: area, budgetMs: 10, clock: () => t++ }),
  ).toBe(0);
  expect(existsSync(d)).toBe(true); // partly removed, marker kept so the next sweep finishes it
  expect(existsSync(join(d, OWNER_FILE))).toBe(true);
  expect(await sweepOrphanedTmp({ dir: area })).toBe(1);
  expect(existsSync(d)).toBe(false);
});

test("chmodTree runs off the event loop: timers keep firing while it works, and a chmod that does not finish is killed and refused", async () => {
  let ticks = 0;
  const interval = setInterval(() => ticks++, 20);
  expect(await chmodTree("/x", "a-w", 5000, ["sleep", "0.5"])).toBe(true);
  clearInterval(interval);
  expect(ticks).toBeGreaterThan(10); // a blocking spawnSync leaves this at 0
  const t = Date.now();
  expect(await chmodTree("/x", "a-w", 300, ["sleep", "30"])).toBe(false);
  expect(Date.now() - t).toBeLessThan(3000);
  expect(await chmodTree("/x", "a-w", 5000, ["false"])).toBe(false);
  expect(await chmodTree("/x", "a-w", 5000, ["/no/such/chmod"])).toBe(false);
});

test("guard: freezing and thawing a real tree still works through the async chmod", async () => {
  const d = folder("q-bundle-cache-frz");
  expect(await chmodTree(d, "a-w")).toBe(true);
  expect(statSync(join(d, "x")).mode & 0o222).toBe(0);
  expect(await chmodTree(d, "u+w")).toBe(true);
  expect(statSync(join(d, "x")).mode & 0o200).toBe(0o200);
});

test("a test session's folder is never swept, even with a dead owner or a week idle: the tested agent can write in it", async () => {
  const dead = await deadPid();
  const session = folder("q-fork-session-abc", dead); // owner file inside: what a tested bundle could ship
  const test2 = folder("q-fork-test-abc");
  markOwner(test2, { pid: dead, beside: true });
  expect(
    await sweepOrphanedTmp({ dir: area, now: Date.now() + 9 * 24 * 3600_000 }),
  ).toBe(0);
  for (const d of [session, test2]) expect(existsSync(d)).toBe(true);
});

test("a fork folder's owner is read only beside it, so an owner file inside (a bundle's) is not trusted", async () => {
  const forged = folder("q-fork-forged", await deadPid());
  expect(await sweepOrphanedTmp({ dir: area })).toBe(0);
  expect(existsSync(forged)).toBe(true);
});

test("the start-up sweep runs once per process: a second call shares the first promise and sweeps nothing more", async () => {
  resetSweepOnce();
  const dead = await deadPid();
  const a = join(area, "a"),
    b = join(area, "b");
  mkdirSync(a);
  mkdirSync(b);
  const inA = (() => {
    const d = join(a, "q-bundle-cache-x");
    mkdirSync(d);
    markOwner(d, { pid: dead });
    return d;
  })();
  const inB = (() => {
    const d = join(b, "q-bundle-cache-y");
    mkdirSync(d);
    markOwner(d, { pid: dead });
    return d;
  })();
  try {
    const first = sweepOnce({ dir: a });
    const second = sweepOnce({ dir: b });
    expect(second).toBe(first);
    expect(await first).toBe(1);
    expect(existsSync(inA)).toBe(false);
    expect(existsSync(inB)).toBe(true); // the second call did not sweep
  } finally {
    resetSweepOnce();
  }
});

test("the start-up sweep does not block its caller: sweepOnce returns before any folder is removed, and timers keep firing during it", async () => {
  resetSweepOnce();
  const dead = await deadPid();
  const d = folder("q-bundle-cache-slow", dead);
  for (let i = 0; i < 30; i++) {
    mkdirSync(join(d, `s${i}`));
    writeFileSync(join(d, `s${i}`, "f"), "x");
  }
  let ticks = 0;
  const interval = setInterval(() => ticks++, 1);
  try {
    const p = sweepOnce({ dir: area });
    expect(existsSync(d)).toBe(true); // a synchronous sweep would already have removed it
    expect(await p).toBe(1);
    expect(existsSync(d)).toBe(false);
    expect(ticks).toBeGreaterThan(0); // the event loop ran in between
  } finally {
    clearInterval(interval);
    resetSweepOnce();
  }
});

test("the start-up sweep never rejects, even for a missing folder", async () => {
  resetSweepOnce();
  try {
    expect(await sweepOnce({ dir: join(area, "nope") })).toBe(0);
  } finally {
    resetSweepOnce();
  }
});

// An owner file inside a root can be planted by a bundle: it is read as untrusted (regular file only, never through a symlink, never blocking, at most 4 KB).
test("readOwnerFile: a symlink or a FIFO is no owner file, a regular one is read up to 4 KB", async () => {
  const real = join(area, "real");
  writeFileSync(real, "424242 ns1 7");
  expect(await readOwnerFile(real)).toEqual({
    pid: 424242,
    ns: "ns1",
    start: "7",
  });
  symlinkSync(real, join(area, "link"));
  expect(await readOwnerFile(join(area, "link"))).toBeUndefined();
  const fifo = join(area, "fifo");
  expect(Bun.spawnSync(["mkfifo", fifo]).exitCode).toBe(0);
  const outcome = await Promise.race([
    readOwnerFile(fifo),
    Bun.sleep(5000).then(() => "blocked on the FIFO"),
  ]); // a blocking open would never come back
  expect(outcome).toBeUndefined();
  writeFileSync(join(area, "big"), `42${" ".repeat(10_000)}tail`);
  expect(await readOwnerFile(join(area, "big"))).toEqual({
    pid: 42,
    ns: "",
    start: "",
  }); // the tail past 4 KB is never read
  expect(await readOwnerFile(join(area, "missing"))).toBeUndefined();
});

test("both sweeps meet a FIFO or a symlink as a root's owner file without hanging or trusting it", async () => {
  const dead = await deadPid();
  const week = 8 * 24 * 3600_000;
  // The legacy sweep: an in-root owner file (the bundle cache's) that is a FIFO.
  const cache = join(area, "q-bundle-cache-planted");
  mkdirSync(cache);
  expect(Bun.spawnSync(["mkfifo", join(cache, OWNER_FILE)]).exitCode).toBe(0);
  // The scratch sweep: a root whose owner file points at a file naming a live owner (us) must not keep the root alive.
  const s = new Scratch({
    tmp: area,
    legacy: async () => 0,
    autoStart: false,
    ns: "ns1",
    start: "100",
    clock: () => Date.now() + week,
  });
  const forged = join(area, `q-${dead}-forged`);
  mkdirSync(forged);
  writeFileSync(join(area, "says-alive"), `${process.pid}`);
  symlinkSync(join(area, "says-alive"), join(forged, OWNER_FILE));
  const fifoRoot = join(area, `q-${dead}-fifo`);
  mkdirSync(fifoRoot);
  expect(Bun.spawnSync(["mkfifo", join(fifoRoot, OWNER_FILE)]).exitCode).toBe(
    0,
  );
  const old = new Date(Date.now() - week);
  for (const d of [cache, forged, fifoRoot]) utimesSync(d, old, old);
  const done = await Promise.race([
    Promise.all([
      sweepOrphanedTmp({ dir: area, now: Date.now() + week }),
      s.sweep(),
    ]),
    Bun.sleep(8000).then(() => "hung"),
  ]);
  expect(done).not.toBe("hung");
  expect(existsSync(cache)).toBe(false);
  expect(existsSync(forged)).toBe(false);
  expect(existsSync(fifoRoot)).toBe(false);
});
