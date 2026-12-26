// A live Q's owner-file heartbeat, the age rule for roots nobody can vouch for, and the link-safe removals, root and reserve of the scratch owner. Real folders; fakes only for statfs and the clock.
import {
  afterEach,
  beforeEach,
  expect,
  setDefaultTimeout,
  test,
} from "bun:test";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { execute } from "../src/execute.ts";
import { markOwner, OWNER_FILE } from "../src/fork-dirs.ts";
import { runTool } from "../src/run-bounded.ts";
import { NoSpaceError, Scratch } from "../src/scratch.ts";

setDefaultTimeout(30_000);
let area = "";
beforeEach(() => {
  area = mkdtempSync(join(tmpdir(), "q-hardening-"));
});
afterEach(() => {
  Bun.spawnSync(["chmod", "-R", "u+w", area]);
  rmSync(area, { recursive: true, force: true });
});

const TOTAL = 100_000_000;
const make = (o: ConstructorParameters<typeof Scratch>[0] = {}) =>
  new Scratch({
    tmp: area,
    legacy: async () => 0,
    autoStart: false,
    heartbeatMs: 0,
    ns: "ns1",
    start: "100",
    statfs: () => ({ bsize: 1, blocks: TOTAL, bavail: TOTAL, bfree: TOTAL }),
    ...o,
  });
const ago = (ms: number) => new Date(Date.now() - ms);
const HOUR = 3600_000;
const ownerMtime = (root: string) => lstatSync(join(root, OWNER_FILE)).mtimeMs;
/** A root of a process in another pid namespace (a restarted container): nobody can say whether its owner lives. */
function strangerRoot(name: string, ownerAge: number) {
  const root = join(area, name);
  mkdirSync(join(root, "q-fork-x"), { recursive: true });
  writeFileSync(join(root, "q-fork-x", "f"), "data");
  markOwner(root, { pid: 901, ns: "other-container", start: "1" });
  utimesSync(join(root, OWNER_FILE), ago(ownerAge), ago(ownerAge));
  return root;
}
const until = async (what: string, fn: () => boolean) => {
  const end = Date.now() + 5000;
  while (!fn()) {
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await Bun.sleep(10);
  }
};

test("1: under pressure a root nobody can vouch for goes only when its owner file is over an hour old; a fresh one survives", async () => {
  const fresh = strangerRoot("q-901-1", 60_000); // a live Q in another container touched it a minute ago
  const stale = strangerRoot("q-902-1", 2 * HOUR);
  const s = make({ alive: () => false });
  expect(await s.sweep({ unknownAgeMs: HOUR })).toBe(1);
  expect(existsSync(fresh)).toBe(true);
  expect(existsSync(stale)).toBe(false);
  // No owner file at all: the root's own times decide, as before (a root made just now is kept).
  const bare = join(area, "q-903-1");
  mkdirSync(bare);
  expect(await s.sweep({ unknownAgeMs: HOUR })).toBe(0);
  expect(existsSync(bare)).toBe(true);
});

test("1: a live Q touches its owner file on every lease and on a timer", async () => {
  const s = make();
  const l = s.lease("q-run", "job");
  utimesSync(join(s.root, OWNER_FILE), ago(2 * HOUR), ago(2 * HOUR));
  s.lease("q-run", "job");
  expect(Date.now() - ownerMtime(s.root)).toBeLessThan(60_000);
  await l.release();
  const timed = make({ heartbeatMs: 20, tmp: mkdtempSync(join(area, "t-")) });
  timed.lease("q-run", "job");
  utimesSync(join(timed.root, OWNER_FILE), ago(2 * HOUR), ago(2 * HOUR));
  await until(
    "the heartbeat touches the owner file",
    () => Date.now() - ownerMtime(timed.root) < 60_000,
  );
  timed.closeSync();
});

test("2: a root path swapped for a link is refused, and nothing is made through it", () => {
  const s = make();
  s.lease("q-run", "job");
  const victim = mkdtempSync(join(area, "victim-"));
  rmSync(s.root, { recursive: true, force: true });
  symlinkSync(victim, s.root);
  expect(() => s.lease("q-run", "job")).toThrow(/not a folder of ours/);
  expect(readdirSync(victim)).toEqual([]);
  // Swapped before the root was ever made.
  rmSync(s.root);
  const fresh = make({ start: "200" });
  symlinkSync(victim, fresh.root);
  expect(() => fresh.lease("q-run", "job")).toThrow(/not a folder of ours/);
  expect(readdirSync(victim)).toEqual([]);
});

test("2: the reserve is written to a new file, never through a link planted at its .tmp name", async () => {
  const s = make({ reserveBytes: 1000 });
  s.lease("q-run", "job");
  const victim = join(area, "victim-file");
  writeFileSync(victim, "keep me");
  symlinkSync(victim, join(s.root, ".q-reserve.tmp"));
  expect(await s.makeReserve()).toBe(true);
  expect(readFileSync(victim, "utf8")).toBe("keep me");
  const st = lstatSync(join(s.root, ".q-reserve"));
  expect(st.isFile() && st.size).toBe(1000);
  expect(existsSync(join(s.root, ".q-reserve.tmp"))).toBe(false);
});

test("2: removal moves the folder into a q-trash folder first, and a sweep removes the trash a dead run left", async () => {
  const s = make();
  const l = s.lease("q-run", "job");
  writeFileSync(join(l.dir, "f"), "x");
  expect(await l.release()).toBe(true);
  expect(readdirSync(area).filter((n) => n.startsWith("q-trash-"))).toEqual([]);
  const old = join(area, "q-trash-aaaaaa"),
    young = join(area, "q-trash-bbbbbb");
  for (const d of [old, young]) {
    mkdirSync(join(d, "x"), { recursive: true });
    writeFileSync(join(d, "x", "f"), "y");
  }
  utimesSync(old, ago(HOUR), ago(HOUR));
  await s.sweep();
  expect(existsSync(old)).toBe(false);
  expect(existsSync(young)).toBe(true); // a removal may be running right now
});

test("2: a link swapped in for a lease folder is unlinked, never entered", async () => {
  const s = make();
  const l = s.lease("q-run", "job");
  const victim = mkdtempSync(join(area, "victim-"));
  writeFileSync(join(victim, "precious"), "keep");
  rmSync(l.dir, { recursive: true });
  symlinkSync(victim, l.dir);
  expect(await l.release()).toBe(true);
  expect(existsSync(l.dir)).toBe(false);
  expect(readFileSync(join(victim, "precious"), "utf8")).toBe("keep");
});

/** A scratch whose clock moves 10 s each time it removes a folder (the chmod tool is the fake that advances it): three caches, then time runs out after the first. */
function slowWorld(o: ConstructorParameters<typeof Scratch>[0] = {}) {
  let t = 1_000_000;
  const s = make({
    clock: () => t,
    tool: async (argv, ms) => {
      t += 10_000;
      return runTool(argv, ms);
    },
    ...o,
  });
  const caches = [1, 2, 3].map(() => {
    const l = s.lease("q-bundle-cache", "cache", { pinned: false });
    writeFileSync(join(l.dir, "data"), "x".repeat(100));
    return l;
  });
  return { s, caches, now: () => t };
}
const enospc = () =>
  Object.assign(new Error("ENOSPC: no space left on device, mkdtemp"), {
    code: "ENOSPC",
  });

test("4: q.disk({free:true}) stops at its time budget and says the result is partial", async () => {
  const { s, caches } = slowWorld();
  const r = await s.disk({ free: true, budgetMs: 15_000 }); // two removals fit (10 s each, checked before each), the third does not
  expect(r.partial).toBe(true);
  expect(r.freed?.leases).toBe(2);
  expect(caches.map((c) => existsSync(c.dir))).toEqual([false, false, true]);
  const all = slowWorld();
  const full = await all.s.disk({ free: true, budgetMs: 1_000_000 });
  expect(full).not.toHaveProperty("partial");
  expect(full.freed?.leases).toBe(3);
});

test("4: a lease that must recover from a full disk stops evicting at its deadline, and the error says so", async () => {
  const full = { on: false };
  const w = slowWorld({
    mkdtemp: (prefix: string) => {
      if (full.on) throw enospc();
      return mkdtempSync(prefix);
    },
  });
  full.on = true;
  const err = await w.s
    .leaseOrRecover("q-run", "job", { deadline: w.now() + 15_000 })
    .catch((e) => e);
  expect(err).toBeInstanceOf(NoSpaceError);
  expect(err.message).toContain("ran out of time while clearing space");
  expect(err.usage.partial).toBe(true);
  expect(w.caches.filter((c) => existsSync(c.dir)).length).toBe(1);
  // Without a deadline everything evictable goes first.
  full.on = false;
  const w2 = slowWorld({
    mkdtemp: (prefix: string) => {
      if (full.on) throw enospc();
      return mkdtempSync(prefix);
    },
  });
  full.on = true;
  const err2 = await w2.s.leaseOrRecover("q-run", "job").catch((e) => e);
  expect(err2.message).not.toContain("ran out of time");
  expect(w2.caches.filter((c) => existsSync(c.dir)).length).toBe(0);
});

const workerPath = fileURLToPath(new URL("../src/child.ts", import.meta.url));
test("4: a code run passes its execution deadline to the recovery", async () => {
  const s = make({
    clock: () => Date.now() + 10 ** 9,
    mkdtemp: () => {
      throw enospc();
    },
  }); // the deadline is long past by this clock
  const r = await execute("return 1", {
    signal: new AbortController().signal,
    workerPath,
    scratch: s,
    invoke: async () => {
      throw new Error("none");
    },
  });
  expect(r.status).toBe("error");
  expect(r.error).toContain("ran out of time while clearing space");
});

test("5: the code worker's TMPDIR is its scratch folder: what it writes through os.tmpdir() is gone after the run", async () => {
  const name = `q-leak-${process.pid}-${Date.now()}`;
  const s = make();
  const r = await execute(
    `const os = await import("node:os"); const fs = await import("node:fs"); fs.writeFileSync(os.tmpdir() + "/${name}", "x"); return os.tmpdir();`,
    {
      signal: new AbortController().signal,
      workerPath,
      scratch: s,
      invoke: async () => {
        throw new Error("none");
      },
    },
  );
  const where = String(r.value);
  try {
    expect(r.status).toBe("completed");
    expect(where.startsWith(s.root)).toBe(true);
    expect(existsSync(where)).toBe(false);
    expect(existsSync(join(where, name))).toBe(false);
    expect(existsSync(join("/tmp", name))).toBe(false);
  } finally {
    rmSync(join("/tmp", name), { force: true });
  }
});

test("4: a sweep given a deadline that has passed removes nothing", async () => {
  const stale = strangerRoot("q-902-1", 2 * HOUR);
  const t = Date.now();
  const s = make({ alive: () => false, clock: () => t });
  expect(await s.sweep({ unknownAgeMs: HOUR, deadline: t - 1 })).toBe(0);
  expect(existsSync(stale)).toBe(true);
  expect(await s.sweep({ unknownAgeMs: HOUR, deadline: t + 1000 })).toBe(1); // with time left it goes
});
