// Real isolated Bun process + runtime heap measurements; synthetic 7.2 MB replay history.
// Rejects eager duplication. This bounds added retained index heap, not process RSS or peak allocation.
import { expect, test } from "bun:test";
import { fileURLToPath } from "node:url";

test("replaying large audit history does not retain another serialized copy", async () => {
  const child = Bun.spawn(
    [
      process.execPath,
      fileURLToPath(
        new URL("./fixtures/saved-results-memory.ts", import.meta.url),
      ),
    ],
    { stdout: "pipe", stderr: "pipe" },
  );
  const output = await new Response(child.stdout).text();
  expect(await child.exited).toBe(0);
  const sample = JSON.parse(output);
  expect(sample.historyTextBytes).toBe(7200000);
  expect(sample.checksum).toBe(800);
  expect(sample.retainedIndexHeapDelta).toBeLessThan(1024 * 1024);
});
