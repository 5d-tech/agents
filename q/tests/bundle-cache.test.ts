// The per-process bundle cache: one unpack per hash, read-only entries, independent writable copies, bounded size, and the kept setup trees, check outcomes, review tests and packs.
// Real packed bundles and files exercise the storage rules in src/bundle-cache.ts, including keeping held entries and removing their files once they can be evicted.
import { afterAll, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  chmodSync,
  existsSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { packDirectory } from "@axe-protocol/core";
import { BundleCache, cloneTree, copyArgs } from "../src/bundle-cache.ts";
import { TargetRefused, unpackLimitsFor } from "../src/fork-target.ts";
import { createTargetFixture } from "./fork-target-fixture.ts";

const fx = await createTargetFixture();
afterAll(async () => {
  Bun.spawnSync(["chmod", "-R", "u+w", fx.root]); // the cache's trees are read-only
  await fx.cleanup();
});
const limits = unpackLimitsFor();
/**
 * A path the cache made read-only: no write bit for anyone, and, unless this runs as root, a write is refused. Root ignores mode bits, and Linux sandboxes
 * (the Linux guest, the hosted chat that runs a fork's review) run the suite as root, where the write check alone failed. The tested agent never runs as root.
 */
const readOnly = (path: string, write: () => void) => {
  expect(statSync(path).mode & 0o222).toBe(0);
  if (process.getuid?.() !== 0) expect(write).toThrow();
};
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const bundleBytes = async (
  name: string,
  over: Parameters<typeof fx.bundle>[1] = {},
) =>
  (
    await packDirectory(
      await fx.bundle(name, {
        name,
        allowlist: ["agent.json", "dist/**", "package.json"],
        ...over,
      }),
    )
  ).bytes;

test("a bundle is unpacked once per hash, however many callers ask at once, and later callers are served from the cache", async () => {
  const cache = new BundleCache({ root: join(fx.root, "c1") });
  const bytes = await bundleBytes("once");
  let loads = 0;
  const load = async () => (loads++, bytes);
  const [a, b, c] = await Promise.all([
    cache.get(sha(bytes), load, limits),
    cache.get(sha(bytes), load, limits),
    cache.get(sha(bytes), load, limits),
  ]);
  expect(a.dir).toBe(b.dir);
  expect(a.dir).toBe(c.dir);
  expect(loads).toBe(1);
  expect(cache.stats.unpacks).toBe(1);
  expect(cache.stats.hits).toBe(2);
  expect((await cache.get(sha(bytes), load, limits)).dir).toBe(a.dir);
  expect(loads).toBe(1);
  expect(a.read.manifest.name).toBe("once");
  expect(Buffer.from(cache.bytes(sha(bytes))!).equals(Buffer.from(bytes))).toBe(
    true,
  ); // the packed bytes are kept for a skipped download
  expect(cache.bytes("0".repeat(64))).toBeUndefined();
});

test("a cache entry is read-only, and a copy is writable and independent: nothing a run writes reaches the cache or another run", async () => {
  const cache = new BundleCache({ root: join(fx.root, "c2") });
  const bytes = await bundleBytes("ro");
  const entry = await cache.get(sha(bytes), async () => bytes, limits);
  readOnly(join(entry.dir, "dist/agent.js"), () =>
    writeFileSync(join(entry.dir, "dist/agent.js"), "tampered"),
  ); // read-only file
  readOnly(entry.dir, () => writeFileSync(join(entry.dir, "new.txt"), "x")); // read-only directory
  const one = join(fx.root, "copy-one");
  const two = join(fx.root, "copy-two");
  await cloneTree(entry.dir, one);
  await cloneTree(entry.dir, two);
  writeFileSync(join(one, "dist/agent.js"), "changed by run one"); // the copy's files are writable...
  writeFileSync(join(one, "extra.txt"), "run one only");
  expect(readFileSync(join(entry.dir, "dist/agent.js"), "utf8")).not.toBe(
    "changed by run one",
  ); // ...and the cache is untouched
  expect(readFileSync(join(two, "dist/agent.js"), "utf8")).not.toBe(
    "changed by run one",
  ); // as is the other copy
  expect(existsSync(join(two, "extra.txt"))).toBe(false);
  expect(statSync(join(one, "dist")).mode & 0o200).not.toBe(0);
  // An overlay merges into an existing directory without removing what is there.
  writeFileSync(join(two, "keep.txt"), "kept");
  await cloneTree(entry.dir, two, { overlay: true });
  expect(readFileSync(join(two, "keep.txt"), "utf8")).toBe("kept");
  expect(existsSync(join(two, "agent.json"))).toBe(true);
});

test("the copy command is a clone where the platform has one, else a plain recursive copy", () => {
  expect(copyArgs("darwin")).toEqual(["-cR"]);
  expect(copyArgs("linux")).toEqual(["-R", "--reflink=auto"]);
  expect(copyArgs("win32")).toEqual(["-R"]);
  expect(copyArgs("darwin", false)).toEqual(["-R"]);
});

test("a bundle over the limits is refused and not kept, and a later good one is unaffected", async () => {
  const cache = new BundleCache({ root: join(fx.root, "c3") });
  const bytes = await bundleBytes("big", {
    files: { "dist/big.bin": "\0".repeat(2 * 1024 * 1024) },
  });
  await expect(
    cache.get(
      sha(bytes),
      async () => bytes,
      unpackLimitsFor({ unpackedBytes: 1024 * 1024 }),
    ),
  ).rejects.toThrow(TargetRefused);
  expect(cache.has(sha(bytes))).toBe(false);
  expect(cache.stats.unpacks).toBe(0);
  expect(
    (await cache.get(sha(bytes), async () => bytes, limits)).read.manifest.name,
  ).toBe("big"); // the limit belongs to the call, not the cache
});

test("the oldest entries are evicted past the bound, and eviction removes their files", async () => {
  const cache = new BundleCache({ root: join(fx.root, "c4"), maxEntries: 2 });
  const dirs: string[] = [];
  for (const n of ["e1", "e2", "e3"]) {
    const bytes = await bundleBytes(n);
    dirs.push((await cache.get(sha(bytes), async () => bytes, limits)).dir);
  }
  await Bun.sleep(100);
  expect(existsSync(dirs[0]!)).toBe(false);
  expect(existsSync(dirs[1]!)).toBe(true);
  expect(existsSync(dirs[2]!)).toBe(true);
});

/** Eviction thaws read-only trees asynchronously before removing them. */
async function expectRemoved(...paths: string[]) {
  const deadline = performance.now() + 2000;
  while (paths.some(existsSync) && performance.now() < deadline)
    await Bun.sleep(5);
  expect(paths.filter(existsSync)).toEqual([]);
}

test("entry eviction skips a held bundle until its final release", async () => {
  // Pinning only the root used to let the entry's LRU remove the held files.
  const cache = new BundleCache({ root: join(fx.root, "held"), maxEntries: 2 });
  const a = await bundleBytes("held-a");
  const load = async () => a;
  const [one, two] = await Promise.all([
    cache.getHeld(sha(a), load, limits),
    cache.getHeld(sha(a), load, limits),
  ]);
  expect(one.entry.dir).toBe(two.entry.dir);

  const b = await bundleBytes("held-b");
  const old = await cache.get(sha(b), async () => b, limits);
  const c = await bundleBytes("held-c");
  await cache.get(sha(c), async () => c, limits);
  expect(cache.has(sha(b))).toBe(false);
  await expectRemoved(old.dir, old.file);
  expect(existsSync(join(one.entry.dir, "agent.json"))).toBe(true);
  expect(readFileSync(one.entry.file)).toEqual(Buffer.from(a));

  one.release();
  one.release();
  const d = await bundleBytes("held-d");
  await cache.get(sha(d), async () => d, limits);
  expect(cache.has(sha(c))).toBe(false);
  expect(existsSync(join(two.entry.dir, "agent.json"))).toBe(true);

  two.release();
  const e = await bundleBytes("held-e");
  await cache.get(sha(e), async () => e, limits);
  await expectRemoved(two.entry.dir, two.entry.file);
});

test("pending holds survive concurrent loads and release trims a full cache", async () => {
  const cache = new BundleCache({
    root: join(fx.root, "pending-held"),
    maxEntries: 1,
  });
  const a = await bundleBytes("pending-a");
  const b = await bundleBytes("pending-b");
  const c = await bundleBytes("pending-c");
  const started = Promise.withResolvers<void>();
  const finish = Promise.withResolvers<void>();
  const pending = cache.getHeld(
    sha(a),
    async () => {
      started.resolve();
      await finish.promise;
      return a;
    },
    limits,
  );
  await started.promise;
  const second = await cache.getHeld(sha(b), async () => b, limits);
  finish.resolve();
  const first = await pending;
  expect(cache.has(sha(a))).toBe(true);
  expect(cache.has(sha(b))).toBe(true);
  expect(existsSync(join(first.entry.dir, "agent.json"))).toBe(true);
  expect(existsSync(join(second.entry.dir, "agent.json"))).toBe(true);

  // An ordinary read still returns a usable entry when every existing entry is held.
  const newest = await cache.get(sha(c), async () => c, limits);
  expect(readFileSync(newest.file)).toEqual(Buffer.from(c));
  first.release();
  expect(cache.has(sha(a))).toBe(false);
  expect(cache.has(sha(c))).toBe(false);
  await expectRemoved(
    first.entry.dir,
    first.entry.file,
    newest.dir,
    newest.file,
  );
  expect(existsSync(join(second.entry.dir, "agent.json"))).toBe(true);
  expect(readFileSync(second.entry.file)).toEqual(Buffer.from(b));
  second.release();
});

test("setup output is kept per (hash, setup command, network rule) as a read-only tree, and found only for the same inputs", async () => {
  const cache = new BundleCache({ root: join(fx.root, "c5") });
  const key = BundleCache.setupKey("a".repeat(64), ["bun", "setup.js"], "cut");
  expect(BundleCache.setupKey("a".repeat(64), ["bun", "setup.js"], "cut")).toBe(
    key,
  );
  for (const other of [
    BundleCache.setupKey("b".repeat(64), ["bun", "setup.js"], "cut"),
    BundleCache.setupKey("a".repeat(64), ["bun", "other.js"], "cut"),
    BundleCache.setupKey("a".repeat(64), ["bun", "setup.js"], "open"),
  ])
    expect(other).not.toBe(key);
  expect(cache.setupTree(key)).toBeUndefined();
  const built = join(fx.root, "built-tree");
  await Bun.$`mkdir -p ${built} && echo done > ${built}/built.txt`.quiet();
  await cache.storeSetup(key, built);
  writeFileSync(join(built, "built.txt"), "changed after storing"); // the kept tree is a copy
  const kept = cache.setupTree(key)!;
  expect(readFileSync(join(kept, "built.txt"), "utf8")).toBe("done\n");
  readOnly(join(kept, "built.txt"), () =>
    writeFileSync(join(kept, "built.txt"), "x"),
  );
  expect(cache.stats).toMatchObject({ setupStores: 1, setupHits: 1 });
  await cache.storeSetup(key, built); // storing again changes nothing
  expect(cache.stats.setupStores).toBe(1);
});

test("a review's passing checks and test are remembered for the same inputs, and the packs of the last two trees", async () => {
  const cache = new BundleCache({ root: join(fx.root, "c6") });
  expect(cache.checkedCommands("x")).toBeUndefined();
  cache.rememberChecks("x", [["bun", "dist/setup.js"]]);
  expect(cache.checkedCommands("x")).toEqual([["bun", "dist/setup.js"]]);
  expect(cache.checkedCommands("y")).toBeUndefined();
  expect(cache.reviewTest("k")).toBeUndefined();
  cache.rememberReviewTest("k", { outcome: "passed" });
  expect(cache.reviewTest("k")).toEqual({ outcome: "passed" });
  const first = await packDirectory(
    await fx.bundle("packed-one", { name: "packed-one" }),
  );
  const second = await packDirectory(
    await fx.bundle("packed-two", { name: "packed-two" }),
  );
  const third = await packDirectory(
    await fx.bundle("packed-three", { name: "packed-three" }),
  );
  expect(new Set([first.sha256, second.sha256, third.sha256]).size).toBe(3);
  cache.rememberPacked(first.sha256, first);
  cache.rememberPacked(second.sha256, second);
  cache.rememberPacked(third.sha256, third);
  expect(cache.packedFor(first.sha256)).toBeUndefined(); // only the last two are kept
  expect(cache.packedFor(third.sha256)).toEqual(third);
  expect(cache.stats).toMatchObject({ checkHits: 1, testHits: 1, packHits: 1 });
  chmodSync(cache.root, 0o755);
});

test("detail reports are bounded, kept per chat, and one chat never sees another's", () => {
  const cache = new BundleCache({ root: join(fx.root, "c12") });
  for (let i = 0; i < 50; i++) cache.addDetail("chat-a", `d${i}`, "s", "t");
  expect(cache.details.size).toBe(40);
  expect(cache.detail("chat-a", "d0")).toBeUndefined();
  expect(cache.detail("chat-a", "d49")?.text).toBe("t");
  cache.addDetail("chat-b", "other", "s", "b's report");
  expect(cache.detailsFor("chat-b").map((d) => d.id)).toEqual(["other"]);
  expect(cache.detailsFor("chat-a").some((d) => d.id === "other")).toBe(false);
  expect(cache.detail("chat-a", "other")).toBeUndefined();
});

test("a failed load leaves nothing behind: a later good load of the same hash is not evicted as the old one", async () => {
  const cache = new BundleCache({ root: join(fx.root, "c7"), maxEntries: 1 });
  const bytes = await bundleBytes("retry-after-fail");
  await expect(
    cache.get(
      sha(bytes),
      async () => {
        throw new Error("download failed");
      },
      limits,
    ),
  ).rejects.toThrow("download failed");
  const good = await cache.get(sha(bytes), async () => bytes, limits);
  await Bun.sleep(100);
  expect(existsSync(good.dir)).toBe(true);
  expect(cache.has(sha(bytes))).toBe(true);
  expect((await cache.get(sha(bytes), async () => bytes, limits)).dir).toBe(
    good.dir,
  );
  expect(existsSync(good.file)).toBe(true);
});

test("a failed load takes no slot: later loads do not evict live entries early", async () => {
  const cache = new BundleCache({ root: join(fx.root, "c14"), maxEntries: 2 });
  const [a, b, c, bad] = await Promise.all(
    ["slot-a", "slot-b", "slot-c", "slot-bad"].map((n) => bundleBytes(n)),
  );
  const first = await cache.get(sha(a!), async () => a!, limits);
  const second = await cache.get(sha(b!), async () => b!, limits);
  await expect(
    cache.get(
      sha(bad!),
      async () => {
        throw new Error("nope");
      },
      limits,
    ),
  ).rejects.toThrow("nope");
  await cache.get(sha(c!), async () => c!, limits); // two live entries are allowed: only a goes
  await Bun.sleep(100);
  expect(existsSync(first.dir)).toBe(false);
  expect(existsSync(second.dir)).toBe(true);
});

test("an evicted hash loaded again keeps its packed file: eviction removes only what it still owns", async () => {
  const cache = new BundleCache({ root: join(fx.root, "c13"), maxEntries: 1 });
  const a = await bundleBytes("own-a"),
    b = await bundleBytes("own-b");
  const first = await cache.get(sha(a), async () => a, limits);
  const evicting = cache.get(sha(b), async () => b, limits); // pushes a out
  await evicting;
  const again = await cache.get(sha(a), async () => a, limits); // a comes back (b is evicted in turn) before a's old removal finished
  await Bun.sleep(150);
  expect(existsSync(again.dir)).toBe(true);
  expect(existsSync(again.file)).toBe(true);
  expect(existsSync(first.dir)).toBe(again.dir === first.dir);
});

test("a cache hit counts as use: the least recently used entry goes first", async () => {
  const cache = new BundleCache({ root: join(fx.root, "c8"), maxEntries: 2 });
  const [a, b, c] = await Promise.all(
    ["lru-a", "lru-b", "lru-c"].map((n) => bundleBytes(n)),
  );
  const first = await cache.get(sha(a!), async () => a!, limits);
  const second = await cache.get(sha(b!), async () => b!, limits);
  await cache.get(sha(a!), async () => a!, limits); // a is used again
  await cache.get(sha(c!), async () => c!, limits);
  await Bun.sleep(100);
  expect(existsSync(first.dir)).toBe(true);
  expect(existsSync(second.dir)).toBe(false);
});

test("kept setup trees are bounded like bundle entries: the oldest is removed from disk and from the cache", async () => {
  const cache = new BundleCache({ root: join(fx.root, "c9"), maxEntries: 2 });
  const built = join(fx.root, "built-bound");
  await Bun.$`mkdir -p ${built} && echo x > ${built}/f.txt`.quiet();
  const keys = ["1", "2", "3"].map((n) =>
    BundleCache.setupKey(n.repeat(64), ["bun", "s.js"], "cut"),
  );
  for (const k of keys) await cache.storeSetup(k, built);
  const [oldest] = [
    cache.setupTree(keys[0]!),
    cache.setupTree(keys[1]!),
    cache.setupTree(keys[2]!),
  ];
  expect(oldest).toBeUndefined();
  expect(cache.setupTree(keys[1]!)).toBeDefined();
  expect(cache.setupTree(keys[2]!)).toBeDefined();
  expect(
    Bun.spawnSync(["sh", "-c", `ls ${cache.root} | grep -c '^s-'`])
      .stdout.toString()
      .trim(),
  ).toBe("2"); // the first tree's folder is gone
});

test("two first runs of one bundle store one setup tree, not two with one orphaned", async () => {
  const cache = new BundleCache({ root: join(fx.root, "c10") });
  const built = join(fx.root, "built-race");
  await Bun.$`mkdir -p ${built} && echo x > ${built}/f.txt`.quiet();
  const key = BundleCache.setupKey("r".repeat(64), ["bun", "s.js"], "cut");
  await Promise.all([
    cache.storeSetup(key, built),
    cache.storeSetup(key, built),
  ]);
  expect(cache.stats.setupStores).toBe(1);
  expect(
    Bun.spawnSync(["sh", "-c", `ls ${cache.root} | grep -c '^s-'`])
      .stdout.toString()
      .trim(),
  ).toBe("1");
});

test("a run directory over the unpacked limit is not kept as a setup tree", async () => {
  const cache = new BundleCache({
    root: join(fx.root, "c11"),
    maxSetupBytes: 50,
  });
  const built = join(fx.root, "built-big");
  await Bun.$`mkdir -p ${built}`.quiet();
  writeFileSync(join(built, "big.bin"), "x".repeat(200));
  const key = BundleCache.setupKey("z".repeat(64), ["bun", "s.js"], "cut");
  await cache.storeSetup(key, built);
  expect(cache.setupTree(key)).toBeUndefined();
  expect(cache.stats.setupStores).toBe(0);
  writeFileSync(join(built, "big.bin"), "x".repeat(20));
  await cache.storeSetup(key, built); // under the limit: kept
  expect(cache.setupTree(key)).toBeDefined();
});
