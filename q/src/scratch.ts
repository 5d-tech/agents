import { errorCode } from "./runtime-value.ts";
// The one owner of every temp folder Q makes outside the chat's files. A process has one root, `<tmpdir>/q-<pid>-<start>/`, with an owner file written by Q at its top;
// everything else is a lease below it: a folder with a kind (its name), a life (job, chat, cache), a holder count and a last-use time. Children get a lease, never the root,
// so a tested bundle cannot forge the owner of its own tree. A later Q removes the roots of dead processes (a killed process or a `bun test` worker never runs its exit hook).

import {
  closeSync,
  existsSync,
  constants as fsc,
  lstatSync,
  lutimesSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  realpathSync,
  rmSync,
  statfsSync,
  writeSync,
} from "node:fs";
import { chmod, lstat, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import {
  markOwner,
  OWNER_FILE,
  ownerState,
  pidAlive,
  pidNamespace,
  processStart,
  readOwnerFile,
  sweepOnce,
  UNMARKED_MAX_AGE_MS,
} from "./fork-dirs.ts";
import {
  chmodTree,
  chmodWritableSync,
  type SyncRunner,
} from "./run-bounded.ts";
import { isFunction } from "./runtime-value.ts";

/** How long a lease lives: `job` (one code run, check or test run, removed when it ends), `chat` (a kept fork folder), `cache` (rebuildable: bundle trees, the shared Bun install cache). */
export type LeaseLife = "job" | "chat" | "cache";
/** A folder Q owns. `release()` removes it (idempotent; resolves to whether it is gone). */
export interface Lease {
  readonly dir: string;
  readonly kind: string;
  readonly life: LeaseLife;
  /** Remove the folder: a bounded `chmod -R u+w` (neither it nor `rm` follows a symlink met in the tree), then `rm -rf`. Safe to call twice. */
  release(): Promise<boolean>;
  /** The same, blocking: only for a process-exit hook, which cannot wait. */
  releaseSync(): void;
  /** Add a holder; eviction never removes a lease with a holder. A lease starts with one holder (its creator) unless made unpinned. False when the lease is already being removed: the caller must treat it as gone and make or get another. */
  pin(): boolean;
  /** False once removal of the folder has begun. */
  alive(): boolean;
  /** Drop a holder. */
  unpin(): void;
  /** Note a use now (eviction takes the least recently used first). */
  touch(): void;
  /** A `chat` lease is evicted only when this check says, at eviction time, that nothing in it is unsaved. No check, a false answer, an error or no answer in time all keep the folder. */
  guard(check: () => Promise<boolean>, ms?: number): void;
  /** Mark the folder as holding unsaved edits: eviction never removes it, pinned or not. */
  protect(on?: boolean): void;
}
/** What is known about a lease, for eviction and for `q.disk()`. `bytes()` walks the tree on demand (never following a symlink). */
export interface LeaseRecord {
  id: number;
  kind: string;
  life: LeaseLife;
  dir: string;
  createdAt: number;
  lastUse: number;
  pinned: number;
  protected: boolean /** `over` stops the walk early (the sum so far is returned). */;
  bytes(over?: () => boolean): Promise<number>;
}
export interface StatfsLike {
  bsize: number | bigint;
  blocks: number | bigint;
  bavail: number | bigint;
  bfree: number | bigint /** Inodes in all and free. */;
  files?: number | bigint;
  ffree?: number | bigint;
}
export interface Space {
  path: string;
  totalBytes: number;
  freeBytes: number;
  totalInodes?: number;
  freeInodes?: number;
}
/** What Q's temp folders hold, by kind. `freeBytes`/`totalBytes` are null when the filesystem cannot say. */
export type DiskUsage = {
  freeBytes: number | null;
  totalBytes: number | null;
  byKind: Record<
    string,
    { bytes: number; count: number }
  > /** True when the walk ran out of its time budget: the byte counts are lower bounds. */;
  partial?: boolean;
};
export type DiskReport = DiskUsage & {
  /** Only with `free:true`: what was removed. */ freed?: {
    leases: number;
    bytes: number;
    deadRoots: number;
  };
};
/** How long `disk({free:true})` may spend clearing space when no budget is given. */
const DISK_FREE_MS = 30_000;
/** Thrown when a folder still cannot be made after the reserve was dropped and the caches were evicted; its message says what holds the space, for the model to relay. */
export class NoSpaceError extends Error {
  constructor(
    message: string,
    readonly usage: DiskUsage,
  ) {
    super(message);
    this.name = "NoSpaceError";
  }
}
const mb = (n: number) =>
  n >= 1024 ** 3
    ? `${(n / 1024 ** 3).toFixed(1)} GB`
    : `${Math.round(n / 1048576)} MB`;
export const RESERVE_FILE = ".q-reserve";

export interface ScratchOptions {
  /** Folder that holds the root (default `tmpdir()`). */
  tmp?: string;
  /** Use this folder itself as the root (leases directly below it, owner file inside it) instead of `<tmp>/q-<pid>-<start>`: for a caller that was given the folder to fill. It is never swept (no `autoStart`). */
  root?: string;
  /** Test hooks: the owner's pid, pid-namespace id and start time (default this process). */
  pid?: number;
  ns?: string;
  start?: string;
  clock?: () => number;
  /** Test hook: `fs.statfs` of a path. */
  statfs?: (path: string) => StatfsLike;
  alive?: (pid: number) => boolean;
  startOf?: (pid: number) => string;
  /** Test hook: runs `chmod -R` (default `runTool`, bounded and off the event loop); true when it exited 0. */
  tool?: (argv: string[], ms: number) => Promise<boolean>;
  /** The blocking chmod of the process-exit removal (default `Bun.spawnSync`). */
  syncTool?: SyncRunner;
  /** The old prefixed-folder sweep started with the dead-root sweep (default `sweepOnce`, only for the real `tmpdir()`). */
  legacy?: () => Promise<number>;
  /** Start the background sweep with the first lease (default true). */
  autoStart?: boolean;
  /** Size of the reserve file in the root, dropped first when the disk is full so cleanup always has room (default 0: none; the process-wide scratch uses 32 MB). */
  reserveBytes?: number;
  /** Free bytes Q keeps before heavy work, from the filesystem's total (default max(1 GB, 20%)). */
  headroom?: (totalBytes: number) => number;
  /** Test hook: makes the folder `<prefix>XXXXXX` (default `mkdtempSync`); may throw ENOSPC. */
  mkdtemp?: (prefix: string) => string;
  /** Bound on one `chmod -R` (default 60 s) and on one whole sweep (default 5 s); a root with nothing recorded about its owner is kept for this long (default a week). */
  chmodMs?: number;
  sweepBudgetMs?: number;
  unmarkedMaxAgeMs?: number;
  /** Time budget of `usage()` (default 5 s). */
  usageMs?: number;
  /** How often a live Q touches its root's owner file (default 5 min; 0 turns it off): another Q under pressure counts a root with no provable owner as abandoned only once this file is over an hour old. */
  heartbeatMs?: number;
}

export const TRASH_PREFIX = "q-trash-";
const TRASH_IDLE_MS = 15 * 60_000;
export const ROOT_RE = /^q-(\d+)-[A-Za-z0-9_.-]*$/;
const KIND_RE = /^[A-Za-z0-9][A-Za-z0-9-]*$/;

class Impl implements Lease {
  holders: number;
  pins = 0;
  lastUse: number;
  isProtected = false;
  check: { fn: () => Promise<boolean>; ms: number } | undefined;
  removing: Promise<boolean> | undefined;
  state: "live" | "removing" = "live";
  constructor(
    private readonly s: Scratch,
    readonly id: number,
    readonly dir: string,
    readonly kind: string,
    readonly life: LeaseLife,
    readonly createdAt: number,
    pinned: boolean,
  ) {
    this.holders = pinned ? 1 : 0;
    this.lastUse = createdAt;
  }
  release() {
    return this.s.removeLease(this);
  }
  releaseSync() {
    this.s.removeLeaseSync(this);
  }
  pin() {
    if (this.state !== "live") return false;
    this.holders++;
    this.pins++;
    this.touch();
    return true;
  }
  alive() {
    return this.state === "live";
  }
  unpin() {
    this.holders = Math.max(0, this.holders - 1);
    this.pins++;
    this.touch();
  }
  touch() {
    this.lastUse = this.s.now();
  }
  protect(on = true) {
    this.isProtected = on;
  }
  guard(fn: () => Promise<boolean>, ms = 10_000) {
    this.check = { fn, ms };
  }
  /** True when eviction may remove this lease now: only a chat lease needs (and must have) a passing guard. */
  async evictable(): Promise<boolean> {
    if (this.life !== "chat") return true;
    const c = this.check;
    if (!c) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        c.fn().catch(() => false),
        new Promise<boolean>((r) => {
          timer = setTimeout(() => r(false), c.ms);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }
}

interface HeldLease {
  lease: Lease;
  release: () => void;
}

export class Scratch {
  readonly root: string;
  private readonly o: ScratchOptions;
  private readonly tmp: string;
  private readonly pid: number;
  private readonly ns: string;
  private readonly leases = new Map<string, Impl>();
  private readonly named = new Map<string, Impl>();
  private ready = false;
  private started: Promise<number> | undefined;
  private nextId = 1;
  constructor(options: ScratchOptions = {}) {
    this.o = options;
    const tmp =
      options.tmp ?? (options.root ? dirname(options.root) : tmpdir());
    try {
      this.tmp = realpathSync(tmp);
    } catch {
      this.tmp = tmp;
    }
    this.pid = options.pid ?? process.pid;
    this.ns = options.ns ?? pidNamespace();
    const start = options.start ?? processStart(this.pid) ?? "";
    this.root = options.root
      ? join(this.tmp, basename(options.root))
      : join(this.tmp, `q-${this.pid}-${start || String(this.now())}`);
  }
  now() {
    return (this.o.clock ?? Date.now)();
  }
  /** 'ok' only for a real folder (never a symlink) owned by this user. */
  private rootState(): "ok" | "missing" | "bad" {
    try {
      const st = lstatSync(this.root);
      return st.isDirectory() &&
        (!isFunction(process.getuid) || st.uid === process.getuid())
        ? "ok"
        : "bad";
    } catch (e) {
      return errorCode(e) === "ENOENT" ? "missing" : "bad";
    }
  }
  private ensureRoot() {
    let state = this.rootState();
    if (state === "bad")
      throw Error(
        `the scratch root ${this.root} is not a folder of ours (a link, or another user's); not using it`,
      );
    if (this.ready && state === "ok") return;
    if (state === "missing") {
      // something removed the root underneath us (a test preload, a tmp cleaner): make it again, owner file included
      mkdirSync(this.tmp, { recursive: true }); // only the temp folder itself is made recursively
      try {
        mkdirSync(this.root, { mode: 0o755 });
      } catch (e) {
        if (errorCode(e) !== "EEXIST") throw e;
      } // 0755: a sandboxed child under another uid walks through it to its own lease
      state = this.rootState();
      if (state !== "ok")
        throw Error(
          `the scratch root ${this.root} is not a folder of ours (a link, or another user's); not using it`,
        );
    }
    markOwner(this.root, {
      pid: this.pid,
      ns: this.ns,
      start: this.o.start ?? processStart(this.pid),
    });
    const first = !this.ready;
    this.ready = true;
    if (first && this.o.heartbeatMs !== 0) {
      this.beat = setInterval(
        () => this.touchOwner(),
        this.o.heartbeatMs ?? 300_000,
      );
      this.beat.unref?.();
    }
    if (first && this.o.autoStart !== false && this.o.root === undefined)
      void this.start();
    else if (!first) void this.makeReserve(); // the root was made again: so is its reserve, when there is room
  }
  private beat: ReturnType<typeof setInterval> | undefined;
  /** Say "this root is in use" to the next Q: touch the owner file (never through a link). */
  private touchOwner() {
    try {
      const t = new Date();
      lutimesSync(join(this.root, OWNER_FILE), t, t);
    } catch {
      /* no root yet */
    }
  }
  /** A new folder `<kind>-XXXXXX` under the root. Synchronous (one `mkdir`), so sync creators use it too. `pinned:false` for a lease nobody holds yet. */
  lease(kind: string, life: LeaseLife, o: { pinned?: boolean } = {}): Impl {
    if (!KIND_RE.test(kind)) throw Error(`bad lease kind: ${kind}`);
    this.ensureRoot();
    this.touchOwner();
    const dir = (this.o.mkdtemp ?? mkdtempSync)(join(this.root, `${kind}-`));
    const l = new Impl(
      this,
      this.nextId++,
      dir,
      kind,
      life,
      this.now(),
      o.pinned !== false,
    );
    this.leases.set(dir, l);
    return l;
  }
  /** One lease for the whole process, made on first use and made again if it was removed (the shared Bun install cache). It has no holder until a user pins it. */
  shared(key: string, kind: string, life: LeaseLife): Lease {
    const have = this.named.get(key);
    if (
      have &&
      have.state === "live" &&
      this.leases.get(have.dir) === have &&
      existsSync(have.dir)
    )
      return have;
    const l = this.lease(kind, life, { pinned: false });
    this.named.set(key, l);
    return l;
  }
  /** `shared()` with a holder already added: the lease and the release of that hold (once). A lease whose removal began is not handed out; a new one is made. */
  holdShared(key: string, kind: string, life: LeaseLife): HeldLease {
    for (let i = 0; i < 3; i++) {
      const l = this.shared(key, kind, life);
      if (l.pin()) {
        let done = false;
        return {
          lease: l,
          release: () => {
            if (!done) {
              done = true;
              l.unpin();
            }
          },
        };
      }
    }
    throw Error("could not hold the shared scratch folder");
  }
  /** The lease whose folder is exactly `dir`, if this scratch made it. */
  leaseOf(dir: string): Lease | undefined {
    return this.leases.get(dir);
  }
  /** Remove a folder: its lease if it is one, else a plain bounded removal. Resolves to whether it is gone. */
  async releaseDir(dir: string): Promise<boolean> {
    const l = this.leases.get(dir);
    if (l) return this.removeLease(l);
    return this.removeTree(dir, dirname(dir));
  }
  /** A lease whose folder is gone (removed underneath us) counts as released. */
  private prune() {
    for (const [dir] of this.leases)
      if (!existsSync(dir)) {
        this.leases.delete(dir);
      }
  }
  /** Every lease now, oldest first. */
  records(): LeaseRecord[] {
    this.prune();
    return [...this.leases.values()].map((l) => ({
      id: l.id,
      kind: l.kind,
      life: l.life,
      dir: l.dir,
      createdAt: l.createdAt,
      lastUse: l.lastUse,
      pinned: l.holders,
      protected: l.isProtected,
      bytes: (over) => treeBytes(l.dir, over),
    }));
  }
  /** Remove every lease with no holder and no unsaved edits that `pick` accepts (default all), least recently used first; resolves to how many went. Never touches a pinned or protected lease. */
  async evictUnpinned(
    pick: (r: LeaseRecord) => boolean = () => true,
  ): Promise<number> {
    return (await this.evict(pick)).count;
  }
  private async evict(
    pick: (r: LeaseRecord) => boolean,
    o: { measure?: boolean; stop?: () => boolean; deadline?: number } = {},
  ): Promise<{ count: number; bytes: number; cut: boolean }> {
    const recs = this.records().sort((a, b) => a.lastUse - b.lastUse);
    let count = 0,
      bytes = 0,
      cut = false;
    for (const r of recs) {
      if (o.deadline !== undefined && this.now() >= o.deadline) {
        cut = true;
        break;
      } // out of time: what is left is left
      const l = this.leases.get(r.dir);
      if (
        !l ||
        l.holders > 0 ||
        l.isProtected ||
        l.state !== "live" ||
        !pick(r)
      )
        continue;
      const pinsBefore = l.pins;
      if (!(await l.evictable())) continue; // a chat folder is removed only when it is shown to hold nothing unsaved
      const size = o.measure ? await r.bytes() : 0;
      // Taken (pinned) or protected while the checks above awaited: it is in use now, keep it. No await between this check and the start of removal, which stops further pins.
      // A take then put (an edit made and saved again) during the guard leaves no holder, but the guard's "unchanged" answer is stale: any pin or unpin since means keep it.
      if (
        l.holders > 0 ||
        l.isProtected ||
        l.state !== "live" ||
        l.pins !== pinsBefore
      )
        continue;
      if (await this.removeLease(l)) {
        count++;
        bytes += size;
      }
      if (o.stop?.()) break;
    }
    return { count, bytes, cut };
  }
  /** Free bytes Q wants before heavy work (a review, a test run, a session start, a bundle unpack). */
  headroomBytes(totalBytes: number): number {
    return (
      this.o.headroom ??
      ((t: number) => Math.max(1024 ** 3, Math.floor(t * 0.2)))
    )(totalBytes);
  }
  /**
   * Make room before heavy work: when free space is below the headroom, evict unpinned `cache` leases least recently used first, then unpinned `chat` leases (kept fork folders of other
   * chats) the same way, stopping as soon as the headroom is met. Never a pinned lease, one with unsaved edits (`protect`), a folder in `keep` (the current chat's), or a `job`/`turn` lease.
   * Undefined when `statfs` cannot say (nothing is done).
   */
  async ensureHeadroom(
    o: { keep?: (string | undefined)[] } = {},
  ): Promise<{ ok: boolean; freeBytes: number; evicted: number } | undefined> {
    let sp = this.space();
    if (!sp) return undefined;
    const need = this.headroomBytes(sp.totalBytes);
    const low = (x: Space) => x.freeBytes < need || lowInodes(x);
    let evicted = 0;
    if (low(sp)) {
      const keep = new Set(o.keep?.filter((d): d is string => !!d));
      for (const life of ["cache", "chat"] as const) {
        const r = await this.evict((x) => x.life === life && !keep.has(x.dir), {
          stop: () => {
            sp = this.space() ?? sp!;
            return !low(sp);
          },
        });
        evicted += r.count;
        if (!low(sp)) break;
      }
      // Still short: other roots whose owner is not provably alive and that nothing touched for an hour (a container that restarted leaves its old root in another namespace).
      if (low(sp)) {
        await this.sweep({ unknownAgeMs: 3600_000 });
        sp = this.space() ?? sp;
      }
    }
    void this.makeReserve();
    return { ok: !low(sp), freeBytes: sp.freeBytes, evicted };
  }
  /** Make the reserve file in the background when there is room beyond the headroom. Resolves to whether it exists. */
  makeReserve(): Promise<boolean> {
    this.reserving ??= (async () => {
      try {
        const n = this.o.reserveBytes ?? 0;
        if (!n) return false;
        const path = join(this.root, RESERVE_FILE);
        if (this.ready && existsSync(path)) return true;
        const sp = this.space();
        if (!sp || sp.freeBytes <= 4 * n) return false; // remade whenever there is plenty of room, not only above the headroom
        this.ensureRoot();
        const tmp = `${path}.tmp`;
        try {
          // A stale .tmp (or a link planted there) is removed first; the file is then made new (O_EXCL) and never through a link (O_NOFOLLOW).
          if (
            await lstat(tmp).then(
              () => true,
              () => false,
            )
          )
            await rm(tmp, { recursive: true, force: true });
          const fd = openSync(
            tmp,
            fsc.O_WRONLY | fsc.O_CREAT | fsc.O_EXCL | fsc.O_NOFOLLOW,
            0o600,
          );
          try {
            writeSync(fd, Buffer.alloc(n));
          } finally {
            closeSync(fd);
          }
          await rename(tmp, path);
          return true;
        } catch {
          await rm(tmp, { force: true }).catch(() => {});
          return false;
        }
      } catch {
        return false;
      } finally {
        // never an unhandled rejection: the caller does not await this
        this.reserving = undefined;
      }
    })();
    return this.reserving;
  }
  private reserving: Promise<boolean> | undefined;
  /** Delete the reserve file (first thing on ENOSPC). True when there was one. */
  async dropReserve(): Promise<boolean> {
    const path = join(this.root, RESERVE_FILE);
    const had = existsSync(path);
    await rm(path, { force: true }).catch(() => {});
    return had;
  }
  /** `lease()` that survives a full disk: on ENOSPC drop the reserve, evict unpinned caches, retry, then (still full) sweep the stale roots of other processes and retry once more; if still full throw a `NoSpaceError` naming what holds the space. */
  async leaseOrRecover(
    kind: string,
    life: LeaseLife,
    o: {
      pinned?: boolean /** Stop clearing space at this time (ms, by the scratch's clock); the error then says the clearing was cut short. */;
      deadline?: number;
    } = {},
  ): Promise<Lease> {
    try {
      return this.lease(kind, life, o);
    } catch (e) {
      if (errorCode(e) !== "ENOSPC") throw e;
      await this.dropReserve();
      let cut = (
        await this.evict(
          (r) => r.life === "cache",
          (() => {
            if (o.deadline !== undefined) return { deadline: o.deadline };
            return {};
          })(),
        )
      ).cut;
      try {
        return this.lease(kind, life, o);
      } catch (e1) {
        if (errorCode(e1) !== "ENOSPC") throw e1;
      }
      if (!cut && o.deadline !== undefined && this.now() >= o.deadline)
        cut = true;
      if (!cut)
        await this.sweep(
          (() => {
            const record = { unknownAgeMs: 3600_000 };
            if (o.deadline !== undefined)
              return { ...record, deadline: o.deadline };
            return record;
          })(),
        ); // dead or long-idle roots of other processes
      try {
        return this.lease(kind, life, o);
      } catch (e2) {
        if (errorCode(e2) !== "ENOSPC") throw e2;
        const usage = await this.usage();
        if (cut) usage.partial = true;
        throw new NoSpaceError(this.describe(usage, cut), usage);
      }
    }
  }
  /** Free and total bytes and what Q's temp folders hold by kind (walks the trees). */
  async usage(): Promise<DiskUsage> {
    const sp = this.space();
    const byKind: DiskUsage["byKind"] = {};
    const clock = this.o.clock ?? Date.now,
      deadline = clock() + (this.o.usageMs ?? 5000);
    let partial = false;
    const over = () => {
      if (clock() > deadline) partial = true;
      return partial;
    };
    for (const r of this.records()) {
      byKind[r.kind] ??= { bytes: 0, count: 0 };
      const e = byKind[r.kind];
      e.count++;
      if (!over()) e.bytes += await r.bytes(over);
    }
    const record = {
      freeBytes: sp?.freeBytes ?? null,
      totalBytes: sp?.totalBytes ?? null,
      byKind,
    };
    if (partial) return { ...record, partial: true };
    return record;
  }
  private describe(u: DiskUsage, cut = false): string {
    const kinds =
      Object.entries(u.byKind)
        .sort((a, b) => b[1].bytes - a[1].bytes)
        .map(
          ([k, v]) =>
            `${k}: ${v.count} folder${v.count === 1 ? "" : "s"}, ${mb(v.bytes)}`,
        )
        .join("; ") || "nothing";
    const held = Object.values(u.byKind).reduce((n, v) => n + v.bytes, 0);
    return `The disk Q works on is full${u.freeBytes !== null && u.totalBytes !== null ? ` (${mb(u.freeBytes)} free of ${mb(u.totalBytes)})` : ""}, so Q could not make the scratch folder it needs (to run code, start a fork session or run a test), even after dropping its reserve and clearing its caches. Q's own temp folders hold ${mb(held)}${u.partial ? " or more (the count ran out of time)" : ""} (${kinds}); folders in use or with unsaved edits are kept. Tell the user the disk is full. Discarding a fork folder (q.fork discard) or starting a new chat frees space; Q cannot start new work until some is free.${cut ? " Q ran out of time while clearing space, so more may be freeable: try again." : ""}`;
  }
  /** The `q.disk()` helper: usage by kind and free space; with `free:true` also evicts every unpinned, unprotected cache lease and dead roots, and remakes the reserve. */
  async disk(
    o: {
      free?: boolean /** Time the clearing may take (default 30 s); `partial:true` in the report when it ran out. */;
      budgetMs?: number;
    } = {},
  ): Promise<DiskReport> {
    let freed: DiskReport["freed"];
    let cut = false;
    if (o.free) {
      const deadline = this.now() + (o.budgetMs ?? DISK_FREE_MS);
      const e = await this.evict((r) => r.life === "cache", {
        measure: true,
        deadline,
      });
      cut = e.cut;
      const dead = cut ? 0 : await this.sweep({ deadline });
      if (!cut && this.now() >= deadline) cut = true;
      freed = { leases: e.count, bytes: e.bytes, deadRoots: dead };
      void this.makeReserve();
    }
    const usage = await this.usage();
    type RecordFields = {
      freed?: { leases: number; bytes: number; deadRoots: number } | undefined;
      partial?: boolean;
      freeBytes: number | null;
      totalBytes: number | null;
      byKind: Record<string, { bytes: number; count: number }>;
    };
    const record: RecordFields = { ...usage };
    if (cut) {
      record.partial = true;
    }
    if (freed) {
      record.freed = freed;
    }
    return record;
  }
  /** Free and total bytes of the filesystem the root is on (the folder that will hold it before the first lease). Undefined when `statfs` cannot say. */
  space(): Space | undefined {
    const path = this.ready && existsSync(this.root) ? this.root : this.tmp;
    try {
      const s = (
        this.o.statfs ?? ((p: string) => statfsSync(p) satisfies StatfsLike)
      )(path);
      const bs = Number(s.bsize);
      const record = {
        path,
        totalBytes: Number(s.blocks) * bs,
        freeBytes: Number(s.bavail) * bs,
      };
      if (s.files !== undefined && s.ffree !== undefined)
        return {
          ...record,
          totalInodes: Number(s.files),
          freeInodes: Number(s.ffree),
        };
      return record;
    } catch {
      return undefined;
    }
  }

  /** Remove a lease's tree; the lease is forgotten only once the folder is gone, so a failed removal can be tried again. */
  removeLease(l: Impl): Promise<boolean> {
    if (l.removing) return l.removing;
    l.state = "removing"; // before any await: from here nobody can pin it or be handed it
    l.removing = (async () => {
      const ok = await this.removeTree(l.dir);
      if (ok) this.leases.delete(l.dir);
      else {
        l.removing = undefined;
        l.state = "live";
      }
      return ok;
    })();
    return l.removing;
  }
  removeLeaseSync(l: Impl) {
    l.state = "removing";
    chmodWritableSync(l.dir, this.o.syncTool);
    try {
      rmSync(l.dir, { recursive: true, force: true });
    } catch {
      /* the root's owner is dead then: the next Q removes it */
    }
    this.leases.delete(l.dir);
  }
  /**
   * Remove a folder without trusting its name: move it by `rename` (which never follows a link) into a fresh 0700 `q-trash-XXXXXX` folder made beside `trashIn` (default the temp folder), look at what arrived
   * (a link or a file that was swapped in is unlinked, never entered), then `chmod -R u+w` (bounded) and `rm -rf` inside the trash folder. True when the folder is gone from its path and the trash is empty.
   * A crash in between leaves a `q-trash-*` that the next sweep removes.
   */
  private async removeTree(dir: string, trashIn = this.tmp): Promise<boolean> {
    let trash: string | undefined;
    try {
      if (
        !(await lstat(dir).then(
          () => true,
          () => false,
        ))
      )
        return true;
      trash = await mkdtemp(join(trashIn, TRASH_PREFIX));
      const moved = join(trash, "x");
      try {
        await rename(dir, moved);
      } catch {
        await chmod(dir, 0o700).catch(() => {});
        await rename(dir, moved);
      } // a read-only top folder cannot be moved: make it writable, once
      const st = await lstat(moved);
      if (st.isDirectory()) {
        const ms = this.o.chmodMs ?? 60_000;
        await (this.o.tool
          ? this.o.tool(["chmod", "-R", "u+w", moved], ms)
          : chmodTree(moved, "u+w", ms));
      }
      await rm(trash, { recursive: true, force: true }); // a link or file is unlinked here, never followed
      return !(await lstat(trash).then(
        () => true,
        () => false,
      ));
    } catch {
      if (trash)
        await rm(trash, { recursive: true, force: true }).catch(() => {});
      return !(await lstat(dir).then(
        () => true,
        () => false,
      ));
    }
  }
  /** `q-trash-*` folders a killed process left half-removed: only ever condemned folders, so any that nothing has touched for 15 minutes goes. */
  private async sweepTrash(): Promise<number> {
    let n = 0;
    try {
      for (const name of await readdir(this.tmp)) {
        if (!name.startsWith(TRASH_PREFIX)) continue;
        const path = join(this.tmp, name);
        try {
          const st = await lstat(path);
          if (!st.isDirectory() || this.now() - st.mtimeMs < TRASH_IDLE_MS)
            continue;
          await this.o.tool?.(
            ["chmod", "-R", "u+w", path],
            this.o.chmodMs ?? 60_000,
          );
          if (!this.o.tool)
            await chmodTree(path, "u+w", this.o.chmodMs ?? 60_000);
          await rm(path, { recursive: true, force: true });
          if (!existsSync(path)) n++;
        } catch {
          /* next time */
        }
      }
    } catch {
      /* unreadable */
    }
    return n;
  }

  /**
   * Remove the roots of dead Q processes in the folder that holds ours. Only `q-<pid>-…` directories (never a symlink); the owner is read from the file at the root only, never from
   * anything inside a lease, and judged by the same rules as `sweepOrphanedTmp` (`ownerState`). A root with no usable owner file is removed only once idle for a week.
   * Bounded in count and time; resolves to how many roots it removed; never rejects.
   */
  async sweep(
    o: { unknownAgeMs?: number; deadline?: number } = {},
  ): Promise<number> {
    const clock = this.o.clock ?? Date.now,
      deadline = Math.min(
        clock() + (this.o.sweepBudgetMs ?? 5000),
        o.deadline ?? Infinity,
      ),
      alive = this.o.alive ?? pidAlive,
      startOf = this.o.startOf ?? processStart;
    const unmarkedAge =
      o.unknownAgeMs ?? this.o.unmarkedMaxAgeMs ?? UNMARKED_MAX_AGE_MS;
    const myStart = this.o.start ?? processStart(this.pid);
    let names: string[];
    try {
      names = await readdir(this.tmp);
    } catch {
      return 0;
    }
    let removed = await this.sweepTrash();
    for (const name of names) {
      if (removed >= 100 || clock() > deadline) break;
      if (!ROOT_RE.test(name) || join(this.tmp, name) === this.root) continue;
      const path = join(this.tmp, name);
      try {
        const st = await lstat(path);
        if (!st.isDirectory()) continue;
        const rec = await readOwnerFile(join(path, OWNER_FILE));
        const sameOwner =
          rec &&
          rec.pid === this.pid &&
          (!rec.ns || !this.ns || rec.ns === this.ns);
        // Our pid in our namespace: ours (or another scratch of this process), unless the recorded start time differs: a root of an earlier process that had this pid (a restarted container).
        if (sameOwner && (!rec.start || !myStart || rec.start === myStart))
          continue;
        const state = sameOwner
          ? "dead"
          : rec
            ? ownerState(rec, this.ns, alive, startOf)
            : "unknown";
        if (state === "alive") continue;
        if (state === "unknown") {
          // A live Q touches its owner file every few minutes: that file's age is the root's idle time. With no owner file, the root's own times.
          let idleSince = Math.max(st.mtimeMs, st.ctimeMs);
          if (rec) {
            const os = await lstat(join(path, OWNER_FILE)).catch(
              () => undefined,
            );
            if (os?.isFile()) idleSince = os.mtimeMs;
          }
          if (this.now() - idleSince < unmarkedAge) continue;
        }
        if (await this.removeTree(path)) removed++;
      } catch {
        /* skip it */
      }
    }
    return removed;
  }
  /** Start the background removal of dead roots and of the old prefixed folders (`sweepOnce`); once per instance, returns at once, and the promise it returns is not awaited by creators. */
  start(): Promise<number> {
    this.started ??= Promise.all([
      this.sweep().catch(() => 0),
      (
        this.o.legacy ??
        (this.o.tmp === undefined ? () => sweepOnce() : async () => 0)
      )().catch(() => 0),
    ]).then(async ([a, b]) => {
      void this.makeReserve();
      return a + b;
    });
    return this.started;
  }
  /** Remove the root and everything under it, blocking (the process-exit hook). Never throws. */
  closeSync() {
    chmodWritableSync(this.root, this.o.syncTool);
    try {
      rmSync(this.root, { recursive: true, force: true });
    } catch {
      /* swept by the next Q */
    }
    this.leases.clear();
    this.named.clear();
    if (this.beat) clearInterval(this.beat);
  }
}

/** Bytes under `dir` (file sizes by `lstat`; a symlink counts as itself and is never followed). */
async function treeBytes(
  dir: string,
  over: () => boolean = () => false,
): Promise<number> {
  let total = 0;
  const walk = async (p: string): Promise<void> => {
    if (over()) return;
    let st: Awaited<ReturnType<typeof lstat>>;
    try {
      st = await lstat(p);
    } catch {
      return;
    }
    if (!st.isDirectory()) {
      total += st.size;
      return;
    }
    total += st.size;
    let names: string[];
    try {
      names = await readdir(p);
    } catch {
      return;
    }
    for (const n of names) await walk(join(p, n));
  };
  await walk(dir);
  return total;
}

const lowInodes = (x: Space) =>
  x.totalInodes !== undefined &&
  x.totalInodes > 0 &&
  x.freeInodes !== undefined &&
  x.freeInodes / x.totalInodes < 0.05;

let instance: Scratch | undefined;
/** The process-wide scratch: its root is removed when the process exits (never under `bun test`, where exit hooks do not run: the next Q removes it). */
export function sharedScratch(): Scratch {
  if (!instance) {
    instance = new Scratch({
      reserveBytes: process.env.NODE_ENV === "test" ? 0 : 32 * 1024 * 1024,
    }) /* no 32 MB file per test worker: `bun test` sets NODE_ENV=test */;
    const mine = instance;
    process.once("exit", () => mine.closeSync());
  }
  return instance;
}
/** Test hook: forget the process-wide scratch (its root stays on disk until swept). */
