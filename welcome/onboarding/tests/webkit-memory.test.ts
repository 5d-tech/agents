// How much memory the globe's big line ("Here is what I found!") takes in
// WebKit, the engine of every iPhone browser, at a phone's size and 3 pixels
// a CSS pixel. memory.test.ts counts what the scene asks for in Chrome; this
// reads what WebKit's own processes hold, so it sees CSS too: three
// drop-shadow filters on each word took over 400 MB at once here.
// Only on a Mac (it reads with `footprint`), with WebKit installed
// (`bunx playwright-core install webkit`); else skipped.
// Build first: bun scripts/build.ts welcome-push.

import { afterAll, beforeAll, expect, setDefaultTimeout, test } from "bun:test";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { JsonObject } from "@portal-protocol/core/v1";
import { type Browser, webkit } from "playwright-core";
import {
  close,
  deliver,
  openScene,
  sceneHtml,
  status,
} from "../../engine/harness/tests/browser.ts";
import "./scene.ts";

setDefaultTimeout(90_000);
const ROOT = join(import.meta.dir, "..", "..", "agents", "welcome-push");
/** The most the line may add (MB): it adds about 75. */
const MOST = 200;

const read = (cmd: string[]) =>
  new Response(Bun.spawn(cmd, { stderr: "ignore" }).stdout).text();

/** WebKit's page and graphics processes running now. */
async function processes(): Promise<string[]> {
  const all = await read(["ps", "-axo", "pid=,command="]);
  return all
    .split("\n")
    .filter((line) => /WebKit\.(WebContent|GPU)/.test(line))
    .map((line) => line.trim().split(/\s+/)[0] ?? "");
}

const UNITS = new Map([
  ["KB", 1 / 1024],
  ["MB", 1],
  ["GB", 1024],
]);
/** What a process holds, in MB. Unread, it's an error, never a zero. */
async function held(pid: string): Promise<number> {
  const m = (await read(["footprint", "-p", pid])).match(
    /Footprint:\s*([\d.]+)\s*(KB|MB|GB)/,
  );
  const unit = UNITS.get(m?.[2] ?? "");
  if (!m || !unit) throw new Error(`footprint gave nothing for ${pid}`);
  return Number(m[1]) * unit;
}

// Skipped only where it can't run; installed but not starting, it fails.
const runs =
  process.platform === "darwin" && existsSync(webkit.executablePath());
let browser: Browser | null = null;
let before = new Set<string>();
beforeAll(async () => {
  if (!runs) return;
  before = new Set(await processes());
  browser = await webkit.launch({ headless: true });
});
afterAll(() => close(browser));

test.skipIf(!runs)(
  "on a phone, the globe's big line takes little memory in WebKit",
  async () => {
    if (!browser) throw new Error("WebKit did not start");
    const page = await openScene(
      browser,
      await sceneHtml(ROOT),
      393,
      660,
      3,
      join(ROOT, "dist", "scene"),
    );
    const ops = (list: JsonObject[]) =>
      deliver(page, {
        payload: { type: "custom", name: "stage", data: { ops: list } },
      });
    try {
      await status(page, false);
      await page.waitForFunction(() => !!window.THREE);
      await ops([
        { op: "arrive", skip: true },
        { op: "globe", form: 0.5 },
        { op: "globe.mark", lat: 48.85, lon: 2.35 },
        { op: "globe.fly", lat: 48.85, lon: 2.35, s: 0.5 },
        { op: "captions", voice: "globe", label: "GLOBE EXPLORER AGENT" },
      ]);
      // (what it gets ready in idle time is done by then)
      await page.waitForTimeout(9000);
      // (only the ones this test started)
      const pids = (await processes()).filter((pid) => !before.has(pid));
      expect(pids.length).toBeGreaterThan(1);
      const now = async () =>
        (await Promise.all(pids.map(held))).reduce((a, b) => a + b, 0);
      const rest = await now();
      expect(rest).toBeGreaterThan(100);
      await ops([{ op: "globe.excite" }, { op: "caption.big" }]);
      await deliver(page, {
        payload: {
          type: "messageEnd",
          content: [{ type: "text", text: "Here is what I found!" }],
        },
      });
      await page.waitForSelector("#caption.big .w");
      let most = 0;
      for (const t0 = performance.now(); performance.now() - t0 < 2500; )
        most = Math.max(most, await now());
      if (process.env.MEMORY)
        console.log("big line", Math.round(rest), Math.round(most));
      expect(most - rest).toBeLessThan(MOST);
    } finally {
      await page.close();
    }
  },
);
