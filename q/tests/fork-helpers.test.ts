// Small helpers in src/fork.ts: surrogate-safe clipping and the build stamp.
import { expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { clip, sourceStamp } from "../src/fork.ts";

const lone =
  /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

test("clip never leaves a lone surrogate and strips NUL characters", () => {
  const out = clip("a".repeat(299) + "😀" + "tail", 300);
  expect(lone.test(out)).toBe(false);
  expect(out.endsWith("…")).toBe(true);
  expect(clip("a\0b", 10)).toBe("ab");
  expect(clip(undefined, 10)).toBe("");
  expect(clip("short", 10)).toBe("short");
  expect(() => JSON.stringify(out) && encodeURIComponent(out)).not.toThrow();
});

test("the build stamp changes when a build script, tsconfig or .bun-version changes", async () => {
  const dir = await mkdtemp(join(tmpdir(), "stamp-"));
  try {
    await mkdir(join(dir, "scripts"), { recursive: true });
    await writeFile(join(dir, "scripts/build.ts"), "a");
    await writeFile(join(dir, "tsconfig.json"), "{}");
    await writeFile(join(dir, ".bun-version"), "1.4.4");
    const base = await sourceStamp(dir);
    await writeFile(join(dir, "scripts/build.ts"), "b");
    const afterScript = await sourceStamp(dir);
    expect(afterScript).not.toBe(base);
    await writeFile(join(dir, "tsconfig.json"), '{"a":1}');
    const afterTs = await sourceStamp(dir);
    expect(afterTs).not.toBe(afterScript);
    await writeFile(join(dir, ".bun-version"), "1.4.5");
    expect(await sourceStamp(dir)).not.toBe(afterTs);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
