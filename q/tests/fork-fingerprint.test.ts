// A fork folder's fingerprint walks node_modules-sized trees without freezing Q's event loop (a hosted chat, bug 5: a synchronous walk on the
// review path kept the 180 s execution timer from firing), and it still changes on any edit.
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { treeFingerprint } from "../src/fork.ts";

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
