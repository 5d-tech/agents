// hand-over.ts: `chown -R` over a big folder must not block Q's event loop, and must not wait without a bound.
import { expect, test } from "bun:test";
import { handOver } from "../src/hand-over.ts";

test("a chown that does not finish is killed and refused after its bound", async () => {
  const t = Date.now();
  expect(await handOver(1, "/nowhere", 300, ["sleep", "30"])).toBe(false);
  expect(Date.now() - t).toBeLessThan(3000);
});

test("success and failure follow the exit code; a missing tool is a failure, not an exception", async () => {
  expect(await handOver(1, "/x", 5000, ["true"])).toBe(true);
  expect(await handOver(1, "/x", 5000, ["false"])).toBe(false);
  expect(await handOver(1, "/x", 5000, ["/no/such/chown"])).toBe(false);
});

test("timers keep firing while the chown runs (it is not a synchronous call)", async () => {
  let ticks = 0;
  const interval = setInterval(() => ticks++, 20);
  await handOver(1, "/x", 5000, ["sleep", "0.5"]);
  clearInterval(interval);
  expect(ticks).toBeGreaterThan(10); // a blocking spawnSync leaves this at 0
});
