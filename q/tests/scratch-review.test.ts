// Review fixes for the scratch owner: a lease taken while eviction runs is never deleted, the fingerprint sees renames, restarted containers' roots go, held shared folders, inodes, bounded usage.
// Real folders and processes; fakes (never mocks) for statfs, the chmod tool, the clock and mkdtemp.
import {
  afterEach,
  beforeEach,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { packDirectory } from "@axe-protocol/core";
import { BundleCache } from "../src/bundle-cache.ts";
import { ForkWorkspace, treeFingerprint } from "../src/fork.ts";
import { ForkDirs, markOwner } from "../src/fork-dirs.ts";
import { unpackLimitsFor } from "../src/fork-target.ts";
import { ForkHost } from "../src/fork-test.ts";
import { runTool } from "../src/run-bounded.ts";
import { type Lease, Scratch } from "../src/scratch.ts";
import { createSessionFixture } from "./fork-session-fixture.ts";
import { createTargetFixture } from "./fork-target-fixture.ts";
import { createForkFixture } from "./fork-test-fixture.ts";
import { fixtureTurn } from "./turn-fixture.ts";

setDefaultTimeout(60_000);
let area = "";
beforeEach(() => {
  area = mkdtempSync(join(tmpdir(), "q-review-fix-"));
});
afterEach(() => {
  Bun.spawnSync(["chmod", "-R", "u+w", area]);
  rmSync(area, { recursive: true, force: true });
});

const TOTAL = 2_000_000;
const used = (dir: string): number => {
  let n = 0;
  for (const name of existsSync(dir) ? readdirSync(dir) : []) {
    const st = lstatSync(join(dir, name));
    n += st.isDirectory() ? used(join(dir, name)) : st.size;
  }
  return n;
};
/** A scratch whose free space is what is left of 2,000,000 bytes after everything in `area` (every root beside ours too). */
const make = (
  o: ConstructorParameters<typeof Scratch>[0] = {},
  headroom = 800_000,
) =>
  new Scratch({
    tmp: area,
    legacy: async () => 0,
    autoStart: false,
    ns: "ns1",
    start: "100",
    headroom: () => headroom,
    statfs: () => ({
      bsize: 1,
      blocks: TOTAL,
      bavail: TOTAL - used(area),
      bfree: TOTAL - used(area),
    }),
    ...o,
  });
const fill = (l: Lease, bytes: number) =>
  writeFileSync(join(l.dir, "data"), Buffer.alloc(bytes));
const enospc = () =>
  Object.assign(new Error("ENOSPC: no space left on device, mkdtemp"), {
    code: "ENOSPC",
  });
/** A mkdtemp that fails with ENOSPC for the next `n` calls once armed. */
const failing = (n: number) => {
  const f = Object.assign(
    (prefix: string) => {
      if (f.left > 0) {
        f.left--;
        throw enospc();
      }
      return mkdtempSync(prefix);
    },
    {
      left: 0,
      arm: () => {
        f.left = n;
      },
    },
  );
  return f;
};
const gate = () => {
  let open!: () => void;
  const p = new Promise<void>((r) => (open = r));
  return { p, open };
};

test("1: a lease pinned while its eviction check is still running is kept", async () => {
  const s = make();
  const l = s.lease("q-fork", "chat", { pinned: false });
  fill(l, 1_500_000);
  const g = gate();
  const inGuard = gate();
  l.guard(async () => {
    inGuard.open();
    await g.p;
    return true;
  }); // a slow fingerprint
  const pass = s.ensureHeadroom();
  await inGuard.p;
  expect(l.pin()).toBe(true); // another chat adopts the folder meanwhile
  g.open();
  expect(await pass).toMatchObject({ evicted: 0 });
  expect(existsSync(l.dir)).toBe(true);
});

test("1: a folder taken and put back (edited, saved again) while its eviction check runs is kept, though no holder is left", async () => {
  const s = make();
  const l = s.lease("q-fork", "chat", { pinned: false });
  fill(l, 1_500_000);
  const g = gate(),
    inGuard = gate();
  l.guard(async () => {
    inGuard.open();
    await g.p;
    return true;
  }); // answers "unchanged" about the folder as it was
  const pass = s.ensureHeadroom();
  await inGuard.p;
  expect(l.pin()).toBe(true); // take: a turn starts editing
  writeFileSync(join(l.dir, "edit.txt"), "new work");
  l.unpin(); // put: the turn ends, no holder again
  g.open();
  expect(await pass).toMatchObject({ evicted: 0 });
  expect(existsSync(join(l.dir, "edit.txt"))).toBe(true);
});

test("1: once removal has begun nobody can pin the lease or be handed it: shared() makes a new one, take() sees the folder as gone, the bundle cache starts again", async () => {
  const g = gate();
  let started!: () => void;
  const toolCalled = new Promise<void>((r) => (started = r));
  const s = make(
    {
      tool: async (argv, ms) => {
        started();
        await g.p;
        return runTool(argv, ms);
      },
    },
    1_900_000,
  );
  const shared = s.shared("bun-cache", "q-bun-cache", "cache");
  fill(shared, 1000);
  const dirs = new ForkDirs(5, s);
  const chat = s.lease("q-fork", "chat");
  fill(chat, 1000);
  const bytes = (
    await packDirectory(
      await (await createTargetFixture()).bundle("evicting", {
        name: "evicting",
        allowlist: ["agent.json", "dist/**", "package.json"],
      }),
    )
  ).bytes;
  const sha = createHash("sha256").update(bytes).digest("hex");
  dirs.put("c", {
    dir: chat.dir,
    key: "k",
    savedPrint: await treeFingerprint(chat.dir),
  });
  const evicting = s.evictUnpinned(); // removal of the shared folder is under way: chmod is waiting at the gate
  await toolCalled;
  expect(shared.alive()).toBe(false);
  expect(shared.pin()).toBe(false);
  const again = s.shared("bun-cache", "q-bun-cache", "cache");
  expect(again).not.toBe(shared);
  expect(s.holdShared("bun-cache", "q-bun-cache", "cache").lease.alive()).toBe(
    true,
  );
  g.open();
  await evicting;
  expect(existsSync(shared.dir)).toBe(false);
  // A kept chat folder whose removal began is not handed out by take().
  const g2 = gate();
  let started2!: () => void;
  const toolCalled2 = new Promise<void>((r) => (started2 = r));
  const s2 = make(
    {
      tool: async (argv, ms) => {
        started2();
        await g2.p;
        return runTool(argv, ms);
      },
    },
    TOTAL,
  );
  const dirs2 = new ForkDirs(5, s2);
  const l2 = s2.lease("q-fork", "chat");
  fill(l2, 1000);
  dirs2.put("c", {
    dir: l2.dir,
    key: "k",
    savedPrint: await treeFingerprint(l2.dir),
  });
  const ev2 = s2.ensureHeadroom();
  await toolCalled2;
  expect(dirs2.take("c")).toBeUndefined();
  g2.open();
  await ev2;
  expect(existsSync(l2.dir)).toBe(false);
  // The bundle cache whose lease is being removed is unpacked again into a new one.
  const g3 = gate();
  let started3!: () => void;
  const toolCalled3 = new Promise<void>((r) => (started3 = r));
  const s3 = make({
    tool: async (argv, ms) => {
      started3();
      await g3.p;
      return runTool(argv, ms);
    },
  });
  const cache3 = new BundleCache({ scratch: s3 });
  const first = await cache3.get(sha, async () => bytes, unpackLimitsFor());
  const ev3 = s3.evictUnpinned();
  await toolCalled3;
  const held = cache3.getHeld(sha, async () => bytes, unpackLimitsFor());
  g3.open();
  const got = await held;
  await ev3;
  expect(got.entry.dir).not.toBe(first.dir);
  expect(existsSync(got.entry.dir)).toBe(true);
  got.release();
});

test("2: a rename-only edit changes the fingerprint, so a folder renamed after its save is kept under pressure", async () => {
  const s = make({}, 1_900_000);
  const dirs = new ForkDirs(5, s, 2000);
  const l = s.lease("q-fork", "chat");
  writeFileSync(join(l.dir, "a.txt"), "same size");
  const print = await treeFingerprint(l.dir);
  dirs.put("c", { dir: l.dir, key: "k", savedPrint: print });
  renameSync(join(l.dir, "a.txt"), join(l.dir, "b.txt")); // same count, size and times
  expect(await treeFingerprint(l.dir)).not.toBe(print);
  expect((await s.ensureHeadroom())?.evicted).toBe(0);
  expect(existsSync(l.dir)).toBe(true);
});

/** A root a Q process left in another pid namespace (a restarted container): the owner cannot be judged by pid. */
function oldRoot(
  name: string,
  owner: { pid: number; ns: string; start: string },
  bytes = 600_000,
) {
  const root = join(area, name);
  mkdirSync(join(root, "q-fork-x"), { recursive: true });
  writeFileSync(join(root, "q-fork-x", "f"), Buffer.alloc(bytes));
  markOwner(root, owner);
  return root;
}
test("3: a root of the same pid and namespace but another start time is a dead process's and is removed", async () => {
  const stale = oldRoot(
    "q-777-3",
    { pid: process.pid, ns: "ns1", start: "7" },
    10,
  );
  const mine = oldRoot(
    "q-777-4",
    { pid: process.pid, ns: "ns1", start: "100" },
    10,
  );
  const s = make();
  s.lease("q-run", "job");
  expect(await s.sweep()).toBe(1);
  expect(existsSync(stale)).toBe(false);
  expect(existsSync(mine)).toBe(true);
});
test("3: under pressure after evicting its own leases, headroom also removes other roots not provably alive that sat idle for an hour; fresh and live ones stay", async () => {
  const old = oldRoot("q-901-1", {
    pid: 901,
    ns: "other-container",
    start: "1",
  });
  const live = oldRoot("q-902-1", { pid: 902, ns: "ns1", start: "1" }, 10);
  const fresh = oldRoot(
    "q-903-1",
    { pid: 903, ns: "other-container", start: "1" },
    10,
  );
  const hour = 3600_000;
  const mk = (offset: number) =>
    make({
      headroom: () => 1_700_000,
      alive: (p: number) => p === 902,
      startOf: () => "1",
      clock: () => Date.now() + offset,
    });
  const soon = mk(10 * 60_000); // the idle roots are 10 minutes old: kept
  soon.lease("q-run", "job");
  expect((await soon.ensureHeadroom())?.ok).toBe(false);
  expect(existsSync(old)).toBe(true);
  const later = mk(2 * hour);
  later.lease("q-run", "job");
  rmSync(fresh, { recursive: true });
  const r = await later.ensureHeadroom();
  expect(r?.ok).toBe(true);
  expect(existsSync(old)).toBe(false);
  expect(existsSync(live)).toBe(true);
});
test("3: on ENOSPC the stale roots of other processes are removed before giving up", async () => {
  const old = oldRoot(
    "q-901-1",
    { pid: 901, ns: "other-container", start: "1" },
    10,
  );
  // The disk is full for as long as the stale root is still there; removing it is what makes room.
  const s = make({
    alive: () => false,
    clock: () => Date.now() + 2 * 3600_000,
    mkdtemp: (prefix: string) => {
      if (existsSync(old))
        throw Object.assign(new Error("ENOSPC"), { code: "ENOSPC" });
      return mkdtempSync(prefix);
    },
  });
  const l = await s.leaseOrRecover("q-run", "job");
  expect(existsSync(l.dir)).toBe(true);
  expect(existsSync(old)).toBe(false);
});

test("4: a target's run holds the bundle cache, so eviction cannot take a cached setup tree from under it", async () => {
  const scratch = make();
  const cache = new BundleCache({ scratch });
  let pinnedDuring = -1;
  const ctx = fixtureTurn({ sessionId: "chat-1" });
  const ws = new ForkWorkspace(ctx, {
    scratch,
    cache,
    dirs: new ForkDirs(3, scratch),
    model: { completionsUrl: "http://127.0.0.1:1", bearer: "x" },
    test: {
      targetIsolation: async () => {
        pinnedDuring =
          scratch.records().find((r) => r.kind === "q-bundle-cache")?.pinned ??
          -1;
        throw new Error("stop here");
      },
    },
  });
  const dir = join(area, "copy");
  mkdirSync(dir);
  const r = await ws["nestedTest"](
    dir,
    [{ text: "hi", expect: "x" }],
    1,
    new AbortController().signal,
    false,
    undefined,
    5000,
    false,
    {
      env: {
        testId: "t",
        dir,
        signal: new AbortController().signal,
        send() {},
        onLaunch() {},
      },
      limits: undefined,
    },
    {
      launch: {
        argv: ["true"],
        network: "none",
        models: {
          aliasModels: {},
          upstreamAliases: {},
          offered: [],
          mappings: [],
          unserved: [],
        },
      },
      view: {
        displayName: "Scratch target",
        name: "scratch-target",
        version: "1.0.0",
        source: "bundle",
        sha256: "0".repeat(64),
        size: 0,
        network: "none",
        internetAllowed: false,
        models: [],
        unservedModels: [],
        asked: {
          mcp: [],
          web: [],
          pay: [],
          memory: [],
          userSummary: [],
          internet: false,
        },
        missing: [],
        summary: "",
      },
    },
  );
  expect(pinnedDuring).toBe(1);
  expect(
    scratch.records().find((r) => r.kind === "q-bundle-cache")?.pinned,
  ).toBe(0);
  expect(r).toBeDefined();
});

const { BROKER_TOKEN, forkDir, fakeBroker } = await createForkFixture();
test("5: the child of a fork test holds the shared Bun install cache for as long as it runs", async () => {
  const scratch = make();
  const broker = fakeBroker({ usage: true });
  const host = ForkHost.create({
    scratch,
    forkDir,
    budgetUsd: 5,
    model: { completionsUrl: broker.url, bearer: BROKER_TOKEN },
    startupTimeoutMs: 20_000,
    onHalt: () => {},
  });
  try {
    await host.launch();
    expect(
      scratch.records().find((r) => r.kind === "q-bun-cache")?.pinned,
    ).toBe(1);
    expect(await scratch.evictUnpinned()).toBe(0);
  } finally {
    await host.close();
    broker.stop();
  }
  expect(scratch.records().find((r) => r.kind === "q-bun-cache")?.pinned).toBe(
    0,
  );
});

test("5: closing a host never throws on a folder it cannot remove, and still releases its holds and leases", async () => {
  const scratch = make();
  const broker = fakeBroker({ usage: true });
  const host = ForkHost.create({
    scratch,
    forkDir,
    budgetUsd: 5,
    model: { completionsUrl: broker.url, bearer: BROKER_TOKEN },
    startupTimeoutMs: 20_000,
    onHalt: () => {},
  });
  const locked = join(area, "locked");
  mkdirSync(join(locked, "files"), { recursive: true });
  chmodSync(locked, 0o555); // its child cannot be unlinked: rmSync throws EACCES
  const lease = scratch.lease("q-tmp", "job");
  let released = 0;
  host["tempDirs"].push(join(locked, "files"));
  host["leases"].push(lease);
  host["holds"].push(() => {
    released++;
  });
  try {
    await host.close();
  } finally {
    chmodSync(locked, 0o755);
    broker.stop();
  }
  expect(released).toBe(1);
  expect(existsSync(lease.dir)).toBe(false);
});

test("6: a failing reserve never becomes an unhandled rejection; few free inodes count as below the headroom", async () => {
  writeFileSync(join(area, "q-100-block"), "x");
  // ensureRoot throwing inside makeReserve (the root's parent is a file): resolves false instead of rejecting.
  const broken = new Scratch({
    root: join(area, "q-100-block", "nested"),
    reserveBytes: 1000,
    statfs: () => ({ bsize: 1, blocks: TOTAL, bavail: TOTAL, bfree: TOTAL }),
  });
  expect(await broken.makeReserve()).toBe(false);
  let ffree = 1000;
  const s = make(
    {
      statfs: () => ({
        bsize: 1,
        blocks: TOTAL,
        bavail: TOTAL,
        bfree: TOTAL,
        files: 1000,
        ffree,
      }),
    },
    1000,
  );
  const cache = s.lease("q-bundle-cache", "cache", { pinned: false });
  expect(s.space()).toMatchObject({ totalInodes: 1000, freeInodes: 1000 });
  expect(await s.ensureHeadroom()).toMatchObject({ ok: true, evicted: 0 });
  ffree = 30; // 3% of inodes free: plenty of bytes, but below the headroom
  expect(await s.ensureHeadroom()).toMatchObject({ ok: false, evicted: 1 });
  expect(existsSync(cache.dir)).toBe(false);
});

test("7: the usage walk runs out of time and says so; the exit-time chmod calls are bounded", async () => {
  let t = 0;
  const s = make({ clock: () => (t += 1000), usageMs: 2500 });
  for (let i = 0; i < 5; i++) fill(s.lease("q-bundle-cache", "cache"), 100);
  const u = await s.usage();
  expect(u.partial).toBe(true);
  expect(u.byKind["q-bundle-cache"]!.count).toBe(5);
  expect(await make().usage()).not.toHaveProperty("partial");
});

test("7: the blocking chmod of the exit-time removals is bounded to 5 s, and a runner that throws does not stop the removal", async () => {
  const calls: { argv: string[]; timeout: number }[] = [];
  const syncTool = (argv: string[], o: { timeout: number }) => {
    calls.push({ argv, timeout: o.timeout });
  };
  const s = make({ syncTool });
  const l = s.lease("q-run", "job");
  writeFileSync(join(l.dir, "x"), "1");
  l.releaseSync();
  expect(calls).toEqual([
    { argv: ["chmod", "-R", "u+w", l.dir], timeout: 5000 },
  ]);
  expect(existsSync(l.dir)).toBe(false);
  const root = s.root;
  s.closeSync();
  expect(calls[1]).toEqual({
    argv: ["chmod", "-R", "u+w", root],
    timeout: 5000,
  });
  expect(existsSync(root)).toBe(false);
  // A cache given a folder thaws it the same way on close; a runner that throws is survived.
  const dir = join(area, "given");
  mkdirSync(dir);
  const thawed: { argv: string[]; timeout: number }[] = [];
  new BundleCache({
    root: dir,
    syncTool: (argv, o) => {
      thawed.push({ argv, timeout: o.timeout });
      throw new Error("chmod hung");
    },
  }).close();
  expect(thawed).toEqual([
    { argv: ["chmod", "-R", "u+w", dir], timeout: 5000 },
  ]);
  expect(existsSync(dir)).toBe(false);
});

test("minor: the reserve is remade when free space is above four times its size, even below the headroom", async () => {
  const s = make({ reserveBytes: 100_000 }, 1_999_999); // below the headroom, far above 4x the reserve
  expect(await s.makeReserve()).toBe(true);
  expect(existsSync(join(s.root, ".q-reserve"))).toBe(true);
});

// ---- last pass ----
const packed = async (name: string) => {
  const bytes = (
    await packDirectory(
      await (await createTargetFixture()).bundle(name, {
        name,
        allowlist: ["agent.json", "dist/**", "package.json"],
      }),
    )
  ).bytes;
  return { bytes, sha: createHash("sha256").update(bytes).digest("hex") };
};

test("8: a bundle cache whose root was removed makes its new lease through the ENOSPC recovery: on a full disk it evicts another cache instead of throwing", async () => {
  const fail = failing(1);
  const s = make({ mkdtemp: fail }, 1);
  const other = s.lease("q-bundle-cache", "cache", { pinned: false });
  fill(other, 1000);
  const cache = new BundleCache({ scratch: s });
  const b = await packed("recovering");
  await cache.get(b.sha, async () => b.bytes, unpackLimitsFor());
  Bun.spawnSync(["chmod", "-R", "u+w", cache.root]);
  rmSync(cache.root, { recursive: true, force: true }); // evicted underneath (or a tmp cleaner)
  fail.arm(); // the next folder the scratch makes hits ENOSPC once
  const again = await cache.get(b.sha, async () => b.bytes, unpackLimitsFor());
  expect(existsSync(again.dir)).toBe(true);
  expect(existsSync(other.dir)).toBe(false); // freed to make room
});

test("8: a cached setup tree whose cache is being removed is not handed out", async () => {
  const g = gate();
  let started!: () => void;
  const toolCalled = new Promise<void>((r) => (started = r));
  const s = make(
    {
      tool: async (argv, ms) => {
        started();
        await g.p;
        return runTool(argv, ms);
      },
    },
    1_900_000,
  );
  const cache = new BundleCache({ scratch: s });
  const built = join(area, "built");
  mkdirSync(built);
  writeFileSync(join(built, "x"), "1");
  await cache.storeSetup("k", built);
  expect(cache.setupTree("k")).toBeDefined();
  const evicting = s.evictUnpinned(); // removal begun: its chmod waits at the gate, the tree is still on disk
  await toolCalled;
  expect(cache.setupTree("k")).toBeUndefined();
  g.open();
  await evicting;
});

test("8: if the shared Bun cache cannot be held, the check's tmp lease is still released", async () => {
  const scratch = make();
  scratch.holdShared = () => {
    throw new Error("could not hold the shared scratch folder");
  };
  const ctx = fixtureTurn({ sessionId: "chat-1" });
  const ws = new ForkWorkspace(ctx, {
    scratch,
    cache: new BundleCache({ scratch }),
    dirs: new ForkDirs(3, scratch),
    model: { completionsUrl: "http://127.0.0.1:1", bearer: "x" },
  });
  await expect(
    ws["runCommands"](area, [["true"]], new AbortController().signal),
  ).rejects.toThrow(/could not hold/);
  expect(scratch.records().filter((r) => r.kind === "q-tmp")).toEqual([]);
});

const sessions = await createSessionFixture();
test("8: a full disk at a session start or a test start reaches the caller whole, not cut to 300 characters", async () => {
  const s = make(
    {
      mkdtemp: () => {
        throw enospc();
      },
    },
    1,
  );
  const m = sessions.manager({ scratch: s });
  const err = await m.start(sessions.params()).catch((e) => e);
  expect(String(err.message)).toContain("disk Q works on is full");
  expect(String(err.message)).toContain("Tell the user the disk is full"); // the end of the message, past 300 characters
  expect(String(err.message)).not.toContain("The fork did not start");
  expect(String(err.message)).toContain("start a fork session or run a test");
});
