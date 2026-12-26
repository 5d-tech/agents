// Gives each test worker its own TMPDIR folder and empties it after every test file, so one `bun test` run leaves nothing behind.
// Under `bun test --parallel` a worker's process 'exit' hooks never run, so cleanup has to happen in afterAll (measured Dec 8, 2026: 245 MB left per run).
// afterAll runs once per file under --parallel, so the folder is emptied, not removed: the next file in the worker needs it.
// Nothing tells a worker which file is its last, so its own (empty) folder stays; the next run's workers remove the empty folders of dead workers. At most one run's empty folders remain.
// Folder layout: <caller's TMPDIR>/q-test-<pid>.
import { afterAll } from "bun:test";
import {
  chmodSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  realpathSync,
  rmdirSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const base = realpathSync(tmpdir());
const own = join(base, `q-test-${process.pid}`);
// Empty folders of workers that no longer run: rmdir fails on a non-empty folder, so a live or other run's content is never touched.
for (const name of readdirSync(base)) {
  const m = /^q-test-(\d+)$/.exec(name);
  if (!m || Number(m[1]) === process.pid) continue;
  try {
    process.kill(Number(m[1]), 0);
    continue;
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "EPERM") continue;
  }
  try {
    rmdirSync(join(base, name));
  } catch {}
}
mkdirSync(own, { recursive: true, mode: 0o700 });
process.env.TMPDIR = own;

/** Makes every directory below `dir` writable (read-only bundle caches cannot be unlinked otherwise). Never follows a symlink; stops after `budget` entries. */
function makeWritable(dir: string, budget: { n: number }): void {
  let names: string[];
  try {
    chmodSync(dir, 0o700);
    names = readdirSync(dir);
  } catch {
    return;
  }
  for (const name of names) {
    if (--budget.n < 0) return;
    const p = join(dir, name);
    try {
      if (lstatSync(p).isDirectory()) makeWritable(p, budget);
    } catch {}
  }
}

afterAll(() => {
  let names: string[];
  try {
    names = readdirSync(own);
  } catch {
    return;
  }
  for (const name of names) {
    const p = join(own, name);
    try {
      rmSync(p, { recursive: true, force: true });
    } catch {
      makeWritable(p, { n: 200_000 });
      try {
        rmSync(p, { recursive: true, force: true });
      } catch {}
    }
  }
});
