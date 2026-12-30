// The unpacked fork folder of each chat, kept across turns so a chat's edit turns do not re-extract the bundle every time.
// A workspace takes its chat's folder at its first use in a turn and puts it back when the turn ends. Folders are removed on
// discard, publication, when the chat's fork changes under them (unless they hold unsaved edits: see `useStale` in fork.ts), when more than `max` chats hold one, and at process exit.
import {
  constants as fsc,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import {
  chmod as chmodAsync,
  lstat,
  open,
  readdir,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { errorCode } from "./runtime-value.ts";
import { type Scratch, sharedScratch } from "./scratch.ts";

/** Name of the file that records which process owns a temp folder. */
export const OWNER_FILE = ".q-owner";
/** Temp-folder prefixes Q makes in `tmpdir()`: the only names the orphan sweep will ever look at. */
export const SWEEP_PREFIXES = [
  "q-bundle-cache-",
  "q-fork-",
  "fork-target-",
] as const;
/** Test-session folders (`src/fork-session.ts`): the tested agent's own files, which it can write while it runs, so the sweep never judges or removes them (a bundle could ship a forged `.q-owner`, or swap a folder for a symlink mid-removal). */
export const SWEEP_NEVER = ["q-fork-session-", "q-fork-test-"] as const;
/** Only the bundle cache keeps its owner file inside its root (Q writes the root; bundles live below it). Every other folder's owner is `<dir>.q-owner` beside it, out of reach of the folder's contents. */
const INSIDE_MARKER_PREFIX = "q-bundle-cache-";
/** A folder with no owner file (made by an older Q) is only removed once nothing in it has changed for this long. */
export const UNMARKED_MAX_AGE_MS = 7 * 24 * 3600_000;

/** Who owns a temp folder. `ns` (pid-namespace id) and `start` (process start time) are only known on Linux; empty means unknown. */
export interface Owner {
  pid: number;
  ns: string;
  start: string;
}
/** The pid-namespace id of the calling process, or '' when `/proc` cannot say (macOS, a locked-down sandbox). */
export function pidNamespace(): string {
  try {
    return readlinkSync("/proc/self/ns/pid");
  } catch {
    return "";
  }
}
/** Start time of a process (field 22 of `/proc/<pid>/stat`), or '' when unreadable. */
export function processStart(pid: number): string {
  try {
    const t = readFileSync(`/proc/${pid}/stat`, "utf8");
    return t.slice(t.lastIndexOf(")") + 2).split(" ")[19] ?? "";
  } catch {
    return "";
  }
}
const ownerText = (o: Owner) => `${o.pid} ${o.ns} ${o.start}`;
/** Parse an owner file (an older Q wrote just the pid). */
export function parseOwner(text: string): Owner | undefined {
  const [pid, ns = "", start = ""] = text.trim().split(/\s+/);
  const n = Number.parseInt(pid ?? "", 10);
  return Number.isInteger(n) && n > 0 ? { pid: n, ns, start } : undefined;
}

/** The owner file at `path`, or undefined when there is none. The content below a root can be a bundle's, so it is read as untrusted: never through a symlink, never opened blocking (a FIFO), only a regular file, at most 4 KB. */
export async function readOwnerFile(path: string): Promise<Owner | undefined> {
  let fh: Awaited<ReturnType<typeof open>> | undefined;
  try {
    fh = await open(path, fsc.O_RDONLY | fsc.O_NOFOLLOW | fsc.O_NONBLOCK);
    if (!(await fh.stat()).isFile()) return undefined;
    const buf = Buffer.alloc(4096);
    const { bytesRead } = await fh.read(buf, 0, buf.length, 0);
    return parseOwner(buf.toString("utf8", 0, bytesRead));
  } catch {
    return undefined;
  } finally {
    await fh?.close().catch(() => {});
  }
}

/** Record this process as the owner of `dir`, so a later Q can tell the folder was orphaned. Best effort. */
export function markOwner(
  dir: string,
  o: {
    pid?: number;
    ns?: string;
    start?: string;
    /** Write `<dir>.q-owner` beside the folder instead of inside it (a fork folder's contents are packed and published). */
    beside?: boolean;
  } = {},
) {
  const pid = o.pid ?? process.pid;
  try {
    writeFileSync(
      o.beside ? dir + OWNER_FILE : join(dir, OWNER_FILE),
      ownerText({
        pid,
        ns: o.ns ?? pidNamespace(),
        start: o.start ?? processStart(pid),
      }),
    );
  } catch {
    /* the folder only loses early cleanup */
  }
}
let sweepPromise: Promise<number> | undefined;
/** The process-wide sweep: starts it in the background on the first call and returns the same promise on every later one (options only count on the first call). Callers do not await it. */
export function sweepOnce(o: SweepOptions = {}): Promise<number> {
  sweepPromise ??= sweepOrphanedTmp(o).catch(() => 0);
  return sweepPromise;
}
/** Test hook: forget that the sweep ran. */
export function resetSweepOnce() {
  sweepPromise = undefined;
}
/** Remove a folder and its beside-marker in the background; errors are swallowed (an orphan is swept by the next Q). */
function removeDirLater(dir: string) {
  void rm(dir, { recursive: true, force: true })
    .then(() => rm(dir + OWNER_FILE, { force: true }))
    .catch(() => {});
}
/** Remove a folder and its beside-marker. */
function removeDir(dir: string) {
  rmSync(dir, { recursive: true, force: true });
  rmSync(dir + OWNER_FILE, { force: true });
}
/** Remove a tree without blocking the event loop, making each directory writable as it goes (cache trees are read-only); false if the deadline passed first. Never follows a symlink (lstat first). */
async function rmTree(
  path: string,
  deadline: number,
  clock: () => number,
): Promise<boolean> {
  if (clock() > deadline) return false;
  const st = await lstat(path);
  if (!st.isDirectory()) {
    await rm(path, { force: true });
    return true;
  }
  await chmodAsync(path, 0o700);
  for (const name of (await readdir(path)).sort(
    (a, b) => Number(a === OWNER_FILE) - Number(b === OWNER_FILE),
  ))
    if (!(await rmTree(join(path, name), deadline, clock))) return false;
  await rm(path, { recursive: true, force: true });
  return true;
}

/** True when a process with this pid exists (EPERM means it exists but is not ours). */
export function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return errorCode(e) === "EPERM";
  }
}

export interface SweepOptions {
  /** Folder to sweep (default `tmpdir()`). */
  dir?: string;
  /** The caller's pid; its folders are never removed (default `process.pid`). */
  self?: number;
  now?: number;
  /** At most this many folders removed (default 100). */
  maxRemoved?: number;
  /** Stop all removal work after this long (default 2000 ms), including inside one folder. */
  budgetMs?: number;
  unmarkedMaxAgeMs?: number;
  /** Test hooks: the caller's pid-namespace id, whether a pid is alive, and a pid's start time. */
  ns?: string;
  alive?: (pid: number) => boolean;
  startOf?: (pid: number) => string;
  /** Test hook: the clock the time budget reads (default `Date.now`). */
  clock?: () => number;
}

/**
 * Whether the owner of a folder is dead, alive or cannot be judged. A pid means nothing across pid namespaces (a fork test or review runs in its own, sharing /tmp), so a Linux owner
 * record also names its namespace and the process start time: dead only when the namespace is ours and the pid is gone or now belongs to a process with another start
 * time. A different or unknown namespace, or an unreadable `/proc`, proves nothing ('unknown'), and the folder falls to the idle-age rule. Without `/proc` at all (macOS)
 * the pid alone decides.
 */
export function ownerState(
  rec: Owner,
  ns: string,
  alive: (pid: number) => boolean,
  startOf: (pid: number) => string,
): "dead" | "alive" | "unknown" {
  if (!ns && !rec.ns) return alive(rec.pid) ? "alive" : "dead"; // no namespaces here or in the record: pid-only
  if (!ns || !rec.ns || rec.ns !== ns) return "unknown"; // cannot compare namespaces
  if (!alive(rec.pid)) return "dead";
  const now = startOf(rec.pid);
  return rec.start && now && now !== rec.start ? "dead" : "alive"; // a different start time: the pid was reused by another process
}

/**
 * Remove folders in `tmpdir()` that a dead Q process left behind (a killed test worker or fork never ran its exit hook). Only names that start with a Q prefix are
 * considered, only real directories (never a symlink), and only when the owner in `.q-owner` is dead (see `ownerState`); a folder whose owner cannot be judged
 * must be untouched for a week. Bounded in count and time (per folder too); resolves to how many folders it removed. Never rejects and logs nothing. All file calls are async, so it never blocks the event loop.
 */
export async function sweepOrphanedTmp(o: SweepOptions = {}): Promise<number> {
  const dir = o.dir ?? tmpdir(),
    self = o.self ?? process.pid,
    now = o.now ?? Date.now(),
    alive = o.alive ?? pidAlive,
    startOf = o.startOf ?? processStart,
    ns = o.ns ?? pidNamespace(),
    clock = o.clock ?? Date.now;
  const max = o.maxRemoved ?? 100,
    deadline = clock() + (o.budgetMs ?? 2000),
    unmarkedAge = o.unmarkedMaxAgeMs ?? UNMARKED_MAX_AGE_MS;
  let removed = 0;
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return 0;
  }
  for (const name of names) {
    if (removed >= max || clock() > deadline) break;
    if (
      !SWEEP_PREFIXES.some((p) => name.startsWith(p)) ||
      SWEEP_NEVER.some((p) => name.startsWith(p))
    )
      continue;
    const path = join(dir, name);
    try {
      const st = await lstat(path);
      if (!st.isDirectory()) continue;
      const rec = await readOwnerFile(
        name.startsWith(INSIDE_MARKER_PREFIX)
          ? join(path, OWNER_FILE)
          : path + OWNER_FILE,
      );
      if (rec && rec.pid === self && (!rec.ns || !ns || rec.ns === ns))
        continue;
      const state = rec ? ownerState(rec, ns, alive, startOf) : "unknown";
      if (state === "alive") continue;
      if (
        state === "unknown" &&
        now - Math.max(st.mtimeMs, st.ctimeMs) < unmarkedAge
      )
        continue; // owner cannot be judged: only when idle for a week
      if (!(await rmTree(path, deadline, clock))) break;
      await rm(path + OWNER_FILE, { force: true });
      removed++;
    } catch {
      /* skip it; never fail a start-up over cleanup */
    }
  }
  return removed;
}

/** What is known about a kept folder. `key` names the saved state it was built from (snapshot and pending-edit digests). */
export interface KeptDir {
  dir: string;
  key: string;
  /** Tree fingerprint right after the last save: a different fingerprint now means unsaved edits. */
  savedPrint?: string;
  /** Digest and fingerprint of the freshly restored tree, so an untouched tree reuses its pack. */
  restored?: { sha: string; print: string };
}
/**
 * True only when `savedPrint` is a real tree fingerprint taken at the last save and a fresh fingerprint of the folder (fork.ts's `treeFingerprint`) equals it: nothing was edited since.
 * An unknown or unsaved print, a different one and an unreadable folder all answer false, so the folder is kept.
 */
export async function unchangedSinceSave(
  dir: string,
  savedPrint: string | undefined,
): Promise<boolean> {
  if (!savedPrint || savedPrint === "unsaved" || savedPrint === "unreadable")
    return false;
  const { treeFingerprint } = await import("./fork.ts"); // loaded when needed: fork.ts imports this module
  const now = await treeFingerprint(dir);
  return now !== "unreadable" && now === savedPrint;
}
/** The kept folders are `chat` leases of a scratch (src/scratch.ts): a folder out of its owner's hands is unpinned (evictable), one a workspace has taken is pinned. */
export class ForkDirs {
  private kept = new Map<string, KeptDir>();
  constructor(
    private max = 3,
    private readonly own?: Scratch,
    private readonly fingerprintMs = 10_000,
  ) {}
  /** The scratch whose root holds this registry's folders. */
  get scratch(): Scratch {
    return this.own ?? sharedScratch();
  }
  /** Remove a folder in the background: its lease, or (a folder not made by a lease) the folder and its beside-marker. */
  private dropLater(dir: string) {
    const l = this.scratch.leaseOf(dir);
    if (l) void l.release().catch(() => {});
    else removeDirLater(dir);
  }
  /** Hand the chat's folder to the caller (who now owns it and must `put` it back or remove it). */
  take(chat: string): KeptDir | undefined {
    const k = this.kept.get(chat);
    this.kept.delete(chat);
    if (!k) return undefined;
    const l = this.scratch.leaseOf(k.dir);
    if (l && !l.pin()) return undefined; // its removal began (eviction got there first): the folder is gone, so the chat restores a fresh one
    return k;
  }
  /** Keep a folder for the chat; the oldest chats beyond `max` lose theirs. */
  put(chat: string, entry: KeptDir) {
    const old = this.kept.get(chat);
    if (old && old.dir !== entry.dir) this.dropLater(old.dir);
    const lease = this.scratch.leaseOf(entry.dir);
    if (lease) {
      lease.unpin();
      // Edits with no save recorded: eviction never removes the folder.
      lease.protect(entry.savedPrint === "unsaved");
      lease.guard(
        () => unchangedSinceSave(entry.dir, entry.savedPrint),
        this.fingerprintMs,
      );
    } else if (dirname(entry.dir) === tmpdir())
      // A folder outside the scratch root: Q's own temp folders get a marker beside them.
      markOwner(entry.dir, { beside: true });
    this.kept.delete(chat);
    this.kept.set(chat, entry);
    while (this.kept.size > this.max) {
      const next = this.kept.entries().next();
      if (next.done) break;
      const [oldest, e] = next.value;
      this.kept.delete(oldest);
      this.dropLater(e.dir);
    }
  }
  has(chat: string) {
    return this.kept.has(chat);
  }
  dirOf(chat: string) {
    return this.kept.get(chat)?.dir;
  }
  /** The chat's session ended or its fork was discarded. */
  async release(chat: string) {
    const k = this.kept.get(chat);
    this.kept.delete(chat);
    if (k) {
      const l = this.scratch.leaseOf(k.dir);
      if (l) await l.release();
      else {
        await rm(k.dir, { recursive: true, force: true });
        rmSync(k.dir + OWNER_FILE, { force: true });
      }
    }
  }
  /** Remove every kept folder (process exit). Never throws. */
  closeAll() {
    for (const [, k] of this.kept) {
      try {
        const l = this.scratch.leaseOf(k.dir);
        if (l) l.releaseSync();
        else removeDir(k.dir);
      } catch {
        /* best effort */
      }
    }
    this.kept.clear();
  }
}
let shared: ForkDirs | undefined;
/** The process-wide registry; its folders are removed when the process exits. */
export function sharedForkDirs(): ForkDirs {
  if (!shared) {
    shared = new ForkDirs();
    void sweepOnce();
    process.once("exit", () => shared?.closeAll());
  }
  return shared;
}
