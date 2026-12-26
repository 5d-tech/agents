// The scratch owner (src/scratch.ts): one root per process, leases below it, removal of a dead process's root. Real folders and real chmod/rm in a private area; fakes (never mocks)
// for the clock, statfs, pid liveness and the chmod tool.
import { afterEach, beforeEach, expect, test } from "bun:test";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { markOwner, OWNER_FILE } from "../src/fork-dirs.ts";
import { Scratch } from "../src/scratch.ts";

let area = "";
beforeEach(() => {
  area = mkdtempSync(join(tmpdir(), "q-scratch-test-"));
});
afterEach(() => {
  Bun.spawnSync(["chmod", "-R", "u+w", area]);
  rmSync(area, { recursive: true, force: true });
});

const make = (o: ConstructorParameters<typeof Scratch>[0] = {}) =>
  new Scratch({
    tmp: area,
    legacy: async () => 0,
    autoStart: false,
    ns: "ns1",
    start: "100",
    pid: process.pid,
    startOf: () => "9",
    ...o,
  });
/** A root left by a process that is gone: `q-<pid>-<start>` with the owner file at its top and a leased folder holding a file. */
function deadRoot(pid: number, name = `q-${pid}-9`, start = "9") {
  const root = join(area, name);
  mkdirSync(join(root, "q-fork-x"), { recursive: true });
  writeFileSync(join(root, "q-fork-x", "f"), "data");
  markOwner(root, { pid, ns: "ns1", start });
  return root;
}
const dead = new Set([4242]);
const alive = (pid: number) => !dead.has(pid);

test("a released lease is gone, also when its tree is read-only", async () => {
  const s = make();
  const l = s.lease("q-run", "job");
  mkdirSync(join(l.dir, "t", "deep"), { recursive: true });
  writeFileSync(join(l.dir, "t", "deep", "f"), "x");
  chmodSync(join(l.dir, "t", "deep", "f"), 0o444);
  Bun.spawnSync(["chmod", "-R", "a-w", l.dir]);
  expect(await l.release()).toBe(true);
  expect(existsSync(l.dir)).toBe(false);
  expect(s.records()).toEqual([]);
  expect(await l.release()).toBe(true); // twice is fine
});

test("a symlink inside a lease is not followed: release neither deletes nor changes what it points at", async () => {
  const outside = join(area, "outside");
  mkdirSync(outside);
  writeFileSync(join(outside, "keep"), "x");
  chmodSync(join(outside, "keep"), 0o444);
  chmodSync(outside, 0o555);
  const s = make();
  const l = s.lease("q-run", "job");
  symlinkSync(outside, join(l.dir, "link"));
  symlinkSync(join(outside, "keep"), join(l.dir, "filelink"));
  expect(await l.release()).toBe(true);
  expect(existsSync(l.dir)).toBe(false);
  expect(readdirSync(outside)).toEqual(["keep"]);
  expect(statSync(join(outside, "keep")).mode & 0o777).toBe(0o444); // a following `chmod -R u+w` would have made it writable
  expect(statSync(outside).mode & 0o777).toBe(0o555);
});

test("eviction removes unpinned leases only: a pinned one, one with unsaved edits and a lease in use all survive", async () => {
  let t = 1000;
  const s = make({ clock: () => t });
  const a = s.lease("q-bundle-cache", "cache", { pinned: false });
  t = 2000;
  const b = s.lease("q-bundle-cache", "cache", { pinned: false });
  const pinned = s.lease("q-fork", "chat"); // holder: its creator
  const edited = s.lease("q-fork", "chat", { pinned: false });
  edited.protect();
  b.pin();
  expect(
    s.records().map((r) => [r.kind, r.life, r.pinned, r.protected]),
  ).toEqual([
    ["q-bundle-cache", "cache", 0, false],
    ["q-bundle-cache", "cache", 1, false],
    ["q-fork", "chat", 1, false],
    ["q-fork", "chat", 0, true],
  ]);
  expect(await s.evictUnpinned()).toBe(1);
  expect(existsSync(a.dir)).toBe(false);
  for (const l of [b, pinned, edited]) expect(existsSync(l.dir)).toBe(true);
  b.unpin();
  expect(await s.evictUnpinned()).toBe(1); // now b goes; the creator's own hold and the edited folder stay
  expect(existsSync(b.dir)).toBe(false);
  expect(existsSync(pinned.dir) && existsSync(edited.dir)).toBe(true);
});

test("eviction takes the least recently used first and records bytes on demand", async () => {
  let t = 1;
  const s = make({ clock: () => t });
  const old = s.lease("q-bundle-cache", "cache", { pinned: false });
  t = 2;
  const fresh = s.lease("q-bundle-cache", "cache", { pinned: false });
  writeFileSync(join(fresh.dir, "f"), "x".repeat(5000));
  t = 3;
  old.touch(); // used last: evicted last
  const order: string[] = [];
  await s.evictUnpinned((r) => {
    order.push(r.dir);
    return false;
  });
  expect(order).toEqual([fresh.dir, old.dir]);
  const rec = s.records().find((r) => r.dir === fresh.dir)!;
  expect(await rec.bytes()).toBeGreaterThanOrEqual(5000);
});

test("a dead process's root is removed with its leases; a live one's, ours and a same-pid one's stay", async () => {
  const gone = deadRoot(4242);
  const live = deadRoot(31337, "q-31337-9");
  const sameProcess = deadRoot(process.pid, `q-${process.pid}-1`, "100"); // another scratch of this very process
  // Even a liveness check that wrongly says "dead" for our own pid must not make the sweep remove a root this process owns.
  const s = make({ alive: (pid) => alive(pid) && pid !== process.pid });
  s.lease("q-run", "job");
  expect(await s.sweep()).toBe(1);
  expect(existsSync(gone)).toBe(false);
  expect(existsSync(live)).toBe(true);
  expect(existsSync(sameProcess)).toBe(true);
  expect(existsSync(s.root)).toBe(true);
});

test("a dead root made read-only is still removed", async () => {
  const gone = deadRoot(4242);
  Bun.spawnSync(["chmod", "-R", "a-w", gone]);
  expect(await make({ alive }).sweep()).toBe(1);
  expect(existsSync(gone)).toBe(false);
});

test("a forged owner file inside a lease is ignored: it neither keeps a dead root nor condemns a live one", async () => {
  // A tested bundle writes `.q-owner` inside its own lease naming a live pid, hoping the dead root is kept; and one naming a dead pid, hoping a live root is removed.
  const deadR = deadRoot(4242);
  writeFileSync(join(deadR, "q-fork-x", OWNER_FILE), `${process.ppid} ns1 9`);
  const liveR = deadRoot(31337, "q-31337-9");
  writeFileSync(join(liveR, "q-fork-x", OWNER_FILE), "4242 ns1 9");
  // A root with no owner file of its own but a forged one in a lease is unmarked: kept (idle under a week), never judged by the forgery.
  const unmarked = join(area, "q-777-9");
  mkdirSync(join(unmarked, "q-fork-x"), { recursive: true });
  writeFileSync(join(unmarked, "q-fork-x", OWNER_FILE), "4242 ns1 9");
  expect(await make({ alive }).sweep()).toBe(1);
  expect(existsSync(deadR)).toBe(false);
  expect(existsSync(liveR)).toBe(true);
  expect(existsSync(unmarked)).toBe(true);
  // ...and once idle for a week it goes by the age rule, not by the forgery.
  expect(
    await make({ alive, clock: () => Date.now() + 8 * 24 * 3600_000 }).sweep(),
  ).toBe(1);
  expect(existsSync(unmarked)).toBe(false);
});

test("a symlink named like a root is never followed or removed by the sweep", async () => {
  const target = join(area, "precious");
  mkdirSync(target);
  writeFileSync(join(target, "f"), "x");
  markOwner(target, { pid: 4242, ns: "ns1", start: "9" });
  symlinkSync(target, join(area, "q-4242-9"));
  expect(await make({ alive }).sweep()).toBe(0);
  expect(existsSync(join(target, "f"))).toBe(true);
  expect(lstatSync(join(area, "q-4242-9")).isSymbolicLink()).toBe(true); // skipped, not "removed" as a root
});

test("start-up removal runs in the background: leasing is not held up by it, and the old-folder sweep runs once", async () => {
  const gone = deadRoot(4242);
  let open!: () => void;
  const gate = new Promise<void>((r) => (open = r));
  let legacyRuns = 0;
  const s = make({
    alive,
    autoStart: true,
    tool: async (argv, ms) => {
      await gate;
      return (await import("../src/run-bounded.ts")).runTool(argv, ms);
    },
    legacy: async () => {
      legacyRuns++;
      return 2;
    },
  });
  const l = s.lease("q-run", "job"); // first lease starts the sweep
  expect(existsSync(l.dir)).toBe(true);
  await Bun.sleep(50);
  expect(readdirSync(area).some((n) => n.startsWith("q-trash-"))).toBe(true); // the sweep is still waiting on its tool (the condemned root is already in the trash folder): the caller was not
  expect(legacyRuns).toBe(1);
  const done = s.start();
  open();
  expect(await done).toBe(1 + 2);
  expect(existsSync(gone)).toBe(false);
  expect(readdirSync(area).filter((n) => n.startsWith("q-trash-"))).toEqual([]);
  s.lease("q-run", "job");
  expect(legacyRuns).toBe(1);
});

test("space reads statfs of the root's filesystem", () => {
  const seen: string[] = [];
  const s = make({
    statfs: (p) => {
      seen.push(p);
      return { bsize: 4096, blocks: 1000, bavail: 250, bfree: 300 };
    },
  });
  expect(s.space()).toEqual({
    path: realpathSync(area),
    totalBytes: 4096000,
    freeBytes: 1024000,
  });
  s.lease("q-run", "job");
  expect(s.space()?.path).toBe(s.root);
  expect(seen.at(-1)).toBe(s.root);
  expect(
    make({
      statfs: () => {
        throw new Error("no");
      },
    }).space(),
  ).toBeUndefined();
});

test("the root carries Q's owner file, lives under the given folder, and shared leases are made once", () => {
  const s = make({ pid: 555, start: "77" });
  const a = s.shared("bun-cache", "q-bun-cache", "cache");
  expect(s.shared("bun-cache", "q-bun-cache", "cache")).toBe(a);
  expect(a.dir.startsWith(join(s.root, "q-bun-cache-"))).toBe(true);
  expect(s.root.endsWith("q-555-77")).toBe(true);
  expect(readdirSync(s.root).sort()).toEqual(
    [OWNER_FILE, a.dir.split("/").pop()!].sort(),
  );
  expect(lstatSync(join(s.root, OWNER_FILE)).isFile()).toBe(true);
  s.closeSync();
  expect(existsSync(s.root)).toBe(false);
});

test("a failed chmod does not stop the removal of a normal tree", async () => {
  const s = make({ tool: async () => false });
  const l = s.lease("q-run", "job");
  writeFileSync(join(l.dir, "f"), "x");
  expect(await l.release()).toBe(true);
  expect(existsSync(l.dir)).toBe(false);
});

test("the root removed underneath (a test preload empties TMPDIR) is made again by the next lease; a lease whose folder vanished counts as released", async () => {
  const s = make();
  const a = s.lease("q-run", "job");
  const shared = s.shared("bun-cache", "q-bun-cache", "cache");
  rmSync(s.root, { recursive: true, force: true });
  expect(s.records()).toEqual([]); // both vanished: released, not an error
  expect(await a.release()).toBe(true);
  const b = s.lease("q-run", "job");
  expect(existsSync(b.dir)).toBe(true);
  expect(existsSync(join(s.root, OWNER_FILE))).toBe(true);
  const again = s.shared("bun-cache", "q-bun-cache", "cache");
  expect(again).not.toBe(shared);
  expect(existsSync(again.dir)).toBe(true);
  expect(await b.release()).toBe(true);
});
