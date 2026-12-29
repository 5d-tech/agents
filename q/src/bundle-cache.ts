// Work done once per bundle hash, per Q process. A bundle is downloaded (or read from the chat) and unpacked once into a read-only cache entry; every session, test, fork
// and review gets its own writable copy made with the cheapest safe copy (a clone on APFS and reflink-capable Linux filesystems, else a plain copy), so no writable state is
// ever shared between runs. The cache also keeps the output of a bundle's `setup` (as a read-only tree keyed by hash, setup command and sandbox kind), the outcome of a
// review's checks and the result of a review's automatic test, each only while its inputs are unchanged, and the long reports Q reads through saved results.
// Size caps and isolation are not the cache's business: a bundle enters it only after passing the same limits as everywhere else, and a copy is what runs in the sandbox.

import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { PackedDirectory } from "@axe-protocol/core";
import type { JsonObject } from "@portal-protocol/core/v1";
import {
  FORK_LIMITS,
  prepareTargetDir,
  readTargetManifest,
  type TargetManifest,
  type unpackLimitsFor,
} from "./fork-target.ts";
import {
  chmodTree,
  chmodWritableSync,
  type SyncRunner,
} from "./run-bounded.ts";
import { type Lease, type Scratch, sharedScratch } from "./scratch.ts";

/** Total size of the files under `dir`, stopping as soon as it passes `limit` (the answer is then just "more than the limit"). */
export function treeBytesOver(dir: string, limit: number): boolean {
  let total = 0;
  try {
    for (const rel of readdirSync(dir, { recursive: true, encoding: "utf8" })) {
      const st = statSync(join(dir, rel));
      if (st.isFile()) {
        total += st.size;
        if (total > limit) return true;
      }
    }
  } catch {
    return true; // unreadable: do not keep it
  }
  return false;
}

/** `cp` arguments for the cheapest copy this machine can do: clonefile on macOS (`-c`), reflink where the filesystem has it on Linux, else a plain recursive copy. */
export function copyArgs(
  platform: NodeJS.Platform = process.platform,
  clone = true,
): string[] {
  if (!clone) return ["-R"];
  if (platform === "darwin") return ["-cR"];
  if (platform === "linux") return ["-R", "--reflink=auto"];
  return ["-R"];
}

async function run(argv: string[]): Promise<{ code: number; err: string }> {
  const p = Bun.spawn(argv, {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "pipe",
  });
  const [code, err] = await Promise.all([
    p.exited,
    new Response(p.stderr satisfies ReadableStream).text(),
  ]);
  return { code, err: err.slice(0, 200) };
}

/**
 * Copy a tree (`from` to the new path `to`) cheaply and make the copy writable: the cache's trees are read-only, and a clone keeps their modes. `overlay` merges
 * `from`'s contents into an existing directory instead. Falls back to a plain copy when the clone is refused (another filesystem). Never links: a run's writes cannot reach `from`.
 */
export async function cloneTree(
  from: string,
  to: string,
  opts: { overlay?: boolean } = {},
): Promise<void> {
  const src = opts.overlay ? `${from}/.` : from;
  let r = await run(["cp", ...copyArgs(), src, to]);
  if (r.code !== 0)
    r = await run(["cp", ...copyArgs(process.platform, false), src, to]);
  if (r.code !== 0) throw new Error(`could not copy the bundle tree: ${r.err}`);
  const w = await run(["chmod", "-R", "u+w", to]);
  if (w.code !== 0)
    throw new Error(`could not make the copy writable: ${w.err}`);
}

export { chmodTree };

/** Make a tree read-only (files and directories) so nothing can write into a cache entry. */
async function freeze(dir: string) {
  if (!(await chmodTree(dir, "a-w")))
    throw new Error("could not make the cache entry read-only");
}
async function thaw(dir: string) {
  await chmodTree(dir, "u+w");
}

export interface CachedBundle {
  sha256: string;
  /** The unpacked, read-only tree. Never run in place and never written: copy it. */
  dir: string;
  /** The packed bytes (a read-only file beside the tree). */
  file: string;
  read: TargetManifest;
  size: number;
}

export interface CacheStats {
  unpacks: number;
  hits: number;
  setupHits: number;
  setupStores: number;
  checkHits: number;
  testHits: number;
  packHits: number;
}

export class BundleCache {
  /** The cache's folder: a lease of the scratch, made again (with the entries forgotten) when eviction or anything else removed it. */
  get root(): string {
    return this._root;
  }
  private _root: string;
  private readonly scratch: Scratch | undefined;
  readonly stats: CacheStats = {
    unpacks: 0,
    hits: 0,
    setupHits: 0,
    setupStores: 0,
    checkHits: 0,
    testHits: 0,
    packHits: 0,
  };
  private entries = new Map<string, Promise<CachedBundle>>();
  private readonly loading = new Set<Promise<CachedBundle>>();
  private readonly holders = new Map<string, number>();
  private order: string[] = [];
  private setups = new Map<string, string>();
  /** Setup keys being stored right now: claimed before the copy starts, so two first runs of one bundle make one tree. */
  private claimed = new Set<string>();
  private checks = new Map<string, string[][]>();
  private tests = new Map<string, JsonObject>();
  private packs = new Map<string, PackedDirectory>();
  /** Long reports Q reads through saved results (id → text), kept for the process. */
  readonly details = new Map<
    string,
    { chat: string; id: string; source: string; text: string }
  >();
  private counter = 0;

  /** The cache's root is a `cache` lease of the process scratch (its owner file is the scratch root's), unless a test gives a folder. */
  private lease: Lease | undefined;
  private room: Promise<void> | undefined;
  constructor(
    private readonly opts: {
      root?: string;
      maxEntries?: number;
      maxSetupBytes?: number;
      scratch?: Scratch;
      /** Runs the blocking chmod of `close()` (tests). */
      syncTool?: SyncRunner;
    } = {},
  ) {
    this.scratch =
      opts.root && !opts.scratch
        ? undefined
        : (opts.scratch ?? sharedScratch());
    this.lease = opts.root
      ? undefined
      : this.scratch!.lease("q-bundle-cache", "cache", { pinned: false });
    this._root = opts.root ?? this.lease!.dir;
    mkdirSync(this._root, { recursive: true });
  }
  /** Pin the cache's lease; if its removal began in the instant since `revalidate`, start a new cache at once (synchronously: nothing may run between the check and the unpack) and pin that. */
  private pinLease(): Lease | undefined {
    if (this.lease && !this.lease.pin()) {
      this.reset();
      this.lease = this.scratch!.lease("q-bundle-cache", "cache", {
        pinned: false,
      });
      this._root = this.lease.dir;
      this.lease.pin();
    }
    return this.lease;
  }
  private reset() {
    this.entries.clear();
    this.order = [];
    this.setups.clear();
    this.claimed.clear();
  }
  /** Forget every entry whose folder is gone. The whole root vanishes when its lease is evicted under space pressure (or a test preload empties the temp folder): then a new lease is made and the cache starts empty. */
  private async revalidate() {
    if (existsSync(this._root) && (!this.lease || this.lease.alive())) return;
    this.reset();
    if (this.scratch && this.lease) {
      const gone = this.lease;
      const fresh = await this.scratch.leaseOrRecover(
        "q-bundle-cache",
        "cache",
        { pinned: false },
      ); // a full disk evicts other caches, then says what holds the space
      if (this.lease === gone) {
        this.lease = fresh;
        this._root = fresh.dir;
      } else void fresh.release(); // another caller made the new lease first
    } else mkdirSync(this._root, { recursive: true });
  }

  /** Hold the cache's lease so eviction cannot take it while a caller reads an entry's tree; returns the release (idempotent). */
  hold(): (() => void) | undefined {
    const l = this.lease;
    if (!l) return () => {};
    if (!l.pin()) return undefined; // its removal began: nothing can be read from it
    let done = false;
    return () => {
      if (!done) {
        done = true;
        l.unpin();
      }
    };
  }
  /** Hold the bundle entry and its cache lease until release. If the lease was being removed, the entry is unpacked again. */
  async getHeld(
    sha256: string,
    load: () => Promise<Uint8Array>,
    limits: ReturnType<typeof unpackLimitsFor>,
  ): Promise<{ entry: CachedBundle; release: () => void }> {
    // Claim the hash before loading it so another load cannot evict it in the meantime.
    this.holders.set(sha256, (this.holders.get(sha256) ?? 0) + 1);
    let unpin: (() => void) | undefined;
    let done = false;
    const release = () => {
      if (done) return;
      done = true;
      unpin?.();
      const count = this.holders.get(sha256) ?? 0;
      if (count > 1) this.holders.set(sha256, count - 1);
      else {
        this.holders.delete(sha256);
        this.evict();
      }
    };
    try {
      for (let i = 0; i < 3; i++) {
        const entry = await this.get(sha256, load, limits);
        const held = this.hold();
        if (held && existsSync(entry.dir)) {
          unpin = held;
          return { entry, release };
        }
        held?.();
      }
      throw new Error("the bundle cache keeps being cleared; try again");
    } catch (error) {
      release();
      throw error;
    }
  }

  has(sha256: string) {
    return this.entries.has(sha256);
  }

  /** The packed bytes of a cached bundle, or undefined. Lets a download be skipped once the platform has named the hash. */
  bytes(sha256: string): Uint8Array | undefined {
    const file = join(this.root, `${sha256}.axe`);
    return this.entries.has(sha256) && existsSync(file)
      ? new Uint8Array(readFileSync(file))
      : undefined;
  }

  /**
   * The unpacked read-only tree for `sha256`: unpacked once (concurrent callers share the one unpack), then served from the cache. `load` supplies the verified bytes only on a
   * miss. A bundle over `limits` is refused and not kept.
   */
  async get(
    sha256: string,
    load: () => Promise<Uint8Array>,
    limits: ReturnType<typeof unpackLimitsFor>,
  ): Promise<CachedBundle> {
    await this.revalidate();
    if (!this.entries.has(sha256)) {
      // Before unpacking: make room (this may evict this very cache, hence the revalidation). Concurrent callers share one pass and then see the first caller's entry.
      this.room ??= (this.scratch?.ensureHeadroom() ?? Promise.resolve())
        .then(
          () => undefined,
          () => undefined,
        )
        .finally(() => {
          this.room = undefined;
        });
      await this.room;
      await this.revalidate();
    }
    const existing = this.entries.get(sha256);
    if (existing) {
      const entry = await existing.catch(() => undefined);
      if (entry && existsSync(entry.dir)) {
        this.stats.hits++;
        this.order = this.order.filter((h) => h !== sha256).concat(sha256); // used last: evicted last
        return existing;
      }
      if (this.entries.get(sha256) === existing) this.entries.delete(sha256); // its folder is gone: unpack again
      this.order = this.order.filter((h) => h !== sha256);
    }
    const held = this.pinLease(); // held while the unpack runs so nothing evicts the cache halfway
    const made = (async () => {
      const bytes = await load();
      const dir = join(this.root, `t-${++this.counter}-${sha256.slice(0, 12)}`);
      const file = join(this.root, `${sha256}.axe`);
      try {
        await prepareTargetDir({ axe: bytes }, dir, limits);
        const read = readTargetManifest(dir);
        rmSync(file, { force: true }); // an eviction of this hash may not have removed its read-only file yet (the thaw is async)
        writeFileSync(file, bytes, { mode: 0o444 });
        await freeze(dir);
        this.stats.unpacks++;
        return {
          sha256,
          dir,
          file,
          read,
          size: bytes.length,
        } satisfies CachedBundle;
      } catch (error) {
        await thaw(dir);
        rmSync(dir, { recursive: true, force: true });
        throw error;
      }
    })();
    this.entries.set(sha256, made);
    this.loading.add(made);
    // A failed unpack leaves nothing behind: not the entry, and not its place in the eviction order (a later good load of the same hash would otherwise be evicted as the old one).
    made.catch(() => {
      if (this.entries.get(sha256) === made) this.entries.delete(sha256);
      this.order = this.order.filter((h) => h !== sha256);
    });
    this.order = this.order.filter((h) => h !== sha256).concat(sha256);
    try {
      await made;
    } finally {
      this.loading.delete(made);
      held?.unpin();
      this.evict(sha256);
    }
    return made;
  }

  private evict(keep?: string) {
    const max = this.opts.maxEntries ?? 6;
    while (this.order.length > max) {
      // A cache can go over its limit while entries are in use or being delivered.
      const index = this.order.findIndex((hash) => {
        const entry = this.entries.get(hash);
        return (
          hash !== keep &&
          !this.holders.has(hash) &&
          (!entry || !this.loading.has(entry))
        );
      });
      const old = this.order[index];
      if (old === undefined) break;
      this.order.splice(index, 1);
      const p = this.entries.get(old);
      this.entries.delete(old);
      void p?.then(
        async (c) => {
          try {
            await thaw(c.dir);
            rmSync(c.dir, { recursive: true, force: true });
            // The packed file is named by the hash: if the same hash was loaded again meanwhile, that entry owns it now.
            if (!this.entries.has(old)) rmSync(c.file, { force: true });
          } catch {
            // Best effort: the whole cache folder is removed at exit.
          }
        },
        () => {},
      );
    }
  }

  /** Key for a bundle's setup output: the same bundle hash, setup command and sandbox kind give the same tree. */
  static setupKey(
    sha256: string,
    setupArgv: readonly string[],
    sandbox: string,
  ): string {
    return createHash("sha256")
      .update(JSON.stringify([sha256, setupArgv, sandbox]))
      .digest("hex");
  }
  setupTree(key: string): string | undefined {
    const dir = this.setups.get(key);
    if (dir && existsSync(dir) && (!this.lease || this.lease.alive())) {
      // a cache whose removal began is never copied from
      this.stats.setupHits++;
      return dir;
    }
    return undefined;
  }
  /** Keep a successful setup's resulting tree (cloned, then frozen) for later runs with the same key. */
  async storeSetup(key: string, from: string): Promise<void> {
    if (this.setups.has(key) || this.claimed.has(key)) return;
    // A run directory over the unpacked limit is not kept (the cache must not hold more than one bundle's limit per setup).
    if (
      treeBytesOver(from, this.opts.maxSetupBytes ?? FORK_LIMITS.unpackedBytes)
    )
      return;
    await this.revalidate();
    if (this.setups.has(key) || this.claimed.has(key)) return; // another caller took it while the cache was made again
    this.claimed.add(key);
    const held = this.pinLease(); // held while the copy is made: eviction never takes a cache halfway through
    const dir = join(this.root, `s-${++this.counter}-${key.slice(0, 12)}`);
    try {
      await cloneTree(from, dir);
      await freeze(dir);
    } catch (error) {
      await thaw(dir);
      rmSync(dir, { recursive: true, force: true });
      throw error;
    } finally {
      this.claimed.delete(key);
      held?.unpin();
    }
    this.setups.set(key, dir);
    this.stats.setupStores++;
    // Oldest trees out past the bound, like bundle entries.
    while (this.setups.size > (this.opts.maxEntries ?? 6)) {
      const entry = this.setups.entries().next();
      if (entry.done) break;
      const [oldKey, oldDir] = entry.value;
      this.setups.delete(oldKey);
      try {
        await thaw(oldDir);
        rmSync(oldDir, { recursive: true, force: true });
      } catch {
        // Best effort: the cache folder is removed at exit.
      }
    }
  }

  /** A review's check outcome for an edited bundle hash: only a pass is kept, so a failing check always runs again. */
  checkedCommands(sha256: string): string[][] | undefined {
    const hit = this.checks.get(sha256);
    if (hit) this.stats.checkHits++;
    return hit;
  }
  rememberChecks(sha256: string, commands: string[][]) {
    this.checks.set(sha256, commands);
  }
  /** A review's automatic test result for (bundle hash, prompts, budget): only a pass is kept. */
  reviewTest(key: string): JsonObject | undefined {
    const hit = this.tests.get(key);
    if (hit) this.stats.testHits++;
    return hit;
  }
  rememberReviewTest(key: string, result: JsonObject) {
    this.tests.set(key, result);
  }

  /** A packed bundle for a restored tree that nothing has touched since: the key is the hash of the bytes it was restored from (or that it was packed to). The last two are kept. */
  packedFor(sha256: string): PackedDirectory | undefined {
    const hit = this.packs.get(sha256);
    if (hit) this.stats.packHits++;
    return hit;
  }
  rememberPacked(sha256: string, packed: PackedDirectory) {
    this.packs.set(sha256, packed);
    while (this.packs.size > 2)
      this.packs.delete(this.packs.keys().next().value!);
  }

  /** Register a long report Q can read with `results.read/search/select`. */
  addDetail(chat: string, id: string, source: string, text: string) {
    const key = `${chat}\0${id}`;
    this.details.delete(key);
    this.details.set(key, { chat, id, source, text });
    while (this.details.size > 40)
      this.details.delete(this.details.keys().next().value!);
  }

  /** One chat's saved reports: another chat's are never offered to it. */
  detail(chat: string, id: string) {
    return this.details.get(`${chat}\0${id}`);
  }
  detailsFor(chat: string) {
    return [...this.details.values()].filter((d) => d.chat === chat);
  }

  close() {
    try {
      if (this.lease) this.lease.releaseSync();
      else {
        chmodWritableSync(this.root, this.opts.syncTool);
        rmSync(this.root, { recursive: true, force: true });
      }
    } catch {}
  }
}

let shared: BundleCache | undefined;
/** The process-wide cache; its folder is removed when the process exits. */
export function sharedBundleCache(): BundleCache {
  if (!shared) {
    shared = new BundleCache(); // its lease starts the scratch's background sweep of dead roots
    process.once("exit", () => shared?.close());
  }
  return shared;
}
