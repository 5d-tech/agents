// Room before heavy work, recovery on a full disk, and `q.disk()`: the scratch's budget rules (src/scratch.ts). Real folders and real byte counts; the filesystem's free space is a fake
// that reads what is actually under the root, so an eviction really frees what the rule counts. mkdtemp is faked only to fail with ENOSPC.
import { afterEach, beforeEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { packDirectory } from "@axe-protocol/core";
import { BundleCache } from "../src/bundle-cache.ts";
import { execute } from "../src/execute.ts";
import { treeFingerprint } from "../src/fork.ts";
import { ForkDirs } from "../src/fork-dirs.ts";
import { unpackLimitsFor } from "../src/fork-target.ts";
import {
  type Lease,
  NoSpaceError,
  RESERVE_FILE,
  Scratch,
} from "../src/scratch.ts";
import { createTargetFixture } from "./fork-target-fixture.ts";

let area = "";
beforeEach(() => {
  area = mkdtempSync(join(tmpdir(), "q-space-test-"));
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
const make = (
  o: ConstructorParameters<typeof Scratch>[0] = {},
  headroom = 800_000,
) => {
  let t = 0;
  const s: Scratch = new Scratch({
    tmp: area,
    legacy: async () => 0,
    ns: "ns1",
    start: "1",
    clock: () => ++t,
    headroom: () => headroom,
    statfs: () => ({
      bsize: 1,
      blocks: TOTAL,
      bavail: TOTAL - used(s.root),
      bfree: TOTAL - used(s.root),
    }),
    ...o,
  });
  return s;
};
const fill = (l: Lease, bytes: number) =>
  writeFileSync(join(l.dir, "data"), Buffer.alloc(bytes));
/** A chat folder known to hold nothing unsaved. */
const saved = (l: Lease) => (l.guard(async () => true), l);
const enospc = () =>
  Object.assign(new Error("ENOSPC: no space left on device, mkdtemp"), {
    code: "ENOSPC",
  });
/** A mkdtemp that fails with ENOSPC for the next `n` calls once armed (setup leases are made before). */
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

/** The fixture of the scenarios: two caches (A older), unpinned chats C and D (the current chat's folder), a protected chat E, a pinned chat F, a running job J. */
function world(s: Scratch) {
  const A = s.lease("q-bundle-cache", "cache", { pinned: false });
  fill(A, 400_000);
  const B = s.lease("q-bundle-cache", "cache", { pinned: false });
  fill(B, 400_000);
  const C = saved(s.lease("q-fork", "chat", { pinned: false }));
  fill(C, 200_000);
  const D = saved(s.lease("q-fork", "chat", { pinned: false }));
  fill(D, 200_000);
  const E = s.lease("q-fork", "chat", { pinned: false });
  fill(E, 200_000);
  E.protect();
  const F = s.lease("q-fork", "chat");
  fill(F, 100_000);
  const J = s.lease("q-tmp", "job");
  fill(J, 50_000);
  return { A, B, C, D, E, F, J };
}
const alive = (...ls: Lease[]) => ls.map((l) => existsSync(l.dir));

test("below the headroom the oldest cache goes first and eviction stops as soon as the headroom is met", async () => {
  const s = make();
  const w = world(s); // 1,550,000 used: 450,000 free of 2,000,000; 800,000 wanted
  const r = await s.ensureHeadroom({ keep: [w.D.dir] });
  expect(r).toMatchObject({ ok: true, evicted: 1 });
  expect(alive(w.A, w.B, w.C, w.D, w.E, w.F, w.J)).toEqual([
    false,
    true,
    true,
    true,
    true,
    true,
    true,
  ]);
});

test("caches go before chat folders, and no rule is bent: not the current chat's folder, a protected one, a pinned one or a job", async () => {
  const s = make({}, 1_500_000);
  const w = world(s); // needs 1,500,000 free: more than can be freed
  const r = await s.ensureHeadroom({ keep: [w.D.dir] });
  expect(r).toMatchObject({ ok: false, evicted: 3 }); // A, B, then the other chat's unpinned folder C
  expect(alive(w.A, w.B, w.C)).toEqual([false, false, false]);
  expect(alive(w.D, w.E, w.F, w.J)).toEqual([true, true, true, true]);
});

test("a kept chat folder is evicted only once the caches are gone and only when it is not the current chat's", async () => {
  const s = make({}, 1_100_000);
  const w = world(s); // needs used <= 900,000: A and B (-800,000) leave 750,000 used
  // With the caches pinned the chat folders are the only candidates: C goes, D (current) stays.
  w.A.pin();
  w.B.pin();
  const r = await s.ensureHeadroom({ keep: [w.D.dir] });
  expect(r?.evicted).toBe(1);
  expect(alive(w.A, w.B, w.C, w.D)).toEqual([true, true, false, true]);
});

test("above the headroom nothing is removed; with no statfs nothing is done", async () => {
  const s = make({}, 100_000);
  const w = world(s);
  expect(await s.ensureHeadroom()).toMatchObject({ ok: true, evicted: 0 });
  expect(alive(w.A, w.B, w.C, w.D, w.E, w.F, w.J)).toEqual(Array(7).fill(true));
  const blind = make(
    {
      statfs: () => {
        throw new Error("no statfs");
      },
    },
    1e12,
  );
  const x = blind.lease("q-bundle-cache", "cache", { pinned: false });
  expect(await blind.ensureHeadroom()).toBeUndefined();
  expect(existsSync(x.dir)).toBe(true);
});

test("the default headroom is the larger of 1 GB and 20% of the disk", () => {
  const s = new Scratch({ tmp: area });
  expect(s.headroomBytes(2 * 1024 ** 3)).toBe(1024 ** 3);
  expect(s.headroomBytes(100 * 1024 ** 3)).toBe(20 * 1024 ** 3);
});

test("the reserve file is made only when free space is above four times its size, and dropped first on ENOSPC", async () => {
  const tight = make({ reserveBytes: 600_000 }); // free space (2,000,000) is not above four times the reserve
  expect(await tight.makeReserve()).toBe(false);
  expect(existsSync(join(tight.root, RESERVE_FILE))).toBe(false);
  const fail = failing(1);
  const s = make({ reserveBytes: 300_000, mkdtemp: fail }, 800_000);
  expect(await s.makeReserve()).toBe(true);
  fail.arm();
  expect(used(s.root)).toBeGreaterThanOrEqual(300_000);
  await s.leaseOrRecover("q-run", "job");
  expect(existsSync(join(s.root, RESERVE_FILE))).toBe(false);
  // Back above the headroom: the next heavy-work check makes it again.
  await s.ensureHeadroom();
  expect(await s.makeReserve()).toBe(true);
});

test("the reserve is made when space recovers after a skipped attempt", async () => {
  // A low-space return used to leave a settled attempt in the cache forever.
  const reserveBytes = 4096;
  let free = 4 * reserveBytes;
  const s = make({
    reserveBytes,
    statfs: () => ({ bsize: 1, blocks: TOTAL, bavail: free, bfree: free }),
  });
  const path = join(s.root, RESERVE_FILE);
  expect(await s.makeReserve()).toBe(false);
  expect(existsSync(path)).toBe(false);

  free++;
  const attempt = s.makeReserve();
  expect(s.makeReserve()).toBe(attempt);
  expect(await attempt).toBe(true);
  expect(lstatSync(path).size).toBe(reserveBytes);
});

test("the reserve is remade after an existing file is observed and then dropped", async () => {
  // Finding an existing reserve used to leave a settled success after deletion.
  const reserveBytes = 4096;
  const s = make({ reserveBytes });
  const path = join(s.root, RESERVE_FILE);
  expect(await s.makeReserve()).toBe(true);
  expect(await s.makeReserve()).toBe(true);
  expect(await s.dropReserve()).toBe(true);
  expect(existsSync(path)).toBe(false);

  expect(await s.makeReserve()).toBe(true);
  expect(lstatSync(path).size).toBe(reserveBytes);
});

test("ENOSPC once: the reserve is dropped, unpinned caches are evicted, and the retry succeeds; pinned or protected folders stay", async () => {
  const fail = failing(1);
  const s = make({ reserveBytes: 100_000, mkdtemp: fail });
  await s.makeReserve();
  const cache = s.lease("q-bundle-cache", "cache", { pinned: false });
  fill(cache, 1000);
  const held = s.lease("q-bundle-cache", "cache");
  fill(held, 1000);
  const chat = s.lease("q-fork", "chat", { pinned: false });
  fail.arm();
  const l = await s.leaseOrRecover("q-run", "job");
  expect(existsSync(l.dir)).toBe(true);
  expect(existsSync(join(s.root, RESERVE_FILE))).toBe(false);
  expect(alive(cache, held, chat)).toEqual([false, true, true]); // only an unpinned cache goes
});

test("ENOSPC twice: a plain-words error names the free space and what holds it by kind", async () => {
  const fail = failing(3); // still full after the reserve, the caches and the stale roots
  const s = make({ mkdtemp: fail });
  const keep = s.lease("q-fork", "chat");
  fill(keep, 300_000);
  fail.arm();
  const err = await s.leaseOrRecover("q-run", "job").catch((e) => e);
  expect(err).toBeInstanceOf(NoSpaceError);
  expect(err.message).toContain("disk Q works on is full");
  expect(err.message).toContain("q-fork: 1 folder");
  expect(err.message).toContain("free of"); // free and total space
  expect(err.usage.byKind["q-fork"].count).toBe(1);
  // Not an ENOSPC: passed on untouched.
  const other = make({
    mkdtemp: () => {
      throw Object.assign(new Error("EACCES"), { code: "EACCES" });
    },
  });
  expect(
    await other.leaseOrRecover("q-run", "job").catch((e) => e),
  ).toMatchObject({ code: "EACCES" });
});

const workerPath = fileURLToPath(new URL("../src/child.ts", import.meta.url));
test("execute recovers from one ENOSPC on its scratch folder and, when still full, returns the usage in the error instead of throwing", async () => {
  const run = (s: Scratch) =>
    execute("return 7", {
      signal: new AbortController().signal,
      workerPath,
      scratch: s,
      invoke: async () => {
        throw new Error("none");
      },
    });
  const f1 = failing(1),
    f2 = failing(3);
  const once = make({ mkdtemp: f1 }),
    twice = make({ mkdtemp: f2 });
  f1.arm();
  f2.arm();
  expect(await run(once)).toMatchObject({ status: "completed", value: 7 });
  const r = await run(twice);
  expect(r.status).toBe("error");
  expect(r.error).toContain("disk Q works on is full");
}, 30000);

test("q.disk reports free space and bytes by kind; free:true removes only unpinned, unprotected caches and dead roots, and says what it freed", async () => {
  const dead = join(area, "q-4242-9");
  const s = make({ alive: (pid: number) => pid !== 4242, startOf: () => "9" });
  const w = world(s);
  await s.start(); // the start-up sweep has run: the dead root below is left for `free:true`
  mkdirSync(dead);
  writeFileSync(join(dead, ".q-owner"), "4242 ns1 9");
  const before = await s.disk();
  expect(before.totalBytes).toBe(TOTAL);
  expect(before.freeBytes).toBe(TOTAL - used(s.root));
  expect(before.byKind["q-bundle-cache"]).toEqual({
    bytes: expect.any(Number),
    count: 2,
  });
  expect(before.byKind["q-fork"]!.count).toBe(4);
  expect(before.byKind["q-bundle-cache"]!.bytes).toBeGreaterThanOrEqual(
    800_000,
  );
  expect(before.freed).toBeUndefined();
  expect(existsSync(w.A.dir)).toBe(true); // reading never frees
  const freed = await s.disk({ free: true });
  expect(freed.freed).toMatchObject({ leases: 2, deadRoots: 1 });
  expect(freed.freed!.bytes).toBeGreaterThanOrEqual(800_000);
  expect(existsSync(dead)).toBe(false);
  expect(alive(w.A, w.B)).toEqual([false, false]);
  expect(alive(w.C, w.D, w.E, w.F, w.J)).toEqual(Array(5).fill(true)); // chat folders, protected, pinned and jobs stay
  expect(freed.byKind["q-bundle-cache"]).toBeUndefined();
  // A pinned cache is kept.
  const held = s.lease("q-bundle-cache", "cache");
  fill(held, 10);
  expect((await s.disk({ free: true })).freed!.leases).toBe(0);
  expect(existsSync(held.dir)).toBe(true);
});

test("q.disk is a code-mode helper: the worker reaches it and gets the report", async () => {
  const s = make();
  fill(s.lease("q-bundle-cache", "cache", { pinned: false }), 5000);
  const r = await execute("return await q.disk({free:true})", {
    signal: new AbortController().signal,
    workerPath,
    scratch: s,
    invoke: async () => {
      throw new Error("none");
    },
    retrieve: async (name, args) => {
      expect(name).toBe("disk");
      return JSON.parse(
        JSON.stringify(await s.disk({ free: args.free === true })),
      );
    },
  });
  expect(r.status).toBe("completed");
  expect(r.value).toMatchObject({ freed: { leases: 1 }, totalBytes: TOTAL });
}, 30000);

const fx = await createTargetFixture();
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
test("a BundleCache keeps working after its root is removed or evicted: entries whose folder vanished are forgotten and unpacked again", async () => {
  const s = make({}, 100_000);
  const cache = new BundleCache({ scratch: s });
  const bytes = (
    await packDirectory(
      await fx.bundle("vanish", {
        name: "vanish",
        allowlist: ["agent.json", "dist/**", "package.json"],
      }),
    )
  ).bytes;
  const limits = unpackLimitsFor();
  const first = await cache.get(sha(bytes), async () => bytes, limits);
  expect(existsSync(first.dir)).toBe(true);
  expect(await s.evictUnpinned((r) => r.life === "cache")).toBe(1); // space pressure took the whole cache
  const second = await cache.get(sha(bytes), async () => bytes, limits);
  expect(existsSync(second.dir)).toBe(true);
  expect(cache.stats.unpacks).toBe(2);
  expect(
    s
      .records()
      .filter((r) => r.kind === "q-bundle-cache")
      .map((r) => r.dir),
  ).toEqual([cache.root]); // the new root is a lease again: eviction can see it
  Bun.spawnSync(["chmod", "-R", "u+w", s.root]);
  rmSync(s.root, { recursive: true, force: true }); // a test preload emptying the temp folder
  const third = await cache.get(sha(bytes), async () => bytes, limits);
  expect(existsSync(third.dir)).toBe(true);
  expect(cache.stats.unpacks).toBe(3);
  expect((await cache.get(sha(bytes), async () => bytes, limits)).dir).toBe(
    third.dir,
  ); // and then serves from it
  cache.close();
});

test("a cache entry whose folder was removed is unpacked again, in a cache with a given root too", async () => {
  const cache = new BundleCache({ root: join(area, "given") });
  const bytes = (
    await packDirectory(
      await fx.bundle("entry-gone", {
        name: "entry-gone",
        allowlist: ["agent.json", "dist/**", "package.json"],
      }),
    )
  ).bytes;
  const first = await cache.get(
    sha(bytes),
    async () => bytes,
    unpackLimitsFor(),
  );
  Bun.spawnSync(["chmod", "-R", "u+w", first.dir]);
  rmSync(first.dir, { recursive: true, force: true });
  const again = await cache.get(
    sha(bytes),
    async () => bytes,
    unpackLimitsFor(),
  );
  expect(existsSync(again.dir)).toBe(true);
  expect(cache.stats.unpacks).toBe(2);
});

test("an unpack under space pressure first evicts other caches, never its own run's folders", async () => {
  const s = make({}, 1_500_000);
  const other = s.lease("q-bundle-cache", "cache", { pinned: false });
  fill(other, 1_000_000);
  const job = s.lease("q-tmp", "job");
  fill(job, 100_000);
  const cache = new BundleCache({ scratch: s });
  const bytes = (
    await packDirectory(
      await fx.bundle("pressure", {
        name: "pressure",
        allowlist: ["agent.json", "dist/**", "package.json"],
      }),
    )
  ).bytes;
  await cache.get(sha(bytes), async () => bytes, unpackLimitsFor());
  expect(existsSync(other.dir)).toBe(false);
  expect(existsSync(job.dir)).toBe(true);
  cache.close();
});

/** A kept fork folder registered the way a workspace does, with the print it took at its last save. */
async function kept(
  s: Scratch,
  dirs: ForkDirs,
  chat: string,
  savedPrint: "fresh" | "stale" | "undefined" | "unsaved" | "unreadable",
) {
  const l = s.lease("q-fork", "chat");
  fill(l, 100_000);
  const print = await treeFingerprint(l.dir);
  if (savedPrint === "stale")
    writeFileSync(join(l.dir, "edited-after-save"), "x"); // edited after the save
  dirs.put(
    chat,
    (() => {
      const payload = { dir: l.dir, key: "k" };
      if (!(savedPrint === "undefined"))
        Object.assign(payload, {
          savedPrint:
            savedPrint === "unsaved" || savedPrint === "unreadable"
              ? savedPrint
              : print,
        });
      return payload;
    })(),
  );
  return l;
}
test("a kept fork folder is evicted under pressure only when a fresh fingerprint equals the one taken at its last save", async () => {
  const s = make({}, 1_900_000); // everything below the headroom: every unpinned folder is a candidate
  const dirs = new ForkDirs(10, s, 200);
  const fresh = await kept(s, dirs, "a", "fresh");
  const stale = await kept(s, dirs, "b", "stale");
  const unknown = await kept(s, dirs, "c", "undefined");
  const unsaved = await kept(s, dirs, "d", "unsaved");
  const unreadable = await kept(s, dirs, "e", "unreadable");
  const noGuard = s.lease("q-fork", "chat", { pinned: false });
  const hangs = s.lease("q-fork", "chat", { pinned: false });
  hangs.guard(() => new Promise<boolean>(() => {}), 100);
  const throws = s.lease("q-fork", "chat", { pinned: false });
  throws.guard(async () => {
    throw new Error("fingerprint failed");
  });
  const r = await s.ensureHeadroom();
  expect(r?.evicted).toBe(1);
  expect(alive(fresh)).toEqual([false]); // unchanged since the save: only this one
  expect(
    alive(stale, unknown, unsaved, unreadable, noGuard, hangs, throws),
  ).toEqual(Array(7).fill(true));
});

test("disk pressure keeps a fork whose saved file was edited at the same size and time", async () => {
  const s = make({}, 1_900_000);
  const dirs = new ForkDirs(5, s);
  const lease = s.lease("q-fork", "chat");
  writeFileSync(
    join(lease.dir, "agent.json"),
    JSON.stringify({
      manifestVersion: 1,
      name: "example",
      version: "1.0.0",
      entrypoint: "bun app.ts",
      protocol: "agentrpc.v1",
      files: ["app.ts"],
    }),
  );
  const source = join(lease.dir, "app.ts");
  writeFileSync(source, "export const x = 1;\n");
  const timestamp = new Date("2024-01-01T00:00:00Z");
  utimesSync(source, timestamp, timestamp);
  const savedPrint = await treeFingerprint(lease.dir);
  dirs.put("edited", { dir: lease.dir, key: "k", savedPrint });
  writeFileSync(source, "export const x = 7;\n");
  utimesSync(source, timestamp, timestamp);
  expect(statSync(source).mtime).toEqual(timestamp);
  expect(await s.evictUnpinned()).toBe(0);
  expect(alive(lease)).toEqual([true]);
});

test("a bundle cache entry's tree is held against eviction while a caller reads it", async () => {
  const s = make({}, 100_000);
  const cache = new BundleCache({ scratch: s });
  const unhold = cache.hold();
  const other = cache.hold();
  expect(await s.evictUnpinned((r) => r.life === "cache")).toBe(0);
  unhold!();
  unhold!(); // releasing twice does not unpin the other holder
  expect(await s.evictUnpinned((r) => r.life === "cache")).toBe(0);
  expect(await s.evictUnpinned((r) => r.life === "cache")).toBe(0);
  other!();
  expect(await s.evictUnpinned((r) => r.life === "cache")).toBe(1);
});
