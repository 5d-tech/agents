// ARCHITECTURE.md disk cleanup rule: a fingerprint detects unsaved bundle inputs before
// Q releases a folder. Real files, links and manifest selection. Plain scratch
// trees keep metadata checks and the asynchronous walk leaves timers running.
import { expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  rm,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { treeFingerprint } from "../src/fork.ts";
import { unchangedSinceSave } from "../src/fork-dirs.ts";

test("the fingerprint lets timers run during a large walk and changes on an edit", async () => {
  const dir = await mkdtemp(join(tmpdir(), "q-print-"));
  try {
    for (let d = 0; d < 40; d++) {
      const sub = join(dir, "node_modules", `p${d}`);
      await mkdir(sub, { recursive: true });
      await Promise.all(
        Array.from({ length: 250 }, (_, i) =>
          writeFile(join(sub, `f${i}.js`), "x"),
        ),
      );
    }
    let ticks = 0;
    const timer = setInterval(() => ticks++, 0);
    const before = await treeFingerprint(dir);
    clearInterval(timer);
    expect(before).toMatch(/^10000:[0-9a-f]{64}$/);
    expect(ticks).toBeGreaterThan(0);
    await writeFile(join(dir, "node_modules", "p0", "f0.js"), "xy");
    expect(await treeFingerprint(dir)).not.toBe(before);
    expect(await treeFingerprint(join(dir, "missing"))).toBe("unreadable");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

/** A real manifest with a directory allowlist, an excluded subtree and an installed dependency. */
async function bundleFixture() {
  const dir = await mkdtemp(join(tmpdir(), "q-content-print-"));
  await mkdir(join(dir, "node_modules"));
  await mkdir(join(dir, "src"));
  await writeFile(
    join(dir, "agent.json"),
    JSON.stringify({
      manifestVersion: 1,
      name: "example",
      version: "1.0.0",
      entrypoint: "bun src/app.ts",
      protocol: "agentrpc.v1",
      files: ["src", "!src/notes.txt"],
    }),
  );
  const app = join(dir, "src/app.ts");
  const notes = join(dir, "src/notes.txt");
  const dependency = join(dir, "node_modules/cache.ts");
  return { dir, app, notes, dependency };
}

test("the bundle print hashes admitted file bytes and retains their executable bit", async () => {
  const { dir, app, notes, dependency } = await bundleFixture();
  try {
    const time = new Date("2024-01-01T00:00:00Z");
    await writeFile(app, "export const x = 1;\n");
    await writeFile(notes, "original");
    await writeFile(dependency, "original");
    await utimes(app, time, time);
    await utimes(notes, time, time);
    await utimes(dependency, time, time);
    const initial = await treeFingerprint(dir);
    expect(initial).not.toBe("unreadable");
    await writeFile(notes, "modified");
    await writeFile(dependency, "modified");
    await utimes(notes, time, time);
    await utimes(dependency, time, time);
    expect(await treeFingerprint(dir)).toBe(initial);
    await writeFile(app, "export const x = 7;\n");
    await utimes(app, time, time);
    const modified = await treeFingerprint(dir);
    expect(modified).not.toBe(initial);
    await chmod(app, 0o755);
    expect(await treeFingerprint(dir)).not.toBe(modified);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("a linked input or manifest never gets a clean fingerprint", async () => {
  const { dir, app, notes } = await bundleFixture();
  try {
    await symlink("missing", notes); // excluded by the manifest
    await writeFile(app, "export const x = 1;\n");
    const initial = await treeFingerprint(dir);
    expect(initial).not.toBe("unreadable");
    await rm(app);
    await symlink("notes.txt", app);
    expect(await treeFingerprint(dir)).toBe("unreadable");
    expect(await unchangedSinceSave(dir, initial)).toBe(false);
    await rm(app);
    await writeFile(app, "export const x = 1;\n");
    const manifest = join(dir, "agent.json");
    await rm(manifest);
    await symlink("missing", manifest);
    expect(await treeFingerprint(dir)).toBe("unreadable");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
